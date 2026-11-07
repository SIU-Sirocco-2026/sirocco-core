// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { HttpError } from "./errors.js";
// Deliberately small workflow language. Do not pass arbitrary EL, listeners, call activities,
// messages, scripts, beans or external imports to a shared engine.
const attributes: Record<string, readonly string[]> = {
  definitions: ["xmlns", "xmlns:xsi", "xmlns:flowable", "targetNamespace"],
  process: ["id", "name", "isExecutable"],
  startEvent: ["id", "name"],
  endEvent: ["id", "name"],
  userTask: [
    "id",
    "name",
    "flowable:assignee",
    "flowable:candidateGroups",
    "flowable:dueDate",
  ],
  sequenceFlow: ["id", "name", "sourceRef", "targetRef"],
  exclusiveGateway: ["id", "name", "default"],
  conditionExpression: ["xsi:type"],
};
const children: Record<string, readonly string[]> = {
  definitions: ["process"],
  process: [
    "startEvent",
    "endEvent",
    "userTask",
    "sequenceFlow",
    "exclusiveGateway",
  ],
  sequenceFlow: ["conditionExpression"],
};
const id = /^[a-zA-Z][a-zA-Z0-9_-]{0,119}$/;
const variable = /^[a-zA-Z][a-zA-Z0-9_]{0,79}$/;
const reserved = new Set([
  "execution",
  "task",
  "processEngineConfiguration",
  "authenticatedUserId",
]);
function reject(): never {
  throw new HttpError(
    400,
    "UNSUPPORTED_WORKFLOW",
    "Workflow is outside the supported declarative BPMN subset.",
  );
}
export function validateConnectorBpmn(xml: string) {
  if (
    xml.length > 200000 ||
    /<!DOCTYPE|<!ENTITY|<\?(?!xml\s)|schemaLocation/i.test(xml)
  )
    reject();
  if (XMLValidator.validate(xml) !== true) reject();
  const tree = new XMLParser({
    ignoreAttributes: false,
    parseTagValue: false,
    parseAttributeValue: false,
    trimValues: true,
  }).parse(xml);
  if (
    !tree.definitions ||
    Array.isArray(tree.definitions) ||
    Object.keys(tree).some((k) => k !== "definitions" && k !== "?xml")
  )
    reject();
  const defs = tree.definitions;
  if (
    defs["@_xmlns"] !== "http://www.omg.org/spec/BPMN/20100524/MODEL" ||
    (defs["@_xmlns:flowable"] &&
      defs["@_xmlns:flowable"] !== "http://flowable.org/bpmn") ||
    (defs["@_xmlns:xsi"] &&
      defs["@_xmlns:xsi"] !== "http://www.w3.org/2001/XMLSchema-instance")
  )
    reject();
  if (
    !defs.process ||
    Array.isArray(defs.process) ||
    defs.process["@_isExecutable"] !== "true" ||
    !id.test(defs.process["@_id"] ?? "")
  )
    reject();
  const seen = new Set<string>();
  const elements: { tag: string; value: any }[] = [];
  function walk(tag: string, value: any) {
    if (typeof value === "string") {
      if (value.trim()) reject();
      return;
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) reject();
    if (value["@_id"]) {
      if (!id.test(value["@_id"]) || seen.has(value["@_id"])) reject();
      seen.add(value["@_id"]);
    }
    elements.push({ tag, value });
    for (const [key, item] of Object.entries(value)) {
      if (key.startsWith("@_")) {
        const attr = key.slice(2);
        if (
          !attributes[tag]?.includes(attr) ||
          typeof item !== "string" ||
          item.length > 2000
        )
          reject();
        if (attr.startsWith("flowable:")) {
          const match = /^\$\{([a-zA-Z][a-zA-Z0-9_]{0,79})\}$/.exec(item);
          if (!match || !variable.test(match[1]!) || reserved.has(match[1]!))
            reject();
        } else if (/\$\{|#\{/.test(item)) reject();
        if (
          tag === "conditionExpression" &&
          attr === "xsi:type" &&
          item !== "tFormalExpression"
        )
          reject();
      } else if (key === "#text" && tag === "conditionExpression") {
        if (typeof item !== "string") reject();
        const match =
          /^\$\{([a-zA-Z][a-zA-Z0-9_]{0,79})\s*(?:==|!=)\s*(?:true|false|''|'[a-zA-Z0-9 _-]{1,100}')\}$/.exec(
            item,
          );
        if (!match || reserved.has(match[1]!)) reject();
      } else {
        if (!children[tag]?.includes(key)) reject();
        for (const child of Array.isArray(item) ? item : [item])
          walk(key, child);
      }
    }
    if (tag === "conditionExpression" && !value["#text"]) reject();
  }
  walk("definitions", defs);
  const nodes = new Set(
    elements
      .filter((e) =>
        ["startEvent", "endEvent", "userTask", "exclusiveGateway"].includes(
          e.tag,
        ),
      )
      .map((e) => e.value["@_id"]),
  );
  if (
    nodes.has(undefined) ||
    elements.filter((e) => e.tag === "startEvent").length !== 1 ||
    !elements.some((e) => e.tag === "endEvent")
  )
    reject();
  const flows = new Set(
    elements
      .filter((e) => e.tag === "sequenceFlow")
      .map((e) => e.value["@_id"]),
  );
  for (const { tag, value } of elements) {
    if (
      tag === "sequenceFlow" &&
      (!nodes.has(value["@_sourceRef"]) ||
        !nodes.has(value["@_targetRef"]) ||
        !value["@_id"])
    )
      reject();
    if (
      tag === "exclusiveGateway" &&
      value["@_default"] &&
      !flows.has(value["@_default"])
    )
      reject();
  }
  return { processKey: defs.process["@_id"] as string };
}
