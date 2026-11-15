// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import express from "express";
import pg from "pg";
import { z } from "zod";
import { Flowable } from "../dist/workflow.js";
import { RemoteFlowable } from "../dist/connector-workflow-client.js";
import { CoreConnectorClient } from "../dist/connector-client.js";
import {
  ConnectorRegistry,
  assertLegacyConnectorIsolated,
  migrateConnectorRegistry,
  provisionConnectorClient,
  credentialHash,
  connectorScopes,
  restrictConnectorClientScopes,
} from "../dist/connector-registry.js";
import { scopedCoreConnectorRouter } from "../dist/scoped-connector.js";
const dbUrl = process.env.CORE_CONNECTOR_TEST_DATABASE_URL;
const flowableUrl = process.env.FLOWABLE_TEST_URL;
const enabled = Boolean(dbUrl && flowableUrl);
const expr = "$" + "{worker}";
const xml =
  '<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:flowable="http://flowable.org/bpmn" targetNamespace="urn:independent-client"><process id="independent-request" isExecutable="true"><startEvent id="start"/><sequenceFlow id="f1" sourceRef="start" targetRef="review"/><userTask id="review" name="Review" flowable:assignee="' +
  expr +
  '"/><sequenceFlow id="f2" sourceRef="review" targetRef="confirm"/><userTask id="confirm" name="Confirm" flowable:assignee="' +
  expr +
  '"/><sequenceFlow id="f3" sourceRef="confirm" targetRef="end"/><endEvent id="end"/></process></definitions>';
