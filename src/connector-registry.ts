// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { createHash } from "node:crypto";
import type pg from "pg";
import { z } from "zod";
import { HttpError } from "./errors.js";
import { SCOPED_CONNECTOR_SCOPES } from "./connector-contract.js";
export const identityManageScope = "identity.manage";
export const connectorScopes = [...SCOPED_CONNECTOR_SCOPES, identityManageScope] as const;
const clientSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/),
    credentialHash: z.string().regex(/^[a-f0-9]{64}$/),
    scopes: z.array(z.enum(connectorScopes)).min(1).max(connectorScopes.length),
  })
  .strict();
export type ConnectorPrincipal = {
  id: string;
  scopes: string[];
  credentialHash: string;
};
export const credentialHash = (token: string) =>
  createHash("sha256").update(token).digest("hex");
export async function migrateConnectorRegistry(
  db: Pick<pg.PoolClient, "query">,
) {
  await db.query(
    "CREATE TABLE IF NOT EXISTS connector_clients (" +
      "id text PRIMARY KEY, credential_hash text NOT NULL UNIQUE, scopes text[] NOT NULL, enabled boolean NOT NULL DEFAULT true, updated_at timestamptz NOT NULL DEFAULT now());" +
      "CREATE TABLE IF NOT EXISTS connector_resources (" +
      "client_id text NOT NULL REFERENCES connector_clients(id), kind text NOT NULL CHECK(kind IN ('definition','process','object'))," +
      "resource_key text NOT NULL, request_hash text NOT NULL, external_id text, metadata jsonb NOT NULL DEFAULT '{}'," +
      "created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(client_id,kind,resource_key), UNIQUE(kind,external_id));" +
      "CREATE TABLE IF NOT EXISTS connector_operations (" +
      "client_id text NOT NULL REFERENCES connector_clients(id), operation_id text NOT NULL, action text NOT NULL, request_hash text NOT NULL," +
      "command_id uuid, reported_actor_id uuid, reported_revision integer, resource jsonb, result jsonb," +
      "state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','applied','rejected'))," +
      "error_code text, error_status integer, created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz," +
      "PRIMARY KEY(client_id,operation_id));" +
      "CREATE INDEX IF NOT EXISTS connector_operations_pending_task ON connector_operations(client_id,(resource->>'taskId')) WHERE state='pending';",
  );
}
/** Explicit operator action. Never seeded on startup: a restart must not undo revocation. */
export async function provisionConnectorClient(pool: pg.Pool, raw: unknown, createOnly = false) {
  const input = clientSchema.parse(raw);
  if (new Set(input.scopes).size !== input.scopes.length)
    throw new Error("Duplicate connector scope");
  const conflict = createOnly
    ? "ON CONFLICT(id) DO NOTHING"
    : "ON CONFLICT(id) DO UPDATE SET credential_hash=excluded.credential_hash, scopes=excluded.scopes, enabled=true, updated_at=now()";
  const result = await pool.query(
    "INSERT INTO connector_clients(id,credential_hash,scopes) VALUES($1,$2,$3) " + conflict,
    [input.id, input.credentialHash, input.scopes],
  );
  if (createOnly && result.rowCount !== 1)
    throw new Error("Mã client đã được dùng. Chọn mã mới để tạo kết nối.");
}
// Cấp thêm scope cho client đang hoạt động, giữ credential và các quyền hiện có.
export async function changeConnectorClientScopes(
  pool: Pick<pg.Pool, "query">,
  raw: unknown,
  action: "grant" | "revoke",
) {
  const input = clientSchema.parse(raw);
  if (new Set(input.scopes).size !== input.scopes.length)
    throw new Error("Không được lặp scope.");
  const nextScopes = action === "grant"
    ? "SELECT DISTINCT scope FROM unnest(scopes || $3::text[]) AS s(scope) ORDER BY scope"
    : "SELECT scope FROM unnest(scopes) AS s(scope) WHERE NOT scope=ANY($3::text[])";
  const result = await pool.query(
    "UPDATE connector_clients SET scopes=ARRAY(" + nextScopes + "),updated_at=now() WHERE id=$1 AND credential_hash=$2 AND enabled",
    [input.id, input.credentialHash, input.scopes],
  );
  if (result.rowCount !== 1)
    throw new Error("Client đã bị thu hồi, không tồn tại hoặc credential không khớp.");
}

