// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import {
  CONNECTOR_CONTRACT_VERSION,
  connectorContract,
  scopedConnectorContract,
} from "./connector-contract.js";

import {
  connectorMutation,
  connectorCommandHeaders,
} from "./connector-command.js";

export class CoreConnectorError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status?: number,
    public readonly retryable = false,
    public readonly missingCapabilities: readonly string[] = [],
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "CoreConnectorError";
  }
}

function connectorRetryDelay(response: Response): number | undefined {
  const now = Date.now();
  const retryAfter = response.headers.get("Retry-After") ?? "";
  const delay = /^\d+$/.test(retryAfter)
    ? Number(retryAfter) * 1000
    : Math.max(0, Date.parse(retryAfter) - now);
  const valid = (ms: number) =>
    Number.isSafeInteger(ms) && ms <= 8640000000000000 - now;
  if (valid(delay)) return delay;

  // APISIX báo số giây còn lại của hạn mức trên phản hồi 429.
  const reset = response.headers.get("X-RateLimit-Reset") ?? "";
  const resetDelay = Math.ceil(Number(reset) * 1000);
  if (response.status === 429 && /^\d+(?:\.\d+)?$/.test(reset) && valid(resetDelay))
    return resetDelay;
}

export interface ConnectorClientOptions {
  contractVersion?: "1.0" | "2.0";
  expectedClientId?: string;
  discoveryTimeoutMs?: number;
  requestTimeoutMs?: number;
  requiredCapabilities?: readonly string[];
}

/** Server credential only. The caller still authorizes its users and owns durable commands.
 * No automatic mutation retry: a timeout may follow a committed remote effect.
 */
