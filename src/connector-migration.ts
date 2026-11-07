// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type pg from "pg";
import {
  connectorHash,
  connectorIdentifier,
  connectorVariables,
} from "./connector-workflow.js";
import { validateConnectorBpmn } from "./connector-bpmn.js";
import { checksum, MAX_FILE_SIZE, type EvidenceStore } from "./storage.js";
import type { Flowable } from "./workflow.js";
import type { VirusScanner } from "./scanner.js";

const objectKey = z
  .string()
  .min(1)
  .max(600)
  .regex(/^[a-zA-Z0-9_./-]+$/)
  .refine((value) =>
    value.split("/").every((part) => part && part !== "." && part !== ".."),
  );
export const connectorMigrationSchema = z
  .object({
    format: z.literal("sirocco.connector-migration@1"),
    clientId: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/),
    legacyObjectPrefix: objectKey,
    definitions: z
      .array(
        z
          .object({
            id: connectorIdentifier,
            name: z.string().regex(/^[a-zA-Z0-9_-]{1,120}$/),
            xml: z.string().min(1).max(200000),
          })
          .strict(),
      )
      .max(1000),
    processes: z
      .array(
        z
          .object({
            id: connectorIdentifier.nullable(),
            businessKey: connectorIdentifier.max(100),
            definitionId: connectorIdentifier,
            variables: connectorVariables.nullable(),
          })
          .strict(),
      )
      .max(10000),
    objects: z
      .array(
        z
          .object({
            key: objectKey,
            checksum: z.string().regex(/^[a-f0-9]{64}$/),
            size: z.number().int().positive().max(MAX_FILE_SIZE),
            clean: z.boolean(),
          })
          .strict(),
      )
      .max(10000),
  })
  .strict();
export type ConnectorMigration = z.infer<typeof connectorMigrationSchema>;
type Resource = {
  kind: string;
  key: string;
  id: string;
  hash: string;
  metadata: Record<string, unknown>;
};
const normalizeXml = (xml: string) => xml.replace(/\r\n?/g, "\n");
function unique(values: string[], label: string) {
  if (new Set(values).size !== values.length)
    throw new Error("Duplicate " + label);
}

