// SPDX-License-Identifier: Apache-2.0
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { once } from "node:events";
import { assertPortAvailable, bindingsOverlap } from "../scripts/preflight.mjs";

test("preflight phát hiện host wildcard dùng cùng cổng loopback", () => {
  assert.equal(bindingsOverlap({ host: "0.0.0.0", port: 8088 }, { host: "127.0.0.1", port: 8088 }), true);
  assert.equal(bindingsOverlap({ host: "", port: 8088 }, { host: "127.0.0.1", port: 8088 }), true);
  assert.equal(bindingsOverlap({ host: "127.0.0.1", port: 8088 }, { host: "127.0.0.1", port: 8180 }), false);
});

test("preflight báo rõ cổng bị chiếm và chấp nhận sau khi cổng được giải phóng", async () => {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  await assert.rejects(assertPortAvailable(port), /Chọn cổng khác/);
  await new Promise(resolve => server.close(resolve));
  await assertPortAvailable(port);
});
