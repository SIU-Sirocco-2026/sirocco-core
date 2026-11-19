// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { randomUUID } from "node:crypto";
import { Router, raw } from "express";
import { z } from "zod";
import { WorkflowHttpError, type Flowable } from "./workflow.js";
import { type EvidenceStore, checksum, MAX_FILE_SIZE } from "./storage.js";
import type { VirusScanner } from "./scanner.js";
import { HttpError } from "./errors.js";
import {
  type ConnectorPrincipal,
  ConnectorRegistry,
} from "./connector-registry.js";
import {
  ConnectorWorkflow,
  connectorOperation,
  connectorWorkflowScope,
} from "./connector-workflow.js";
import { ConnectorJournal, requestOperation } from "./connector-journal.js";
import { connectorMutation } from "./connector-command.js";
import { connectorRecordsRouter } from "./connector-records.js";
import {
  CONNECTOR_SERVICES,
  connectorServicesForScopes,
  scopedConnectorContract,
} from "./connector-contract.js";

const objectKey = z
  .string()
  .min(1)
  .max(500)
  .regex(/^[a-zA-Z0-9_./-]+$/)
  .refine((k) => !k.split("/").some((p) => !p || p === "." || p === ".."));
export function scopedCoreConnectorRouter(
  workflow: Flowable,
  store: EvidenceStore,
  scanner: VirusScanner,
  registry: ConnectorRegistry,
): Router {
  const router = Router(),
    engine = new ConnectorWorkflow(registry, workflow),
    journal = new ConnectorJournal(registry);
  const checkStorage = store.checkReady?.bind(store);
  router.use(async (req, res, next) => {
    const auth = req.header("Authorization") ?? "";
    if (!auth.startsWith("Bearer "))
      throw new HttpError(
        401,
        "INVALID_CONNECTOR",
        "Connector credential required.",
      );
    res.locals.connector = await registry.authenticate(auth.slice(7));
    if (req.header("X-Core-Contract-Version") !== "2.0")
      throw new HttpError(
        406,
        "CONNECTOR_CONTRACT_UNSUPPORTED",
        "This connector requires contract version 2.0.",
      );
    res.set({ "Cache-Control": "no-store", "X-Core-Contract-Version": "2.0" });
    next();
  });
  const principal = (res: {
    locals: Record<string, any>;
  }): ConnectorPrincipal => res.locals.connector;
  router.get("/contract", (_req, res) =>
    res.json({
      ...scopedConnectorContract(principal(res).scopes),
      clientId: principal(res).id,
      ...(checkStorage ? { serviceReadiness: true } : {}),
    }),
  );
  router.get("/ready", async (_req, res) => {
    await Promise.all([workflow.ready(), store.ready(), scanner.version()]);
    res.json({ status: "ready" });
  });
  {
    const probes = {
      workflow: () => workflow.ready(),
      storage: checkStorage,
      scanner: () => scanner.version(),
      records: () => registry.database.query("SELECT 1 FROM connector_record_versions LIMIT 0"),
    };
    router.get("/ready/:service", async (req, res) => {
      const service = CONNECTOR_SERVICES.find(name => name === req.params.service);
      if (!service)
        throw new HttpError(404, "CONNECTOR_SERVICE_UNKNOWN", "Dịch vụ không có trong hợp đồng.");
      if (!connectorServicesForScopes(principal(res).scopes).includes(service))
        throw new HttpError(403, "CONNECTOR_SCOPE_DENIED", "Dịch vụ nằm ngoài quyền được cấp.");
      try {
        const probe = probes[service];
        if (!probe) throw new Error("Thiếu phép kiểm dịch vụ.");
        await probe();
      } catch {
        throw new HttpError(503, "CONNECTOR_SERVICE_UNAVAILABLE", "Dịch vụ Core chưa sẵn sàng.");
      }
      res.json({ status: "ready", service });
    });
  }
  router.use("/records", connectorRecordsRouter(registry));
  router.post("/deployments", async (req, res) => {
    const client = principal(res);
    registry.requireScope(client, "workflow.deploy");
    const operation = requestOperation((name) => req.header(name));
    const result = await journal.run(
      client,
      operation,
      "workflow.deploy",
      req.body,
      async (db, entry) => {
        const result = await new ConnectorWorkflow(db, workflow).deploy(
          client,
          req.body,
        );
        await entry.setResource({ definitionId: result.id });
        return result;
      },
    );
    res.set("X-Core-Operation-Id", operation.id).json(result);
  });
  router.post("/workflow", async (req, res) => {
    const client = principal(res),
      input = connectorOperation.parse(req.body);
    const action = connectorMutation("/workflow", input);
    if (!action) return res.json({ data: await engine.execute(client, input) });
    registry.requireScope(client, connectorWorkflowScope(action));
    const operation = requestOperation((name) => req.header(name));
    const data = await journal.run(
      client,
      operation,
      action,
      input,
      async (db, entry) => {
        const result = await new ConnectorWorkflow(db, workflow).execute(
          client,
          input,
          entry,
        );
        if (input.operation === "processes.start")
          await entry.setResource({
            businessKey: input.businessKey,
            definitionId: input.definitionId,
            processId: (result as { id: string }).id,
          });
        return result;
      },
    );
    res.set("X-Core-Operation-Id", operation.id).json({ data });
  });
  router.get("/operations/:operationId", async (req, res) => {
    res.json(await journal.status(principal(res), req.params.operationId));
  });
  // There is no raw engine path proxy and no legacy /workflow/assignment in this mode.
  const binary = raw({
    type: "application/octet-stream",
    limit: MAX_FILE_SIZE,
  });
  function bytes(value: unknown): Buffer {
    if (!Buffer.isBuffer(value) || !value.length)
      throw new HttpError(400, "INVALID_FILE", "Binary content required.");
    return value;
  }
  function missing(): never {
    throw new HttpError(
      404,
      "CONNECTOR_RESOURCE_NOT_FOUND",
      "Connector resource not found.",
    );
  }
  router.post("/objects", binary, async (req, res) => {
    const client = principal(res);
    registry.requireScope(client, "objects.write");
    const key = objectKey.parse(req.header("X-Core-Object")),
      data = bytes(req.body),
      hash = checksum(data);
    const operation = requestOperation((name) => req.header(name));
    const result = await journal.run(
      client,
      operation,
      "objects.put",
      { key, hash },
      (journalDb, entry) =>
        journalDb.locked(client, "object", key, async (db) => {
          await entry.setResource({ objectKey: key });
          const row = await db.reserve(client, "object", key, hash);
          const storageKey = "connector/apps/" + client.id + "/" + key;
          if (!row.external_id) {
            await store.put(storageKey, data);
            await db.bind(client, "object", key, storageKey, {
              checksum: hash,
              size: data.length,
              version: hash,
            });
          }
          return { checksum: hash, size: data.length, version: hash };
        }),
    );
    res.set("X-Core-Operation-Id", operation.id).json(result);
  });
  router.get("/objects", async (req, res) => {
    const client = principal(res);
    registry.requireScope(client, "objects.read");
    const key = objectKey.parse(req.header("X-Core-Object"));
    const row = await registry.find(client, "object", key);
    if (!row?.external_id) missing();
    const clean = req.header("X-Core-Clean") === "true";
    if (clean && !row.metadata.scanReceipt)
      throw new HttpError(
        409,
        "FILE_NOT_CLEAN",
        "No verified clean receipt exists.",
      );
    const data = await store.get(row.external_id, clean);
    if (
      checksum(data) !== row.request_hash ||
      data.length !== row.metadata.size
    )
      throw new HttpError(
        409,
        "FILE_INTEGRITY",
        "Stored content differs from the registered object.",
      );
    res.type("application/octet-stream").send(data);
  });
  router.post("/objects/promote", binary, async (req, res) => {
    const client = principal(res);
    registry.requireScope(client, "objects.promote");
    const key = objectKey.parse(req.header("X-Core-Object")),
      candidate = bytes(req.body);
    const operation = requestOperation((name) => req.header(name));
    const receipt = await journal.run(
      client,
      operation,
      "objects.promote",
      { key, hash: checksum(candidate) },
      (journalDb) =>
        journalDb.locked(client, "object", key, async (db) => {
          const row = await db.find(client, "object", key);
          if (!row?.external_id) missing();
          if (checksum(candidate) !== row.request_hash)
            throw new HttpError(
              409,
              "FILE_INTEGRITY",
              "Promotion content differs from the registered object.",
            );
          if (row.metadata.scanReceipt) {
            const verified = await store.get(row.external_id, true);
            if (
              checksum(verified) !== row.request_hash ||
              verified.length !== row.metadata.size
            )
              throw new HttpError(
                409,
                "FILE_INTEGRITY",
                "Clean object differs from the recorded receipt.",
              );
            return row.metadata.scanReceipt;
          }
          const data = await store.get(row.external_id);
          if (
            checksum(data) !== row.request_hash ||
            data.length !== row.metadata.size
          )
            throw new HttpError(
              409,
              "FILE_INTEGRITY",
              "Quarantined content differs from the registered object.",
            );
          const scan = await scanner.scan(data);
          const scannedAt = new Date().toISOString();
          if (!scan.clean)
            throw new HttpError(
              409,
              "FILE_NOT_CLEAN",
              "Scanner rejected this content.",
            );
          await store.promote(row.external_id, data);
          const clean = await store.get(row.external_id, true);
          if (
            checksum(clean) !== row.request_hash ||
            clean.length !== data.length
          )
            throw new HttpError(
              409,
              "FILE_INTEGRITY",
              "Clean object could not be verified.",
            );
          const scanReceipt = {
            id: randomUUID(),
            clientId: client.id,
            objectKey: key,
            objectVersion: row.request_hash,
            checksum: row.request_hash,
            size: data.length,
            scanVersion: scan.version,
            scannedAt,
          };
          await db.bind(client, "object", key, row.external_id, {
            ...row.metadata,
            scanReceipt,
          });
          return scanReceipt;
        }),
      true,
    );
    res.set("X-Core-Operation-Id", operation.id).json(receipt);
  });
  router.get("/objects/receipt", async (req, res) => {
    const client = principal(res);
    registry.requireScope(client, "objects.read");
    const row = await registry.find(
      client,
      "object",
      objectKey.parse(req.header("X-Core-Object")),
    );
    if (!row?.external_id) missing();
    if (!row.metadata.scanReceipt)
      throw new HttpError(
        409,
        "FILE_NOT_CLEAN",
        "No verified clean receipt exists.",
      );
    res.json(row.metadata.scanReceipt);
  });
  router.post("/scan", binary, async (req, res) => {
    registry.requireScope(principal(res), "scanner.scan");
    res.json(await scanner.scan(bytes(req.body)));
  });
  router.get("/scan/version", async (_req, res) => {
    registry.requireScope(principal(res), "scanner.scan");
    res.json({ version: await scanner.version() });
  });
  router.use((_req, _res) => {
    throw new HttpError(
      404,
      "UNSUPPORTED_OPERATION",
      "Operation is outside the scoped connector contract.",
    );
  });
  router.use(((error, _req, _res, next) => {
    if (!(error instanceof WorkflowHttpError)) return next(error);
    if (error.status === 404)
      return next(
        new HttpError(
          404,
          "CONNECTOR_RESOURCE_NOT_FOUND",
          "Connector resource not found.",
        ),
      );
    if (error.status === 409)
      return next(
        new HttpError(
          409,
          "CONNECTOR_ENGINE_CONFLICT",
          "Engine state conflicts with the requested operation.",
        ),
      );
    if ([400, 422].includes(error.status))
      return next(
        new HttpError(
          422,
          "CONNECTOR_ENGINE_INPUT",
          "Engine rejected the operation input.",
        ),
      );
    return next(
      new HttpError(
        503,
        "CONNECTOR_ENGINE_UNAVAILABLE",
        "Workflow service is unavailable.",
      ),
    );
  }) as import("express").ErrorRequestHandler);
  return router;
}
