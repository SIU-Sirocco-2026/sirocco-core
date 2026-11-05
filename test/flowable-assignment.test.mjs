// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Flowable } from "../dist/workflow.js";
const endpoint = process.env.FLOWABLE_TEST_URL;
test(
  "Flowable 7.2 assignment keeps task identity, persists future participants and reconciles a lost response",
  { skip: !endpoint },
  async () => {
    assert.equal(process.env.FLOWABLE_TEST_SCOPE, "isolated-business-check");
    assert.equal(new URL(endpoint).hostname, "127.0.0.1");
    const engine = new Flowable(
      endpoint,
      process.env.FLOWABLE_TEST_USER,
      process.env.FLOWABLE_TEST_PASSWORD,
    );
    await engine.ready();
    const id = "assignmentCheck" + randomUUID().replaceAll("-", "");
    const xml =
      '<?xml version="1.0" encoding="UTF-8"?><definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:flowable="http://flowable.org/bpmn" targetNamespace="siroccoAssignmentChecks"><process id="' +
      id +
      '" isExecutable="true"><startEvent id="start"/><sequenceFlow id="a" sourceRef="start" targetRef="repair"/><userTask id="repair" name="Synthetic work" flowable:assignee="' +
      "$" +
      '{worker}"/><sequenceFlow id="b" sourceRef="repair" targetRef="review"/><userTask id="review" name="Synthetic review" flowable:assignee="' +
      "$" +
      '{reviewer}"/><sequenceFlow id="c" sourceRef="review" targetRef="end"/><endEvent id="end"/></process></definitions>';
    const definition = await engine.deployXml(xml, id);
    for (const loseResponse of [false, true]) {
      const key = "assignment-check-" + randomUUID();
      const instance = await engine.startWithVariables(definition, key, {
        worker: "old-worker",
        reviewer: "reviewer-1",
      });
      const original = (await engine.tasks(instance.id))[0];
      const command = {
        businessKey: key,
        processId: instance.id,
        definitionId: definition,
        taskId: original.id,
        taskKey: "repair",
        expectedAssignee: "old-worker",
        assignee: "new-worker",
        bindings: [
          { name: "worker", expectedValue: "old-worker", value: "new-worker" },
        ],
      };
      if (loseResponse) {
        class UncertainEngine extends Flowable {
          async request(path, init = {}) {
            const result = await super.request(path, init);
            if (
              this.inject &&
              path === "runtime/tasks/" + original.id &&
              init.method === "PUT"
            ) {
              this.inject = false;
              throw Error("Injected lost assignment response");
            }
            return result;
          }
        }
        const uncertain = new UncertainEngine(
          endpoint,
          process.env.FLOWABLE_TEST_USER,
          process.env.FLOWABLE_TEST_PASSWORD,
        );
        uncertain.inject = true;
        await assert.rejects(
          uncertain.changeTaskAssignment(command),
          /Injected lost/,
        );
      }
      const updated = await engine.changeTaskAssignment(command);
      assert.equal(updated.id, original.id);
      assert.equal(updated.assignee, "new-worker");
      assert.equal(await engine.taskEnded(original.id, instance.id), false);
      await engine.changeTaskAssignment({
        ...command,
        expectedAssignee: "new-worker",
        bindings: [
          {
            name: "reviewer",
            expectedValue: "reviewer-1",
            value: "reviewer-2",
          },
        ],
      });
      assert.equal((await engine.tasks(instance.id))[0].id, original.id);
      await engine.complete(original.id);
      const review = (await engine.tasks(instance.id))[0];
      assert.equal(review.taskDefinitionKey, "review");
      assert.equal(review.assignee, "reviewer-2");
      await assert.rejects(
        engine.changeTaskAssignment(command),
        (err) => err.status === 409,
      );
      assert.equal((await engine.tasks(instance.id))[0].id, review.id);
      await engine.complete(review.id);
      assert.equal(await engine.finished(instance.id), true);
    }
  },
);
