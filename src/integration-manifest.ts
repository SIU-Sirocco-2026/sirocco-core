// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import { readFile, realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { createHash } from "node:crypto";
import { SCOPED_CONNECTOR_SCOPES, scopedConnectorContract } from "./connector-contract.js";
import { validateConnectorBpmn } from "./connector-bpmn.js";
import { CoreConnectorClient } from "./connector-client.js";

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
  if ((await stat(file)).size > 16384) throw new Error("Manifest vượt 16 KiB.");
  const bytes = await readFile(file);
  const manifest = integrationManifestSchema.parse(JSON.parse(bytes.toString("utf8")));
  let workflow: { sha256: string; processKey: string } | undefined;
  if (manifest.workflow) {
    const target = await realpath(resolve(dirname(file), manifest.workflow));
    const inside = relative(dirname(file), target);
    if (isAbsolute(inside) || inside === ".." || inside.startsWith(".." + sep))
      throw new Error("BPMN phải nằm trong thư mục gói tích hợp.");
    if ((await stat(target)).size > 200000) throw new Error("BPMN vượt 200 KB.");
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
  const checks = ["manifest", ...(loaded.workflow ? ["bpmn"] : [])];
  if (connection) {
    const target = new URL(connection.url);
    if (target.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(target.hostname))
      throw new Error("Kết nối ngoài loopback cần HTTPS.");
    const client = new CoreConnectorClient(connection.url, connection.token, {
      contractVersion: "2.0", expectedClientId: loaded.manifest.id,
      requiredCapabilities: loaded.requiredCapabilities,
    });
    await client.negotiate();
    checks.push("credential", "contract", "client-id", "capabilities");
    if (loaded.manifest.requiredScopes.includes("workflow.read")) {
      await client.request("/workflow", { operation: "engine.ready" });
      checks.push("workflow-ready");
    }
    if (loaded.manifest.requiredScopes.some((scope) => scope.startsWith("objects.") || scope.startsWith("scanner."))) {
      await client.request("/ready");
      checks.push("storage-scanner-workflow-ready");
    }
  }
  return { status: "passed", mode: connection ? "live-read-only" : "offline", ...loaded, checks,
    limitations: ["Không cấp quyền hay triển khai tài nguyên.", "Chưa kiểm nghiệp vụ, SSO, retry và cách ly giữa các ứng dụng."] };
}
