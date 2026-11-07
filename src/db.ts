// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import pg from "pg";

export const demoUsers = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    username: "reporter",
    name: "Người báo Demo",
    role: "reporter",
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    username: "coordinator",
    name: "Điều phối Demo",
    role: "coordinator",
  },
  {
    id: "33333333-3333-4333-8333-333333333333",
    username: "technician",
    name: "Kỹ thuật viên Demo",
    role: "technician",
  },
  {
    id: "44444444-4444-4444-8444-444444444444",
    username: "approver",
    name: "Nghiệm thu Demo",
    role: "approver",
  },
  {
    id: "55555555-5555-4555-8555-555555555555",
    username: "admin",
    name: "Quản trị kỹ thuật Demo",
    role: "admin",
  },
];
export const technicianId = demoUsers[2]!.id;
export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
  connectionTimeoutMillis: 5000,
});
pool.on("error", (error) =>
  console.error("Database connection:", error.message),
);

export async function migrate({
  configure,
}: { configure?: (client: pg.PoolClient) => Promise<void> } = {}) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // A transaction lock also makes startup safe if two API instances boot together.
    await client.query("SELECT pg_advisory_xact_lock(731042)");
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`,
    );
    const done = await client.query(
      "SELECT version FROM schema_migrations WHERE version=1",
    );
    if (!done.rowCount) {
      await client.query(`
        CREATE TABLE memberships (
          subject_id uuid PRIMARY KEY, username text UNIQUE NOT NULL, display_name text NOT NULL,
          roles text[] NOT NULL, enabled boolean NOT NULL DEFAULT true
        );
        CREATE TABLE foundation_runs (
          id uuid PRIMARY KEY, title text NOT NULL, requested_by uuid NOT NULL REFERENCES memberships(subject_id),
          assignee uuid NOT NULL REFERENCES memberships(subject_id), idempotency_key uuid NOT NULL,
          request_hash text NOT NULL, process_id text, definition_id text,
          package_version text NOT NULL DEFAULT 'foundation@1.0.0',
          status text NOT NULL CHECK(status IN ('starting','waiting','completed','needs_reconciliation')),
          created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz,
          UNIQUE(requested_by, idempotency_key)
        );
        CREATE TABLE audit_events (
          id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          resource_id uuid NOT NULL REFERENCES foundation_runs(id), actor_id uuid NOT NULL REFERENCES memberships(subject_id),
          action text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE INDEX foundation_runs_visible ON foundation_runs(requested_by,assignee,created_at DESC);
        INSERT INTO schema_migrations(version) VALUES (1);
      `);
      for (const user of demoUsers)
        await client.query(
          "INSERT INTO memberships(subject_id,username,display_name,roles) VALUES($1,$2,$3,$4)",
          [user.id, user.username, user.name, [user.role]],
        );
    }
    const identityBindings = await client.query(
      "SELECT 1 FROM schema_migrations WHERE version=7",
    );
    if (!identityBindings.rowCount) {
      await client.query(`
        CREATE TABLE identity_bindings(
          subject_id uuid NOT NULL, issuer text NOT NULL,
          member_id uuid NOT NULL REFERENCES memberships(subject_id),
          PRIMARY KEY(issuer, subject_id)
        );
        INSERT INTO schema_migrations(version) VALUES(7);
      `);
    }
    const foundationFiles = await client.query(
      "SELECT 1 FROM schema_migrations WHERE version=9",
    );
    if (!foundationFiles.rowCount) {
      await client.query(`
        CREATE TABLE foundation_files (
          id uuid PRIMARY KEY, task_id uuid NOT NULL REFERENCES foundation_runs(id),
          uploaded_by uuid NOT NULL REFERENCES memberships(subject_id),
          idempotency_key uuid NOT NULL, filename text NOT NULL, mime text NOT NULL,
          size integer NOT NULL CHECK(size>0 AND size<=10485760), checksum text NOT NULL,
          object_key text NOT NULL UNIQUE,
          scan_status text NOT NULL DEFAULT 'pending' CHECK(scan_status IN ('pending','clean','rejected','error')),
          scan_version text, attempts integer NOT NULL DEFAULT 0,
          next_attempt_at timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now(),
          UNIQUE(task_id,uploaded_by,idempotency_key)
        );
        CREATE INDEX foundation_scan_queue ON foundation_files(next_attempt_at,created_at)
          WHERE scan_status IN ('pending','error');
        CREATE TABLE IF NOT EXISTS worker_heartbeat (id text PRIMARY KEY, last_seen timestamptz NOT NULL DEFAULT now());
        INSERT INTO schema_migrations(version) VALUES(9);
      `);
    }
    const scanReceipts = await client.query(
      "SELECT 1 FROM schema_migrations WHERE version=19",
    );
    if (!scanReceipts.rowCount) {
      await client.query(`ALTER TABLE foundation_files ADD COLUMN scan_receipt jsonb, ADD COLUMN receipt_required boolean NOT NULL DEFAULT false;
        ALTER TABLE foundation_files ADD CONSTRAINT foundation_scan_receipt_object CHECK(scan_receipt IS NULL OR jsonb_typeof(scan_receipt)='object');
        ALTER TABLE foundation_files ADD CONSTRAINT foundation_clean_receipt CHECK(NOT receipt_required OR scan_status<>'clean' OR COALESCE(scan_receipt->>'checksum'=checksum AND scan_receipt->>'objectVersion'=checksum AND scan_receipt->>'objectKey'=object_key AND (scan_receipt->>'size')::integer=size,false));
        INSERT INTO schema_migrations(version) VALUES(19);`);
    }
    if (configure) await configure(client);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
