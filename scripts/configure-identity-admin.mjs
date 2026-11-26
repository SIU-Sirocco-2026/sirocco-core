// SPDX-License-Identifier: Apache-2.0
// Explicit local operator setup; bootstrap credentials never enter application containers.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { readLocalEnv, local } from "./local-config.mjs";
const env = readLocalEnv();
const origin = local.authOrigin;
const tokenResponse = await fetch(
  origin + "/realms/master/protocol/openid-connect/token",
  {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "password",
      client_id: "admin-cli",
      username: "admin",
      password: env.KEYCLOAK_ADMIN_PASSWORD,
    }),
    signal: AbortSignal.timeout(10000),
  },
);
assert.ok(tokenResponse.ok, "Identity operator sign-in failed");
const token = (await tokenResponse.json()).access_token;
async function admin(path, method = "GET", body) {
  const r = await fetch(origin + "/admin/realms/sirocco" + path, {
    method,
    headers: {
      Authorization: "Bearer " + token,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(10000),
  });
  assert.ok(r.ok, `Identity setup failed (${r.status})`);
  return r.status === 204 || !r.headers.get("content-type")?.includes("json")
    ? null
    : r.json();
}
const clientId = "sirocco-account-manager";
let client = (await admin("/clients?clientId=" + clientId))[0];
if (!client) {
  await admin("/clients", "POST", {
    clientId,
    name: "Sirocco Core account management",
    protocol: "openid-connect",
    publicClient: false,
    serviceAccountsEnabled: true,
    standardFlowEnabled: false,
    directAccessGrantsEnabled: false,
    enabled: true,
    secret: randomBytes(32).toString("hex"),
  });
  client = (await admin("/clients?clientId=" + clientId))[0];
}
assert.ok(
  client.serviceAccountsEnabled &&
    !client.publicClient &&
    !client.standardFlowEnabled &&
    !client.directAccessGrantsEnabled,
  "Existing identity service client must be reviewed before reuse",
);
const service = await admin(`/clients/${client.id}/service-account-user`);
const management = (await admin("/clients?clientId=realm-management"))[0];
const permissions = await Promise.all(
  ["manage-users", "view-users", "query-users"].map((name) =>
    admin(`/clients/${management.id}/roles/${name}`),
  ),
);
await admin(
  `/users/${service.id}/role-mappings/clients/${management.id}`,
  "POST",
  permissions,
);
const profile = await admin("/users/profile");
for (const name of ["siroccoProvisioningId", "siroccoApplication"]) {
  if (!profile.attributes.some((a) => a.name === name))
    profile.attributes.push({
      name,
      displayName: name,
      permissions: { view: ["admin"], edit: ["admin"] },
      multivalued: false,
    });
}
await admin("/users/profile", "PUT", profile);
const secret = (await admin(`/clients/${client.id}/client-secret`)).value;
assert.ok(typeof secret === "string" && secret.length >= 16);
let config = await readFile(new URL("../.env", import.meta.url), "utf8");
for (const [name, value] of Object.entries({
  IDENTITY_ADMIN_URL: "http://keycloak:8080",
  IDENTITY_ADMIN_CLIENT_ID: clientId,
  IDENTITY_ADMIN_CLIENT_SECRET: secret,
})) {
  const line = name + "=" + value;
  config = new RegExp("^" + name + "=.*$", "m").test(config)
    ? config.replace(new RegExp("^" + name + "=.*$", "m"), line)
    : config.trimEnd() + "\n" + line + "\n";
}
await writeFile(new URL("../.env", import.meta.url), config, { mode: 0o600 });
console.log(
  "Configured the Core-only identity service account and protected provisioning attributes. No credentials printed.",
);
