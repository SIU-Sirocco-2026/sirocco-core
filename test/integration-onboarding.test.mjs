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
import { ConnectorRegistry, credentialHash } from "../dist/connector-registry.js";
import { ObjectStore } from "../dist/storage.js";
import { createApp } from "../dist/app.js";
import { scopedCoreConnectorRouter } from "../dist/scoped-connector.js";
const manifest = { schema: "sirocco.integration@1", id: "consumer", name: "Ứng dụng thử", version: "1.0.0",
  contractVersion: "2.0", requiredScopes: ["workflow.read"] };
test("manifest từ chối secret, scope lạ/lặp, legacy và đường dẫn thoát khỏi gói", () => {
  assert.ok(integrationManifestSchema.safeParse(manifest).success);
  for (const change of [ { token: "private" }, { contractVersion: "1.0" }, { requiredScopes: ["admin"] },
    { requiredScopes: ["workflow.read", "workflow.read"] }, { workflow: "../other.bpmn20.xml" },
    { workflow: "C:/private.bpmn20.xml" }, { workflow: "dir//file.bpmn20.xml" } ])
    assert.equal(integrationManifestSchema.safeParse({ ...manifest, ...change }).success, false);
});

test("kế hoạch chỉ thêm quyền triển khai BPMN trong bước cài đặt", async () => {
  const { stdout } = await promisify(execFile)(process.execPath,
    ["scripts/connector-check.mjs", "examples/independent-client/manifest.json", "--plan"],
    { env: { ...process.env, CORE_API_URL: "http://127.0.0.1:1", CORE_CONNECTOR_TOKEN: "" }, timeout: 7000 });
  const { mode, manifest, plan } = JSON.parse(stdout);
  assert.equal(mode, "offline");
  assert.deepEqual(plan.scopes.atRuntime, manifest.requiredScopes);
  assert.deepEqual(plan.scopes.duringSetup, [...manifest.requiredScopes, "workflow.deploy"]);
  assert.equal(plan.steps.at(-1), "restrict-to-runtime-scopes");
});

