// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { z } from "zod";
import { HttpError } from "./errors.js";
import type { VirusScanner } from "./scanner.js";
import {
  checksum,
  MAX_FILE_SIZE,
  type EvidenceStore,
  type VerifiedScanReceipt,
} from "./storage.js";
const receiptSchema = z.object({
  id: z.uuid(),
  clientId: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/),
  objectKey: z.string().min(1).max(500),
  objectVersion: z.string().regex(/^[a-f0-9]{64}$/),
  checksum: z.string().regex(/^[a-f0-9]{64}$/),
  size: z.number().int().min(1).max(MAX_FILE_SIZE),
  scanVersion: z
    .string()
    .min(1)
    .max(500)
    .regex(/^[^\x00-\x1f]+$/),
  scannedAt: z
    .string()
    .refine(
      (v) => /^\d{4}-\d{2}-\d{2}T/.test(v) && Number.isFinite(Date.parse(v)),
    ),
});
type FileIdentity = {
  object_key: string;
  checksum: string;
  size: number;
  receipt_required?: boolean;
};
export function validateScanReceipt(
  value: unknown,
  file: FileIdentity,
  expectedClientId?: string,
): VerifiedScanReceipt {
  const parsed = receiptSchema.safeParse(value);
  if (
    !parsed.success ||
    parsed.data.objectKey !== file.object_key ||
    parsed.data.checksum !== file.checksum ||
    parsed.data.objectVersion !== file.checksum ||
    parsed.data.size !== file.size ||
    (expectedClientId && parsed.data.clientId !== expectedClientId)
  )
    throw new HttpError(
      409,
      "FILE_RECEIPT_INVALID",
      "Core scan receipt does not match the registered file.",
    );
  return parsed.data;
}
export async function scanQuarantinedObject(
  file: FileIdentity,
  store: EvidenceStore,
  scanner: VirusScanner,
) {
  if (file.receipt_required && !store.supportsScanReceipts)
    throw new HttpError(
      503,
      "FILE_RECEIPT_UNAVAILABLE",
      "The configured file store cannot verify this file contract.",
    );
  const data = await store.get(file.object_key);
  if (checksum(data) !== file.checksum || data.length !== file.size)
    return {
      status: "rejected",
      message: "Checksum không khớp tệp đã nhận",
      version: "integrity-check-v1",
    };
  const result = await scanner.scan(data);
  if (result.clean && store.supportsScanReceipts) {
    if (!store.promoteWithReceipt || !store.clientId)
      throw new HttpError(
        503,
        "FILE_RECEIPT_UNAVAILABLE",
        "Core receipt capability is unavailable.",
      );
    const receipt = validateScanReceipt(
      await store.promoteWithReceipt(file.object_key, data),
      file,
      store.clientId,
    );
    return {
      status: "clean",
      message: result.message,
      version: receipt.scanVersion,
      receipt,
    };
  }
  if (result.clean) await store.promote(file.object_key, data);
  return {
    status: result.clean ? "clean" : "rejected",
    message: result.message,
    version: result.version,
  };
}
