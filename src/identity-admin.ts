// SPDX-License-Identifier: Apache-2.0
import { createHash } from "node:crypto";
import { Router } from "express";
import type pg from "pg";
import { z } from "zod";
import { HttpError } from "./errors.js";
import {
  ConnectorRegistry,
  identityManageScope,
  type ConnectorPrincipal,
} from "./connector-registry.js";
import type { IdentityProvider } from "./identity-provider.js";

export async function migrateIdentityAdmin(db: Pick<pg.PoolClient, "query">) {
  await db.query(`CREATE TABLE IF NOT EXISTS core_managed_accounts (
    id uuid PRIMARY KEY, client_id text NOT NULL REFERENCES connector_clients(id), subject_id uuid UNIQUE,
    issuer text NOT NULL, username text NOT NULL, display_name text NOT NULL, email text NOT NULL,
    roles text[] NOT NULL, enabled boolean NOT NULL, revision integer NOT NULL DEFAULT 1,
    request_id uuid NOT NULL, request_hash text NOT NULL, state text NOT NULL CHECK(state IN ('pending','ready','failed')),
    actor_id uuid NOT NULL REFERENCES memberships(subject_id), reason text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(client_id,request_id));
    CREATE UNIQUE INDEX IF NOT EXISTS core_account_username_active ON core_managed_accounts(client_id,username) WHERE state<>'failed';
    CREATE TABLE IF NOT EXISTS core_account_events (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, account_id uuid NOT NULL REFERENCES core_managed_accounts(id),
      actor_id uuid NOT NULL REFERENCES memberships(subject_id), request_id uuid NOT NULL, action text NOT NULL,
      data jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(account_id,request_id,action));`);
}
export const prepareAccountSchema = z
  .object({
    requestId: z.uuid(),
    accountId: z.uuid().optional(),
    revision: z.number().int().positive().optional(),
    username: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9][a-z0-9._-]{2,63}$/)
      .refine((s) => !s.startsWith("service-account-")),
    displayName: z.string().trim().min(2).max(160),
    email: z.email().max(254),
    roles: z.array(z.string().regex(/^[a-z][a-z0-9_.-]{0,63}$/)).max(32),
    enabled: z.boolean(),
    password: z.string().min(12).max(128).optional(),
    reason: z.string().trim().min(5).max(500),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (new Set(v.roles).size !== v.roles.length)
      ctx.addIssue({ code: "custom", message: "Duplicate role" });
    if (v.accountId && (!v.revision || v.password))
      ctx.addIssue({
        code: "custom",
        message: "Revision required; password changes are not supported",
      });
  });
