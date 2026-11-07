// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import pg from "pg";
import { once } from "node:events";
import express from "express";
import { Flowable } from "../dist/workflow.js";
import { importConnectorResources } from "../dist/connector-migration.js";
import {
  ConnectorRegistry,
  credentialHash,
  provisionConnectorClient,
  connectorScopes,
  migrateConnectorRegistry,
} from "../dist/connector-registry.js";
import { CoreConnectorClient } from "../dist/connector-client.js";
import { RemoteFlowable } from "../dist/connector-workflow-client.js";
import { scopedCoreConnectorRouter } from "../dist/scoped-connector.js";
import { checksum } from "../dist/storage.js";

const dbUrl = process.env.CORE_CONNECTOR_TEST_DATABASE_URL;
const enabled = !!dbUrl && !!process.env.FLOWABLE_TEST_URL;
test(
  "offline connector import preserves legacy process identity, files and scoped continuations",
  { skip: !enabled, timeout: 90000 },
  async (t) => {
    assert.equal(new URL(dbUrl).pathname, "/core_connector_tests");
    assert.ok(["localhost", "127.0.0.1"].includes(new URL(dbUrl).hostname));
    assert.equal(process.env.FLOWABLE_TEST_SCOPE, "isolated-connector-check");
    const pool = new pg.Pool({ connectionString: dbUrl, max: 4 });
    const workflow = new Flowable(
      process.env.FLOWABLE_TEST_URL,
      process.env.FLOWABLE_TEST_USER,
      process.env.FLOWABLE_TEST_PASSWORD,
    );
    const id = "m" + randomBytes(6).toString("hex");
    const token = randomBytes(32).toString("hex");
    const name = id + "-legacy";
    const xml =
      '<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:flowable="http://flowable.org/bpmn" targetNamespace="urn:migration"><process id="' +
      id +
      '" isExecutable="true"><startEvent id="start"/><sequenceFlow id="f1" sourceRef="start" targetRef="work"/><userTask id="work" flowable:assignee="' +
      "$" +
      '{worker}"/><sequenceFlow id="f2" sourceRef="work" targetRef="review"/><userTask id="review" flowable:assignee="' +
      "$" +
      '{worker}"/><sequenceFlow id="f3" sourceRef="review" targetRef="end"/><endEvent id="end"/></process></definitions>';
    const bytes = Buffer.from(
      "Synthetic existing object for offline migration.",
    );
    const storageKey = "legacy/" + id + "/file";
    const quarantine = new Map([[storageKey, bytes]]);
    const clean = new Map([[storageKey, bytes]]);
    let infected = false;
    const store = {
      ready: async () => {},
      get: async (key, isClean = false) => {
        const value = (isClean ? clean : quarantine).get(key);
        if (!value) throw Error("Object missing");
        return Buffer.from(value);
      },
      put: async () => {
        throw Error("Import must preserve legacy bytes");
      },
      promote: async () => {
        throw Error("Import must preserve legacy bytes");
      },
    };
    const scanner = {
      version: async () => "fixture",
      scan: async () => ({
        clean: !infected,
        version: "fixture-current",
        message: "fixture",
      }),
    };
    const definitions = await workflow.deployXml(xml, name);
    const started = await workflow.startWithVariables(definitions, id, {
      worker: "first",
    });
    const oldTask = (await workflow.tasks(started.id))[0];
    const manifest = {
      format: "sirocco.connector-migration@1",
      clientId: id,
      legacyObjectPrefix: "legacy/" + id,
      definitions: [{ id: definitions, name, xml }],
      processes: [
        {
          id: null,
          businessKey: id,
          definitionId: definitions,
          variables: { worker: "first" },
        },
        {
          id: null,
          businessKey: id + "-unstarted",
          definitionId: definitions,
          variables: { worker: "first" },
        },
      ],
      objects: [
        {
          key: "file",
          size: bytes.length,
          checksum: checksum(bytes),
          clean: true,
        },
      ],
    };
    const importNow = (raw, apply = false) =>
      importConnectorResources({
        pool,
        workflow,
        store,
        scanner,
        manifest: raw,
        apply,
      });
    let server;
    try {
      await migrateConnectorRegistry(pool);
      for (const clientId of [id, id + "b"])
        await provisionConnectorClient(pool, {
          id: clientId,
          credentialHash: credentialHash(clientId === id ? token : token + "b"),
          scopes: connectorScopes,
        });
      await t.test(
        "preview validates real definition, lost start effect and clean bytes without persisting",
        async () => {
          const result = await importNow(manifest);
          assert.equal(result.applied, false);
          assert.equal(result.processes, 1);
          assert.equal(result.unstarted, 1);
          assert.equal(result.receipts, 1);
          assert.equal(
            (
              await pool.query(
                "SELECT count(*)::int AS count FROM connector_resources WHERE client_id=$1",
                [id],
              )
            ).rows[0].count,
            0,
          );
        },
      );
      await t.test(
        "a mismatching clean copy or scanner rejection rolls back every resource",
        async () => {
          clean.set(storageKey, Buffer.from("changed"));
          await assert.rejects(importNow(manifest, true), /clean bytes differ/);
          clean.set(storageKey, bytes);
          infected = true;
          await assert.rejects(
            importNow(manifest, true),
            /failed the current scan/,
          );
          infected = false;
          assert.equal(
            (
              await pool.query(
                "SELECT count(*)::int AS count FROM connector_resources WHERE client_id=$1",
                [id],
              )
            ).rows[0].count,
            0,
          );
        },
      );
      await t.test(
        "apply and repeat retain exact external ids and stable receipts",
        async () => {
          await importNow(manifest, true);
          const before = (
            await pool.query(
              "SELECT metadata FROM connector_resources WHERE client_id=$1 AND kind='object'",
              [id],
            )
          ).rows[0].metadata;
          await importNow(manifest, true);
          const after = (
            await pool.query(
              "SELECT metadata FROM connector_resources WHERE client_id=$1 AND kind='object'",
              [id],
            )
          ).rows[0].metadata;
          assert.deepEqual(after, before);
          assert.equal(before.scanReceipt.checksum, checksum(bytes));
          assert.equal(before.scanReceipt.scanVersion, "fixture-current");
          assert.equal((await workflow.tasks(started.id))[0].id, oldTask.id);
          await assert.rejects(
            importNow({ ...manifest, clientId: id + "b" }, true),
            /different import or client/,
          );
        },
      );
      const app = express().use(express.json());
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
          .status(error.status || 500)
          .json({
            error: {
              code: error.code || "TEST_FAILURE",
              message: error.message,
            },
          }),
      );
      server = app.listen(0, "127.0.0.1");
      await once(server, "listening");
      const base =
        "http://127.0.0.1:" + server.address().port + "/api/core/connector";
      const connection = new CoreConnectorClient(base, token, {
        contractVersion: "2.0",
      });
      const remote = new RemoteFlowable(connection);
      await t.test(
        "typed readback and assignment use the pinned legacy business key",
        async () => {
          assert.equal(
            (await remote.processesByBusinessKey(id))[0].id,
            started.id,
          );
          assert.equal(await remote.deployXml(xml, name), definitions);
          const assigned = await remote.changeTaskAssignment({
            businessKey: id,
            processId: started.id,
            definitionId: definitions,
            taskId: oldTask.id,
            taskKey: "work",
            expectedAssignee: "first",
            assignee: "second",
            bindings: [
              { name: "worker", expectedValue: "first", value: "second" },
            ],
          });
          assert.equal(assigned.id, oldTask.id);
          assert.equal(assigned.assignee, "second");
          await remote.complete(oldTask.id, {});
          const review = (await remote.tasks(started.id))[0];
          assert.equal(review.assignee, "second");
          await remote.complete(review.id, {});
          assert.equal(await remote.finished(started.id), true);
        },
      );
      await t.test(
        "old objects are client-scoped and unstarted intents use the new namespace once",
        async () => {
          const fetched = await connection.request(
            "/objects",
            undefined,
            { "X-Core-Object": "file", "X-Core-Clean": "true" },
            true,
          );
          assert.equal(Buffer.from(fetched).toString(), bytes.toString());
          const other = new CoreConnectorClient(base, token + "b", {
            contractVersion: "2.0",
          });
          await assert.rejects(
            other.request("/workflow", {
              operation: "tasks.list",
              processId: started.id,
            }),
            { status: 404 },
          );
          const variables = { worker: "first" };
          const first = await remote.startWithVariables(
            definitions,
            id + "-unstarted",
            variables,
          );
          const second = await remote.startWithVariables(
            definitions,
            id + "-unstarted",
            variables,
          );
          assert.equal(first.id, second.id);
          assert.equal(
            (
              await workflow.processesByBusinessKey(
                "app:" + id + ":" + id + "-unstarted",
              )
            ).length,
            1,
          );
          assert.equal(
            (await workflow.processesByBusinessKey(id + "-unstarted")).length,
            0,
          );
          assert.equal(quarantine.size, 1);
          assert.equal(clean.size, 1);
        },
      );
    } finally {
      if (server) {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
      }
      await pool.end();
    }
  },
);
