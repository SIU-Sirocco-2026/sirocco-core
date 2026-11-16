// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
const [mode, statePath, workflowPath] = process.argv.slice(2);
assert.ok(["install", "run"].includes(mode) && statePath, "Cách dùng: http-client.mjs install|run STATE [BPMN]");
const base = new URL(process.env.CORE_API_URL);
assert.ok(["localhost", "127.0.0.1"].includes(base.hostname) && base.protocol === "http:");
assert.equal(base.pathname, "/api/core/connector");
assert.ok(!base.username && !base.password && !base.search && !base.hash);
const token = process.env.CORE_CONNECTOR_TOKEN;
assert.ok(typeof token === "string" && token.length >= 32);
async function request(path, body, operationId, headers = {}, binary = false) {
  const result = await fetch(base.href + path, {
    method: body === undefined ? "GET" : "POST", redirect: "error", signal: AbortSignal.timeout(60000),
    headers: { Authorization: "Bearer " + token, "X-Core-Contract-Version": "2.0",
      ...(body === undefined ? {} : { "Content-Type": Buffer.isBuffer(body) ? "application/octet-stream" : "application/json" }),
      ...(operationId ? { "X-Core-Operation-Id": operationId } : {}), ...headers },
    body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body),
  });
  if (!result.ok) throw new Error("Core HTTP " + result.status);
  return binary ? Buffer.from(await result.arrayBuffer()) : result.json();
}
const contract = await request("/contract");
assert.equal(contract.clientId, process.env.CORE_CLIENT_ID);
assert.equal(contract.version, "2.0");
if (mode === "install") {
  assert.ok(workflowPath);
  const xml = await readFile(workflowPath, "utf8");
  const checksum = createHash("sha256").update(xml).digest("hex");
  const definition = await request("/deployments", { name: "quickstart-" + checksum, xml }, checksum + "_deploy");
  await writeFile(statePath, JSON.stringify({ definitionId: definition.id, workflowSha256: checksum }), { flag: "wx" });
  console.log("Đã lưu definition ID. Operator giảm quyền trước bước run.");
} else {
  let state;
  try { state = JSON.parse(await readFile(statePath, "utf8")); }
  catch (error) {
    if (error.code !== "ENOENT") throw error;
    assert.ok(process.env.CORE_DEFINITION_ID?.trim(), "Đặt CORE_DEFINITION_ID từ definition.json trước lần chạy đầu.");
    state = { id: randomUUID(), definitionId: process.env.CORE_DEFINITION_ID, reviewer: "quickstart-reviewer" };
    await writeFile(statePath, JSON.stringify(state), { flag: "wx" });
  }
  assert.ok(state.id, "Bước run cần request.json riêng. Đặt CORE_DEFINITION_ID từ definition.json trước lần chạy đầu.");
  assert.match(state.id, /^[a-f0-9-]{36}$/);
  assert.ok(typeof state.definitionId === "string" && state.definitionId.trim(),
    "request.json thiếu definitionId. Khôi phục tệp yêu cầu gốc trước khi thử lại.");
  const operation = step => state.id + "_" + step;
  const bytes = Buffer.from("Chứng cứ mô phỏng " + state.id);
  const checksum = createHash("sha256").update(bytes).digest("hex");
  const objectKey = "quickstart/" + state.id + ".txt";
  const headers = { "X-Core-Object": objectKey };
  await request("/objects", bytes, operation("upload"), headers);
  const receipt = await request("/objects/promote", bytes, operation("scan"), headers);
  assert.equal(receipt.checksum, checksum);
  assert.equal(receipt.clientId, contract.clientId);
  assert.equal(receipt.objectKey, objectKey);
  assert.equal(receipt.size, bytes.length);
  assert.ok((await request("/objects", undefined, undefined, { ...headers, "X-Core-Clean": "true" }, true)).equals(bytes));
  const workflow = async (body, id) => (await request("/workflow", body, id)).data;
  const instance = await workflow({ operation: "processes.start", definitionId: state.definitionId,
    businessKey: state.id, variables: { reviewer: state.reviewer } }, operation("start"));
  const tasks = await workflow({ operation: "tasks.list", processId: instance.id });
  for (const task of tasks.data ?? []) {
    assert.equal(task.assignee, state.reviewer);
    assert.ok(["review", "confirm"].includes(task.taskDefinitionKey));
    await workflow({ operation: "tasks.complete", taskId: task.id, variables: {} }, operation(task.taskDefinitionKey));
  }
  const remaining = await workflow({ operation: "tasks.list", processId: instance.id });
  for (const task of remaining.data ?? []) {
    assert.equal(task.assignee, state.reviewer);
    assert.equal(task.taskDefinitionKey, "confirm");
    await workflow({ operation: "tasks.complete", taskId: task.id, variables: {} }, operation("confirm"));
  }
  const finished = await workflow({ operation: "processes.finished", processId: instance.id });
  assert.ok(finished.data?.some(row => row.id === instance.id));
  console.log(JSON.stringify({ processId: instance.id, checksum, scanVersion: receipt.scanVersion, finished: true }));
}
