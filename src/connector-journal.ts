// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { HttpError } from "./errors.js";
import {
  ConnectorRegistry,
  type ConnectorPrincipal,
} from "./connector-registry.js";
import { connectorHash } from "./connector-workflow.js";

export const CONNECTOR_OPERATION_ID = z.string().regex(/^[a-zA-Z0-9_-]{16,100}$/);
const revision = z
  .string()
  .regex(/^[1-9][0-9]{0,9}$/)
  .transform(Number)
  .refine((n) => n <= 2147483647);
const context = z.object({ commandId: z.uuid(), actorId: z.uuid(), revision });
export type OperationResource = {
  processId?: string;
  taskId?: string;
  definitionId?: string;
  businessKey?: string;
  objectKey?: string;
};

type OperationRow = {
  operation_id: string;
  request_hash: string;
  state: "pending" | "applied" | "rejected";
  resource: OperationResource | null;
  result: unknown;
  error_code: string | null;
  error_status: number | null;
};

export type JournalEntry = {
  reconcileOnly: boolean;
  resource: OperationResource | null;
  bindTask(
    resource: Required<
      Pick<OperationResource, "processId" | "taskId" | "definitionId">
    >,
  ): Promise<void>;
  setResource(resource: OperationResource): Promise<void>;
};

export function requestOperation(header: (name: string) => string | undefined) {
  const id = CONNECTOR_OPERATION_ID.parse(header("X-Core-Operation-Id") ?? randomUUID());
  const fields = {
    commandId: header("X-Core-Command-Id"),
    actorId: header("X-Core-Actor-Id"),
    revision: header("X-Core-Revision"),
  };
  const reported = Object.values(fields).some((value) => value !== undefined)
    ? context.parse(fields)
    : undefined;
  const reconcileOnly = header("X-Core-Reconcile-Only") === "true";
  if (reconcileOnly && (!reported || !header("X-Core-Operation-Id")))
    throw new HttpError(
      400,
      "CONNECTOR_RECONCILE_CONTEXT_REQUIRED",
      "Reconciliation requires an operation identifier and the original command context.",
    );
  return { id, reported, reconcileOnly };
}

export class ConnectorJournal {
  constructor(private readonly registry: ConnectorRegistry) {}

  async run(
    client: ConnectorPrincipal,
    request: ReturnType<typeof requestOperation>,
    action: string,
    payload: unknown,
    execute: (
      registry: ConnectorRegistry,
      entry: JournalEntry,
    ) => Promise<unknown>,
    verifyReplay = false,
  ) {
    if (
      request.reconcileOnly &&
      ![
        "processes.start",
        "tasks.complete",
        "tasks.claim",
        "tasks.assign",
      ].includes(action)
    )
      throw new HttpError(
        400,
        "CONNECTOR_RECONCILE_UNSUPPORTED",
        "This operation does not support workflow reconciliation.",
      );
    const hash = connectorHash({ action, payload, reported: request.reported });
    return this.registry.locked(
      client,
      "operation",
      request.id,
      async (registry) => {
        const db = registry.database;
        await db.query(
          "INSERT INTO connector_operations(client_id,operation_id,action,request_hash,command_id,reported_actor_id,reported_revision) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING",
          [
            client.id,
            request.id,
            action,
            hash,
            request.reported?.commandId,
            request.reported?.actorId,
            request.reported?.revision,
          ],
        );
        const row = (
          await db.query<OperationRow>(
            "SELECT * FROM connector_operations WHERE client_id=$1 AND operation_id=$2",
            [client.id, request.id],
          )
        ).rows[0]!;
        if (row.request_hash !== hash)
          throw new HttpError(
            409,
            "CONNECTOR_OPERATION_CONFLICT",
            "Operation identifier was already used with different input.",
          );
        if (row.state === "rejected")
          throw new HttpError(
            row.error_status!,
            row.error_code!,
            "Operation was rejected.",
          );
        if (row.state === "applied" && !verifyReplay) return row.result;
        const entry: JournalEntry = {
          reconcileOnly: request.reconcileOnly,
          resource: row.resource,
          setResource: async (resource) => {
            await db.query(
              "UPDATE connector_operations SET resource=$3 WHERE client_id=$1 AND operation_id=$2",
              [client.id, request.id, resource],
            );
            entry.resource = resource;
          },
          bindTask: async (resource) => {
            const previous = await db.query(
              "SELECT 1 FROM connector_operations WHERE client_id=$1 AND resource->>'taskId'=$2 AND state='pending' AND operation_id<>$3 LIMIT 1",
              [client.id, resource.taskId, request.id],
            );
            if (previous.rowCount)
              throw new HttpError(
                409,
                "CONNECTOR_TASK_PENDING",
                "Another operation for this task needs reconciliation.",
              );
            await entry.setResource(resource);
            entry.resource = resource;
          },
        };
        try {
          if (request.reconcileOnly && !entry.resource)
            throw new HttpError(
              409,
              "CONNECTOR_EFFECT_NOT_DISPATCHED",
              "This command never reached an external resource.",
            );
          const result = await execute(registry, entry);
          if (row.state === "pending")
            await db.query(
              "UPDATE connector_operations SET state='applied',result=$3,finished_at=now() WHERE client_id=$1 AND operation_id=$2",
              [client.id, request.id, JSON.stringify(result ?? null)],
            );
          return result;
        } catch (error) {
          // A reserved task may already have changed. Keep its intent for readback.
          if (
            row.state === "pending" &&
            !entry.resource &&
            error instanceof HttpError &&
            [400, 403, 404, 409, 422].includes(error.status) &&
            error.code !== "CONNECTOR_TASK_PENDING"
          )
            await db.query(
              "UPDATE connector_operations SET state='rejected',error_code=$3,error_status=$4,finished_at=now() WHERE client_id=$1 AND operation_id=$2",
              [client.id, request.id, error.code, error.status],
            );
          throw error;
        }
      },
    );
  }

  async status(client: ConnectorPrincipal, id: string) {
    const parsed = CONNECTOR_OPERATION_ID.parse(id);
    const row = (
      await this.registry.database.query(
        'SELECT operation_id AS "operationId",action,request_hash AS "requestHash",command_id AS "commandId",reported_actor_id AS "reportedActorId",reported_revision AS "reportedRevision",resource,state,created_at AS "createdAt",finished_at AS "finishedAt",error_code AS "errorCode" FROM connector_operations WHERE client_id=$1 AND operation_id=$2',
        [client.id, parsed],
      )
    ).rows[0];
    if (!row)
      throw new HttpError(
        404,
        "CONNECTOR_OPERATION_NOT_FOUND",
        "Operation not found.",
      );
    return row;
  }
}