test(
  "scoped connector: PostgreSQL ownership and real Flowable under independent clients",
  { skip: !enabled, timeout: 180000 },
  async (t) => {
    const dbTarget = new URL(dbUrl),
      flowTarget = new URL(flowableUrl);
    assert.equal(
      dbTarget.pathname,
      "/core_connector_tests",
      "Dedicated synthetic connector DB required",
    );
    assert.ok(["127.0.0.1", "localhost"].includes(dbTarget.hostname));
    assert.ok(["127.0.0.1", "localhost"].includes(flowTarget.hostname));
    assert.equal(process.env.FLOWABLE_TEST_SCOPE, "isolated-connector-check");
    const pool = new pg.Pool({
      connectionString: dbUrl,
      max: 4,
      connectionTimeoutMillis: 4000,
    });
    const workflow = new Flowable(
      flowableUrl,
      process.env.FLOWABLE_TEST_USER,
      process.env.FLOWABLE_TEST_PASSWORD,
    );
    const prefix = "t" + randomBytes(5).toString("hex");
    const ids = { a: prefix + "a", b: prefix + "b", read: prefix + "r" };
    const tokens = Object.fromEntries(
      Object.keys(ids).map((k) => [k, randomBytes(32).toString("hex")]),
    );
    const quarantine = new Map(),
      clean = new Map();
    let refuse = false,
      failPromotion = false,
      failCleanRead = false;
    const store = {
      ready: async () => {},
      put: async (k, b) => {
        quarantine.set(k, Buffer.from(b));
      },
      get: async (k, isClean = false) => {
        if (isClean && failCleanRead)
          throw new Error("synthetic clean read failure");
        const value = (isClean ? clean : quarantine).get(k);
        if (!value) throw new Error("synthetic object missing");
        return Buffer.from(value);
      },
      promote: async (k, b) => {
        if (failPromotion) throw new Error("synthetic promotion failure");
        clean.set(k, Buffer.from(b));
      },
    };
    const scanner = {
      version: async () => "fixture-scanner-v1",
      scan: async () => ({ clean: !refuse, version: "fixture-scanner-v1" }),
    };
    let server, base, clients;
    async function boot() {
      const app = express().use(express.json({ limit: "256kb" }));
      app.use(
        "/api/core/connector",
        scopedCoreConnectorRouter(
          workflow,
          store,
          scanner,
          new ConnectorRegistry(pool),
        ),
      );
      app.use((error, _req, res, _next) =>
        res
          .status(error.status ?? (error instanceof z.ZodError ? 400 : 503))
          .json({
            error: {
              code:
                error.code ??
                (error instanceof z.ZodError
                  ? "INVALID_INPUT"
                  : "SERVICE_UNAVAILABLE"),
            },
          }),
      );
      server = app.listen(0, "127.0.0.1");
      await once(server, "listening");
      base =
        "http://127.0.0.1:" + server.address().port + "/api/core/connector";
      clients = {
        a: new CoreConnectorClient(base, tokens.a, { contractVersion: "2.0" }),
        b: new CoreConnectorClient(base, tokens.b, { contractVersion: "2.0" }),
        read: new CoreConnectorClient(base, tokens.read, {
          contractVersion: "2.0",
          requiredCapabilities: ["workflow.typed.scoped"],
        }),
      };
    }
    async function stop() {
      if (server) {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
      }
    }
    const op = (who, body) =>
      clients[who].request("/workflow", body).then((r) => r.data);
    let definitionA, definitionB, processA, processB, taskA;
    try {
      await migrateConnectorRegistry(pool);
      for (const who of Object.keys(ids))
        await provisionConnectorClient(pool, {
          id: ids[who],
          credentialHash: credentialHash(tokens[who]),
          scopes: who === "read" ? ["workflow.read"] : connectorScopes,
        });
      await boot();
      await t.test(
        "auth and version reject before effects; legacy raw proxy and assignment route are closed",
        async () => {
          assert.equal((await fetch(base + "/contract")).status, 401);
          assert.equal(
            (
              await fetch(base + "/contract", {
                headers: {
                  Authorization:
                    "Bearer " + "legacy-token-01234567890123456789012",
                  "X-Core-Contract-Version": "1.0",
                },
              })
            ).status,
            401,
          );
          for (const version of [undefined, "1.0", "3.0"])
            assert.equal(
              (
                await fetch(base + "/contract", {
                  headers: {
                    Authorization: "Bearer " + tokens.a,
                    ...(version ? { "X-Core-Contract-Version": version } : {}),
                  },
                })
              ).status,
              406,
            );
          await assert.rejects(
            clients.a.request("/workflow", {
              path: "runtime/tasks",
              method: "GET",
            }),
            { status: 400 },
          );
          await assert.rejects(clients.a.request("/workflow/assignment", {}), {
            status: 404,
          });
          await assert.rejects(
            clients.read.request("/deployments", { name: "forbidden", xml }),
            { status: 403, code: "CONNECTOR_SCOPE_DENIED" },
          );
        },
      );
      await t.test(
        "identical deployment names in different clients yield independently owned definitions",
        async () => {
          definitionA = (
            await clients.a.request("/deployments", { name: "request-v1", xml })
          ).id;
          definitionB = (
            await clients.b.request("/deployments", { name: "request-v1", xml })
          ).id;
          assert.notEqual(definitionA, definitionB);
          assert.equal(
            (await op("a", { operation: "definitions.list" })).total,
            1,
          );
          assert.equal(
            (await op("b", { operation: "definitions.list" })).total,
            1,
          );
          assert.deepEqual(
            (await op("read", { operation: "definitions.list" })).data,
            [],
          );
          await assert.rejects(
            op("b", {
              operation: "definitions.get",
              definitionId: definitionA,
            }),
            { status: 404 },
          );
          const deploymentA = (await op("a", { operation: "deployments.list" }))
            .data[0].id;
          await assert.rejects(
            op("b", {
              operation: "deployments.get",
              deploymentId: deploymentA,
            }),
            { status: 404 },
          );
          await assert.rejects(
            clients.a.request("/deployments", {
              name: "request-v1",
              xml: xml.replace("Review", "Other"),
            }),
            { status: 409, code: "CONNECTOR_RESOURCE_CONFLICT" },
          );
          assert.equal(
            (
              await clients.a.request("/deployments", {
                name: "request-v1",
                xml,
              })
            ).id,
            definitionA,
          );
        },
      );
      await t.test(
        "owned definition readback verifies the engine while foreign ids are denied before lookup",
        async () => {
          const original = workflow.request.bind(workflow);
          let engineReads = 0;
          workflow.request = async (path, ...args) => {
            if (path.startsWith("repository/process-definitions/")) {
              engineReads++;
              throw Object.assign(new Error("synthetic engine unavailable"), {
                status: 503,
              });
            }
            return original(path, ...args);
          };
          try {
            await assert.rejects(
              op("a", {
                operation: "definitions.get",
                definitionId: definitionA,
              }),
              { status: 503 },
            );
            await assert.rejects(
              op("b", {
                operation: "definitions.get",
                definitionId: definitionA,
              }),
              { status: 404 },
            );
            assert.equal(engineReads, 1);
          } finally {
            workflow.request = original;
          }
          workflow.request = async (path, ...args) => {
            const value = await original(path, ...args);
            return path.startsWith("repository/process-definitions/")
              ? { ...value, deploymentId: "different-deployment" }
              : value;
          };
          try {
            await assert.rejects(
              op("a", {
                operation: "definitions.get",
                definitionId: definitionA,
              }),
              { status: 409, code: "CONNECTOR_DEFINITION_CONFLICT" },
            );
          } finally {
            workflow.request = original;
          }
          assert.equal(
            (
              await op("a", {
                operation: "definitions.get",
                definitionId: definitionA,
              })
            ).id,
            definitionA,
          );
        },
      );
      await t.test(
        "same business key is namespaced; concurrent same-intent starts produce one process",
        async () => {
          const aInput = {
            operation: "processes.start",
            definitionId: definitionA,
            businessKey: "case-1",
            variables: { worker: "worker-a" },
          };
          const started = await Promise.all(
            Array.from({ length: 12 }, () => op("a", aInput)),
          );
          assert.equal(new Set(started.map((p) => p.id)).size, 1);
          processA = started[0].id;
          processB = (
            await op("b", {
              operation: "processes.start",
              definitionId: definitionB,
              businessKey: "case-1",
              variables: { worker: "worker-b" },
            })
          ).id;
          assert.notEqual(processA, processB);
          assert.equal(
            (
              await op("a", {
                operation: "processes.find",
                businessKey: "case-1",
              })
            ).data.length,
            1,
          );
          assert.deepEqual(
            (
              await op("read", {
                operation: "processes.find",
                businessKey: "case-1",
              })
            ).data,
            [],
          );
          await assert.rejects(
            op("a", { ...aInput, variables: { worker: "other" } }),
            { status: 409 },
          );
          await assert.rejects(
            op("b", { ...aInput, businessKey: "foreign-definition" }),
            { status: 404 },
          );
          taskA = (
            await op("a", { operation: "tasks.list", processId: processA })
          ).data[0];
        },
      );
      await t.test(
        "known foreign process/task IDs cannot read history, complete, claim or reassign",
        async () => {
          for (const operation of ["tasks.list", "processes.finished"])
            await assert.rejects(op("b", { operation, processId: processA }), {
              status: 404,
            });
          await assert.rejects(
            op("b", {
              operation: "tasks.ended",
              processId: processA,
              taskId: taskA.id,
            }),
            { status: 404 },
          );
          await assert.rejects(
            op("b", { operation: "tasks.identitylinks", taskId: taskA.id }),
            { status: 404 },
          );
          await assert.rejects(
            op("b", {
              operation: "tasks.complete",
              taskId: taskA.id,
              variables: {},
            }),
            { status: 404 },
          );
          await assert.rejects(
            op("b", {
              operation: "tasks.claim",
              taskId: taskA.id,
              assignee: "worker-b",
            }),
            { status: 404 },
          );
          await assert.rejects(
            op("b", {
              operation: "tasks.assign",
              input: {
                businessKey: "case-1",
                processId: processA,
                definitionId: definitionA,
                taskId: taskA.id,
                taskKey: "review",
                expectedAssignee: "worker-a",
                assignee: "worker-b",
                bindings: [
                  {
                    name: "worker",
                    expectedValue: "worker-a",
                    value: "worker-b",
                  },
                ],
              },
            }),
            { status: 404 },
          );
          const after = (
            await op("a", { operation: "tasks.list", processId: processA })
          ).data[0];
          assert.equal(after.id, taskA.id);
          assert.equal(after.assignee, "worker-a");
        },
      );
      await t.test(
        "owner assignment preserves task and binds future step; completed history keeps the real timestamp",
        async () => {
          const assigned = await op("a", {
            operation: "tasks.assign",
            input: {
              businessKey: "case-1",
              processId: processA,
              definitionId: definitionA,
              taskId: taskA.id,
              taskKey: "review",
              expectedAssignee: "worker-a",
              assignee: "replacement-a",
              bindings: [
                {
                  name: "worker",
                  expectedValue: "worker-a",
                  value: "replacement-a",
                },
              ],
            },
          });
          assert.equal(assigned.id, taskA.id);
          assert.equal(assigned.assignee, "replacement-a");
          await op("a", {
            operation: "tasks.complete",
            taskId: taskA.id,
            variables: {},
          });
          const history = await op("a", {
            operation: "tasks.ended",
            processId: processA,
            taskId: taskA.id,
          });
          assert.ok(Number.isFinite(Date.parse(history.data[0].endTime)));
          const next = (
            await op("a", { operation: "tasks.list", processId: processA })
          ).data[0];
          assert.equal(next.taskDefinitionKey, "confirm");
          assert.equal(next.assignee, "replacement-a");
          await op("a", {
            operation: "tasks.complete",
            taskId: next.id,
            variables: {},
          });
          assert.equal(
            (
              await op("a", {
                operation: "processes.finished",
                processId: processA,
              })
            ).data[0].id,
            processA,
          );
        },
      );
      await t.test(
        "versioned workflow driver runs without engine credentials and keeps all method semantics",
        async () => {
          const driver = new RemoteFlowable(clients.a);
          await driver.ready();
          const deployed = await driver.deployXml(xml, "sdk-driver");
          const started = await driver.startWithVariables(
            deployed,
            "sdk-driver-case",
            { worker: "" },
          );
          assert.equal(
            (await driver.processesByBusinessKey("sdk-driver-case"))[0].id,
            started.id,
          );
          const first = (await driver.tasks(started.id))[0];
          await driver.claim(first.id, "claimed-worker");
          assert.equal(
            (await driver.tasks(started.id))[0].assignee,
            "claimed-worker",
          );
          assert.ok(
            Array.isArray(
              await driver.request(
                "runtime/tasks/" + first.id + "/identitylinks",
              ),
            ),
          );
          assert.equal(
            (
              await driver.request(
                "repository/process-definitions/" +
                  encodeURIComponent(deployed),
              )
            ).id,
            deployed,
          );
          await driver.complete(first.id);
          assert.equal(await driver.taskEnded(first.id, started.id), true);
          assert.equal(await driver.finished(started.id), false);
          await driver.complete((await driver.tasks(started.id))[0].id);
          assert.equal(await driver.finished(started.id), true);
          await assert.rejects(
            driver.request(
              "repository/process-definitions?deploymentId=foreign",
            ),
            { code: "CONNECTOR_UNSUPPORTED_OPERATION" },
          );
          await assert.rejects(
            driver.request(
              "runtime/tasks?processInstanceId=" +
                started.id +
                "&processInstanceId=foreign",
            ),
            { code: "CONNECTOR_UNSUPPORTED_OPERATION" },
          );
          await assert.rejects(
            driver.request("runtime/process-instances", {
              method: "POST",
              body: JSON.stringify({
                processDefinitionId: deployed,
                businessKey: "evil",
                variables: [
                  { name: "worker", value: "x", type: "string" },
                  { name: "worker", value: "y", type: "string" },
                ],
              }),
            }),
            { code: "CONNECTOR_UNSUPPORTED_OPERATION" },
          );
        },
      );
      await t.test(
        "durable deployment/start intent survives lost engine responses and router recreation",
        async () => {
          const deploy = workflow.deployXml.bind(workflow);
          let loseDeploy = true;
          workflow.deployXml = async (...args) => {
            const result = await deploy(...args);
            if (loseDeploy) {
              loseDeploy = false;
              throw new Error("synthetic response lost after deployment");
            }
            return result;
          };
          await assert.rejects(
            clients.a.request("/deployments", { name: "lost-deploy", xml }),
            { status: 503 },
          );
          const deploymentIntent = (
            await pool.query(
              "SELECT external_id FROM connector_resources WHERE client_id=$1 AND kind='definition' AND resource_key='lost-deploy'",
              [ids.a],
            )
          ).rows[0];
          assert.equal(deploymentIntent.external_id, null);
          await stop();
          await boot();
          const recovered = (
            await clients.a.request("/deployments", {
              name: "lost-deploy",
              xml,
            })
          ).id;
          workflow.deployXml = deploy;
          const engineDeployments = await workflow.request(
            "repository/deployments?name=app_" + ids.a + "_lost-deploy",
          );
          assert.equal(engineDeployments.data.length, 1);
          const start = workflow.startWithVariables.bind(workflow);
          let loseStart = true;
          workflow.startWithVariables = async (...args) => {
            const result = await start(...args);
            if (loseStart) {
              loseStart = false;
              throw new Error("synthetic response lost after process start");
            }
            return result;
          };
          const input = {
            operation: "processes.start",
            definitionId: recovered,
            businessKey: "lost-start",
            variables: { worker: "recovered-worker" },
          };
          await assert.rejects(op("a", input), { status: 503 });
          const processIntent = (
            await pool.query(
              "SELECT external_id FROM connector_resources WHERE client_id=$1 AND kind='process' AND resource_key='lost-start'",
              [ids.a],
            )
          ).rows[0];
          assert.equal(processIntent.external_id, null);
          await stop();
          await boot();
          const recoveredByRead = await op("a", {
            operation: "processes.find",
            businessKey: "lost-start",
          });
          assert.equal(recoveredByRead.data.length, 1);
          assert.equal(
            (
              await op("a", {
                operation: "tasks.list",
                processId: recoveredByRead.data[0].id,
              })
            ).data[0].assignee,
            "recovered-worker",
          );
          const started = await op("a", input);
          workflow.startWithVariables = start;
          const matches = (
            await op("a", {
              operation: "processes.find",
              businessKey: "lost-start",
            })
          ).data;
          assert.equal(matches.length, 1);
          assert.equal(matches[0].id, started.id);
        },
      );
      await t.test(
        "same logical file key is independent; content immutable; only Core scan yields clean receipt",
        async () => {
          await clients.a.request("/objects", Buffer.from("alpha"), {
            "X-Core-Object": "proof/one.txt",
          });
          await clients.b.request("/objects", Buffer.from("beta"), {
            "X-Core-Object": "proof/one.txt",
          });
          assert.equal(
            (
              await clients.b.request(
                "/objects",
                undefined,
                { "X-Core-Object": "proof/one.txt" },
                true,
              )
            ).toString(),
            "beta",
          );
          await assert.rejects(
            clients.a.request("/objects", Buffer.from("changed"), {
              "X-Core-Object": "proof/one.txt",
            }),
            { status: 409 },
          );
          await assert.rejects(
            clients.a.request(
              "/objects",
              undefined,
              { "X-Core-Object": "proof/one.txt", "X-Core-Clean": "true" },
              true,
            ),
            { status: 409 },
          );
          await assert.rejects(
            clients.a.request("/objects/promote", Buffer.from("tamper"), {
              "X-Core-Object": "proof/one.txt",
            }),
            { status: 409 },
          );
          refuse = true;
          await assert.rejects(
            clients.a.request("/objects/promote", Buffer.from("alpha"), {
              "X-Core-Object": "proof/one.txt",
            }),
            { status: 409, code: "FILE_NOT_CLEAN" },
          );
          refuse = false;
          failPromotion = true;
          await assert.rejects(
            clients.a.request("/objects/promote", Buffer.from("alpha"), {
              "X-Core-Object": "proof/one.txt",
            }),
            { status: 503 },
          );
          failPromotion = false;
          await assert.rejects(
            clients.a.request("/objects/receipt", undefined, {
              "X-Core-Object": "proof/one.txt",
            }),
            { status: 409 },
          );
          failCleanRead = true;
          await assert.rejects(
            clients.a.request("/objects/promote", Buffer.from("alpha"), {
              "X-Core-Object": "proof/one.txt",
            }),
            { status: 503 },
          );
          failCleanRead = false;
          await assert.rejects(
            clients.a.request("/objects/receipt", undefined, {
              "X-Core-Object": "proof/one.txt",
            }),
            { status: 409 },
          );
          const receipt = await clients.a.request(
            "/objects/promote",
            Buffer.from("alpha"),
            { "X-Core-Object": "proof/one.txt" },
          );
          assert.equal(receipt.clientId, ids.a);
          assert.equal(receipt.objectKey, "proof/one.txt");
          assert.equal(receipt.objectVersion, receipt.checksum);
          assert.equal(receipt.scanVersion, "fixture-scanner-v1");
          assert.deepEqual(
            await clients.a.request("/objects/promote", Buffer.from("alpha"), {
              "X-Core-Object": "proof/one.txt",
            }),
            receipt,
          );
          assert.equal(
            (
              await clients.a.request(
                "/objects",
                undefined,
                { "X-Core-Object": "proof/one.txt", "X-Core-Clean": "true" },
                true,
              )
            ).toString(),
            "alpha",
          );
          await assert.rejects(
            clients.b.request("/objects/receipt", undefined, {
              "X-Core-Object": "proof/one.txt",
            }),
            { status: 409 },
          );
          await clients.a.request("/objects", Buffer.from("private"), {
            "X-Core-Object": "only-a.txt",
          });
          await assert.rejects(
            clients.b.request(
              "/objects",
              undefined,
              { "X-Core-Object": "only-a.txt" },
              true,
            ),
            { status: 404 },
          );
          for (const key of [
            "../other",
            "/other",
            "proof//one.txt",
            "proof/%2f.txt",
          ])
            await assert.rejects(
              clients.a.request("/objects", Buffer.from("bad"), {
                "X-Core-Object": key,
              }),
              { status: 400 },
            );
          clean.set(
            "connector/apps/" + ids.a + "/proof/one.txt",
            Buffer.from("changed"),
          );
          await assert.rejects(
            clients.a.request("/objects/promote", Buffer.from("alpha"), {
              "X-Core-Object": "proof/one.txt",
            }),
            { status: 409, code: "FILE_INTEGRITY" },
          );
          await assert.rejects(
            clients.a.request(
              "/objects",
              undefined,
              { "X-Core-Object": "proof/one.txt", "X-Core-Clean": "true" },
              true,
            ),
            { status: 409, code: "FILE_INTEGRITY" },
          );
        },
      );
      await t.test(
        "router recreation keeps resource ownership and per-client file receipt",
        async () => {
          await stop();
          await boot();
          assert.equal(
            (
              await op("a", {
                operation: "definitions.get",
                definitionId: definitionA,
              })
            ).id,
            definitionA,
          );
          assert.equal(
            (await op("b", { operation: "tasks.list", processId: processB }))
              .data[0].assignee,
            "worker-b",
          );
          assert.equal(
            (
              await clients.a.request("/objects/receipt", undefined, {
                "X-Core-Object": "proof/one.txt",
              })
            ).clientId,
            ids.a,
          );
          await assert.rejects(
            op("b", { operation: "tasks.list", processId: processA }),
            { status: 404 },
          );
        },
      );
      await t.test(
        "Core journals a durable command and reconciles a completed task after response loss and restart",
        async () => {
          const driver = new RemoteFlowable(clients.a);
          const instance = await driver.startWithVariables(
            definitionA,
            "journal-" + randomUUID(),
            { worker: "journal-worker" },
          );
          const [task] = await driver.tasks(instance.id);
          const operationId = randomUUID(),
            commandId = randomUUID(),
            actorId = randomUUID();
          const headers = {
            "X-Core-Operation-Id": operationId,
            "X-Core-Command-Id": commandId,
            "X-Core-Actor-Id": actorId,
            "X-Core-Revision": "4",
          };
          const payload = {
            operation: "tasks.complete",
            taskId: task.id,
            variables: { verified: true },
          };
          const original = workflow.complete.bind(workflow);
          let calls = 0;
          workflow.complete = async (...args) => {
            calls++;
            await original(...args);
            throw new Error("Lost response after Flowable commit");
          };
          try {
            await assert.rejects(
              clients.a.request("/workflow", payload, headers),
              { status: 503 },
            );
            const pending = await clients.a.request(
              "/operations/" + operationId,
            );
            assert.equal(pending.state, "pending");
            assert.equal(pending.commandId, commandId);
            assert.equal(pending.reportedActorId, actorId);
            assert.equal(pending.reportedRevision, 4);
            assert.deepEqual(pending.resource, {
              processId: instance.id,
              taskId: task.id,
              definitionId: definitionA,
            });
            await assert.rejects(
              clients.b.request("/operations/" + operationId),
              { status: 404 },
            );
            await assert.rejects(
              clients.a.request(
                "/workflow",
                { ...payload, variables: { verified: false } },
                headers,
              ),
              { status: 409, code: "CONNECTOR_OPERATION_CONFLICT" },
            );
            await stop();
            await boot();
            const replies = await Promise.all(
              Array.from({ length: 6 }, () =>
                clients.a.request("/workflow", payload, headers),
              ),
            );
            assert.ok(replies.every((reply) => reply.data === null));
            assert.equal(calls, 1);
            const applied = await clients.a.request(
              "/operations/" + operationId,
            );
            assert.equal(applied.state, "applied");
            assert.equal(applied.requestHash, pending.requestHash);
            assert.ok(applied.finishedAt);
            assert.equal(
              (await new RemoteFlowable(clients.a).tasks(instance.id)).length,
              1,
            );
          } finally {
            workflow.complete = original;
          }
        },
      );
      await t.test(
        "an interrupted assignment finishes the already changed binding under reconciliation",
        async () => {
          const scopedKey = "partial-assignment-" + randomUUID();
          const driver = new RemoteFlowable(clients.a),
            process = await driver.startWithVariables(definitionA, scopedKey, {
              worker: "before",
            });
          const [task] = await driver.tasks(process.id);
          const id = randomUUID(),
            headers = {
              "X-Core-Operation-Id": id,
              "X-Core-Command-Id": randomUUID(),
              "X-Core-Actor-Id": randomUUID(),
              "X-Core-Revision": "2",
            };
          const body = {
            operation: "tasks.assign",
            input: {
              businessKey: scopedKey,
              processId: process.id,
              definitionId: definitionA,
              taskId: task.id,
              taskKey: task.taskDefinitionKey,
              expectedAssignee: "before",
              assignee: "after",
              bindings: [
                { name: "worker", expectedValue: "before", value: "after" },
              ],
            },
          };
          const original = workflow.request.bind(workflow);
          let bindingWrites = 0,
            taskWrites = 0;
          workflow.request = async (path, init) => {
            const result = await original(path, init);
            if (init?.method === "PUT" && path.endsWith("/variables/worker")) {
              bindingWrites++;
              throw new Error("Lost response after changing the binding");
            }
            if (init?.method === "PUT" && path === "runtime/tasks/" + task.id)
              taskWrites++;
            return result;
          };
          try {
            await assert.rejects(
              clients.a.request("/workflow", body, headers),
              { status: 503 },
            );
            assert.equal(
              (await clients.a.request("/operations/" + id)).state,
              "pending",
            );
            assert.equal(
              (await driver.tasks(process.id))[0].assignee,
              "before",
            );
            const repaired = await clients.a.request("/workflow", body, {
              ...headers,
              "X-Core-Reconcile-Only": "true",
            });
            assert.equal(repaired.data.id, task.id);
            assert.equal(repaired.data.assignee, "after");
            assert.equal(
              (await clients.a.request("/operations/" + id)).state,
              "applied",
            );
            assert.equal(bindingWrites, 1);
            assert.equal(taskWrites, 1);
          } finally {
            workflow.request = original;
          }
        },
      );
      await t.test("giảm scope giữ credential, không tăng quyền và không bật lại client bị thu hồi", async () => {
        const id = prefix + "restricted", token = randomBytes(32).toString("hex");
        await provisionConnectorClient(pool, { id, credentialHash: credentialHash(token), scopes: ["workflow.read", "workflow.deploy"] });
        await restrictConnectorClientScopes(pool, { id, scopes: ["workflow.read"] });
        const registry = new ConnectorRegistry(pool);
        assert.deepEqual((await registry.authenticate(token)).scopes, ["workflow.read"]);
        await assert.rejects(restrictConnectorClientScopes(pool, { id, scopes: ["workflow.read", "workflow.deploy"] }));
        await pool.query("UPDATE connector_clients SET enabled=false WHERE id=$1", [id]);
        await assert.rejects(restrictConnectorClientScopes(pool, { id, scopes: ["workflow.read"] }));
        await assert.rejects(registry.authenticate(token), { status: 401 });
      });
      await t.test(
        "revoked client is denied even with cached successful negotiation",
        async () => {
          await clients.b.negotiate();
          await pool.query(
            "UPDATE connector_clients SET enabled=false WHERE id=$1",
            [ids.b],
          );
          await assert.rejects(
            op("b", { operation: "tasks.list", processId: processB }),
            { status: 401 },
          );
          assert.equal(
            (
              await op("a", {
                operation: "processes.finished",
                processId: processA,
              })
            ).data.length,
            1,
          );
        },
      );
    } finally {
      await stop();
      await pool.end();
    }
  },
);
