// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import assert from "node:assert/strict";
import { mkdtemp, copyFile, readdir, readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { client, recorder, sleep } from "./test-client.mjs";
import { local } from "./local-config.mjs";
import { compose, removeOwnedDirectory } from "./ops-lib.mjs";
import { waitForGatewayBudget } from "./gateway-budget.mjs";

const coreOnly = process.argv.includes("--core-only");
const budget = await waitForGatewayBudget(local.webOrigin);
if (budget.waitedMs)
  console.log(
    `Gateway quota low; waited ${budget.waitedMs}ms before starting the client probe.`,
  );
const c = await client();
const { check } = await recorder(
  coreOnly ? "core-only-integration" : "headless-client-integration",
);
const dir = await mkdtemp(join(tmpdir(), "schoolops headless integration-"));
const source = new URL(
  "../examples/headless-client/client.mjs",
  import.meta.url,
);
const destination = join(dir, "client.mjs");
const key = randomUUID();
const title = `Nhiệm vụ client HTTP độc lập giả lập ${Date.now()}`;
let task;
async function invoke(user, args, expectedExit = 0) {
  const token = c.tokens[user] || (await c.login(user));
  let result;
  try {
    result = await promisify(execFile)(
      process.execPath,
      ["client.mjs", ...args],
      {
        cwd: dir,
        timeout: 15000,
        windowsHide: true,
        env: {
          ...process.env,
          SIROCCO_API_URL: `${local.webOrigin}/api`,
          SIROCCO_ACCESS_TOKEN: token,
        },
      },
    );
    result.exitCode = 0;
  } catch (error) {
    if (typeof error.code !== "number" || !error.stdout)
      throw new Error("Could not execute the copied headless client");
    result = {
      stdout: error.stdout,
      stderr: error.stderr,
      exitCode: error.code,
    };
  }
  assert.equal(
    result.stderr,
    "",
    "Client must not print stack traces or credentials",
  );
  assert.equal(
    result.stdout.includes(token),
    false,
    "Client must not print its access token",
  );
  const output = JSON.parse(result.stdout);
  const status = Number.isInteger(output.status)
    ? output.status
    : "unavailable";
  const code =
    typeof output.code === "string" && /^[A-Z0-9_]{1,80}$/.test(output.code)
      ? output.code
      : "unavailable";
  assert.equal(
    result.exitCode,
    expectedExit,
    `Unexpected client exit status (HTTP ${status}, code ${code})`,
  );
  return output;
}
try {
  if (coreOnly) {
    await check(
      "Core gateway serves its API without SchoolOps web or business routes",
      async () => {
        const origin = local.webOrigin;
        const get = (path, headers) =>
          fetch(`${origin}${path}`, {
            headers,
            signal: AbortSignal.timeout(10000),
          });
        const config = await get("/api/config");
        assert.equal(config.status, 200);
        assert.equal(config.headers.get("X-Sirocco-Gateway"), "APISIX");
        assert.equal((await config.json()).runtime, "core");
        assert.equal((await get("/")).status, 404);
        const headers = {
          Authorization: `Bearer ${await c.login("reporter")}`,
        };
        for (const route of [
          "/api/g01/cases",
          "/api/g02/cases",
          "/api/g03/cases",
          "/api/packs",
        ]) {
          assert.equal((await get(route, headers)).status, 404, route);
        }
        const tables = JSON.parse(
          compose([
            "exec",
            "-T",
            "postgres",
            "psql",
            "-U",
            "postgres",
            "-d",
            "schoolops",
            "-tAc",
            "SELECT json_agg(tablename ORDER BY tablename) FROM pg_tables WHERE schemaname='public'",
          ]),
        );
        assert.ok(tables.includes("foundation_files"));
        assert.ok(tables.includes("foundation_runs"));
        for (const businessTable of [
          "cases",
          "rooms",
          "assets",
          "pack_revisions",
          "environment_sources",
        ]) {
          assert.ok(!tables.includes(businessTable), businessTable);
        }
      },
    );
  }
  await check(
    "a single copied client outside Git and node_modules reads real Identity through the gateway",
    async () => {
      await copyFile(source, destination);
      assert.deepEqual(await readdir(dir), ["client.mjs"]);
      const hash = (data) => createHash("sha256").update(data).digest("hex");
      assert.equal(
        hash(await readFile(source)),
        hash(await readFile(destination)),
      );
      const identity = await invoke("reporter", ["identity"]);
      assert.equal(identity.status, 200);
      assert.ok(identity.data.user.roles.includes("reporter"));
      assert.equal(
        identity.data.user.id,
        "11111111-1111-4111-8111-111111111111",
      );
    },
  );
  await check(
    "reporter creates and explicitly replays the same key with one task and process while conflicting content is rejected",
    async () => {
      const created = await invoke("reporter", ["create", key, title]);
      assert.equal(created.status, 201);
      task = created.data.item;
      assert.equal(task.status, "waiting");
      assert.ok(task.processId && task.definitionId);
      const replay = await invoke("reporter", ["create", key, title]);
      assert.equal(replay.status, 200);
      assert.equal(replay.data.item.id, task.id);
      assert.equal(replay.data.item.processId, task.processId);
      const list = await invoke("reporter", ["list"]);
      assert.equal(
        list.data.items.filter((item) => item.id === task.id).length,
        1,
      );
      const conflict = await invoke(
        "reporter",
        ["create", key, title + " đổi nội dung"],
        1,
      );
      assert.equal(conflict.status, 409);
      assert.equal(conflict.code, "IDEMPOTENCY_CONFLICT");
    },
  );
  await check(
    "tokens do not grant the wrong role completion or implicit technical-admin creation and task discovery",
    async () => {
      const denied = await invoke("reporter", ["complete", task.id], 1);
      assert.equal(denied.status, 403);
      const adminCreate = await invoke(
        "admin",
        ["create", randomUUID(), title],
        1,
      );
      assert.equal(adminCreate.status, 403);
      const adminList = await invoke("admin", ["list"]);
      assert.ok(!adminList.data.items.some((item) => item.id === task.id));
      const adminComplete = await invoke("admin", ["complete", task.id], 1);
      assert.equal(adminComplete.status, 404);
    },
  );
  if (coreOnly) {
    const { createClient } = await import(pathToFileURL(destination).href);
    const connect = async (role) =>
      createClient({
        apiUrl: `${local.webOrigin}/api`,
        token: c.tokens[role] || (await c.login(role)),
      });
    const waitForScan = async (api, id, expected) => {
      for (let attempt = 0; attempt < 45; attempt++) {
        const file = (await api.file(task.id, id)).data.item;
        if (["clean", "rejected"].includes(file.scanStatus)) {
          assert.equal(file.scanStatus, expected);
          assert.match(file.scanVersion, /^ClamAV /);
          return file;
        }
        await sleep(1000);
      }
      assert.fail("ClamAV did not reach the expected terminal state");
    };
    await check(
      "external client uploads once and downloads checksum-matched bytes through Core after ClamAV",
      async () => {
        const uploader = await connect("reporter");
        const assignee = await connect("technician");
        const bytes = Buffer.from("Biên bản Foundation giả lập");
        const key = randomUUID();
        const result = await uploader.attach(
          task.id,
          key,
          "bien-ban.txt",
          bytes,
        );
        assert.equal(result.status, 201);
        const id = result.data.item.id;
        assert.equal(result.data.item.scanStatus, "pending");
        const replay = await uploader.attach(
          task.id,
          key,
          "bien-ban.txt",
          bytes,
        );
        assert.equal(replay.status, 200);
        assert.equal(replay.data.item.id, id);
        await assert.rejects(
          uploader.attach(task.id, key, "bien-ban.txt", Buffer.from("changed")),
          { status: 409, code: "IDEMPOTENCY_CONFLICT" },
        );
        const clean = await waitForScan(assignee, id, "clean");
        const downloaded = await assignee.fileDigest(task.id, id);
        const digest = createHash("sha256").update(bytes).digest("hex");
        assert.equal(clean.checksum, digest);
        assert.deepEqual(downloaded.data, {
          size: bytes.length,
          checksum: digest,
        });
        const admin = await connect("admin");
        await assert.rejects(admin.file(task.id, id), { status: 404 });
        await assert.rejects(admin.fileDigest(task.id, id), { status: 404 });
        await assert.rejects(
          admin.attach(task.id, randomUUID(), "bien-ban.txt", bytes),
          { status: 404 },
        );
      },
    );
    await check(
      "Core rejects the EICAR test signature and prevents download",
      async () => {
        const uploader = await connect("reporter");
        const bytes = Buffer.from(
          "X5O!P%@AP[4\\PZX54(P^)7CC)7}$" +
            "EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*",
        );
        const { data } = await uploader.attach(
          task.id,
          randomUUID(),
          "scanner-test.txt",
          bytes,
        );
        await assert.rejects(uploader.fileDigest(task.id, data.item.id), {
          status: 409,
          code: "FILE_NOT_CLEAN",
        });
        await waitForScan(uploader, data.item.id, "rejected");
        await assert.rejects(uploader.fileDigest(task.id, data.item.id), {
          status: 409,
          code: "FILE_NOT_CLEAN",
        });
      },
    );
  }
  await check(
    "the assigned technician completes the real workflow and repeated completion retains the same finished task",
    async () => {
      const list = await invoke("technician", ["list"]);
      assert.equal(
        list.data.items.find((item) => item.id === task.id).canComplete,
        true,
      );
      const finished = await invoke("technician", ["complete", task.id]);
      assert.equal(finished.status, 200);
      assert.equal(finished.data.item.status, "completed");
      assert.equal(finished.data.item.processId, task.processId);
      const replay = await invoke("technician", ["complete", task.id]);
      assert.equal(
        replay.data.item.completedAt,
        finished.data.item.completedAt,
      );
      const reporterView = await invoke("reporter", ["list"]);
      assert.equal(
        reporterView.data.items.find((item) => item.id === task.id).status,
        "completed",
      );
      assert.deepEqual(await readdir(dir), ["client.mjs"]);
    },
  );
} finally {
  await removeOwnedDirectory(dir, tmpdir(), "schoolops headless integration-");
}
console.log(
  `Headless foundation client passed through gateway/Identity/workflow from an isolated one-file copy (${coreOnly ? "Core-only" : "SchoolOps"}).`,
);
