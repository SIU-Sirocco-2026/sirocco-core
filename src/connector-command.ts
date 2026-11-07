// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";

export type ConnectorCommand = {
  commandId: string;
  actorId: string;
  revision: number;
  reconcileOnly?: boolean;
};

const commands = new AsyncLocalStorage<ConnectorCommand>();

export function withConnectorCommand<T>(
  command: ConnectorCommand,
  run: () => T,
): T {
  return commands.run(command, run);
}

export function connectorMutation(
  path: string,
  body: unknown,
): string | undefined {
  if (body === undefined) return;
  if (path === "/deployments") return "workflow.deploy";
  if (path === "/objects") return "objects.put";
  if (path === "/objects/promote") return "objects.promote";
  if (
    path !== "/workflow" ||
    !body ||
    typeof body !== "object" ||
    !("operation" in body)
  )
    return;
  switch (body.operation) {
    case "processes.start":
    case "tasks.claim":
    case "tasks.complete":
    case "tasks.assign":
      return body.operation;
  }
}

export function connectorCommandOperationId(commandId: string, action: string) {
  return createHash("sha256")
    .update(commandId + "\n" + action)
    .digest("hex");
}

export function connectorCommandHeaders(
  action: string,
): Record<string, string> {
  const command = commands.getStore();
  if (!command) return { "X-Core-Operation-Id": randomUUID() };
  const id = connectorCommandOperationId(command.commandId, action);
  return {
    "X-Core-Operation-Id": id,
    "X-Core-Command-Id": command.commandId,
    "X-Core-Actor-Id": command.actorId,
    "X-Core-Revision": String(command.revision),
    ...(command.reconcileOnly ? { "X-Core-Reconcile-Only": "true" } : {}),
  };
}
