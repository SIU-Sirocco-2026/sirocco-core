// SPDX-License-Identifier: Apache-2.0
import { test } from "node:test";
import assert from "node:assert/strict";
import { KeycloakIdentityProvider } from "../dist/identity-provider.js";
test("identity service creates disabled accounts with temporary credentials and changes only allowlisted application roles", async () => {
  const calls = [];
  const transport = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith("/token")) return Response.json({ access_token: "private-token", expires_in: 60 });
    if (url.endsWith("/role-mappings/realm") && init.method === "GET") return Response.json([{ id: "old", name: "reporter" }, { id: "default", name: "default-roles-sirocco" }]);
    if (url.endsWith("/roles/technician")) return Response.json({ id: "new", name: "technician" });
    return new Response(null, { status: 204 });
  };
  const provider = new KeycloakIdentityProvider({ IDENTITY_ADMIN_URL: "http://identity.test", IDENTITY_ADMIN_CLIENT_ID: "account-manager", IDENTITY_ADMIN_CLIENT_SECRET: "private-service-secret" }, transport);
  await provider.create({ username: "new-user", displayName: "Test User", email: "test@example.org", password: "Private-Temporary-Password", requestId: "request", clientId: "schoolops" });
  const creation = JSON.parse(calls.find(c => c.url.endsWith("/users")).init.body);
  assert.equal(creation.enabled, false); assert.equal(creation.emailVerified, false);
  assert.deepEqual(creation.requiredActions, ["UPDATE_PASSWORD"]); assert.equal(creation.credentials[0].temporary, true);
  assert.deepEqual(creation.attributes.siroccoApplication, ["schoolops"]);
  await provider.roles("user-id", ["technician"]);
  const removed = JSON.parse(calls.find(c => c.init.method === "DELETE").init.body); assert.deepEqual(removed.map(r => r.name), ["reporter"]);
  assert.equal(calls.filter(c => c.url.endsWith("/token")).length, 1);
  assert.ok(!JSON.stringify(creation).includes("private-service-secret"));
});
test("unavailable identity service returns sanitized errors", async () => {
  const provider = new KeycloakIdentityProvider({ IDENTITY_ADMIN_CLIENT_ID: "account-manager", IDENTITY_ADMIN_CLIENT_SECRET: "do-not-leak" }, async () => new Response("secret upstream diagnostics do-not-leak", { status: 403 }));
  await assert.rejects(provider.find("test"), e => e.status === 503 && !e.message.includes("do-not-leak"));
  const missing = new KeycloakIdentityProvider({}); await assert.rejects(missing.find("test"), e => e.code === "IDENTITY_NOT_CONFIGURED");
});
