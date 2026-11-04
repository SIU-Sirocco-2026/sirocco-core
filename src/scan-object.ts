// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import type { VirusScanner } from "./scanner.js";
import { checksum, type EvidenceStore } from "./storage.js";

export async function scanQuarantinedObject(
  file: { object_key: string; checksum: string; size: number },
  store: EvidenceStore,
  scanner: VirusScanner,
) {
  const data = await store.get(file.object_key);
  if (checksum(data) !== file.checksum || data.length !== file.size) {
    return {
      status: "rejected",
      message: "Checksum không khớp tệp đã nhận",
      version: "integrity-check-v1",
    };
  }
  const result = await scanner.scan(data);
  if (result.clean) await store.promote(file.object_key, data);
  return {
    status: result.clean ? "clean" : "rejected",
    message: result.message,
    version: result.version,
  };
}
