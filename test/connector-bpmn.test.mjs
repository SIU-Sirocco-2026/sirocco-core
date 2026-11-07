// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { test } from "node:test";
import assert from "node:assert/strict";
import { validateConnectorBpmn } from "../dist/connector-bpmn.js";
const expr = "$" + "{worker}";
const xml =
  '<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:flowable="http://flowable.org/bpmn" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" targetNamespace="urn:fixture"><process id="two-step" isExecutable="true"><startEvent id="start"/><sequenceFlow id="f1" sourceRef="start" targetRef="review"/><userTask id="review" name="Review" flowable:assignee="' +
  expr +
  '"/><sequenceFlow id="f2" sourceRef="review" targetRef="end"/><endEvent id="end"/></process></definitions>';
test("declarative BPMN accepts a client-owned human workflow", () =>
  assert.deepEqual(validateConnectorBpmn(xml), { processKey: "two-step" }));
test("shared engine rejects invocation of other definitions, code, listeners, external XML and arbitrary EL", () => {
  for (const unsupported of [
    xml
      .replace("<userTask", '<callActivity calledElement="another-app"')
      .replace('/><sequenceFlow id="f2"', '/><sequenceFlow id="f2"'),
    xml.replace("<userTask", '<serviceTask flowable:class="evil.Class"'),
    xml.replace("<userTask", '<scriptTask scriptFormat="javascript"'),
    xml.replace("<userTask", '<userTask flowable:taskListener="evil"'),
    xml.replace(
      'flowable:assignee="' + expr + '"',
      'flowable:assignee="' + ("$" + "{execution.getClass()}") + '"',
    ),
    xml.replace(
      'flowable:assignee="' + expr + '"',
      'flowable:assignee="' + ("$" + "{bean.run()}") + '"',
    ),
    xml.replace("http://flowable.org/bpmn", "http://attacker.invalid"),
    '<!DOCTYPE definitions SYSTEM "file:///etc/passwd">' + xml,
    '<?xml-stylesheet href="http://attacker.invalid"?>' + xml,
    xml.replace(
      '<startEvent id="start"/>',
      '<startEvent id="start"><messageEventDefinition messageRef="other-client"/></startEvent>',
    ),
    xml.replace('targetRef="end"', 'targetRef="outside"'),
    xml.replace('id="end"', 'id="start"'),
    xml.replace(
      '<sequenceFlow id="f2"',
      '<extensionElements/><sequenceFlow id="f2"',
    ),
  ])
    assert.throws(() => validateConnectorBpmn(unsupported), {
      code: "UNSUPPORTED_WORKFLOW",
    });
});
