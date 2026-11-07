// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { createHash } from "node:crypto";
import { z } from "zod";
import { HttpError } from "./errors.js";
import {
  type ConnectorPrincipal,
  ConnectorRegistry,
} from "./connector-registry.js";
import {
  type Flowable,
  type EngineTask,
  WorkflowHttpError,
  taskAssignmentSchema,
} from "./workflow.js";
import type { JournalEntry } from "./connector-journal.js";
import { validateConnectorBpmn } from "./connector-bpmn.js";
export const connectorIdentifier = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[a-zA-Z0-9_.:-]+$/);
const businessKey = connectorIdentifier.max(100);
const variableName = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,79}$/)
  .refine(
    (v) =>
      ![
        "execution",
        "task",
        "processEngineConfiguration",
        "authenticatedUserId",
      ].includes(v),
  );
export const connectorVariables = z
  .record(
    variableName,
    z.union([
      z.boolean(),
      z
        .string()
        .max(2000)
        .refine((v) => !v.includes("$" + "{") && !v.includes("#{")),
    ]),
  )
  .refine((v) => Object.keys(v).length <= 100);
const paging = {
  offset: z.number().int().min(0).max(1000000).default(0),
  limit: z.number().int().min(1).max(100).default(100),
};
export const connectorOperation = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("engine.ready") }).strict(),
  z.object({ operation: z.literal("definitions.list"), ...paging }).strict(),
  z
    .object({
      operation: z.literal("definitions.get"),
      definitionId: connectorIdentifier,
    })
    .strict(),
  z.object({ operation: z.literal("deployments.list"), ...paging }).strict(),
  z
    .object({
      operation: z.literal("deployments.get"),
      deploymentId: connectorIdentifier,
    })
    .strict(),
  z
    .object({
      operation: z.literal("processes.start"),
      definitionId: connectorIdentifier,
      businessKey,
      variables: connectorVariables,
    })
    .strict(),
  z.object({ operation: z.literal("processes.find"), businessKey }).strict(),
  z
    .object({
      operation: z.literal("processes.finished"),
      processId: connectorIdentifier,
    })
    .strict(),
  z
    .object({
      operation: z.literal("tasks.list"),
      processId: connectorIdentifier,
    })
    .strict(),
  z
    .object({
      operation: z.literal("tasks.ended"),
      processId: connectorIdentifier,
      taskId: connectorIdentifier,
    })
    .strict(),
  z
    .object({
      operation: z.literal("tasks.identitylinks"),
      taskId: connectorIdentifier,
    })
    .strict(),
  z
    .object({
      operation: z.literal("tasks.complete"),
      taskId: connectorIdentifier,
      variables: connectorVariables.default({}),
    })
    .strict(),
  z
    .object({
      operation: z.literal("tasks.claim"),
      taskId: connectorIdentifier,
      assignee: connectorIdentifier,
    })
    .strict(),
  z
    .object({
      operation: z.literal("tasks.assign"),
      input: taskAssignmentSchema.refine((i) => i.businessKey.length <= 100),
    })
    .strict(),
]);
export function connectorWorkflowScope(operation: string) {
  return operation === "processes.start"
    ? "workflow.start"
    : operation === "tasks.complete"
      ? "workflow.complete"
      : ["tasks.claim", "tasks.assign"].includes(operation)
        ? "workflow.assign"
        : "workflow.read";
}
export function connectorHash(value: unknown): string {
  const normalize = (v: any): any =>
    Array.isArray(v)
      ? v.map(normalize)
      : v && typeof v === "object"
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, normalize(v[k])]),
          )
        : v;
  return createHash("sha256")
    .update(JSON.stringify(normalize(value)))
    .digest("hex");
}
const engineKey = (client: ConnectorPrincipal, key: string) =>
  "app:" + client.id + ":" + key;
