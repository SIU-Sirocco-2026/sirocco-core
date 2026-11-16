// SPDX-License-Identifier: Apache-2.0
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, copyFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { parseLocalEnv } from "../scripts/local-config.mjs";
const execute = promisify(execFile);

test("init môi trường mới tạo namespace riêng và chạy lại giữ secret", async () => {
  const folder = await mkdtemp(join(tmpdir(), "sirocco-init-namespace-"));
  try {
    await mkdir(join(folder, "scripts"));
    for (const name of ["init.mjs", "local-config.mjs", "local-secrets.mjs", "realm-ui.mjs"])
      await copyFile(new URL("../scripts/" + name, import.meta.url), join(folder, "scripts", name));
    const env = { ...process.env, COMPOSE_PROJECT_NAME: "namespace-fixture",
      SIROCCO_WEB_PORT: "39088", SIROCCO_AUTH_PORT: "39180" };
    delete env.SIROCCO_CORE_NETWORK;
    await execute(process.execPath, [join(folder, "scripts/init.mjs")], { env, windowsHide: true });
    const first = parseLocalEnv(await readFile(join(folder, ".env"), "utf8"));
    assert.equal(first.SIROCCO_CORE_NETWORK, "namespace-fixture-link");
    await execute(process.execPath, [join(folder, "scripts/init.mjs")], { env, windowsHide: true });
    assert.deepEqual(parseLocalEnv(await readFile(join(folder, ".env"), "utf8")), first);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
