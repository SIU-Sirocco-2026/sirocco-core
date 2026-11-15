// SPDX-License-Identifier: Apache-2.0
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { integrationManifestSchema, checkIntegration } from "../dist/integration-manifest.js";
import { scopedConnectorContract } from "../dist/connector-contract.js";
import { CoreConnectorClient } from "../dist/connector-client.js";
const manifest = { schema: "sirocco.integration@1", id: "consumer", name: "Ứng dụng thử", version: "1.0.0",
  contractVersion: "2.0", requiredScopes: ["workflow.read"] };
test("manifest từ chối secret, scope lạ/lặp, legacy và đường dẫn thoát khỏi gói", () => {
  assert.ok(integrationManifestSchema.safeParse(manifest).success);
  for (const change of [ { token: "private" }, { contractVersion: "1.0" }, { requiredScopes: ["admin"] },
    { requiredScopes: ["workflow.read", "workflow.read"] }, { workflow: "../other.bpmn20.xml" },
    { workflow: "C:/private.bpmn20.xml" }, { workflow: "dir//file.bpmn20.xml" } ])
    assert.equal(integrationManifestSchema.safeParse({ ...manifest, ...change }).success, false);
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
    assert.equal((await checkIntegration(file, { url, token })).mode, "live-read-only");
    assert.deepEqual(requests.map(r => r.body), [null, { operation: "engine.ready" }]);
    requests.length = 0; wrong = true;
    await assert.rejects(checkIntegration(file, { url, token }), { code: "CONNECTOR_CLIENT_MISMATCH" });
    const client = new CoreConnectorClient(url, token, { contractVersion: "2.0", expectedClientId: manifest.id, requiredCapabilities: [] });
    await assert.rejects(client.request("/deployments", { name: "must-not-run", xml: "bad" }), { code: "CONNECTOR_CLIENT_MISMATCH" });
    assert.equal(requests.length, 2);
    assert.ok(requests.every(r => r.path.endsWith("/contract")));
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
