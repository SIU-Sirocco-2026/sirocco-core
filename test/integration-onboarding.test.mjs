// SPDX-License-Identifier: Apache-2.0
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { integrationManifestSchema, checkIntegration } from "../dist/integration-manifest.js";
import { scopedConnectorContract } from "../dist/connector-contract.js";
import { CoreConnectorClient, CoreConnectorError } from "../dist/connector-client.js";
const manifest = { schema: "sirocco.integration@1", id: "consumer", name: "Ứng dụng thử", version: "1.0.0",
  contractVersion: "2.0", requiredScopes: ["workflow.read"] };
test("manifest từ chối secret, scope lạ/lặp, legacy và đường dẫn thoát khỏi gói", () => {
  assert.ok(integrationManifestSchema.safeParse(manifest).success);
  for (const change of [ { token: "private" }, { contractVersion: "1.0" }, { requiredScopes: ["admin"] },
    { requiredScopes: ["workflow.read", "workflow.read"] }, { workflow: "../other.bpmn20.xml" },
    { workflow: "C:/private.bpmn20.xml" }, { workflow: "dir//file.bpmn20.xml" } ])
    assert.equal(integrationManifestSchema.safeParse({ ...manifest, ...change }).success, false);
});

test("CLI chẩn đoán cấu hình, quyền và phiên bản mà không gửi thao tác ghi", async t => {
  const dir = await mkdtemp(join(tmpdir(), "sirocco-diagnostics-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "manifest.json");
  const endpointPaths = [];
  let response;
  const server = createServer((req, res) => {
    endpointPaths.push(`${req.method} ${req.url}`);
    res.writeHead(response.status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(response.body));
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/api/core/connector`;
  const token = "fixture-credential-not-for-output-123456789";
  await writeFile(file, JSON.stringify({ ...manifest, requiredScopes: ["workflow.read", "workflow.start"] }));
  async function failed(code, settings = {}, args = ["--live"]) {
    const env = { ...process.env, CORE_API_URL: url, CORE_CONNECTOR_TOKEN: token, ...settings };
    await assert.rejects(promisify(execFile)(process.execPath, ["scripts/connector-check.mjs", file, ...args], { env, timeout: 7000 }), error => {
      assert.equal(error.code, 1);
      assert.equal(error.stderr.includes(token), false);
      assert.equal(error.stdout, "");
      const report = JSON.parse(error.stderr);
      assert.equal(report.code, code);
      if (code === "CHECK_ENV_MISSING") assert.deepEqual(report.missingEnvironment, ["CORE_CONNECTOR_TOKEN"]);
      if (code === "CONNECTOR_CAPABILITY_MISSING") {
        assert.deepEqual(report.missingCapabilities, ["workflow.process.start"]);
        assert.deepEqual(report.suggestedScopes, ["workflow.start"]);
      }
      return true;
    });
  }
  await failed("CHECK_ENV_MISSING", { CORE_CONNECTOR_TOKEN: "" });
  await failed("CONNECTOR_URL_INVALID", { CORE_API_URL: url + "?bad=1" });
  await failed("CONNECTOR_TOKEN_FORMAT_INVALID", { CORE_CONNECTOR_TOKEN: "bad token" });
  assert.deepEqual(endpointPaths, []);
  for (const status of [401, 403, 404, 406, 429, 503]) {
    response = { status, body: { error: { code: "INVALID_UPSTREAM_CODE", message: token } } };
    await failed(`CONNECTOR_HTTP_${status}`);
  }
  response = { status: 200, body: { ...scopedConnectorContract([]), clientId: "another" } };
  await failed("CONNECTOR_CLIENT_MISMATCH");
  response = { status: 200, body: { ...scopedConnectorContract(["workflow.read"]), clientId: manifest.id } };
  await failed("CONNECTOR_CAPABILITY_MISSING");
  assert.deepEqual(endpointPaths, Array(8).fill("GET /api/core/connector/contract"));
  const oldError = new CoreConnectorError("FIXTURE", "Ví dụ", 503, true);
  assert.deepEqual([oldError.code, oldError.status, oldError.retryable, oldError.missingCapabilities], ["FIXTURE", 503, true, []]);
  await writeFile(file, JSON.stringify({ ...manifest, workflow: "missing.bpmn20.xml" }));
  await failed("WORKFLOW_FILE_MISSING", {}, []);
});
test("kiểm live chỉ đọc; sai client ID chặn cả thao tác ghi từ SDK", async () => {
  const dir = await mkdtemp(join(tmpdir(), "sirocco-onboarding-"));
  const file = join(dir, "manifest.json");
  await writeFile(file, JSON.stringify(manifest));
  assert.deepEqual((await checkIntegration(file)).checks, ["manifest"]);
  const requests = []; let wrong = false;
  const server = createServer(async (req, res) => {
    let body = ""; for await (const chunk of req) body += chunk;
    requests.push({ path: req.url, body: body ? JSON.parse(body) : null });
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(req.url.endsWith("/contract") ? {
      ...scopedConnectorContract(manifest.requiredScopes), clientId: wrong ? "another" : manifest.id,
    } : { data: {} }));
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}/api/core/connector`, token = "synthetic-token-".repeat(3);
  try {
    const report = await checkIntegration(file, { url, token });
    assert.equal(report.mode, "live-read-only");
    assert.ok(report.unchecked.includes("deployed-definition"));
    assert.ok(report.unchecked.includes("storage-readiness"));
    assert.ok(!report.unchecked.includes("workflow-readiness"));
    assert.deepEqual(requests.map(r => r.body), [null, { operation: "engine.ready" }]);
    requests.length = 0; wrong = true;
    await assert.rejects(checkIntegration(file, { url, token }), { code: "CONNECTOR_CLIENT_MISMATCH" });
    const client = new CoreConnectorClient(url, token, { contractVersion: "2.0", expectedClientId: manifest.id, requiredCapabilities: [] });
    await assert.rejects(client.request("/deployments", { name: "must-not-run", xml: "bad" }), { code: "CONNECTOR_CLIENT_MISMATCH" });
    assert.equal(requests.length, 2);
    assert.ok(requests.every(r => r.path.endsWith("/contract")));
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