type AccountRow = {
  id: string;
  client_id: string;
  subject_id: string | null;
  issuer: string;
  username: string;
  display_name: string;
  email: string;
  roles: string[];
  enabled: boolean;
  revision: number;
  request_id: string;
  request_hash: string;
  state: "pending" | "ready" | "failed";
};
function view(r: AccountRow) {
  return {
    id: r.id,
    subjectId: r.subject_id,
    issuer: r.issuer,
    username: r.username,
    displayName: r.display_name,
    email: r.email,
    roles: r.roles,
    enabled: r.enabled,
    revision: r.revision,
    requestId: r.request_id,
    state: r.state,
  };
}
export function identityAdminRouter(
  pool: pg.Pool,
  provider: IdentityProvider,
  issuer: string,
): Router {
  const router = Router(),
    registry = new ConnectorRegistry(pool);
  router.use(async (req, res, next) => {
    if (!res.locals.principal?.roles.includes("admin"))
      throw new HttpError(
        403,
        "IDENTITY_ADMIN_REQUIRED",
        "Cần quyền quản trị Core để cấp tài khoản.",
      );
    const client = await registry.authenticate(
      req.header("X-Core-Connector") || "",
    );
    registry.requireScope(client, identityManageScope);
    res.locals.identityClient = client;
    if (!provider.configured)
      throw new HttpError(
        503,
        "IDENTITY_NOT_CONFIGURED",
        "Core chưa được cấu hình dịch vụ quản lý danh tính.",
      );
    next();
  });
  router.get("/accounts", async (_req, res) => {
    const client = res.locals.identityClient as ConnectorPrincipal;
    const rows = await pool.query<AccountRow>(
      "SELECT * FROM core_managed_accounts WHERE client_id=$1 AND state<>'failed' ORDER BY created_at DESC LIMIT 500",
      [client.id],
    );
    res.json({
      items: rows.rows.map(view),
      issuer,
      provider: "sirocco-core",
      available: true,
    });
  });
  async function locked<T>(
    actor: string,
    work: (db: pg.PoolClient) => Promise<T>,
  ) {
    const db = await pool.connect();
    try {
      await db.query("SELECT pg_advisory_lock(731048)");
      if (
        !(
          await db.query(
            "SELECT 1 FROM memberships WHERE subject_id=$1 AND enabled AND 'admin'=ANY(roles)",
            [actor],
          )
        ).rowCount
      )
        throw new HttpError(
          403,
          "IDENTITY_ADMIN_REQUIRED",
          "Quyền quản trị Core đã thay đổi.",
        );
      return await work(db);
    } finally {
      try {
        await db.query("SELECT pg_advisory_unlock(731048)");
        db.release();
      } catch (error) {
        db.release(error instanceof Error ? error : true);
        throw error;
      }
    }
  }
  router.post("/accounts/prepare", async (req, res) => {
    const input = prepareAccountSchema.parse(req.body),
      actor = res.locals.principal.id as string;
    const client = res.locals.identityClient as ConnectorPrincipal;
    const { password, ...safe } = input;
    const fingerprint = createHash("sha256")
      .update(JSON.stringify({ ...safe, roles: [...safe.roles].sort() }))
      .digest("hex");
    const result = await locked(actor, async (db) => {
      await registry.enabled(client);
      let row = (
        await db.query<AccountRow>(
          "SELECT * FROM core_managed_accounts WHERE client_id=$1 AND request_id=$2",
          [client.id, input.requestId],
        )
      ).rows[0];
      if (row) {
        if (row.state === "failed")
          throw new HttpError(
            409,
            "IDENTITY_USERNAME_EXISTS",
            "Yêu cầu trước bị từ chối. Tạo yêu cầu mới với thông tin đã sửa.",
          );
        if (row.request_hash !== fingerprint)
          throw new HttpError(
            409,
            "ACCOUNT_REQUEST_CONFLICT",
            "Yêu cầu này đã được dùng cho dữ liệu khác.",
          );
        if (row.state === "ready") return view(row);
      } else if (input.accountId) {
        row = (
          await db.query<AccountRow>(
            "SELECT * FROM core_managed_accounts WHERE id=$1 AND client_id=$2",
            [input.accountId, client.id],
          )
        ).rows[0];
        if (!row)
          throw new HttpError(
            404,
            "ACCOUNT_NOT_MANAGED",
            "Tài khoản chưa thuộc luồng quản lý Core này.",
          );
        if (row.subject_id === actor)
          throw new HttpError(
            409,
            "ACCOUNT_SELF_CHANGE",
            "Không tự thay đổi quyền hoặc khóa tài khoản đang sử dụng.",
          );
        if (row.state !== "ready" || row.revision !== input.revision)
          throw new HttpError(
            409,
            "STALE_ACCOUNT",
            "Tài khoản đã thay đổi hoặc đang đồng bộ. Tải lại trước khi lưu.",
          );
        if (
          row.username !== input.username ||
          row.email !== input.email ||
          row.display_name !== input.displayName
        )
          throw new HttpError(
            400,
            "ACCOUNT_IDENTITY_IMMUTABLE",
            "Luồng này chỉ thay đổi vai trò và trạng thái của tài khoản đã tạo.",
          );
        // Disable Core membership before any remote side effect. Existing JWTs lose Core access immediately.
        await db.query(
          "UPDATE memberships SET enabled=false WHERE subject_id=$1",
          [row.subject_id],
        );
        row = (
          await db.query<AccountRow>(
            "UPDATE core_managed_accounts SET roles=$2,enabled=$3,revision=revision+1,request_id=$4,request_hash=$5,state='pending',actor_id=$6,reason=$7,updated_at=now() WHERE id=$1 RETURNING *",
            [
              row.id,
              input.roles,
              input.enabled,
              input.requestId,
              fingerprint,
              actor,
              input.reason,
            ],
          )
        ).rows[0]!;
      } else {
        if (!password)
          throw new HttpError(
            400,
            "INITIAL_PASSWORD_REQUIRED",
            "Nhập mật khẩu ban đầu để tạo danh tính mới.",
          );
        if (
          (
            await db.query(
              "SELECT 1 FROM core_managed_accounts WHERE client_id=$1 AND username=$2 AND state<>'failed'",
              [client.id, input.username],
            )
          ).rowCount ||
          (await provider.find(input.username))
        )
          throw new HttpError(
            409,
            "IDENTITY_USERNAME_EXISTS",
            "Tên đăng nhập đã tồn tại tại Core. Không tự liên kết vào danh tính có sẵn.",
          );
        row = (
          await db.query<AccountRow>(
            "INSERT INTO core_managed_accounts(id,client_id,issuer,username,display_name,email,roles,enabled,request_id,request_hash,state,actor_id,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$1,$9,'pending',$10,$11) RETURNING *",
            [
              input.requestId,
              client.id,
              issuer,
              input.username,
              input.displayName,
              input.email,
              input.roles,
              input.enabled,
              fingerprint,
              actor,
              input.reason,
            ],
          )
        ).rows[0]!;
      }
      if (!row.subject_id) {
        let identity = await provider.find(row.username);
        if (!identity) {
          if (!password)
            throw new HttpError(
              400,
              "INITIAL_PASSWORD_REQUIRED",
              "Danh tính chưa được tạo. Nhập mật khẩu ban đầu để đồng bộ tiếp.",
            );
          try {
            await provider.create({
              username: row.username,
              displayName: row.display_name,
              email: row.email,
              password,
              requestId: row.id,
              clientId: client.id,
            });
          } catch (e) {
            if (e instanceof HttpError && e.code === "IDENTITY_USERNAME_EXISTS")
              await db.query(
                "UPDATE core_managed_accounts SET state='failed' WHERE id=$1 AND subject_id IS NULL",
                [row.id],
              );
            throw e;
          }
          identity = await provider.find(row.username);
        }
        if (
          !identity ||
          identity.attributes?.siroccoProvisioningId?.[0] !== row.id ||
          identity.attributes?.siroccoApplication?.[0] !== client.id
        )
          throw new HttpError(
            409,
            "IDENTITY_BINDING_CONFLICT",
            "Chưa xác minh được danh tính do yêu cầu này tạo. Không liên kết tự động.",
          );
        if (!z.uuid().safeParse(identity.id).success)
          throw new HttpError(
            503,
            "IDENTITY_SUBJECT_INVALID",
            "Mã danh tính Core không hợp lệ.",
          );
        // Refuse collisions with existing direct memberships or issuer bindings.
        if (
          (
            await db.query(
              "SELECT 1 FROM memberships WHERE subject_id=$1 OR username=$2 UNION ALL SELECT 1 FROM identity_bindings WHERE subject_id=$1 AND issuer=$3",
              [identity.id, row.username, issuer],
            )
          ).rowCount
        )
          throw new HttpError(
            409,
            "IDENTITY_BINDING_CONFLICT",
            "Danh tính đã liên kết với một membership khác.",
          );
        row = (
          await db.query<AccountRow>(
            "UPDATE core_managed_accounts SET subject_id=$2 WHERE id=$1 RETURNING *",
            [row.id, identity.id],
          )
        ).rows[0]!;
      }
      const identity = await provider.get(row.subject_id!);
      if (
        identity.username.toLowerCase() !== row.username ||
        identity.attributes?.siroccoProvisioningId?.[0] !== row.id ||
        identity.attributes?.siroccoApplication?.[0] !== client.id
      )
        throw new HttpError(
          409,
          "IDENTITY_BINDING_CONFLICT",
          "Danh tính tại Core đã thay đổi. Cần kiểm tra liên kết.",
        );
      await provider.enabled(row.subject_id!, false);
      await provider.logout(row.subject_id!);
      // Vai trò ứng dụng chỉ dùng để đối soát. Cấp quyền Core là thao tác riêng của operator.
      await db.query(
        "INSERT INTO memberships(subject_id,username,display_name,roles,enabled) VALUES($1,$2,$3,'{}',false) ON CONFLICT(subject_id) DO UPDATE SET enabled=false",
        [row.subject_id, row.username, row.display_name],
      );
      await db.query(
        "INSERT INTO identity_bindings(subject_id,issuer,member_id) VALUES($1,$2,$1) ON CONFLICT(issuer,subject_id) DO NOTHING",
        [row.subject_id, issuer],
      );
      await db.query(
        "INSERT INTO core_account_events(account_id,actor_id,request_id,action,data) VALUES($1,$2,$3,'prepared',$4) ON CONFLICT DO NOTHING",
        [
          row.id,
          actor,
          input.requestId,
          JSON.stringify({
            roles: row.roles,
            enabled: row.enabled,
            reason: input.reason,
          }),
        ],
      );
      return view(row);
    });
    res.json(result);
  });
  router.post("/accounts/complete", async (req, res) => {
    const input = z
      .object({ accountId: z.uuid(), requestId: z.uuid() })
      .strict()
      .parse(req.body);
    const client = res.locals.identityClient as ConnectorPrincipal,
      actor = res.locals.principal.id as string;
    res.json(
      await locked(actor, async (db) => {
        await registry.enabled(client);
        const row = (
          await db.query<AccountRow>(
            "SELECT * FROM core_managed_accounts WHERE id=$1 AND client_id=$2 AND request_id=$3",
            [input.accountId, client.id, input.requestId],
          )
        ).rows[0];
        if (!row?.subject_id)
          throw new HttpError(
            409,
            "ACCOUNT_NOT_PREPARED",
            "Tài khoản chưa hoàn tất bước tạo danh tính.",
          );
        if (
          !(
            await db.query("SELECT 1 FROM memberships WHERE subject_id=$1", [
              row.subject_id,
            ])
          ).rowCount
        )
          throw new HttpError(
            409,
            "ACCOUNT_NOT_PREPARED",
            "Membership Core chưa sẵn sàng.",
          );
        if (row.state !== "ready") {
          const identity = await provider.get(row.subject_id);
          if (
            identity.username.toLowerCase() !== row.username ||
            identity.attributes?.siroccoProvisioningId?.[0] !== row.id ||
            identity.attributes?.siroccoApplication?.[0] !== client.id
          )
            throw new HttpError(
              409,
              "IDENTITY_BINDING_CONFLICT",
              "Danh tính thay đổi trong lúc đồng bộ. Không kích hoạt tự động.",
            );
          await provider.enabled(row.subject_id, row.enabled);
          await db.query("BEGIN");
          try {
            await db.query(
              "UPDATE memberships SET enabled=$2 WHERE subject_id=$1",
              [row.subject_id, row.enabled],
            );
            await db.query(
              "UPDATE core_managed_accounts SET state='ready',updated_at=now() WHERE id=$1",
              [row.id],
            );
            await db.query(
              "INSERT INTO core_account_events(account_id,actor_id,request_id,action,data) VALUES($1,$2,$3,'applied',$4) ON CONFLICT DO NOTHING",
              [
                row.id,
                actor,
                input.requestId,
                JSON.stringify({ roles: row.roles, enabled: row.enabled }),
              ],
            );
            await db.query("COMMIT");
          } catch (error) {
            await db.query("ROLLBACK");
            throw error;
          }
        }
        return view({ ...row, state: "ready" });
      }),
    );
  });
  return router;
}
