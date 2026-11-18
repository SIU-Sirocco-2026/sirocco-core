// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import { readFile, realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { createHash } from "node:crypto";
import {
  CONNECTOR_SERVICES,
  SCOPED_CONNECTOR_SCOPES,
  connectorServicesForScopes,
  scopedConnectorContract,
  type ConnectorService,
} from "./connector-contract.js";
import { validateConnectorBpmn } from "./connector-bpmn.js";
import { CoreConnectorClient, CoreConnectorError } from "./connector-client.js";

export class IntegrationCheckError extends Error {
  constructor(public readonly code: string) { super(code); }
}

export class IntegrationReadinessError extends CoreConnectorError {
  constructor(public readonly service: ConnectorService, error: CoreConnectorError) {
    super(error.code, error.message, error.status, error.retryable, error.missingCapabilities);
  }
}

export const integrationManifestSchema = z.object({
  schema: z.literal("sirocco.integration@1"),
  id: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/),
  name: z.string().min(1).max(100),
  version: z.string().regex(/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/),
  contractVersion: z.literal("2.0"),
  requiredScopes: z.array(z.enum(SCOPED_CONNECTOR_SCOPES)).min(1).max(9)
    .refine((scopes) => new Set(scopes).size === scopes.length, "Scope bị lặp."),
  workflow: z.string().regex(/^[a-zA-Z0-9_-][a-zA-Z0-9_./-]*\.bpmn20\.xml$/)
    .refine((path) => !path.split("/").some((part) => ["", ".", ".."].includes(part))).optional(),
}).strict();

export async function readIntegrationManifest(path: string) {
  const file = await realpath(path);
  if ((await stat(file)).size > 16384) throw new IntegrationCheckError("MANIFEST_TOO_LARGE");
  const bytes = await readFile(file);
  let payload: unknown;
  try { payload = JSON.parse(bytes.toString("utf8")); }
  catch { throw new IntegrationCheckError("MANIFEST_INVALID_JSON"); }
  const manifest = integrationManifestSchema.parse(payload);
  let workflow: { sha256: string; processKey: string } | undefined;
  if (manifest.workflow) {
    const target = await realpath(resolve(dirname(file), manifest.workflow)).catch(error => {
      if (error.code === "ENOENT") throw new IntegrationCheckError("WORKFLOW_FILE_MISSING");
      throw error;
    });
    const inside = relative(dirname(file), target);
    if (isAbsolute(inside) || inside === ".." || inside.startsWith(".." + sep))
      throw new IntegrationCheckError("WORKFLOW_PATH_OUTSIDE_PACKAGE");
    if ((await stat(target)).size > 200000) throw new IntegrationCheckError("WORKFLOW_TOO_LARGE");
    const xml = await readFile(target, "utf8");
    workflow = { ...validateConnectorBpmn(xml), sha256: createHash("sha256").update(xml).digest("hex") };
  }
  return {
    manifest,
    manifestSha256: createHash("sha256").update(bytes).digest("hex"),
    workflow,
    requiredCapabilities: scopedConnectorContract(manifest.requiredScopes).capabilities,
  };
}

export async function checkIntegration(path: string, connection?: { url: string; token: string }) {
  const loaded = await readIntegrationManifest(path);
  const scopes = loaded.manifest.requiredScopes;
  const requiredServices = connectorServicesForScopes(scopes);
  const checks = ["manifest", ...(loaded.workflow ? ["bpmn"] : [])];
  if (connection) {
    let target: URL;
    try { target = new URL(connection.url); }
    catch { throw new IntegrationCheckError("CONNECTOR_URL_INVALID"); }
    if (!["http:", "https:"].includes(target.protocol) || target.username || target.password ||
        target.search || target.hash || target.pathname !== "/api/core/connector")
      throw new IntegrationCheckError("CONNECTOR_URL_INVALID");
    if (target.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(target.hostname))
      throw new IntegrationCheckError("CONNECTOR_HTTPS_REQUIRED");
    if (connection.token.length < 32 || connection.token.length > 512 || /[\s\p{Cc}]/u.test(connection.token))
      throw new IntegrationCheckError("CONNECTOR_TOKEN_FORMAT_INVALID");
    const client = new CoreConnectorClient(target.href, connection.token, {
      contractVersion: "2.0", expectedClientId: loaded.manifest.id,
      requiredCapabilities: loaded.requiredCapabilities,
    });
    await client.negotiate();
    checks.push("credential", "contract", "client-id", "capabilities");
    for (const service of requiredServices) {
      try {
        if (client.supportsServiceReadiness) {
          const readiness = await client.request("/ready/" + service);
          if (readiness?.status !== "ready" || readiness.service !== service)
            throw new CoreConnectorError("CONNECTOR_RESPONSE_INVALID", "Phản hồi kiểm dịch vụ không đúng hợp đồng.");
        } else if (service === "workflow" && scopes.includes("workflow.read")) {
          await client.request("/workflow", { operation: "engine.ready" });
        } else {
          continue;
        }
      } catch (error) {
        if (error instanceof CoreConnectorError) throw new IntegrationReadinessError(service, error);
        throw error;
      }
      checks.push(service + "-ready");
    }
  }
  const dependencyChecks = CONNECTOR_SERVICES.filter(service => !checks.includes(service + "-ready"))
    .map(service => service + "-readiness");
  return { status: "passed", mode: connection ? "live-read-only" : "offline", ...loaded, requiredServices, checks,
    unchecked: ["deployed-definition", "business-workflow", "sso", "retry", "cross-client-isolation",
      ...dependencyChecks, ...(!connection ? ["credential", "contract", "client-id", "capabilities"] : [])],
    limitations: ["Không cấp quyền hay triển khai tài nguyên.", "Chưa kiểm nghiệp vụ, SSO, retry và cách ly giữa các ứng dụng."] };
}