export class CoreConnectorClient {
  private negotiation?: Promise<void>;
  private negotiatedClientId?: string;
  private negotiatedServiceReadiness = false;
  get clientId() {
    return this.negotiatedClientId;
  }
  get supportsServiceReadiness() {
    return this.negotiatedServiceReadiness;
  }
  readonly contractVersion: "1.0" | "2.0";
  private readonly discoveryTimeout: number;
  private readonly requestTimeout: number;
  private readonly capabilities: readonly string[];
  private readonly expectedClientId?: string;
  constructor(
    private readonly base: string,
    private readonly token: string,
    options: ConnectorClientOptions = {},
  ) {
    let url: URL;
    try {
      url = new URL(base);
    } catch {
      throw new CoreConnectorError(
        "CONNECTOR_CONFIGURATION",
        "Invalid Core connector configuration",
      );
    }
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/api/core/connector" ||
      token.length < 32
    )
      throw new CoreConnectorError(
        "CONNECTOR_CONFIGURATION",
        "Invalid Core connector configuration",
      );
    this.contractVersion =
      options.contractVersion ?? CONNECTOR_CONTRACT_VERSION;
    this.expectedClientId = options.expectedClientId;
    if (this.expectedClientId !== undefined &&
        (this.contractVersion !== "2.0" || !/^[a-z][a-z0-9_-]{0,39}$/.test(this.expectedClientId)))
      throw new CoreConnectorError("CONNECTOR_CONFIGURATION", "Mã ứng dụng cần connector v2 và định dạng hợp lệ.");
    if (!["1.0", "2.0"].includes(this.contractVersion))
      throw new CoreConnectorError(
        "CONNECTOR_CONFIGURATION",
        "Invalid connector contract version",
      );
    this.discoveryTimeout = options.discoveryTimeoutMs ?? 5000;
    this.requestTimeout = options.requestTimeoutMs ?? 45000;
    for (const timeout of [this.discoveryTimeout, this.requestTimeout])
      if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 120000)
        throw new CoreConnectorError(
          "CONNECTOR_CONFIGURATION",
          "Invalid connector timeout",
        );
    this.capabilities =
      options.requiredCapabilities ??
      (this.contractVersion === "2.0"
        ? scopedConnectorContract().capabilities.filter(capability => !capability.startsWith("records."))
        : connectorContract().capabilities);
  }

  /** Single-flight discovery. Failed discovery is never cached; no blind legacy fallback. */
  async negotiate(): Promise<void> {
    if (!this.negotiation) {
      const pending = this.discover();
      this.negotiation = pending;
      void pending.catch(() => {
        if (this.negotiation === pending) this.negotiation = undefined;
      });
    }
    return this.negotiation;
  }

  private async discover() {
    const result = await this.send(
      "/contract",
      undefined,
      {},
      false,
      this.discoveryTimeout,
    );
    if (
      !result ||
      typeof result !== "object" ||
      result.contract !== "sirocco.connector" ||
      result.version !== this.contractVersion ||
      result.authentication !== "server-credential" ||
      result.isolation !==
        (this.contractVersion === "2.0"
          ? "application-resources"
          : "single-trusted-application") ||
      !Array.isArray(result.capabilities) ||
      !result.capabilities.every((v: unknown) => typeof v === "string")
    )
      throw new CoreConnectorError(
        "CONNECTOR_CONTRACT_INCOMPATIBLE",
        "Core connector contract is incompatible",
      );
    if (this.contractVersion === "2.0") {
      if (
        typeof result.clientId !== "string" ||
        !/^[a-z][a-z0-9_-]{0,39}$/.test(result.clientId)
      )
        throw new CoreConnectorError(
          "CONNECTOR_CONTRACT_INCOMPATIBLE",
          "Core connector client identity is missing or invalid",
        );
      if (this.expectedClientId && result.clientId !== this.expectedClientId)
        throw new CoreConnectorError("CONNECTOR_CLIENT_MISMATCH", "Credential thuộc ứng dụng khác với cấu hình.");
    }
    const missing = this.capabilities.filter(capability => !result.capabilities.includes(capability));
    if (missing.length)
      throw new CoreConnectorError("CONNECTOR_CAPABILITY_MISSING",
        "Core connector is missing a required capability", undefined, false, missing);
    if (this.contractVersion === "2.0") {
      this.negotiatedClientId = result.clientId;
      this.negotiatedServiceReadiness = result.serviceReadiness === true;
    }
  }

  async request(
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
    binary = false,
  ) {
    if (
      (!/^\/[a-z][a-z0-9/-]*$/.test(path) &&
        !/^\/operations\/[a-zA-Z0-9_-]{16,100}$/.test(path) &&
        !/^\/records\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*(?:\?(?:after|before)=[a-z0-9_-]+)?$/.test(path)) ||
      path.includes("//")
    )
      throw new CoreConnectorError(
        "CONNECTOR_CONFIGURATION",
        "Invalid connector path",
      );
    for (const name of Object.keys(headers))
      if (
        ["authorization", "x-core-contract-version", "content-type"].includes(
          name.toLowerCase(),
        )
      )
        throw new CoreConnectorError(
          "CONNECTOR_CONFIGURATION",
          "Reserved connector header",
        );
    await this.negotiate();
    const action =
      this.contractVersion === "2.0"
        ? connectorMutation(path, body)
        : undefined;
    const merged = action
      ? { ...connectorCommandHeaders(action), ...headers }
      : headers;
    return this.send(path, body, merged, binary, this.requestTimeout);
  }

  private async send(
    path: string,
    body: unknown,
    headers: Record<string, string>,
    binary: boolean,
    timeout: number,
  ): Promise<any> {
    const signal = AbortSignal.timeout(timeout);
    try {
      const response = await fetch(this.base + path, {
        method: body === undefined ? "GET" : "POST",
        redirect: "manual",
        headers: {
          ...headers,
          Authorization: "Bearer " + this.token,
          "X-Core-Contract-Version": this.contractVersion,
          ...(body === undefined
            ? {}
            : {
                "Content-Type": Buffer.isBuffer(body)
                  ? "application/octet-stream"
                  : "application/json",
              }),
        },
        body:
          body === undefined
            ? undefined
            : Buffer.isBuffer(body)
              ? new Uint8Array(body).buffer
              : JSON.stringify(body),
        signal,
      });
      if (!response.ok) {
        const retryable = response.status === 429 || response.status >= 500;
        const retryAfterMs = retryable ? connectorRetryDelay(response) : undefined;
        // Never relay arbitrary upstream text: it may contain secrets or proxy diagnostics.
        let code = "CONNECTOR_HTTP_" + response.status;
        try {
          const raw = await response.text();
          const value = raw.length <= 65536 ? JSON.parse(raw) : undefined;
          if (
            typeof value?.error?.code === "string" &&
            /^[A-Z][A-Z0-9_]{0,79}$/.test(value.error.code)
          )
            code = value.error.code;
        } catch {
          /* A non-JSON proxy error is still an HTTP error. */
        }
        throw new CoreConnectorError(
          code,
          "Core connector HTTP " + response.status,
          response.status,
          retryable,
          undefined,
          retryAfterMs,
        );
      }
      if (binary) return Buffer.from(await response.arrayBuffer());
      const raw = await response.text();
      if (path === "/contract" && raw.length > 65536)
        throw new CoreConnectorError(
          "CONNECTOR_CONTRACT_INCOMPATIBLE",
          "Core connector contract is too large",
        );
      try {
        return JSON.parse(raw);
      } catch {
        throw new CoreConnectorError(
          "CONNECTOR_RESPONSE_INVALID",
          "Core connector returned invalid JSON",
        );
      }
    } catch (error) {
      if (error instanceof CoreConnectorError) throw error;
      throw new CoreConnectorError(
        signal.aborted ? "CONNECTOR_TIMEOUT" : "CONNECTOR_UNAVAILABLE",
        signal.aborted
          ? "Core connector request timed out; remote outcome may need reconciliation"
          : "Core connector unavailable",
        undefined,
        true,
      );
    }
  }
}