/** Operator-only offline import. HTTP callers cannot attach resources to a client. */
export async function importConnectorResources({
  pool,
  workflow,
  store,
  scanner,
  manifest: raw,
  apply = false,
}: {
  pool: pg.Pool;
  workflow: Flowable;
  store: EvidenceStore;
  scanner: VirusScanner;
  manifest: unknown;
  apply?: boolean;
}) {
  const manifest = connectorMigrationSchema.parse(raw);
  const manifestHash = connectorHash(manifest);
  unique(
    manifest.definitions.map((item) => item.id),
    "definition id",
  );
  unique(
    manifest.definitions.map((item) => item.name),
    "definition name",
  );
  unique(
    manifest.processes.map((item) => item.businessKey),
    "business key",
  );
  unique(
    manifest.objects.map((item) => item.key),
    "object key",
  );
  const definitions = new Set(manifest.definitions.map((item) => item.id));
  if (manifest.processes.some((item) => !definitions.has(item.definitionId)))
    throw new Error(
      "Every process must name a definition present in the manifest",
    );
  const db = await pool.connect();
  const counts = {
    definitions: 0,
    processes: 0,
    unstarted: 0,
    objects: 0,
    receipts: 0,
  };
  try {
    await db.query("BEGIN");
    await db.query(
      "SELECT pg_advisory_xact_lock(hashtextextended('connector:offline-import',0))",
    );
    const registered = await db.query(
      "SELECT id FROM connector_clients WHERE id=$1 AND enabled FOR UPDATE",
      [manifest.clientId],
    );
    if (!registered.rowCount)
      throw new Error("Provision the exact target client before importing");
    const pending = await db.query(
      "SELECT 1 FROM connector_operations WHERE client_id=$1 AND state='pending' LIMIT 1",
      [manifest.clientId],
    );
    if (pending.rowCount)
      throw new Error(
        "Reconcile existing v2 pending operations before importing legacy resources",
      );

    async function save(resource: Resource) {
      const old = await db.query(
        "SELECT client_id,kind,resource_key,external_id,request_hash,metadata FROM connector_resources WHERE (client_id=$1 AND kind=$2 AND resource_key=$3) OR (kind=$2 AND external_id=$4) FOR UPDATE",
        [manifest.clientId, resource.kind, resource.key, resource.id],
      );
      if (old.rows.length) {
        const previous = old.rows[0];
        if (
          old.rows.length !== 1 ||
          previous.client_id !== manifest.clientId ||
          previous.resource_key !== resource.key ||
          previous.external_id !== resource.id ||
          previous.request_hash !== resource.hash ||
          previous.metadata.importManifestHash !== manifestHash
        )
          throw new Error(
            "Resource already belongs to a different import or client",
          );
        return;
      }
      if (apply)
        await db.query(
          "INSERT INTO connector_resources(client_id,kind,resource_key,request_hash,external_id,metadata) VALUES($1,$2,$3,$4,$5,$6)",
          [
            manifest.clientId,
            resource.kind,
            resource.key,
            resource.hash,
            resource.id,
            JSON.stringify({
              ...resource.metadata,
              importManifestHash: manifestHash,
            }),
          ],
        );
    }

    for (const item of manifest.definitions) {
      validateConnectorBpmn(item.xml);
      const definition = await workflow.request<{
        id: string;
        deploymentId: string;
        key: string;
        version: number;
      }>("repository/process-definitions/" + encodeURIComponent(item.id));
      const deployment = await workflow.request<{ id: string; name: string }>(
        "repository/deployments/" + encodeURIComponent(definition.deploymentId),
      );
      const xml = await workflow.request<string>(
        "repository/process-definitions/" +
          encodeURIComponent(item.id) +
          "/resourcedata",
        {},
        "text",
      );
      if (
        definition.id !== item.id ||
        deployment.id !== definition.deploymentId ||
        deployment.name !== item.name ||
        normalizeXml(xml) !== normalizeXml(item.xml)
      )
        throw new Error(
          "Definition bytes or deployment identity differ from the reviewed manifest",
        );
      await save({
        kind: "definition",
        key: item.name,
        id: item.id,
        hash: connectorHash({ name: item.name, xml: item.xml }),
        metadata: {
          id: item.id,
          name: item.name,
          deploymentId: definition.deploymentId,
          key: definition.key,
          version: definition.version,
        },
      });
      counts.definitions++;
    }
    for (const item of manifest.processes) {
      const history = await workflow.processesByBusinessKey(item.businessKey);
      if (
        history.length > 1 ||
        (item.id && !history.length) ||
        (history[0] &&
          (history[0].processDefinitionId !== item.definitionId ||
            (item.id && history[0].id !== item.id)))
      )
        throw new Error(
          "Legacy process identity differs from the reviewed application reference",
        );
      if (!history[0]) {
        counts.unstarted++;
        continue;
      }
      await save({
        kind: "process",
        key: item.businessKey,
        id: history[0].id,
        hash:
          item.variables === null
            ? connectorHash({ importedProcessId: history[0].id })
            : connectorHash({
                operation: "processes.start",
                definitionId: item.definitionId,
                businessKey: item.businessKey,
                variables: item.variables,
              }),
        metadata: {
          definitionId: item.definitionId,
          engineBusinessKey: item.businessKey,
        },
      });
      counts.processes++;
    }
    for (const item of manifest.objects) {
      const storageKey = manifest.legacyObjectPrefix + "/" + item.key;
      const data = await store.get(storageKey);
      if (checksum(data) !== item.checksum || data.length !== item.size)
        throw new Error(
          "Legacy quarantine content differs from its application hash",
        );
      let scanReceipt: Record<string, unknown> | undefined;
      if (item.clean) {
        const clean = await store.get(storageKey, true);
        if (!clean.equals(data))
          throw new Error("Legacy clean bytes differ from quarantine");
        const scan = await scanner.scan(data);
        if (!scan.clean)
          throw new Error("A legacy clean object failed the current scan");
        scanReceipt = {
          id: randomUUID(),
          clientId: manifest.clientId,
          objectKey: item.key,
          objectVersion: item.checksum,
          checksum: item.checksum,
          size: item.size,
          scanVersion: scan.version,
          scannedAt: new Date().toISOString(),
        };
        counts.receipts++;
      }
      await save({
        kind: "object",
        key: item.key,
        id: storageKey,
        hash: item.checksum,
        metadata: {
          checksum: item.checksum,
          size: item.size,
          version: item.checksum,
          ...(scanReceipt ? { scanReceipt } : {}),
        },
      });
      counts.objects++;
    }
    await db.query(apply ? "COMMIT" : "ROLLBACK");
    return {
      manifestHash,
      applied: apply,
      clientId: manifest.clientId,
      ...counts,
    };
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
  }
}
