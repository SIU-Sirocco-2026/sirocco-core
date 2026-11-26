// SPDX-License-Identifier: Apache-2.0
import { HttpError } from "./errors.js";

export type IdentityUser = {
  id: string;
  username: string;
  enabled: boolean;
  attributes?: Record<string, string[]>;
};
export interface IdentityProvider {
  readonly configured: boolean;
  find(username: string): Promise<IdentityUser | undefined>;
  get(id: string): Promise<IdentityUser>;
  create(input: {
    username: string;
    displayName: string;
    email: string;
    password: string;
    requestId: string;
    clientId: string;
  }): Promise<void>;
  enabled(id: string, enabled: boolean): Promise<void>;
  logout(id: string): Promise<void>;
}

/** Only Core holds this realm service credential. Never forward it to applications. */
export class KeycloakIdentityProvider implements IdentityProvider {
  readonly configured: boolean;
  private token?: { value: string; until: number };
  private base: string;
  constructor(
    private environment = process.env,
    private transport: typeof fetch = fetch,
  ) {
    this.base = environment.IDENTITY_ADMIN_URL || "http://keycloak:8080";
    const url = new URL(this.base);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/"
    )
      throw new Error("Invalid identity administrator URL");
    this.base = url.origin;
    this.configured =
      !!environment.IDENTITY_ADMIN_CLIENT_ID &&
      !!environment.IDENTITY_ADMIN_CLIENT_SECRET;
  }
  private async accessToken() {
    if (!this.configured)
      throw new HttpError(
        503,
        "IDENTITY_NOT_CONFIGURED",
        "Core chưa được cấu hình dịch vụ quản lý danh tính.",
      );
    if (this.token && this.token.until > Date.now()) return this.token.value;
    let response: Response;
    try {
      response = await this.transport(
        this.base + "/realms/sirocco/protocol/openid-connect/token",
        {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(8000),
          body: new URLSearchParams({
            grant_type: "client_credentials",
            client_id: this.environment.IDENTITY_ADMIN_CLIENT_ID!,
            client_secret: this.environment.IDENTITY_ADMIN_CLIENT_SECRET!,
          }),
        },
      );
    } catch {
      throw new HttpError(
        503,
        "IDENTITY_UNAVAILABLE",
        "Chưa kết nối được dịch vụ danh tính của Core.",
      );
    }
    if (!response.ok)
      throw new HttpError(
        503,
        "IDENTITY_CREDENTIAL_REJECTED",
        "Core chưa có quyền quản lý danh tính. Liên hệ người vận hành.",
      );
    const result = await response.json();
    if (typeof result.access_token !== "string")
      throw new HttpError(
        503,
        "IDENTITY_INVALID_RESPONSE",
        "Phản hồi danh tính chưa hợp lệ.",
      );
    this.token = {
      value: result.access_token,
      until:
        Date.now() +
        Math.max(0, Math.min(Number(result.expires_in) || 30, 300) - 15) * 1000,
    };
    return this.token.value;
  }
  private async call(path: string, method = "GET", body?: unknown) {
    const token = await this.accessToken();
    let response: Response;
    try {
      response = await this.transport(
        this.base + "/admin/realms/sirocco" + path,
        {
          method,
          redirect: "error",
          signal: AbortSignal.timeout(8000),
          headers: {
            Authorization: "Bearer " + token,
            ...(body === undefined
              ? {}
              : { "Content-Type": "application/json" }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
      );
    } catch {
      throw new HttpError(
        503,
        "IDENTITY_OUTCOME_UNKNOWN",
        "Chưa xác nhận được kết quả tại Core. Giữ yêu cầu hiện tại và thử đồng bộ lại.",
      );
    }
    if (response.status === 409)
      throw new HttpError(
        409,
        "IDENTITY_USERNAME_EXISTS",
        "Tên đăng nhập hoặc email đã tồn tại tại Core.",
      );
    if (response.status === 400)
      throw new HttpError(
        400,
        "IDENTITY_INPUT_REJECTED",
        "Dịch vụ danh tính từ chối dữ liệu. Kiểm tra thông tin và chính sách mật khẩu.",
      );
    if (!response.ok)
      throw new HttpError(
        503,
        "IDENTITY_OPERATION_FAILED",
        "Core chưa hoàn tất thao tác danh tính. Giữ yêu cầu và thử đồng bộ lại.",
      );
    return response.status === 204 ||
      !response.headers.get("content-type")?.includes("json")
      ? null
      : response.json();
  }
  async find(username: string) {
    const items = await this.call(
      "/users?" + new URLSearchParams({ username, exact: "true" }),
    );
    return (items as IdentityUser[]).find(
      (u) => u.username.toLowerCase() === username.toLowerCase(),
    );
  }
  async get(id: string) {
    return (await this.call(
      "/users/" + encodeURIComponent(id),
    )) as IdentityUser;
  }
  async create(input: {
    username: string;
    displayName: string;
    email: string;
    password: string;
    requestId: string;
    clientId: string;
  }) {
    const words = input.displayName.trim().split(/\s+/);
    await this.call("/users", "POST", {
      username: input.username,
      firstName: words.slice(0, -1).join(" ") || words[0],
      lastName: words.at(-1),
      email: input.email,
      emailVerified: false,
      enabled: false,
      attributes: {
        siroccoProvisioningId: [input.requestId],
        siroccoApplication: [input.clientId],
      },
      requiredActions: ["UPDATE_PASSWORD"],
      credentials: [
        { type: "password", value: input.password, temporary: true },
      ],
    });
  }
  async enabled(id: string, enabled: boolean) {
    await this.call("/users/" + encodeURIComponent(id), "PUT", { enabled });
  }
  async logout(id: string) {
    await this.call("/users/" + encodeURIComponent(id) + "/logout", "POST");
  }
}
