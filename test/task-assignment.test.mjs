// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Flowable, taskAssignmentSchema } from "../dist/workflow.js";
const command = {
  businessKey: "case-1",
  processId: "process-1",
  definitionId: "definition:1:abc",
  taskId: "task-1",
  taskKey: "repair",
  expectedAssignee: "old-user",
  assignee: "new-user",
  bindings: [{ name: "worker", expectedValue: "old-user", value: "new-user" }],
};
class Engine extends Flowable {
  constructor() {
    super("", "", "");
    this.task = {
      id: "task-1",
      taskDefinitionKey: "repair",
      processInstanceId: "process-1",
      assignee: "old-user",
      name: "Work",
    };
    this.vars = new Map([
      ["worker", "old-user"],
      ["reviewer", "reviewer-1"],
    ]);
    this.calls = [];
    this.loseAfter = null;
    this.history = [
      { id: "process-1", processDefinitionId: "definition:1:abc" },
    ];
  }
  async processesByBusinessKey() {
    return this.history;
  }
  async tasks() {
    return this.task ? [structuredClone(this.task)] : [];
  }
  async request(path, init = {}) {
    this.calls.push({
      path,
      method: init.method || "GET",
      body: init.body ? JSON.parse(init.body) : undefined,
    });
    const body = init.body ? JSON.parse(init.body) : null;
    if (path.startsWith("runtime/process-instances/process-1/variables/")) {
      const name = path.split("/").at(-1);
      if (init.method === "PUT") this.vars.set(name, body.value);
      const result = { name, type: "string", value: this.vars.get(name) };
      if (this.loseAfter === path && init.method === "PUT") {
        this.loseAfter = null;
        throw new Error("Response lost after mutation");
      }
      return result;
    }
    if (path === "runtime/tasks/task-1" && init.method === "PUT") {
      this.task.assignee = body.assignee;
      if (this.loseAfter === path) {
        this.loseAfter = null;
        throw new Error("Response lost after mutation");
      }
      return structuredClone(this.task);
    }
    throw new Error("Unexpected engine call " + path);
  }
}
const writes = (e) => e.calls.filter((c) => c.method !== "GET");
test("assignment updates the same live task and persistent binding, without completing it", async () => {
  const e = new Engine();
  const result = await e.changeTaskAssignment(command);
  assert.equal(result.id, "task-1");
  assert.equal(result.assignee, "new-user");
  assert.equal(e.vars.get("worker"), "new-user");
  assert.equal(writes(e).length, 2);
  assert.ok(writes(e).every((c) => c.method === "PUT"));
  assert.ok(e.calls.every((c) => c.body?.action !== "complete"));
});
test("assignment retry reconciles partial outcomes before and after assignee mutation", async () => {
  for (const path of [
    "runtime/process-instances/process-1/variables/worker",
    "runtime/tasks/task-1",
  ]) {
    const e = new Engine();
    e.loseAfter = path;
    await assert.rejects(e.changeTaskAssignment(command), /Response lost/);
    await e.changeTaskAssignment(command);
    const before = writes(e).length;
    await e.changeTaskAssignment(command);
    assert.equal(
      writes(e).length,
      before,
      "Verified target must not be mutated again",
    );
    assert.equal(e.task.id, "task-1");
    assert.equal(e.task.assignee, "new-user");
    assert.equal(e.vars.get("worker"), "new-user");
  }
});
test("task, process, definition, assignee or binding conflicts reject before any mutation", async () => {
  const changes = [
    (e) => {
      e.history = [];
    },
    (e) => {
      e.history.push({ ...e.history[0] });
    },
    (e) => {
      e.history[0].id = "other-process";
    },
    (e) => {
      e.history[0].processDefinitionId = "other-definition";
    },
    (e) => {
      e.task = null;
    },
    (e) => {
      e.task.id = "other-task";
    },
    (e) => {
      e.task.taskDefinitionKey = "approve";
    },
    (e) => {
      e.task.processInstanceId = "other-process";
    },
    (e) => {
      e.task.assignee = "unrelated-user";
    },
    (e) => {
      e.vars.set("worker", "unrelated-user");
    },
  ];
  for (const change of changes) {
    const e = new Engine();
    change(e);
    await assert.rejects(
      e.changeTaskAssignment(command),
      (err) =>
        err.status === 409 && err.code === "WORKFLOW_ASSIGNMENT_CONFLICT",
    );
    assert.equal(writes(e).length, 0);
  }
});
test("all bindings are validated before any writes, and a future participant can change without moving the active task", async () => {
  const e = new Engine();
  await assert.rejects(
    e.changeTaskAssignment({
      ...command,
      bindings: [
        ...command.bindings,
        { name: "reviewer", expectedValue: "wrong", value: "reviewer-2" },
      ],
    }),
  );
  assert.equal(writes(e).length, 0);
  const result = await e.changeTaskAssignment({
    ...command,
    assignee: "old-user",
    bindings: [
      { name: "reviewer", expectedValue: "reviewer-1", value: "reviewer-2" },
    ],
  });
  assert.equal(result.assignee, "old-user");
  assert.equal(e.vars.get("reviewer"), "reviewer-2");
  assert.equal(e.vars.get("worker"), "old-user");
  assert.equal(writes(e).length, 1);
});
test("assignment input is bounded and cannot supply arbitrary engine paths or duplicate bindings", () => {
  assert.equal(taskAssignmentSchema.safeParse(command).success, true);
  for (const patch of [
    { taskId: "../escape" },
    { path: "runtime/tasks" },
    { bindings: [] },
    { bindings: [...command.bindings, ...command.bindings] },
    { bindings: [{ name: "../escape", expectedValue: "", value: "x" }] },
  ])
    assert.equal(
      taskAssignmentSchema.safeParse({ ...command, ...patch }).success,
      false,
    );
});

test("an unclaimed engine task can be assigned while preserving its task identity", async () => {
  const e = new Engine();
  e.task.assignee = null;
  e.vars.set("worker", "");
  const result = await e.changeTaskAssignment({
    ...command,
    expectedAssignee: null,
    bindings: [{ name: "worker", expectedValue: "", value: "new-user" }],
  });
  assert.equal(result.id, "task-1");
  assert.equal(result.assignee, "new-user");
  assert.equal(e.vars.get("worker"), "new-user");
});