function missing(): never {
  throw new HttpError(
    404,
    "CONNECTOR_RESOURCE_NOT_FOUND",
    "Connector resource not found.",
  );
}
export const taskView = (t: EngineTask) => ({
  id: t.id,
  assignee: t.assignee || null,
  processInstanceId: t.processInstanceId,
  name: t.name,
  taskDefinitionKey: t.taskDefinitionKey,
  ...(t.dueDate ? { dueDate: t.dueDate } : {}),
});
export class ConnectorWorkflow {
  constructor(
    private readonly registry: ConnectorRegistry,
    private readonly workflow: Flowable,
  ) {}
  async deploy(client: ConnectorPrincipal, raw: unknown) {
    this.registry.requireScope(client, "workflow.deploy");
    const input = z
      .object({
        name: z.string().regex(/^[a-zA-Z0-9_-]{1,120}$/),
        xml: z.string().min(1).max(200000),
      })
      .strict()
      .parse(raw);
    validateConnectorBpmn(input.xml);
    return this.registry.locked(
      client,
      "definition",
      input.name,
      async (registry) => {
        const row = await registry.reserve(
          client,
          "definition",
          input.name,
          connectorHash(input),
        );
        if (row.external_id) return { id: row.external_id };
        const id = await this.workflow.deployXml(
          input.xml,
          "app_" + client.id + "_" + input.name,
        );
        const definition = await this.workflow.request<{
          id: string;
          deploymentId: string;
          key: string;
          version: number;
          name: string;
        }>("repository/process-definitions/" + encodeURIComponent(id));
        await registry.bind(client, "definition", input.name, id, {
          id,
          name: input.name,
          deploymentId: definition.deploymentId,
          key: definition.key,
          version: definition.version,
        });
        return { id };
      },
    );
  }
  private async ownedTask(
    client: ConnectorPrincipal,
    taskId: string,
    registry = this.registry,
  ) {
    let task: EngineTask;
    try {
      task = await this.workflow.request<EngineTask>(
        "runtime/tasks/" + encodeURIComponent(taskId),
      );
    } catch (error) {
      if (error instanceof WorkflowHttpError && error.status === 404) missing();
      throw error;
    }
    if (!task || task.id !== taskId || !task.processInstanceId) missing();
    await registry.owned(client, "process", task.processInstanceId);
    return task;
  }
  async execute(
    client: ConnectorPrincipal,
    raw: unknown,
    journal?: JournalEntry,
  ): Promise<unknown> {
    const input = connectorOperation.parse(raw);
    this.registry.requireScope(client, connectorWorkflowScope(input.operation));
    switch (input.operation) {
      case "engine.ready":
        await this.workflow.ready();
        return { status: "ready" };
      case "definitions.list":
      case "deployments.list": {
        const rows = await this.registry.list(
          client,
          "definition",
          input.offset,
          input.limit,
        );
        return {
          data: rows.items.map((r) =>
            input.operation === "definitions.list"
              ? r.metadata
              : { id: r.metadata.deploymentId, name: r.resource_key },
          ),
          total: rows.total,
          start: input.offset,
          size: rows.items.length,
        };
      }
      case "definitions.get": {
        const resource = await this.registry.owned(
          client,
          "definition",
          input.definitionId,
        );
        const definition = await this.workflow.request<{
          id: string;
          deploymentId: string;
          key: string;
          version: number;
        }>(
          "repository/process-definitions/" +
            encodeURIComponent(input.definitionId),
        );
        if (
          definition.id !== input.definitionId ||
          definition.deploymentId !== resource.metadata.deploymentId ||
          definition.key !== resource.metadata.key ||
          definition.version !== resource.metadata.version
        )
          throw new HttpError(
            409,
            "CONNECTOR_DEFINITION_CONFLICT",
            "Engine definition differs from the registered resource.",
          );
        return resource.metadata;
      }
      case "deployments.get": {
        const row = await this.registry.deployment(client, input.deploymentId);
        if (!row) missing();
        return { id: row.metadata.deploymentId, name: row.resource_key };
      }
      case "processes.start": {
        await this.registry.owned(client, "definition", input.definitionId);
        return this.registry.locked(
          client,
          "process",
          input.businessKey,
          async (registry) => {
            const row = await registry.reserve(
              client,
              "process",
              input.businessKey,
              connectorHash(input),
              { definitionId: input.definitionId },
            );
            if (row.external_id) return { id: row.external_id };
            const prior = await this.workflow.processesByBusinessKey(
              engineKey(client, input.businessKey),
            );
            if (
              prior.length > 1 ||
              (prior[0] && prior[0].processDefinitionId !== input.definitionId)
            )
              throw new HttpError(
                409,
                "CONNECTOR_PROCESS_CONFLICT",
                "Process identity differs from the recorded intent.",
              );
            if (!prior[0] && journal?.reconcileOnly)
              throw new HttpError(
                409,
                "CONNECTOR_EFFECT_UNCONFIRMED",
                "The recorded start has no confirmed engine effect.",
              );
            if (!prior[0])
              await journal?.setResource({
                definitionId: input.definitionId,
                businessKey: input.businessKey,
              });
            const process =
              prior[0] ??
              (await this.workflow.startWithVariables(
                input.definitionId,
                engineKey(client, input.businessKey),
                input.variables,
              ));
            await registry.bind(
              client,
              "process",
              input.businessKey,
              process.id,
              { definitionId: input.definitionId },
            );
            return { id: process.id };
          },
        );
      }
      case "processes.find": {
        return this.registry.locked(
          client,
          "process",
          input.businessKey,
          async (registry) => {
            const row = await registry.find(
              client,
              "process",
              input.businessKey,
            );
            if (!row) return { data: [] };
            const history = await this.workflow.processesByBusinessKey(
              typeof row.metadata.engineBusinessKey === "string"
                ? row.metadata.engineBusinessKey
                : engineKey(client, input.businessKey),
            );
            if (
              history.length > 1 ||
              history.some(
                (p) =>
                  p.processDefinitionId !== row.metadata.definitionId ||
                  (row.external_id && p.id !== row.external_id),
              )
            )
              throw new HttpError(
                409,
                "CONNECTOR_PROCESS_CONFLICT",
                "Process identity differs from the recorded intent.",
              );
            const process = history[0];
            // A caller may recover a lost start using a read before it ever retries start.
            // Bind the verified existing effect so subsequent task queries are authorized.
            if (process && !row.external_id)
              await registry.bind(
                client,
                "process",
                input.businessKey,
                process.id,
                row.metadata,
              );
            return {
              data: history.map((p) => ({
                id: p.id,
                processDefinitionId: p.processDefinitionId,
              })),
            };
          },
        );
      }
      case "processes.finished": {
        await this.registry.owned(client, "process", input.processId);
        return {
          data: (await this.workflow.finished(input.processId))
            ? [{ id: input.processId }]
            : [],
        };
      }
      case "tasks.list": {
        await this.registry.owned(client, "process", input.processId);
        const tasks = await this.workflow.tasks(input.processId);
        if (tasks.some((t) => t.processInstanceId !== input.processId))
          throw new HttpError(
            502,
            "CONNECTOR_ENGINE_RESPONSE",
            "Engine task identity differs.",
          );
        return { data: tasks.map(taskView) };
      }
      case "tasks.ended": {
        await this.registry.owned(client, "process", input.processId);
        const history = await this.workflow.request<{
          data: {
            id: string;
            processInstanceId: string;
            endTime: string | null;
            deleteReason: string | null;
          }[];
        }>(
          "history/historic-task-instances?taskId=" +
            encodeURIComponent(input.taskId) +
            "&processInstanceId=" +
            encodeURIComponent(input.processId) +
            "&finished=true",
        );
        return {
          data: history.data
            .filter(
              (t) =>
                t.id === input.taskId &&
                t.processInstanceId === input.processId,
            )
            .map((t) => ({
              id: t.id,
              processInstanceId: t.processInstanceId,
              endTime: t.endTime,
              deleteReason: t.deleteReason,
            })),
        };
      }
      case "tasks.identitylinks": {
        await this.ownedTask(client, input.taskId);
        const links = await this.workflow.request<
          { type: string; group?: string; user?: string }[]
        >(
          "runtime/tasks/" +
            encodeURIComponent(input.taskId) +
            "/identitylinks",
        );
        return links.map((l) => ({
          type: l.type,
          group: l.group ?? null,
          user: l.user ?? null,
        }));
      }
      case "tasks.complete":
      case "tasks.claim": {
        const processId =
          journal?.resource?.processId ??
          (await this.ownedTask(client, input.taskId)).processInstanceId;
        return this.registry.locked(
          client,
          "process-effect",
          processId,
          async (registry) => {
            const process = await registry.owned(client, "process", processId);
            if (
              input.operation === "tasks.complete" &&
              journal?.resource &&
              (await this.workflow.taskEnded(input.taskId, processId))
            )
              return null;
            const task = await this.ownedTask(client, input.taskId, registry);
            if (journal?.reconcileOnly) {
              if (
                input.operation === "tasks.claim" &&
                task.assignee === input.assignee
              )
                return null;
              throw new HttpError(
                409,
                "CONNECTOR_EFFECT_UNCONFIRMED",
                "The recorded task operation has no confirmed engine effect.",
              );
            }
            if (task.processInstanceId !== processId) missing();
            if (
              input.operation === "tasks.claim" &&
              task.assignee &&
              task.assignee !== input.assignee
            )
              throw new HttpError(
                409,
                "CONNECTOR_ENGINE_CONFLICT",
                "The task is already assigned to someone else.",
              );
            await journal?.bindTask({
              processId,
              taskId: input.taskId,
              definitionId: process.metadata.definitionId,
            });
            if (input.operation === "tasks.complete")
              await this.workflow.complete(input.taskId, input.variables);
            else if (task.assignee !== input.assignee)
              await this.workflow.claim(input.taskId, input.assignee);
            return null;
          },
        );
      }
      case "tasks.assign": {
        await this.registry.owned(client, "process", input.input.processId);
        await this.registry.owned(
          client,
          "definition",
          input.input.definitionId,
        );
        const resource = await this.registry.find(
          client,
          "process",
          input.input.businessKey,
        );
        if (
          !resource ||
          resource.external_id !== input.input.processId ||
          resource.metadata.definitionId !== input.input.definitionId
        )
          missing();
        return this.registry.locked(
          client,
          "process-effect",
          input.input.processId,
          async (registry) => {
            const task = await this.ownedTask(
              client,
              input.input.taskId,
              registry,
            );
            if (task.processInstanceId !== input.input.processId) missing();
            await journal?.bindTask({
              processId: input.input.processId,
              taskId: input.input.taskId,
              definitionId: input.input.definitionId,
            });
            return taskView(
              await this.workflow.changeTaskAssignment(
                {
                  ...input.input,
                  businessKey:
                    typeof resource.metadata.engineBusinessKey === "string"
                      ? resource.metadata.engineBusinessKey
                      : engineKey(client, input.input.businessKey),
                },
                { requireExistingEffect: journal?.reconcileOnly },
              ),
            );
          },
        );
      }
    }
  }
}
