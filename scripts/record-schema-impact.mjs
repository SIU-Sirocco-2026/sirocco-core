// SPDX-License-Identifier: Apache-2.0
import { readFile, stat } from "node:fs/promises";
import { recordSchemaInput } from "../dist/connector-records.js";

const [currentPath, proposedPath, ...extra] = process.argv.slice(2);
try {
  if (!currentPath || !proposedPath || extra.length)
    throw new Error("Dùng record-schema-impact.mjs CURRENT.json PROPOSED.json.");
  const [current, proposed] = await Promise.all([currentPath, proposedPath].map(async path => {
    if ((await stat(path)).size > 16_384) throw new Error("Tệp schema vượt 16 KiB.");
    const bytes = await readFile(path);
    if (bytes.length > 16_384) throw new Error("Tệp schema vượt 16 KiB.");
    return recordSchemaInput.parse(JSON.parse(bytes.toString("utf8")));
  }));
  if (proposed.version <= current.version) throw new Error("Phiên bản đề xuất phải mới hơn phiên bản hiện tại.");
  const differences = [];
  for (const [field, previous] of Object.entries(current.fields)) {
    const next = Object.hasOwn(proposed.fields, field) ? proposed.fields[field] : undefined;
    if (!next) differences.push({ field, action: "removed", requiresReview: true });
    else {
      if (previous.type !== next.type)
        differences.push({ field, action: "type-changed", from: previous.type, to: next.type, requiresReview: true });
      if (previous.required !== next.required)
        differences.push({ field, action: "required-changed", from: previous.required, to: next.required, requiresReview: next.required });
    }
  }
  for (const [field, next] of Object.entries(proposed.fields)) {
    if (!Object.hasOwn(current.fields, field))
      differences.push({ field, action: "added", requiresReview: next.required });
  }
  if (current.requireEvidence !== proposed.requireEvidence)
    differences.push({ action: "evidence-requirement-changed", from: current.requireEvidence, to: proposed.requireEvidence,
      requiresReview: proposed.requireEvidence });
  console.log(JSON.stringify({ currentVersion: current.version, proposedVersion: proposed.version,
    requiresWriterReview: differences.some(change => change.requiresReview), differences }, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