// Chỉ hạ quyền; không thay credential, bật lại client hoặc tạo client mới.
export async function restrictConnectorClientScopes(pool: Pick<pg.Pool, "query">, raw: unknown) {
  const input = clientSchema.omit({ credentialHash: true }).parse(raw);
  if (new Set(input.scopes).size !== input.scopes.length)
    throw new Error("Không được lặp scope.");
  const result = await pool.query(
    "UPDATE connector_clients SET scopes=$2,updated_at=now() WHERE id=$1 AND enabled AND $2::text[] <@ scopes RETURNING id",
    [input.id, input.scopes],
  );
  if (result.rowCount !== 1)
    throw new Error("Không thể giảm quyền: client không tồn tại, đã bị thu hồi hoặc yêu cầu thêm scope.");
}
export type ConnectorResource = {
  client_id: string;
  kind: string;
  resource_key: string;
  request_hash: string;
  external_id: string | null;
  metadata: Record<string, any>;
};
export class ConnectorRegistry {
  constructor(
    private readonly pool: pg.Pool,
    readonly database: Pick<pg.Pool, "query"> = pool,
    private readonly session?: pg.PoolClient,
  ) {}
  async authenticate(token: string): Promise<ConnectorPrincipal> {
    if (token.length < 32 || token.length > 512)
      throw new HttpError(
        401,
        "INVALID_CONNECTOR",
        "Connector credential required.",
      );
    const result = await this.database.query<{ id: string; scopes: string[] }>(
      "SELECT id,scopes FROM connector_clients WHERE credential_hash=$1 AND enabled",
      [credentialHash(token)],
    );
    if (!result.rows[0])
      throw new HttpError(
        401,
        "INVALID_CONNECTOR",
        "Connector credential required.",
      );
    return { ...result.rows[0], credentialHash: credentialHash(token) };
  }
  requireScope(client: ConnectorPrincipal, scope: string) {
    if (!client.scopes.includes(scope))
      throw new HttpError(
        403,
        "CONNECTOR_SCOPE_DENIED",
        "Connector operation is outside the granted scope.",
      );
  }
  async transaction<T>(client: ConnectorPrincipal, job: (db: pg.PoolClient) => Promise<T>) {
    const db = await this.pool.connect();
    let discard = false;
    try {
      await db.query("BEGIN");
      const grant = await db.query(
        "SELECT 1 FROM connector_clients WHERE id=$1 AND enabled AND scopes @> $2::text[] AND credential_hash=$3 FOR SHARE",
        [client.id, client.scopes, client.credentialHash],
      );
      if (!grant.rowCount)
        throw new HttpError(401, "INVALID_CONNECTOR", "Credential đã bị thu hồi hoặc thay đổi.");
      const result = await job(db);
      await db.query("COMMIT");
      return result;
    } catch (error) {
      try { await db.query("ROLLBACK"); } catch { discard = true; }
      throw error;
    } finally {
      db.release(discard);
    }
  }
  async enabled(client: ConnectorPrincipal) {
    const result = await this.database.query(
      "SELECT 1 FROM connector_clients WHERE id=$1 AND enabled AND scopes @> $2::text[] AND credential_hash=$3",
      [client.id, client.scopes, client.credentialHash],
    );
    if (!result.rowCount)
      throw new HttpError(
        401,
        "INVALID_CONNECTOR",
        "Connector credential has been revoked or changed.",
      );
  }
  async owned(client: ConnectorPrincipal, kind: string, id: string) {
    const result = await this.database.query<ConnectorResource>(
      "SELECT * FROM connector_resources WHERE client_id=$1 AND kind=$2 AND external_id=$3",
      [client.id, kind, id],
    );
    if (!result.rows[0])
      throw new HttpError(
        404,
        "CONNECTOR_RESOURCE_NOT_FOUND",
        "Connector resource not found.",
      );
    return result.rows[0];
  }
  async find(client: ConnectorPrincipal, kind: string, key: string) {
    return (
      await this.database.query<ConnectorResource>(
        "SELECT * FROM connector_resources WHERE client_id=$1 AND kind=$2 AND resource_key=$3",
        [client.id, kind, key],
      )
    ).rows[0];
  }
  async list(
    client: ConnectorPrincipal,
    kind: string,
    offset: number,
    limit: number,
  ) {
    const items = await this.database.query<ConnectorResource>(
      "SELECT * FROM connector_resources WHERE client_id=$1 AND kind=$2 AND external_id IS NOT NULL ORDER BY resource_key LIMIT $3 OFFSET $4",
      [client.id, kind, limit, offset],
    );
    const count = await this.database.query<{ total: string }>(
      "SELECT count(*) AS total FROM connector_resources WHERE client_id=$1 AND kind=$2 AND external_id IS NOT NULL",
      [client.id, kind],
    );
    return { items: items.rows, total: Number(count.rows[0]!.total) };
  }
  async deployment(client: ConnectorPrincipal, id: string) {
    return (
      await this.database.query<ConnectorResource>(
        "SELECT * FROM connector_resources WHERE client_id=$1 AND kind='definition' AND metadata->>'deploymentId'=$2",
        [client.id, id],
      )
    ).rows[0];
  }
  async reserve(
    client: ConnectorPrincipal,
    kind: string,
    key: string,
    hash: string,
    metadata: Record<string, unknown> = {},
  ) {
    // Autocommit intent precedes remote effect. Network failure must not roll it back.
    await this.database.query(
      "INSERT INTO connector_resources(client_id,kind,resource_key,request_hash,metadata) VALUES($1,$2,$3,$4,$5) ON CONFLICT(client_id,kind,resource_key) DO NOTHING",
      [client.id, kind, key, hash, metadata],
    );
    const row = (await this.find(client, kind, key))!;
    if (row.request_hash !== hash)
      throw new HttpError(
        409,
        "CONNECTOR_RESOURCE_CONFLICT",
        "Resource key was already used for different content.",
      );
    return row;
  }
  async bind(
    client: ConnectorPrincipal,
    kind: string,
    key: string,
    id: string,
    metadata: Record<string, unknown>,
  ) {
    await this.database.query(
      "UPDATE connector_resources SET external_id=$4,metadata=$5 WHERE client_id=$1 AND kind=$2 AND resource_key=$3",
      [client.id, kind, key, id, metadata],
    );
  }
  async locked<T>(
    client: ConnectorPrincipal,
    kind: string,
    key: string,
    job: (registry: ConnectorRegistry) => Promise<T>,
  ): Promise<T> {
    const db = this.session ?? (await this.pool.connect());
    const lock = "connector:" + client.id + ":" + kind + ":" + key;
    let acquired = false;
    try {
      await db.query("SELECT pg_advisory_lock(hashtextextended($1,0))", [lock]);
      acquired = true;
      // Check again after waiting: queued work may have lost its scope meanwhile.
      const lockedRegistry = new ConnectorRegistry(this.pool, db, db);
      await lockedRegistry.enabled(client);
      return await job(lockedRegistry);
    } finally {
      // A broken connection must not be returned to the pool with a session lock.
      let broken = false;
      if (acquired)
        try {
          await db.query("SELECT pg_advisory_unlock(hashtextextended($1,0))", [
            lock,
          ]);
        } catch {
          broken = true;
        }
      if (!this.session) db.release(broken);
      else if (broken)
        throw new Error("Failed to release nested connector lock");
    }
  }
}

/** Prevent an accidental downgrade from exposing resources through the legacy proxy. */
export async function assertLegacyConnectorIsolated(pool: pg.Pool) {
  const table = await pool.query<{ relation: string | null }>(
    "SELECT to_regclass('public.connector_clients') AS relation",
  );
  if (!table.rows[0]?.relation) return;
  const clients = await pool.query("SELECT 1 FROM connector_clients LIMIT 1");
  if (clients.rowCount)
    throw new Error(
      "Scoped clients already exist; use CORE_CONNECTOR_MODE=scoped. Legacy proxy remains disabled.",
    );
}
