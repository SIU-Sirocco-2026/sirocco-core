// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { HttpError } from "./errors.js";

// General workflow contract: application policy decides which participants may change.
const identifier = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[a-zA-Z0-9_.:-]+$/);
export const taskAssignmentSchema = z
  .object({
    businessKey: identifier,
    processId: identifier,
    definitionId: identifier,
    taskId: identifier,
    taskKey: identifier,
    expectedAssignee: identifier.nullable(),
    assignee: identifier.nullable(),
    bindings: z
      .array(
        z
          .object({
            name: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,79}$/),
            expectedValue: z.string().max(200),
            value: z.string().max(200),
          })
          .strict(),
      )
      .min(1)
      .max(5),
  })
  .strict()
  .superRefine((input, ctx) => {
    if (
      new Set(input.bindings.map((binding) => binding.name)).size !==
      input.bindings.length
    )
      ctx.addIssue({
        code: "custom",
        path: ["bindings"],
        message: "Duplicate variable binding",
      });
  });
export type TaskAssignment = z.infer<typeof taskAssignmentSchema>;

export type EngineTask = {
  id: string;
  assignee: string | null;
  processInstanceId: string;
  name: string;
  taskDefinitionKey: string;
  dueDate?: string;
};
export class WorkflowHttpError extends Error {
  constructor(public readonly status: number) {
    super("Workflow HTTP " + status);
  }
}
export class Flowable {
  get durableConnectorCommands(): boolean {
    return false;
  }
  constructor(
    private readonly base: string,
    private readonly username: string,
    private readonly password: string,
  ) {}
  async request<T>(
    path: string,
    init: RequestInit = {},
    representation: "json" | "text" = "json",
  ): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set(
      "Authorization",
      `Basic ${Buffer.from(`${this.username}:${this.password}`).toString("base64")}`,
    );
    if (init.body && !(init.body instanceof FormData))
      headers.set("Content-Type", "application/json");
    const response = await fetch(`${this.base}/${path}`, {
      ...init,
      headers,
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new WorkflowHttpError(response.status);
    if (response.status === 204) return undefined as T;
    const body = await response.text();
    return (
      representation === "text" ? body : body ? JSON.parse(body) : undefined
    ) as T;
  }
  async ready() {
    await this.request("management/engine");
  }
  async deploy(path: string, name = "sirocco-foundation-v1-0-0") {
    return this.deployXml(() => readFile(path, "utf8"), name);
  }
  async deployXml(xml: string | (() => Promise<string>), name: string) {
    // The deployed name is immutable in phase 1. Later revisions use a new package version.
    // Flowable derives the deployment name from the filename before its first dot.
    const existing = await this.request<{ data: { id: string }[] }>(
      `repository/deployments?name=${name}`,
    );
    let deploymentId = existing.data[0]?.id;
    if (!deploymentId) {
      const data = new FormData();
      data.append(
        name,
        new Blob([typeof xml === "string" ? xml : await xml()], {
          type: "application/xml",
        }),
        `${name}.bpmn20.xml`,
      );
      const deployed = await this.request<{ id: string }>(
        "repository/deployments",
        {
          method: "POST",
          body: data,
        },
      );
      deploymentId = deployed.id;
    }
    const definitions = await this.request<{ data: { id: string }[] }>(
      `repository/process-definitions?deploymentId=${encodeURIComponent(deploymentId)}`,
    );
    const id = definitions.data[0]?.id;
    if (!id) throw new Error("Foundation workflow not deployed");
    return id;
  }
  start(definitionId: string, runId: string, assignee: string) {
    return this.startWithVariables(definitionId, runId, { assignee });
  }
  startWithVariables(
    definitionId: string,
    runId: string,
    variables: Record<string, string | boolean>,
  ) {
    return this.request<{ id: string }>("runtime/process-instances", {
      method: "POST",
      body: JSON.stringify({
        processDefinitionId: definitionId,
        businessKey: runId,
        variables: Object.entries(variables).map(([name, value]) => ({
          name,
          value,
          type: typeof value,
        })),
      }),
    });
  }
  async tasks(processId: string) {
    const result = await this.request<{ data: EngineTask[] }>(
      `runtime/tasks?processInstanceId=${encodeURIComponent(processId)}&size=10`,
    );
    return result.data;
  }
  async finished(processId: string) {
    const result = await this.request<{ data: { id: string }[] }>(
      `history/historic-process-instances?processInstanceId=${encodeURIComponent(processId)}&finished=true`,
    );
    return result.data.some((item) => item.id === processId);
  }
  async processesByBusinessKey(key: string) {
    return (
      await this.request<{
        data: { id: string; processDefinitionId: string }[];
      }>(
        `history/historic-process-instances?businessKey=${encodeURIComponent(key)}&size=10`,
      )
    ).data;
  }
  async taskEnded(id: string, processId: string) {
    const history = await this.request<{
      data: {
        id: string;
        processInstanceId: string;
        endTime: string | null;
        deleteReason: string | null;
      }[];
    }>(
      `history/historic-task-instances?taskId=${encodeURIComponent(id)}&processInstanceId=${encodeURIComponent(processId)}&finished=true`,
    );
    return history.data.some(
      (t) =>
        t.id === id &&
        t.processInstanceId === processId &&
        t.endTime &&
        !t.deleteReason,
    );
  }
  complete(taskId: string, variables: Record<string, string | boolean> = {}) {
    return this.request(`runtime/tasks/${encodeURIComponent(taskId)}`, {
      method: "POST",
      body: JSON.stringify({
        action: "complete",
        variables: Object.entries(variables).map(([name, value]) => ({
          name,
          value,
          type: typeof value,
        })),
      }),
    });
  }
  claim(taskId: string, assignee: string) {
    return this.request(`runtime/tasks/${encodeURIComponent(taskId)}`, {
      method: "POST",
      body: JSON.stringify({ action: "claim", assignee }),
    });
  }
  async changeTaskAssignment(
    raw: TaskAssignment,
    options?: { requireExistingEffect?: boolean },
  ): Promise<EngineTask> {
    const input = taskAssignmentSchema.parse(raw);
    const conflict = (message: string): never => {
      throw new HttpError(409, "WORKFLOW_ASSIGNMENT_CONFLICT", message);
    };
    const history = await this.processesByBusinessKey(input.businessKey);
    if (
      history.length !== 1 ||
      history[0]!.id !== input.processId ||
      history[0]!.processDefinitionId !== input.definitionId
    )
      conflict("Process identity differs from assignment command.");
    const tasks = await this.tasks(input.processId);
    const task = tasks[0];
    if (
      tasks.length !== 1 ||
      !task ||
      task.id !== input.taskId ||
      task.taskDefinitionKey !== input.taskKey ||
      task.processInstanceId !== input.processId
    )
      conflict("Active task differs from assignment command.");
    if (
      (task!.assignee || null) !== input.expectedAssignee &&
      (task!.assignee || null) !== input.assignee
    )
      conflict("Task assignee changed outside the expected command.");
    const values = await Promise.all(
      input.bindings.map(async (binding) => {
        const path =
          "runtime/process-instances/" +
          encodeURIComponent(input.processId) +
          "/variables/" +
          encodeURIComponent(binding.name);
        const current = await this.request<{
          name: string;
          type: string;
          value: unknown;
        }>(path);
        if (
          current.name !== binding.name ||
          current.type !== "string" ||
          (current.value !== binding.expectedValue &&
            current.value !== binding.value)
        )
          conflict(
            "Process variable differs from expected assignment binding.",
          );
        return { binding, path, current: current.value };
      }),
    );
    if (options?.requireExistingEffect) {
      const assignmentChanged =
        (task!.assignee || null) === input.assignee &&
        input.assignee !== input.expectedAssignee;
      const bindingChanged = values.some(
        ({ binding, current }) =>
          current === binding.value && binding.value !== binding.expectedValue,
      );
      const needsWrite =
        (task!.assignee || null) !== input.assignee ||
        values.some(({ binding, current }) => current !== binding.value);
      if (needsWrite && !assignmentChanged && !bindingChanged)
        throw new HttpError(
          409,
          "CONNECTOR_EFFECT_UNCONFIRMED",
          "No recorded assignment write can be confirmed.",
        );
    }
    // Validate every source value before writing. Partial network outcomes are replayable:
    // expected or target values are accepted, and no task completion is sent.
    for (const { binding, path, current } of values)
      if (current !== binding.value)
        await this.request(path, {
          method: "PUT",
          body: JSON.stringify({
            name: binding.name,
            type: "string",
            value: binding.value,
          }),
        });
    if ((task!.assignee || null) !== input.assignee)
      await this.request("runtime/tasks/" + encodeURIComponent(input.taskId), {
        method: "PUT",
        body: JSON.stringify({ assignee: input.assignee }),
      });
    const after = await this.tasks(input.processId);
    if (
      after.length !== 1 ||
      after[0]!.id !== input.taskId ||
      after[0]!.taskDefinitionKey !== input.taskKey ||
      (after[0]!.assignee || null) !== input.assignee
    )
      conflict("Assignment target could not be verified.");
    for (const binding of input.bindings) {
      const current = await this.request<{
        name: string;
        type: string;
        value: unknown;
      }>(
        "runtime/process-instances/" +
          encodeURIComponent(input.processId) +
          "/variables/" +
          encodeURIComponent(binding.name),
      );
      if (
        current.name !== binding.name ||
        current.type !== "string" ||
        current.value !== binding.value
      )
        conflict("Assignment variable target could not be verified.");
    }
    return after[0]!;
  }
}
