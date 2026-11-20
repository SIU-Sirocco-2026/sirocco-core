// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { Router } from "express";
import { z } from "zod";
import { CONNECTOR_OPERATION_ID } from "./connector-journal.js";
import { connectorHash } from "./connector-workflow.js";
import { ConnectorRegistry, type ConnectorPrincipal } from "./connector-registry.js";
import { HttpError } from "./errors.js";

const name = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/).refine(value => value !== "schemas");
const key = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,119}$/);
const fieldName = z.string().regex(/^[a-z][a-zA-Z0-9_]{0,39}$/)
  .refine(field => field !== "constructor" && field !== "prototype");
const version = z.number().int().min(1).max(2147483647);
const revision = z.string().regex(/^[1-9][0-9]{0,9}$/).transform(Number).pipe(version);
const field = z.strictObject({
  type: z.enum(["string", "integer", "number", "boolean", "timestamp"]),
  required: z.boolean(),
});
const fields = z.record(fieldName, field).refine(value => {
  const count = Object.keys(value).length;
  return count > 0 && count <= 32;
});
export const recordSchemaInput = z.strictObject({ version, fields, requireEvidence: z.boolean().default(false) });
const evidenceLink = z.strictObject({
  completionOperationId: CONNECTOR_OPERATION_ID,
  processId: z.string().min(1).max(255).regex(/^[a-zA-Z0-9_.:-]+$/),
  taskId: z.string().min(1).max(255).regex(/^[a-zA-Z0-9_.:-]+$/),
  files: z.array(z.strictObject({
    key: z.string().min(1).max(500).regex(/^[a-zA-Z0-9_./-]+$/),
    receiptId: z.uuid(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
  })).min(1).max(32).refine(files => new Set(files.map(file => file.key)).size === files.length),
});
const appendInput = z.strictObject({
  schemaVersion: version,
  expectedVersion: z.number().int().min(0).max(2147483646),
  data: z.record(fieldName, z.union([z.string(), z.number(), z.boolean()])),
  evidence: evidenceLink.optional(),
});
const queryInput = z.strictObject({
  after: key.optional(),
  field: fieldName,
  equals: z.union([z.string(), z.number(), z.boolean()]),
});
const validators = {
  string: z.string().max(2048).refine(value => !/[\u0000\uD800-\uDFFF]/u.test(value)),
  integer: z.number().int(),
  number: z.number(),
  boolean: z.boolean(),
  timestamp: z.iso.datetime(),
} as const;

type Fields = z.infer<typeof fields>;
type EvidenceLink = z.infer<typeof evidenceLink>;
type PublishedSchema = { version: number; fields: Fields; requireEvidence: boolean };
type RecordVersion = {
  recordKey: string;
  version: number;
  schemaVersion: number;
  data: Record<string, unknown>;
  evidence: EvidenceLink | null;
  recordedAt: Date;
};

const recordColumns = `record_key AS "recordKey", version, schema_version AS "schemaVersion",
  data, evidence, recorded_at AS "recordedAt"`;
const missing = () => new HttpError(404, "RECORD_NOT_FOUND", "Không tìm thấy bản ghi hoặc phiên bản.");
const schemaMissing = () => new HttpError(404, "RECORD_SCHEMA_NOT_FOUND", "Schema chưa được công bố.");
type Queryable = ConnectorRegistry["database"];

export async function migrateConnectorRecords(db: Queryable) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS connector_record_schemas (
      client_id text NOT NULL REFERENCES connector_clients(id),
      collection text NOT NULL,
      version integer NOT NULL CHECK (version > 0),
      fields jsonb NOT NULL,
      require_evidence boolean NOT NULL,
      PRIMARY KEY (client_id, collection, version)
    );
    CREATE TABLE IF NOT EXISTS connector_record_versions (
      client_id text NOT NULL,
      collection text NOT NULL,
      record_key text NOT NULL,
      version integer NOT NULL CHECK (version > 0),
      schema_version integer NOT NULL,
      data jsonb NOT NULL,
      evidence jsonb,
      operation_id text NOT NULL,
      request_hash text NOT NULL,
      recorded_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (client_id, collection, record_key, version),
      UNIQUE (client_id, operation_id),
      FOREIGN KEY (client_id, collection, schema_version)
        REFERENCES connector_record_schemas (client_id, collection, version)
    );
    CREATE INDEX IF NOT EXISTS connector_record_latest
      ON connector_record_versions(client_id, collection, record_key COLLATE "C", version DESC);
  `);
}

function validateData(schema: Fields, data: z.infer<typeof appendInput>["data"]) {
  for (const [field, value] of Object.entries(data)) {
    const rule = Object.hasOwn(schema, field) && schema[field];
    if (!rule || !validators[rule.type].safeParse(value).success)
      throw new HttpError(422, "RECORD_DATA_INVALID", "Giá trị ngoài schema hoặc sai kiểu dữ liệu.");
  }
  if (Object.entries(schema).some(([field, rule]) => rule.required && !Object.hasOwn(data, field)))
    throw new HttpError(422, "RECORD_DATA_INVALID", "Bản ghi thiếu trường bắt buộc.");
}

function txLock(db: Queryable, ...identity: string[]) {
  return db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
    [JSON.stringify(["sirocco.records", ...identity])]);
}

async function confirmReferences(db: Queryable, client: ConnectorPrincipal, evidence: EvidenceLink) {
  const operation = await db.query(`
    SELECT 1 FROM connector_operations
    WHERE client_id=$1 AND operation_id=$2 AND state='applied' AND action='tasks.complete'
      AND resource->>'processId'=$3 AND resource->>'taskId'=$4
  `, [client.id, evidence.completionOperationId, evidence.processId, evidence.taskId]);
  if (!operation.rowCount)
    throw new HttpError(409, "RECORD_EVIDENCE_UNCONFIRMED", "Chưa xác nhận được tác vụ bằng journal của ứng dụng.");
  const { rows } = await db.query<{ resource_key: string; request_hash: string; receipt_id: string }>(`
    SELECT resource_key, request_hash, metadata->'scanReceipt'->>'id' AS receipt_id
    FROM connector_resources
    WHERE client_id=$1 AND kind='object' AND external_id IS NOT NULL AND resource_key=ANY($2::text[])
  `, [client.id, evidence.files.map(file => file.key)]);
  const byKey = new Map(rows.map(row => [row.resource_key, row]));
  if (evidence.files.some(file => {
    const row = byKey.get(file.key);
    return !row || row.request_hash !== file.sha256 || row.receipt_id !== file.receiptId;
  })) throw new HttpError(409, "RECORD_EVIDENCE_UNCONFIRMED", "Chưa xác nhận được biên nhận tệp của ứng dụng.");
}

export function connectorRecordsRouter(registry: ConnectorRegistry): Router {
  const router = Router();
  const owner = (locals: Record<string, unknown>, scope: string) => {
    const client = locals.connector as ConnectorPrincipal;
    registry.requireScope(client, scope);
    return client;
  };

  router.post("/schemas/:collection", async (req, res) => {
    const client = owner(res.locals, "records.schema");
    const collection = name.parse(req.params.collection);
    const input = recordSchemaInput.parse(req.body);
    const result = await registry.transaction(client, async db => {
      await txLock(db, client.id, "schema", collection);
      const latest = (await db.query<PublishedSchema>(
        `SELECT version, fields, require_evidence AS "requireEvidence" FROM connector_record_schemas WHERE client_id=$1 AND collection=$2
        ORDER BY version DESC LIMIT 1`, [client.id, collection],
      )).rows[0];
      if (latest && input.version <= latest.version) {
        const previous = input.version === latest.version ? latest :
          (await db.query<PublishedSchema>(`SELECT version, fields, require_evidence AS "requireEvidence" FROM connector_record_schemas
            WHERE client_id=$1 AND collection=$2 AND version=$3`, [client.id, collection, input.version])).rows[0];
        if (previous?.requireEvidence === input.requireEvidence && connectorHash(previous.fields) === connectorHash(input.fields))
          return { collection, ...input };
      }
      if (input.version !== (latest?.version ?? 0) + 1)
        throw new HttpError(409, "RECORD_SCHEMA_VERSION_CONFLICT", "Schema đã công bố hoặc phiên bản không liên tiếp.");
      if (latest) {
        const changed = Object.entries(latest.fields).some(([field, rule]) =>
          input.fields[field]?.type !== rule.type || input.fields[field]?.required !== rule.required);
        const addedRequired = Object.entries(input.fields).some(([field, rule]) =>
          !Object.hasOwn(latest.fields, field) && rule.required);
        if (changed || addedRequired || latest.requireEvidence !== input.requireEvidence)
          throw new HttpError(409, "RECORD_SCHEMA_INCOMPATIBLE", "Phiên bản mới chỉ được thêm trường tùy chọn.");
      }
      await db.query("INSERT INTO connector_record_schemas VALUES ($1,$2,$3,$4,$5)",
        [client.id, collection, input.version, input.fields, input.requireEvidence]);
      return { collection, ...input };
    });
    res.json(result);
  });

  router.get("/schemas/:collection/:version", async (req, res) => {
    const client = owner(res.locals, "records.read");
    const collection = name.parse(req.params.collection);
    const schemaVersion = revision.parse(req.params.version);
    const { rows } = await registry.database.query<PublishedSchema>(
      'SELECT version, fields, require_evidence AS "requireEvidence" FROM connector_record_schemas WHERE client_id=$1 AND collection=$2 AND version=$3',
      [client.id, collection, schemaVersion]);
    if (!rows[0]) throw schemaMissing();
    res.json({ collection, ...rows[0] });
  });

  router.post("/:collection/:key", async (req, res) => {
    const client = owner(res.locals, "records.write");
    const collection = name.parse(req.params.collection);
    const recordKey = key.parse(req.params.key);
    const input = appendInput.parse(req.body);
    const operationId = CONNECTOR_OPERATION_ID.parse(req.header("X-Core-Operation-Id"));
    const hash = connectorHash({ collection, recordKey, ...input });
    const result = await registry.transaction(client, async db => {
      await txLock(db, client.id, "operation", operationId);
      const existing = (await db.query<RecordVersion & { request_hash: string }>(`
        SELECT ${recordColumns}, request_hash FROM connector_record_versions WHERE client_id=$1 AND operation_id=$2
      `, [client.id, operationId])).rows[0];
      if (existing) {
        if (existing.request_hash !== hash)
          throw new HttpError(409, "RECORD_OPERATION_CONFLICT", "Mã thao tác đã dùng với dữ liệu khác.");
        const { request_hash: _hash, ...original } = existing;
        return original;
      }
      await txLock(db, client.id, "record", collection, recordKey);
      const current = (await db.query<{ version: number; schema_version: number }>(`
        SELECT version, schema_version FROM connector_record_versions WHERE client_id=$1 AND collection=$2 AND record_key=$3
        ORDER BY version DESC LIMIT 1
      `, [client.id, collection, recordKey])).rows[0];
      if (input.expectedVersion !== (current?.version ?? 0))
        throw new HttpError(412, "RECORD_VERSION_CHANGED", "Bản ghi đã đổi. Đọc lại phiên bản trước khi ghi.");
      if (current && input.schemaVersion < current.schema_version)
        throw new HttpError(409, "RECORD_SCHEMA_DOWNGRADE", "Không được lùi schema của bản ghi.");
      const schema = (await db.query<PublishedSchema>(`
        SELECT version, fields, require_evidence AS "requireEvidence" FROM connector_record_schemas WHERE client_id=$1 AND collection=$2 AND version=$3
      `, [client.id, collection, input.schemaVersion])).rows[0];
      if (!schema) throw schemaMissing();
      validateData(schema.fields, input.data);
      if (schema.requireEvidence && !input.evidence)
        throw new HttpError(422, "RECORD_EVIDENCE_REQUIRED", "Schema yêu cầu liên kết chứng cứ.");
      if (input.evidence) await confirmReferences(db, client, input.evidence);
      return (await db.query<RecordVersion>(`
        INSERT INTO connector_record_versions(client_id,collection,record_key,version,schema_version,data,evidence,operation_id,request_hash)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ${recordColumns}
      `, [client.id, collection, recordKey, input.expectedVersion + 1, input.schemaVersion,
        input.data, input.evidence ?? null, operationId, hash])).rows[0]!;
    });
    res.set("X-Core-Operation-Id", operationId).json(result);
  });

  router.get("/:collection", async (req, res) => {
    const client = owner(res.locals, "records.read");
    const collection = name.parse(req.params.collection);
    const after = key.optional().parse(req.query.after) ?? "";
    const rows = (await registry.database.query<RecordVersion>(`
      SELECT DISTINCT ON (record_key COLLATE "C") ${recordColumns}
      FROM connector_record_versions WHERE client_id=$1 AND collection=$2 AND record_key COLLATE "C" > $3
      ORDER BY record_key COLLATE "C", version DESC LIMIT 21
    `, [client.id, collection, after])).rows;
    const items = rows.slice(0, 20);
    res.json({ items, next: rows.length > 20 ? items.at(-1)?.recordKey : null });
  });

  router.post("/:collection/query/current", async (req, res) => {
    const client = owner(res.locals, "records.read");
    const collection = name.parse(req.params.collection);
    const input = queryInput.parse(req.body);
    const schema = (await registry.database.query<{ fields: Fields }>(`
      SELECT fields FROM connector_record_schemas WHERE client_id=$1 AND collection=$2 ORDER BY version DESC LIMIT 1
    `, [client.id, collection])).rows[0];
    if (!schema) throw schemaMissing();
    const rule = Object.hasOwn(schema.fields, input.field) && schema.fields[input.field];
    if (!rule || !validators[rule.type].safeParse(input.equals).success)
      throw new HttpError(422, "RECORD_FILTER_INVALID", "Trường lọc phải có trong schema và đúng kiểu.");
    const { rows } = await registry.database.query<RecordVersion>(`
      SELECT * FROM (
        SELECT DISTINCT ON (record_key COLLATE "C") ${recordColumns}
        FROM connector_record_versions WHERE client_id=$1 AND collection=$2 AND record_key COLLATE "C" > $3
        ORDER BY record_key COLLATE "C", version DESC
      ) AS latest
      WHERE data->$4 = $5::jsonb
      ORDER BY "recordKey" COLLATE "C" LIMIT 21
    `, [client.id, collection, input.after ?? "", input.field, JSON.stringify(input.equals)]);
    const items = rows.slice(0, 20);
    res.json({ items, next: rows.length > 20 ? items.at(-1)?.recordKey : null });
  });

  router.get("/:collection/:key/history", async (req, res) => {
    const client = owner(res.locals, "records.read");
    const collection = name.parse(req.params.collection);
    const recordKey = key.parse(req.params.key);
    const before = revision.optional().parse(req.query.before) ?? null;
    const rows = (await registry.database.query<RecordVersion>(`
      SELECT ${recordColumns} FROM connector_record_versions
      WHERE client_id=$1 AND collection=$2 AND record_key=$3 AND ($4::integer IS NULL OR version < $4)
      ORDER BY version DESC LIMIT 21
    `, [client.id, collection, recordKey, before])).rows;
    if (!rows.length && before === null) throw missing();
    const items = rows.slice(0, 20);
    res.json({ items, next: rows.length > 20 ? items.at(-1)?.version : null });
  });

  router.get(["/:collection/:key", "/:collection/:key/versions/:version"], async (req, res) => {
    const client = owner(res.locals, "records.read");
    const collection = name.parse(req.params.collection);
    const recordKey = key.parse(req.params.key);
    const exact = revision.optional().parse(req.params.version) ?? null;
    const { rows } = await registry.database.query<RecordVersion>(`
      SELECT ${recordColumns} FROM connector_record_versions
      WHERE client_id=$1 AND collection=$2 AND record_key=$3 AND ($4::integer IS NULL OR version=$4)
      ORDER BY version DESC LIMIT 1
    `, [client.id, collection, recordKey, exact]);
    if (!rows[0]) throw missing();
    res.json(rows[0]);
  });

  return router;
}
