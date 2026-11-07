// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { readFile } from "node:fs/promises";
import { CoreConnectorClient, CoreConnectorError } from "./connector-client.js";
import { Flowable, type TaskAssignment, type EngineTask } from "./workflow.js";
/** Compatibility driver for the typed v2 operations and the frozen v1 connector. */
export class RemoteFlowable extends Flowable {
  constructor(private readonly core: CoreConnectorClient) {
    super("", "", "");
  }
  override get durableConnectorCommands(): boolean {
    return this.core.contractVersion === "2.0";
  }
  override async ready() {
    await this.request("management/engine");
  }
  override async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    if (init.body instanceof FormData)
      throw new CoreConnectorError(
        "CONNECTOR_CONFIGURATION",
        "Use deployXml for workflow deployment",
      );
    const method = init.method ?? "GET",
      body = init.body ? JSON.parse(String(init.body)) : undefined;
    if (this.core.contractVersion === "1.0") {
      const result = await this.core.request("/workflow", {
        path,
        method,
        ...(body === undefined ? {} : { body }),
      });
      return (result.data === null ? undefined : result.data) as T;
    }
    const operation = this.typedOperation(path, method, body);
    const result = await this.core.request("/workflow", operation);
    return (result.data === null ? undefined : result.data) as T;
  }
  private typedOperation(
    path: string,
    method: string,
    body: any,
  ): Record<string, unknown> {
    const reject = (): never => {
      throw new CoreConnectorError(
        "CONNECTOR_UNSUPPORTED_OPERATION",
        "Workflow operation is outside the typed connector driver",
      );
    };
    const url = new URL(path, "http://workflow.invalid/");
    if (
      url.origin !== "http://workflow.invalid" ||
      path.startsWith("/") ||
      path.includes("..") ||
      /%2f|%5c/i.test(path) ||
      url.hash
    )
      reject();
    const target = url.pathname.slice(1),
      query = url.searchParams;
    const parameters = (required: string[], optional: string[] = []) => {
      for (const key of query.keys())
        if (
          ![...required, ...optional].includes(key) ||
          query.getAll(key).length !== 1
        )
          reject();
      for (const key of required) if (!query.get(key)) reject();
    };
    const fields = (required: string[], optional: string[] = []) => {
      if (
        !body ||
        typeof body !== "object" ||
        Array.isArray(body) ||
        Object.keys(body).some(
          (k) => ![...required, ...optional].includes(k),
        ) ||
        required.some((k) => !(k in body))
      )
        reject();
    };
    const variables = (items: unknown) => {
      if (!Array.isArray(items)) return reject();
      if (items.length > 100) return reject();
      const entries: [string, string | boolean][] = [];
      for (const item of items) {
        if (
          !item ||
          typeof item !== "object" ||
          Object.keys(item).some(
            (k) => !["name", "type", "value"].includes(k),
          ) ||
          typeof item.name !== "string" ||
          !["string", "boolean"].includes(item.type) ||
          typeof item.value !== item.type ||
          entries.some(([name]) => name === item.name)
        )
          reject();
        entries.push([item.name, item.value]);
      }
      return Object.fromEntries(entries);
    };
    if (method === "GET" && body === undefined) {
      if (target === "management/engine") {
        parameters([]);
        return { operation: "engine.ready" };
      }
      if (target === "repository/process-definitions") {
        parameters([], ["start", "size"]);
        return {
          operation: "definitions.list",
          offset: Number(query.get("start") ?? 0),
          limit: Number(query.get("size") ?? 100),
        };
      }
      const definition = /^repository\/process-definitions\/([^/]+)$/.exec(
        target,
      );
      if (definition) {
        parameters([]);
        return {
          operation: "definitions.get",
          definitionId: decodeURIComponent(definition[1]!),
        };
      }
      if (target === "repository/deployments") {
        parameters([], ["start", "size"]);
        return {
          operation: "deployments.list",
          offset: Number(query.get("start") ?? 0),
          limit: Number(query.get("size") ?? 100),
        };
      }
      const deployment = /^repository\/deployments\/([^/]+)$/.exec(target);
      if (deployment) {
        parameters([]);
        return {
          operation: "deployments.get",
          deploymentId: decodeURIComponent(deployment[1]!),
        };
      }
      if (target === "runtime/tasks") {
        parameters(["processInstanceId"], ["size"]);
        return {
          operation: "tasks.list",
          processId: query.get("processInstanceId"),
        };
      }
      const links = /^runtime\/tasks\/([^/]+)\/identitylinks$/.exec(target);
      if (links) {
        parameters([]);
        return {
          operation: "tasks.identitylinks",
          taskId: decodeURIComponent(links[1]!),
        };
      }
      if (target === "history/historic-process-instances") {
        if (query.has("businessKey")) {
          parameters(["businessKey"], ["size"]);
          return {
            operation: "processes.find",
            businessKey: query.get("businessKey"),
          };
        }
        parameters(["processInstanceId", "finished"]);
        if (query.get("finished") !== "true") reject();
        return {
          operation: "processes.finished",
          processId: query.get("processInstanceId"),
        };
      }
      if (target === "history/historic-task-instances") {
        parameters(["taskId", "processInstanceId", "finished"]);
        if (query.get("finished") !== "true") reject();
        return {
          operation: "tasks.ended",
          taskId: query.get("taskId"),
          processId: query.get("processInstanceId"),
        };
      }
    }
    if (method === "POST") {
      parameters([]);
      if (target === "runtime/process-instances") {
        fields(["processDefinitionId", "businessKey", "variables"]);
        return {
          operation: "processes.start",
          definitionId: body.processDefinitionId,
          businessKey: body.businessKey,
          variables: variables(body.variables),
        };
      }
      const task = /^runtime\/tasks\/([^/]+)$/.exec(target);
      if (task) {
        const taskId = decodeURIComponent(task[1]!);
        if (body?.action === "complete") {
          fields(["action"], ["variables"]);
          return {
            operation: "tasks.complete",
            taskId,
            variables: variables(body.variables ?? []),
          };
        }
        if (body?.action === "claim") {
          fields(["action", "assignee"]);
          return { operation: "tasks.claim", taskId, assignee: body.assignee };
        }
      }
    }
    return reject();
  }
  override async changeTaskAssignment(
    input: TaskAssignment,
  ): Promise<EngineTask> {
    if (this.core.contractVersion === "2.0")
      return (
        await this.core.request("/workflow", {
          operation: "tasks.assign",
          input,
        })
      ).data as EngineTask;
    return (await this.core.request("/workflow/assignment", input))
      .task as EngineTask;
  }
  override async deployXml(
    xml: string | (() => Promise<string>),
    name: string,
  ) {
    return (
      await this.core.request("/deployments", {
        xml: typeof xml === "string" ? xml : await xml(),
        name,
      })
    ).id as string;
  }
  override async deploy(path: string, name = "sirocco-foundation-v1-0-0") {
    return this.deployXml(() => readFile(path, "utf8"), name);
  }
}
