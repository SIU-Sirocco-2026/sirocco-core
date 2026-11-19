// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { HttpError } from "./errors.js";

export const CONNECTOR_CONTRACT_VERSION = "1.0" as const;

// Describes the implementation actually available, not the multi-client target.
export function connectorContract() {
  return {
    contract: "sirocco.connector",
    version: CONNECTOR_CONTRACT_VERSION,
    authentication: "server-credential",
    isolation: "single-trusted-application",
    capabilities: [
      "workflow.deploy.supported-bpmn",
      "workflow.query.allowlist",
      "workflow.task.complete",
      "workflow.task.assignment.guarded",
      "objects.quarantine",
      "objects.promote.verified",
      "scanner.scan",
    ],
    limitations: {
      applicationIsolation: false,
      distributedTransaction: false,
      endUserAuthorization: "caller",
      assignmentRecovery: "caller-durable-command-and-readback",
    },
  };
}

// Absent header is the original v1 caller. Unknown versions never reach effects.
export function requireConnectorVersion(version: string | undefined) {
  if (version !== undefined && version !== CONNECTOR_CONTRACT_VERSION) {
    throw new HttpError(
      406,
      "CONNECTOR_CONTRACT_UNSUPPORTED",
      "This connector requires contract version " +
        CONNECTOR_CONTRACT_VERSION +
        ".",
    );
  }
}

export const SCOPED_CONNECTOR_SCOPES = [
  "workflow.read",
  "workflow.deploy",
  "workflow.start",
  "workflow.complete",
  "workflow.assign",
  "objects.read",
  "objects.write",
  "objects.promote",
  "scanner.scan",
  "records.schema",
  "records.read",
  "records.write",
] as const;

export const CONNECTOR_SERVICES = ["workflow", "storage", "scanner", "records"] as const;
export type ConnectorService = (typeof CONNECTOR_SERVICES)[number];

export function connectorServicesForScopes(scopes: readonly string[]) {
  return CONNECTOR_SERVICES.filter(service => {
    if (service === "workflow") return scopes.some(scope => scope.startsWith("workflow."));
    if (service === "storage") return scopes.some(scope => scope.startsWith("objects."));
    if (service === "records") return scopes.some(scope => scope.startsWith("records."));
    return scopes.includes("scanner.scan") || scopes.includes("objects.promote");
  });
}

export function scopedConnectorContract(
  scopes: readonly string[] = SCOPED_CONNECTOR_SCOPES,
) {
  const grants: Record<string, string[]> = {
    "workflow.read": ["workflow.typed.scoped"],
    "workflow.deploy": ["workflow.deploy.supported-bpmn"],
    "workflow.start": ["workflow.process.start"],
    "workflow.complete": ["workflow.task.complete"],
    "workflow.assign": ["workflow.task.assignment.guarded"],
    "objects.read": ["objects.read.scoped"],
    "objects.write": ["objects.quarantine"],
    "objects.promote": ["objects.promote.verified", "objects.scan.receipt"],
    "scanner.scan": ["scanner.scan"],
    "records.schema": ["records.schema.publish"],
    "records.read": ["records.versions.read"],
    "records.write": ["records.versions.append"],
  };
  return {
    contract: "sirocco.connector",
    version: "2.0",
    authentication: "server-credential",
    isolation: "application-resources",
    capabilities: [
      "operations.journal",
      ...scopes.flatMap((s) => grants[s] ?? []),
    ],
    limitations: {
      applicationIsolation: true,
      distributedTransaction: false,
      endUserAuthorization: "caller",
      assignmentRecovery: "caller-durable-command-and-readback",
      legacyAccess: false,
    },
  };
}
