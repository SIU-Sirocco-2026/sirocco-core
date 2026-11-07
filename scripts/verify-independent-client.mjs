// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { CoreConnectorClient } from "../dist/connector-client.js";
import { RemoteFlowable } from "../dist/connector-workflow-client.js";
import { RemoteEvidenceStore } from "../dist/connector-evidence-client.js";
assert.ok(
  process.argv.length === 2 ||
    (process.argv.length === 4 && process.argv[2] === "--output"),
  "Usage: verify-independent-client.mjs [--output new-file]",
);
const base = process.env.CORE_API_URL,
  token = process.env.CORE_CONNECTOR_TOKEN;
assert.equal(
  process.env.SIROCCO_SYNTHETIC_SCOPE,
  "independent-client-check",
  "Run only against a dedicated synthetic scoped Core",
);
assert.ok(
  base && ["127.0.0.1", "localhost"].includes(new URL(base).hostname),
  "Dedicated local Core required",
);
const client = new CoreConnectorClient(base, token || "", {
  contractVersion: "2.0",
  requiredCapabilities: [
    "workflow.typed.scoped",
    "workflow.deploy.supported-bpmn",
    "workflow.process.start",
    "workflow.task.complete",
    "objects.read.scoped",
    "objects.quarantine",
    "objects.promote.verified",
    "objects.scan.receipt",
  ],
});
const workflow = new RemoteFlowable(client),
  store = new RemoteEvidenceStore(client);
const manifestBytes = await readFile(
  new URL("../examples/independent-client/manifest.json", import.meta.url),
);
const manifest = JSON.parse(manifestBytes),
  xml = await readFile(
    new URL(
      "../examples/independent-client/" + manifest.workflow,
      import.meta.url,
    ),
    "utf8",
  );
const key = "independent-" + randomUUID(),
  worker = "reviewer-" + randomUUID();
await client.negotiate();
const definitionId = await workflow.deployXml(xml, key),
  instance = await workflow.startWithVariables(definitionId, key, {
    reviewer: worker,
  });
const fileKey = key + "/evidence.txt",
  data = Buffer.from("Synthetic independent request " + key);
await store.put(fileKey, data);
const receipt = await store.promoteWithReceipt(fileKey, data);
assert.equal(receipt.checksum, createHash("sha256").update(data).digest("hex"));
assert.ok((await store.get(fileKey, true)).equals(data));
const taskIds = [];
for (const expected of ["review", "confirm"]) {
  const tasks = await workflow.tasks(instance.id);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].taskDefinitionKey, expected);
  assert.equal(tasks[0].assignee, worker);
  taskIds.push(tasks[0].id);
  await workflow.complete(tasks[0].id);
  assert.equal(await workflow.taskEnded(tasks[0].id, instance.id), true);
}
assert.equal(await workflow.finished(instance.id), true);
const result = {
  contract: "2.0",
  manifestSha256: createHash("sha256").update(manifestBytes).digest("hex"),
  workflowSha256: createHash("sha256").update(xml).digest("hex"),
  definitionId,
  processId: instance.id,
  taskIds,
  receipt,
  finished: true,
  scope: "synthetic-local-core",
  completedAt: new Date().toISOString(),
};
if (process.argv.length === 4 && process.argv[2] === "--output")
  await writeFile(process.argv[3], JSON.stringify(result, null, 2) + "\n", {
    flag: "wx",
  });
else
  assert.equal(
    process.argv.length,
    2,
    "Usage: verify-independent-client.mjs [--output new-file]",
  );
console.log(JSON.stringify(result, null, 2));
