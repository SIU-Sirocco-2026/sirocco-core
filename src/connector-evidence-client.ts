// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { checksum, type EvidenceStore } from "./storage.js";
import { validateScanReceipt } from "./scan-object.js";
import type { VirusScanner } from "./scanner.js";
import { CoreConnectorClient, CoreConnectorError } from "./connector-client.js";
export type ConnectorScanReceipt = import("./storage.js").VerifiedScanReceipt;

export class RemoteEvidenceStore implements EvidenceStore {
  constructor(private readonly core: CoreConnectorClient) {}
  get supportsScanReceipts() {
    return this.core.contractVersion === "2.0";
  }
  get clientId() {
    return this.core.clientId;
  }
  async ready() {
    await this.core.request("/ready");
  }
  async put(key: string, data: Buffer) {
    await this.core.request("/objects", data, { "X-Core-Object": key });
  }
  async get(key: string, clean = false): Promise<Buffer> {
    return this.core.request(
      "/objects",
      undefined,
      { "X-Core-Object": key, "X-Core-Clean": String(clean) },
      true,
    );
  }
  async promote(key: string, data: Buffer) {
    await this.core.request("/objects/promote", data, { "X-Core-Object": key });
  }
  async promoteWithReceipt(
    key: string,
    data: Buffer,
  ): Promise<ConnectorScanReceipt> {
    if (this.core.contractVersion !== "2.0")
      throw new CoreConnectorError(
        "CONNECTOR_UNSUPPORTED_OPERATION",
        "Scan receipts require connector contract 2.0",
      );
    const receipt=await this.core.request('/objects/promote',data,{'X-Core-Object':key});
    try {
      return validateScanReceipt(receipt,{object_key:key,checksum:checksum(data),size:data.length},this.core.clientId);
    } catch {
      throw new CoreConnectorError('CONNECTOR_RECEIPT_INVALID','Core receipt does not match the uploaded file and authenticated client');
    }
  }
  async receipt(key: string): Promise<ConnectorScanReceipt> {
    if (this.core.contractVersion !== "2.0")
      throw new CoreConnectorError(
        "CONNECTOR_UNSUPPORTED_OPERATION",
        "Scan receipts require connector contract 2.0",
      );
    return this.core.request("/objects/receipt", undefined, {
      "X-Core-Object": key,
    });
  }
}
export class RemoteVirusScanner implements VirusScanner {
  constructor(private readonly core: CoreConnectorClient) {}
  async scan(data: Buffer) {
    return this.core.request("/scan", data);
  }
  async version() {
    return (await this.core.request("/scan/version")).version as string;
  }
}
