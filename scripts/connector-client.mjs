// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import pg from "pg";
import {
  credentialHash,
  migrateConnectorRegistry,
  provisionConnectorClient,
  changeConnectorClientScopes,
  connectorScopes,
  restrictConnectorClientScopes,
} from "../dist/connector-registry.js";
const [command, id, scopeText, ...extra] = process.argv.slice(2);
if (
  !process.env.DATABASE_URL ||
  extra.length ||
  !["create", "register", "grant", "revoke", "restrict", "disable", "list"].includes(command)
)
  throw new Error(
    "Usage: connector-client.mjs create|register|grant|revoke|restrict <id> <comma-scopes> | disable <id> | list; DATABASE_URL is required",
  );
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 5000,
});
try {
  if (["create", "register", "grant", "revoke"].includes(command)) {
    const token = process.env.CORE_CLIENT_TOKEN;
    if (!token || token.length < 32 || token.length > 512)
      throw new Error(
        "CORE_CLIENT_TOKEN must contain a server-only credential of 32–512 characters",
      );
    const scopes = scopeText?.split(",");
    if (!scopes?.length || scopes.some((s) => !connectorScopes.includes(s)))
      throw new Error("Explicit supported scopes are required");
    await migrateConnectorRegistry(pool);
    const input = { id, credentialHash: credentialHash(token), scopes };
    if (command === "grant" || command === "revoke") {
      await changeConnectorClientScopes(pool, input, command);
      console.log((command === "grant" ? "Đã cấp thêm" : "Đã rút") + " scope cho client " + id + ".");
    } else {
      await provisionConnectorClient(pool, input, command === "create");
      console.log("Đã " + (command === "create" ? "tạo" : "đăng ký lại") + " client " + id + ".");
    }
  } else if (command === "restrict") {
    await restrictConnectorClientScopes(pool, { id, scopes: scopeText?.split(",") });
    console.log("Đã giảm quyền client " + id + "; credential và trạng thái thu hồi được giữ nguyên.");
  } else if (command === "disable") {
    if (!/^[a-z][a-z0-9_-]{0,39}$/.test(id || "") || scopeText)
      throw new Error("A client id is required");
    const result = await pool.query(
      "UPDATE connector_clients SET enabled=false,updated_at=now() WHERE id=$1",
      [id],
    );
    if (!result.rowCount) throw new Error("Connector client not found");
    console.log("Disabled connector client " + id + ".");
  } else {
    if (id || scopeText) throw new Error("list takes no arguments");
    console.log(
      JSON.stringify(
        (
          await pool.query(
            "SELECT id,scopes,enabled,updated_at FROM connector_clients ORDER BY id",
          )
        ).rows,
        null,
        2,
      ),
    );
  }
} finally {
  await pool.end();
}
