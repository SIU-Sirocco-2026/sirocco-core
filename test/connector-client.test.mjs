// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import {
  CoreConnectorClient,
  CoreConnectorError,
} from "../dist/connector-client.js";
import { connectorContract } from "../dist/connector-contract.js";
const token = "synthetic-client-token-01234567890123456789";
async function fixture(handler, job, options = {}) {
  const requests = [];
  const server = createServer(async (req, res) => {
    requests.push({ path: req.url, method: req.method, headers: req.headers });
    try {
      await handler(req, res);
    } catch {
      res.destroy();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base =
    "http://127.0.0.1:" + server.address().port + "/api/core/connector";
  try {
    await job(new CoreConnectorClient(base, token, options), requests, base);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}
function json(res, value, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(value));
}

test("concurrent first operations share authenticated discovery and all requests pin version", async () => {
  await fixture(
    (req, res) =>
      json(
        res,
        req.url.endsWith("/contract") ? connectorContract() : { ok: true },
      ),
    async (client, requests) => {
      await Promise.all([
        client.request("/ready"),
        client.request("/deployments", {
          name: "fixture",
          xml: "<definitions/>",
        }),
        client.request("/scan", Buffer.from("safe")),
      ]);
      assert.equal(
        requests.filter((r) => r.path.endsWith("/contract")).length,
        1,
      );
      assert.equal(requests[0].path, "/api/core/connector/contract");
      for (const request of requests) {
        assert.equal(request.headers.authorization, "Bearer " + token);
        assert.equal(request.headers["x-core-contract-version"], "1.0");
      }
      assert.equal(
        requests.find((r) => r.path.endsWith("/scan")).headers["content-type"],
        "application/octet-stream",
      );
    },
  );
});

test("incompatible, malformed, incomplete and old Core never receive a mutation", async (t) => {
  for (const [name, reply, status] of [
    ["wrong version", { ...connectorContract(), version: "2.0" }, 200],
    ["wrong identity", { ...connectorContract(), contract: "another" }, 200],
    ["missing capability", { ...connectorContract(), capabilities: [] }, 200],
    [
      "malformed capabilities",
      { ...connectorContract(), capabilities: [42] },
      200,
    ],
    ["wrong auth", { ...connectorContract(), authentication: "none" }, 200],
    ["old Core", {}, 404],
    ["oversize", { ...connectorContract(), padding: "x".repeat(65536) }, 200],
  ])
    await t.test(name, () =>
      fixture(
        (_req, res) => json(res, reply, status),
        async (client, requests) => {
          await assert.rejects(
            client.request("/deployments", { xml: "test" }),
            CoreConnectorError,
          );
          assert.deepEqual(
            requests.map((r) => r.path),
            ["/api/core/connector/contract"],
          );
        },
      ),
    );
  await t.test("invalid JSON", () =>
    fixture(
      (_req, res) => res.end("<html>"),
      async (client, requests) => {
        await assert.rejects(client.request("/objects", Buffer.from("safe")), {
          code: "CONNECTOR_RESPONSE_INVALID",
        });
        assert.equal(requests.length, 1);
      },
    ),
  );
});

test("failed discovery is retriable but mutation is never sent until discovery succeeds", async () => {
  let discoveries = 0;
  await fixture(
    (req, res) => {
      if (req.url.endsWith("/contract"))
        json(res, ++discoveries === 1 ? {} : connectorContract());
      else json(res, { ok: true });
    },
    async (client, requests) => {
      await assert.rejects(client.request("/workflow", { operation: "test" }), {
        code: "CONNECTOR_CONTRACT_INCOMPATIBLE",
      });
      assert.equal(requests.length, 1);
      await client.request("/workflow", { operation: "test" });
      assert.equal(discoveries, 2);
      assert.equal(requests.length, 3);
    },
  );
});

test("discovery timeout blocks mutation and does not disclose credentials", async () => {
  await fixture(
    () => {},
    async (client, requests) => {
      await assert.rejects(client.request("/workflow", {}), (e) => {
        assert.equal(e.code, "CONNECTOR_TIMEOUT");
        assert.equal(e.retryable, true);
        assert.ok(!e.message.includes(token));
        return true;
      });
      assert.equal(requests.length, 1);
    },
    { discoveryTimeoutMs: 40 },
  );
});

test("HTTP codes stay distinct, messages redact upstream text, and no automatic retry follows effects", async (t) => {
  for (const [status, code, retryable] of [
    [401, "INVALID_CONNECTOR", false],
    [403, "CONNECTOR_SCOPE_DENIED", false],
    [409, "RESOURCE_CONFLICT", false],
    [422, "INVALID_INPUT", false],
    [429, "BUSY", true],
    [503, "DEPENDENCY_UNAVAILABLE", true],
  ])
    await t.test(String(status), () =>
      fixture(
        (req, res) =>
          json(
            res,
            req.url.endsWith("/contract")
              ? connectorContract()
              : { error: { code, message: token } },
            req.url.endsWith("/contract") ? 200 : status,
          ),
        async (client, requests) => {
          await assert.rejects(
            client.request("/workflow", {}),
            (e) =>
              e.status === status &&
              e.code === code &&
              e.retryable === retryable &&
              !e.message.includes(token),
          );
          assert.equal(requests.length, 2);
        },
      ),
    );
});

test("lost mutation response is one ambiguous effect; SDK never replays it", async () => {
  let effects = 0;
  await fixture(
    (req, res) => {
      if (req.url.endsWith("/contract")) return json(res, connectorContract());
      effects++;
      req.socket.destroy();
    },
    async (client, requests) => {
      await assert.rejects(client.request("/workflow", {}), {
        code: "CONNECTOR_UNAVAILABLE",
      });
      assert.equal(effects, 1);
      assert.equal(requests.length, 2);
    },
  );
});

test("SDK thông báo thời gian chờ của gateway và ưu tiên Retry-After", async () => {
  const replies = [
    { status: 429, headers: { "X-RateLimit-Reset": "59.26" }, delay: 59260 },
    { status: 429, headers: { "Retry-After": "0", "X-RateLimit-Reset": "53" }, delay: 0 },
    { status: 429, headers: { "Retry-After": "invalid", "X-RateLimit-Reset": "3" }, delay: 3000 },
    { status: 429, headers: { "X-RateLimit-Reset": "99999999999999" }, delay: undefined },
    { status: 503, headers: { "Retry-After": "7" }, delay: 7000 },
    { status: 503, headers: { "X-RateLimit-Reset": "53" }, delay: undefined },
    { status: 403, headers: { "Retry-After": "7" }, delay: undefined },
  ];
  let index = 0;
  await fixture(
    (req, res) => {
      if (req.url.endsWith("/contract")) return json(res, connectorContract());
      const { status, headers } = replies[index++];
      res.writeHead(status, headers).end("{}");
    },
    async (client, requests) => {
      for (const { status, delay } of replies)
        await assert.rejects(client.request("/workflow", {}), (error) => {
          assert.equal(error.status, status);
          assert.equal(error.retryAfterMs, delay);
          return true;
        });
      assert.equal(requests.length, replies.length + 1);
    },
  );
});

test("caller cannot redirect requests or override credential and version", async () => {
  await fixture(
    (_req, res) => json(res, connectorContract()),
    async (client, requests, base) => {
      for (const path of [
        "//evil.invalid",
        "/../scan",
        "/scan?x=1",
        "https://evil.invalid",
      ])
        await assert.rejects(client.request(path, {}), {
          code: "CONNECTOR_CONFIGURATION",
        });
      for (const header of [
        "authorization",
        "Authorization",
        "X-Core-Contract-Version",
        "Content-Type",
      ])
        await assert.rejects(
          client.request("/scan", {}, { [header]: "invalid" }),
          { code: "CONNECTOR_CONFIGURATION" },
        );
      assert.equal(requests.length, 0);
      for (const badBase of [
        base + "/",
        base + "?token=x",
        base.replace("http://", "ftp://"),
        base.replace("127.0.0.1", "user:secret@127.0.0.1"),
      ])
        assert.throws(() => new CoreConnectorClient(badBase, token), {
          code: "CONNECTOR_CONFIGURATION",
        });
    },
  );
});
