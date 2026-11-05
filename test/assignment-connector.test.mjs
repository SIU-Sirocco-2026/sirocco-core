// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createApp } from "../dist/app.js";
import { coreConnectorRouter } from "../dist/core-connector.js";
test("assignment connector authenticates before mutation and validates a bounded command", async () => {
  let calls = 0;
  const secret = "synthetic-integration-credential-0123456789";
  const workflow = {
    changeTaskAssignment: async (input) => {
      calls++;
      return { id: input.taskId, assignee: input.assignee };
    },
  };
  const app = createApp({
    coreOnly: true,
    connector: coreConnectorRouter(workflow, {}, {}, secret),
    pool: {
      query: async () => {
        throw Error("Unexpected database access");
      },
    },
    workflow,
    issuer: "https://test.invalid",
    audience: "test",
    key: () => {
      throw Error("Unexpected end-user auth");
    },
    technicianId: "33333333-3333-4333-8333-333333333333",
    definitionId: () => undefined,
    readiness: async () => ({}),
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base =
    "http://127.0.0.1:" + server.address().port + "/api/core/connector";
  const input = {
    businessKey: "case",
    processId: "process",
    definitionId: "definition:1:id",
    taskId: "task",
    taskKey: "repair",
    expectedAssignee: "old",
    assignee: "new",
    bindings: [{ name: "worker", expectedValue: "old", value: "new" }],
  };
  const call = (path, body, token) =>
    fetch(base + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify(body),
    });
  try {
    assert.equal((await call("/workflow/assignment", input)).status, 401);
    assert.equal(
      (await call("/workflow/assignment", input, "wrong")).status,
      401,
    );
    assert.equal(
      (
        await call(
          "/workflow/assignment",
          { ...input, taskId: "../escape" },
          secret,
        )
      ).status,
      400,
    );
    assert.equal(
      (await call("/workflow/assignment", { ...input, bindings: [] }, secret))
        .status,
      400,
    );
    assert.equal(calls, 0);
    const result = await call("/workflow/assignment", input, secret);
    assert.equal(result.status, 200);
    assert.equal((await result.json()).task.assignee, "new");
    assert.equal(calls, 1);
    assert.equal(
      (
        await call(
          "/workflow",
          {
            path: "runtime/tasks/task",
            method: "PUT",
            body: { assignee: "other" },
          },
          secret,
        )
      ).status,
      400,
    );
    assert.equal(
      calls,
      1,
      "Generic proxy must not bypass the guarded assignment operation",
    );
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
