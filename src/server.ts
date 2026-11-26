// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { createApp } from "./app.js";
import { remoteKey } from "./auth.js";
import { migrate, pool, technicianId } from "./db.js";
import { Flowable } from "./workflow.js";
import { ObjectStore } from "./storage.js";
import { ClamScanner } from "./scanner.js";
import { coreConnectorRouter } from "./core-connector.js";
import { Router } from "express";
import { identityAdminRouter, migrateIdentityAdmin } from "./identity-admin.js";
import { KeycloakIdentityProvider } from "./identity-provider.js";

import { scopedCoreConnectorRouter } from "./scoped-connector.js";
import { migrateConnectorRecords } from "./connector-records.js";
import {
  ConnectorRegistry,
  migrateConnectorRegistry,
  assertLegacyConnectorIsolated,
} from "./connector-registry.js";

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}
const connectorMode = process.env.CORE_CONNECTOR_MODE || "legacy";
if (!["legacy", "scoped"].includes(connectorMode))
  throw new Error("Invalid CORE_CONNECTOR_MODE");
const issuer = required("OIDC_ISSUER");
const store = new ObjectStore();
const workflow = new Flowable(
  required("FLOWABLE_URL"),
  required("FLOWABLE_USER"),
  required("FLOWABLE_PASSWORD"),
);
let definition: string | undefined;
let initializing = false,
  initialized = false;
async function initialize() {
  if (initializing || initialized) return;
  initializing = true;
  try {
    await migrate(
      connectorMode === "scoped" ? {
        configure: async db => {
          await migrateConnectorRegistry(db);
          await migrateConnectorRecords(db);
          await migrateIdentityAdmin(db);
        },
      } : {},
    );
    if (connectorMode === "legacy") await assertLegacyConnectorIsolated(pool);
    await store.ready();
    await workflow.ready();
    definition = await workflow.deploy(required("BPMN_PATH"));
    initialized = true;
    console.log("Sirocco Core Foundation ready.");
  } catch (error) {
    console.warn(
      "Waiting for Core services:",
      error instanceof Error ? error.message : "Unavailable",
    );
  } finally {
    initializing = false;
  }
}
const app = createApp({
  coreOnly: true,
  business: connectorMode === "scoped"
    ? Router().use("/identity-admin", identityAdminRouter(pool, new KeycloakIdentityProvider(), issuer))
    : undefined,
  connector:
    connectorMode === "scoped"
      ? scopedCoreConnectorRouter(
          workflow,
          store,
          new ClamScanner(),
          new ConnectorRegistry(pool),
        )
      : process.env.CORE_CONNECTOR_TOKEN
        ? coreConnectorRouter(
            workflow,
            store,
            new ClamScanner(),
            process.env.CORE_CONNECTOR_TOKEN,
            () => initialized,
          )
        : undefined,
  store,
  pool,
  workflow,
  issuer,
  technicianId,
  audience: required("OIDC_AUDIENCE"),
  key: remoteKey(required("OIDC_JWKS_URL")),
  definitionId: () => definition,
  readiness: async () => {
    if (!initialized || !definition) throw new Error("Initializing");
    await Promise.all([
      pool.query("SELECT 1"),
      workflow.ready(),
      fetch(
        process.env.OIDC_DISCOVERY_URL ||
          `${issuer}/.well-known/openid-configuration`,
        { signal: AbortSignal.timeout(4000) },
      ).then((response) => {
        if (!response.ok) throw new Error("Identity unavailable");
      }),
    ]);
    return { database: "ready", identity: "ready", workflow: "ready" };
  },
});
const server = app.listen(Number(process.env.PORT || 3000), "0.0.0.0", () =>
  console.log("Sirocco Core API listening"),
);
await initialize();
const timer = setInterval(() => void initialize(), 5000);
async function shutdown() {
  clearInterval(timer);
  server.close();
  await pool.end();
}
process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
