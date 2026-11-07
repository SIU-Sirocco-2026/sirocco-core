// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
import { coreConnectorRouter } from "../dist/core-connector.js";

test("authenticated contract discovery is honest and unsupported versions cannot reach mutations", async () => {
  const token = "synthetic-contract-credential-0123456789012345";
  let effects = 0;
  const workflow = {
    deployXml: async () => {
      effects++;
      return "definition:1:synthetic";
    },
  };
  const app = express().use(express.json());
  app.use("/connector", coreConnectorRouter(workflow, {}, {}, token));
  app.use((error, _req, res, _next) =>
    res.status(error.status || 500).json({ error: { code: error.code } }),
  );
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port + "/connector";
  const headers = { Authorization: "Bearer " + token };
  try {
    assert.equal((await fetch(base + "/contract")).status, 401);
    const response = await fetch(base + "/contract", { headers });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const contract = await response.json();
    assert.equal(contract.contract, "sirocco.connector");
    assert.equal(contract.version, "1.0");
    assert.equal(contract.isolation, "single-trusted-application");
    assert.equal(contract.limitations.applicationIsolation, false);
    assert.equal(contract.limitations.distributedTransaction, false);
    assert.ok(contract.capabilities.includes("objects.promote.verified"));
    assert.ok(!JSON.stringify(contract).includes(token));
    for (const version of ["2.0", "1.1", "1.0,2.0", ""]) {
      const denied = await fetch(base + "/deployments", {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "application/json",
          "X-Core-Contract-Version": version,
        },
        body: JSON.stringify({
          xml: "<definitions/>",
          name: "synthetic-contract-test",
        }),
      });
      assert.equal(denied.status, 406);
      assert.equal(
        (await denied.json()).error.code,
        "CONNECTOR_CONTRACT_UNSUPPORTED",
      );
    }
    assert.equal(effects, 0);
    for (const version of [undefined, "1.0"]) {
      const accepted = await fetch(base + "/deployments", {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "application/json",
          ...(version ? { "X-Core-Contract-Version": version } : {}),
        },
        body: JSON.stringify({
          xml: "<definitions/>",
          name: "synthetic-contract-test",
        }),
      });
      assert.equal(accepted.status, 200);
    }
    assert.equal(effects, 2);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("legacy initialization guard cannot expose connector effects while downgrade checks fail", async () => {
  const token = "synthetic-not-ready-token-01234567890123456789";
  let ready = false,
    effects = 0;
  const app = express().use(express.json());
  app.use(
    "/connector",
    coreConnectorRouter(
      {
        deployXml: async () => {
          effects++;
          return "definition";
        },
      },
      {},
      {},
      token,
      () => ready,
    ),
  );
  app.use((error, _req, res, _next) =>
    res.status(error.status || 503).json({ error: { code: error.code } }),
  );
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port + "/connector";
  try {
    assert.equal((await fetch(base + "/contract")).status, 401);
    const init = {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
        "X-Core-Contract-Version": "1.0",
      },
      body: JSON.stringify({ name: "fixture", xml: "<definitions/>" }),
    };
    const blocked = await fetch(base + "/deployments", init);
    assert.equal(blocked.status, 503);
    assert.equal((await blocked.json()).error.code, "CORE_INITIALIZING");
    assert.equal(effects, 0);
    ready = true;
    assert.equal((await fetch(base + "/deployments", init)).status, 200);
    assert.equal(effects, 1);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
