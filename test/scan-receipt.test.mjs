// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { test } from "node:test";
import { RemoteEvidenceStore } from "../dist/connector-evidence-client.js";
import assert from "node:assert/strict";
import {
  scanQuarantinedObject,
  validateScanReceipt,
} from "../dist/scan-object.js";
import { checksum } from "../dist/storage.js";
const data = Buffer.from("synthetic file"),
  hash = checksum(data),
  file = { object_key: "case/file", checksum: hash, size: data.length };
const receipt = {
  id: "11111111-1111-4111-8111-111111111111",
  clientId: "client-a",
  objectKey: file.object_key,
  objectVersion: hash,
  checksum: hash,
  size: data.length,
  scanVersion: "core-scanner-v2",
  scannedAt: "2026-11-06T10:00:00.000Z",
};
const scanner = {
  scan: async () => ({
    clean: true,
    message: "clean",
    version: "preflight-v1",
  }),
};
test("v1 store keeps the existing scan contract and no invented receipt", async () => {
  let promoted = 0;
  const result = await scanQuarantinedObject(
    file,
    {
      get: async () => data,
      promote: async () => {
        promoted++;
      },
    },
    scanner,
  );
  assert.deepEqual(result, {
    status: "clean",
    message: "clean",
    version: "preflight-v1",
  });
  assert.equal(promoted, 1);
});
test("v2 stores the authoritative Core receipt bound to the exact file and authenticated client", async () => {
  let promotes = 0;
  const store = {
    supportsScanReceipts: true,
    clientId: "client-a",
    get: async () => data,
    promote: async () => assert.fail("legacy promote must not be used"),
    promoteWithReceipt: async (key, bytes) => {
      assert.equal(key, file.object_key);
      assert.ok(bytes.equals(data));
      promotes++;
      return receipt;
    },
  };
  const result = await scanQuarantinedObject(
    { ...file, receipt_required: true },
    store,
    scanner,
  );
  assert.equal(result.status, "clean");
  assert.equal(result.version, "core-scanner-v2");
  assert.deepEqual(result.receipt, receipt);
  assert.equal(promotes, 1);
});
test("wrong content, identity, object, version, scanner metadata or receipt shape cannot mark a file clean", async () => {
  const tampered = [
    { clientId: "client-b" },
    { objectKey: "other/file" },
    { checksum: "0".repeat(64) },
    { objectVersion: "0".repeat(64) },
    { size: data.length + 1 },
    { id: "invalid" },
    { scanVersion: "" },
    { scanVersion: "injected\nline" },
    { scannedAt: "not-a-date" },
  ];
  for (const changes of tampered) {
    const store = {
      supportsScanReceipts: true,
      clientId: "client-a",
      get: async () => data,
      promoteWithReceipt: async () => ({ ...receipt, ...changes }),
    };
    await assert.rejects(
      scanQuarantinedObject(
        { ...file, receipt_required: true },
        store,
        scanner,
      ),
      { code: "FILE_RECEIPT_INVALID" },
    );
  }
  assert.throws(() => validateScanReceipt(null, file), {
    code: "FILE_RECEIPT_INVALID",
  });
});
test("required receipt has no silent v1 fallback; unavailable capability and promotion failures stay errors", async () => {
  await assert.rejects(
    scanQuarantinedObject(
      { ...file, receipt_required: true },
      { get: async () => assert.fail("must reject before reading") },
      scanner,
    ),
    { code: "FILE_RECEIPT_UNAVAILABLE" },
  );
  await assert.rejects(
    scanQuarantinedObject(
      file,
      { supportsScanReceipts: true, get: async () => data },
      scanner,
    ),
    { code: "FILE_RECEIPT_UNAVAILABLE" },
  );
  await assert.rejects(
    scanQuarantinedObject(
      file,
      {
        supportsScanReceipts: true,
        clientId: "client-a",
        get: async () => data,
        promoteWithReceipt: async () => {
          throw new Error("promotion failed");
        },
      },
      scanner,
    ),
    /promotion failed/,
  );
});
test("infected and checksum-mismatched content cannot obtain a clean receipt", async () => {
  let called = false;
  const store = {
    supportsScanReceipts: true,
    clientId: "client-a",
    get: async () => data,
    promoteWithReceipt: async () => {
      called = true;
      return receipt;
    },
  };
  const infected = await scanQuarantinedObject(file, store, {
    scan: async () => ({
      clean: false,
      message: "infected",
      version: "preflight-v1",
    }),
  });
  assert.equal(infected.status, "rejected");
  assert.equal(infected.receipt, undefined);
  assert.equal(called, false);
  const mismatch = await scanQuarantinedObject(
    { ...file, checksum: "0".repeat(64) },
    store,
    scanner,
  );
  assert.equal(mismatch.status, "rejected");
  assert.equal(called, false);
});

test('SDK rejects a receipt from another client before returning it to a caller',async()=>{
  let calls=0;
  const connection={contractVersion:'2.0',clientId:'client-a',request:async()=>{calls++;return {...receipt,clientId:'client-b'};}};
  const store=new RemoteEvidenceStore(connection);
  await assert.rejects(store.promoteWithReceipt(file.object_key,data),{code:'CONNECTOR_RECEIPT_INVALID',name:'CoreConnectorError'});
  assert.equal(calls,1);
  connection.request=async()=>receipt;
  assert.deepEqual(await store.promoteWithReceipt(file.object_key,data),receipt);
});