test("xem trước nâng schema phân biệt trường tùy chọn và thay đổi cần rà writer", async t => {
  const dir = await mkdtemp(join(tmpdir(), "sirocco-schema-impact-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const current = join(dir, "current.json"), proposed = join(dir, "proposed.json");
  const fields = { outcome: { type: "string", required: true } };
  const extra = { note: { type: "string", required: false } };
  await writeFile(current, JSON.stringify({ version: 1, fields }));
  const preview = async schema => {
    await writeFile(proposed, JSON.stringify(schema));
    const { stdout } = await promisify(execFile)(process.execPath,
      ["scripts/record-schema-impact.mjs", current, proposed], { timeout: 7000 });
    return JSON.parse(stdout);
  };
  assert.equal((await preview({ version: 2, fields: { ...fields, ...extra } })).requiresWriterReview, false);
  const breaking = await preview({ version: 2,
    fields: { outcome: { type: "integer", required: true }, ...extra }, requireEvidence: true });
  assert.equal(breaking.requiresWriterReview, true);
  assert.deepEqual(breaking.differences.filter(row => row.requiresReview).map(row => row.action),
    ["type-changed", "evidence-requirement-changed"]);
  await assert.rejects(preview({ version: 1, fields }), error => error.code === 1);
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
test("kiểm live chỉ đọc; sai client ID chặn cả thao tác ghi từ SDK", async t => {
  const dir = await mkdtemp(join(tmpdir(), "sirocco-onboarding-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "manifest.json");
  await writeFile(file, JSON.stringify(manifest));
  assert.deepEqual((await checkIntegration(file)).checks, ["manifest"]);
  const requests = [];
  let wrong = false;
  let scopes = manifest.requiredScopes;
  const server = createServer(async (req, res) => {
    let body = ""; for await (const chunk of req) body += chunk;
    requests.push({ path: req.url, body: body ? JSON.parse(body) : null });
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(req.url.endsWith("/contract") ? {
      ...scopedConnectorContract(scopes), clientId: wrong ? "another" : manifest.id,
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
    requests.length = 0;
    scopes = ["objects.read"];
    await writeFile(file, JSON.stringify({ ...manifest, requiredScopes: scopes }));
    const older = await checkIntegration(file, { url, token });
    assert.deepEqual(older.requiredServices, ["storage"]);
    assert.ok(older.unchecked.includes("storage-readiness"));
    assert.deepEqual(requests.map(r => r.path), ["/api/core/connector/contract"]);

    requests.length = 0; wrong = true;
    await assert.rejects(checkIntegration(file, { url, token }), { code: "CONNECTOR_CLIENT_MISMATCH" });
    const client = new CoreConnectorClient(url, token, { contractVersion: "2.0", expectedClientId: manifest.id, requiredCapabilities: [] });
    await assert.rejects(client.request("/deployments", { name: "must-not-run", xml: "bad" }), { code: "CONNECTOR_CLIENT_MISMATCH" });
    assert.equal(requests.length, 2);
    assert.ok(requests.every(r => r.path.endsWith("/contract")));
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});

test("Core và bộ kiểm chỉ gọi đúng dịch vụ thuộc scope đã cấp", async t => {
  const dir = await mkdtemp(join(tmpdir(), "sirocco-service-readiness-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "manifest.json");
  const token = "credential-thu-nghiem-".repeat(3);
  let scopes;
  const pool = {
    async query(_sql, [hash]) {
      return { rows: hash === credentialHash(token) ? [{ id: manifest.id, scopes }] : [] };
    },
  };
  const calls = [];
  const unavailable = new Set();
  function probe(service) {
    return async () => {
      calls.push(service);
      if (unavailable.has(service)) throw new Error("Thông tin nội bộ không đưa ra HTTP");
    };
  }
  const workflow = { ready: probe("workflow") };
  const store = { ready: probe("storage-init"), checkReady: probe("storage") };
  const scanner = { version: probe("scanner") };
  const app = createApp({
    coreOnly: true, pool, workflow,
    connector: scopedCoreConnectorRouter(workflow, store, scanner, new ConnectorRegistry(pool)),
    issuer: "http://localhost", audience: "fixture", technicianId: manifest.id,
    readiness: async () => ({}), definitionId: () => undefined,
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    return new Promise(resolve => server.close(resolve));
  });
  const url = "http://127.0.0.1:" + server.address().port + "/api/core/connector";
  const headers = { Authorization: "Bearer " + token, "X-Core-Contract-Version": "2.0" };
  const cases = [
    [["objects.read"], ["storage"]],
    [["objects.write"], ["storage"]],
    [["scanner.scan"], ["scanner"]],
    [["workflow.start"], ["workflow"]],
    [["objects.promote"], ["storage", "scanner"]],
  ];
  for (const [requestedScopes, services] of cases) {
    scopes = requestedScopes;
    calls.length = 0;
    unavailable.clear();
    for (const service of ["workflow", "storage", "scanner"])
      if (!services.includes(service)) unavailable.add(service);
    await writeFile(file, JSON.stringify({ ...manifest, requiredScopes: scopes }));
    const report = await checkIntegration(file, { url, token });
    assert.deepEqual(report.requiredServices, services);
    assert.deepEqual(report.checks, [
      "manifest", "credential", "contract", "client-id", "capabilities",
      ...services.map(service => service + "-ready"),
    ]);
    assert.deepEqual(calls, services);
  }

  calls.length = 0;
  assert.equal((await fetch(url + "/ready/storage")).status, 401);
  assert.equal((await fetch(url + "/ready/storage", { headers: { ...headers, "X-Core-Contract-Version": "1.0" } })).status, 406);
  assert.equal((await fetch(url + "/ready/workflow", { headers })).status, 403);
  assert.equal((await fetch(url + "/ready/identity", { headers })).status, 404);
  assert.deepEqual(calls, []);

  unavailable.add("scanner");
  const env = { ...process.env, CORE_API_URL: url, CORE_CONNECTOR_TOKEN: token };
  await assert.rejects(promisify(execFile)(process.execPath, ["scripts/connector-check.mjs", file, "--live"], { env, timeout: 7000 }), error => {
    assert.equal(error.code, 1);
    assert.ok(!error.stderr.includes(token));
    assert.ok(!error.stderr.includes("Thông tin nội bộ"));
    const report = JSON.parse(error.stderr);
    assert.deepEqual([report.code, report.httpStatus, report.service], ["CONNECTOR_SERVICE_UNAVAILABLE", 503, "scanner"]);
    return true;
  });
  assert.deepEqual(calls, ["storage", "scanner"]);
  unavailable.clear();
  calls.length = 0;
  assert.equal((await fetch(url + "/ready", { headers })).status, 200);
  assert.deepEqual(calls, ["workflow", "storage-init", "scanner"]);
});

test("Phép kiểm kho tệp báo bucket thiếu và chỉ đọc metadata", async t => {
  const calls = [];
  const server = createServer((req, res) => {
    calls.push([req.method, req.url]);
    res.writeHead(req.url === "/clean/" ? 404 : 200);
    res.end();
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    return new Promise(resolve => server.close(resolve));
  });
  const fixtureEnv = {
    S3_ENDPOINT: "http://127.0.0.1:" + server.address().port,
    S3_ACCESS_KEY: "fixture-key",
    S3_SECRET_KEY: "fixture-secret",
  };
  const previousEnv = Object.fromEntries(Object.keys(fixtureEnv).map(name => [name, process.env[name]]));
  Object.assign(process.env, fixtureEnv);
  t.after(() => {
    for (const [name, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  await assert.rejects(new ObjectStore().checkReady(), error => error.$metadata?.httpStatusCode === 404);
  assert.deepEqual(calls.sort(), [["HEAD", "/clean/"], ["HEAD", "/quarantine/"]]);
});
