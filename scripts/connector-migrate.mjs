// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import pg from "pg";
import { Flowable } from "../dist/workflow.js";
import { ObjectStore } from "../dist/storage.js";
import { ClamScanner } from "../dist/scanner.js";
import {
  connectorMigrationSchema,
  importConnectorResources,
} from "../dist/connector-migration.js";
import { connectorHash } from "../dist/connector-workflow.js";
import { migrateConnectorRegistry } from "../dist/connector-registry.js";

const [command, manifestFile, expectedHash, ...extra] = process.argv.slice(2);
if (
  !["preview", "apply"].includes(command) ||
  !manifestFile ||
  extra.length ||
  (command === "apply" &&
    (!/^[a-f0-9]{64}$/.test(expectedHash ?? "") ||
      process.env.CORE_OFFLINE_IMPORT !== "confirmed"))
)
  throw new Error(
    "Usage: connector-migrate.mjs preview <manifest.json> | apply <manifest.json> <reviewed-manifest-hash>. Apply requires CORE_OFFLINE_IMPORT=confirmed after stopping Core API and all application writers.",
  );
const bytes = await readFile(manifestFile);
if (bytes.length > 32 * 1024 * 1024)
  throw new Error("Migration manifest exceeds 32 MiB");
const manifest = connectorMigrationSchema.parse(
  JSON.parse(bytes.toString("utf8")),
);
if (command === "apply" && connectorHash(manifest) !== expectedHash)
  throw new Error("Manifest differs from the reviewed preview");
for (const name of [
  "DATABASE_URL",
  "FLOWABLE_URL",
  "FLOWABLE_USER",
  "FLOWABLE_PASSWORD",
  "S3_ENDPOINT",
  "S3_ACCESS_KEY",
  "S3_SECRET_KEY",
])
  if (!process.env[name])
    throw new Error("Missing environment variable " + name);
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 5000,
});
try {
  // Registry DDL already runs on scoped startup. Preview expects this existing schema.
  if (command === "apply") await migrateConnectorRegistry(pool);
  const result = await importConnectorResources({
    pool,
    manifest,
    apply: command === "apply",
    workflow: new Flowable(
      process.env.FLOWABLE_URL,
      process.env.FLOWABLE_USER,
      process.env.FLOWABLE_PASSWORD,
    ),
    store: new ObjectStore(),
    scanner: new ClamScanner(),
  });
  console.log(
    JSON.stringify(
      {
        format: "sirocco.connector-import-result@1",
        ...result,
        sourceSha256: createHash("sha256").update(bytes).digest("hex"),
      },
      null,
      2,
    ),
  );
} finally {
  await pool.end();
}
