// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { compose, ensureDocker, root } from "./ops-lib.mjs";
import { startupRevision } from "./startup-revision.mjs";
import { local, parseLocalEnv } from "./local-config.mjs";
import { assertLocalStartup } from "./local-secrets.mjs";
import { preflight } from "./preflight.mjs";

await assertLocalStartup(root);
ensureDocker();
let connector = {};
try {
  connector = parseLocalEnv(await readFile(join(root, ".local/core-connector.env"), "utf8"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const version = JSON.parse(await readFile(join(root, "package.json"), "utf8")).version;
const source = await startupRevision();
const runtimeEnv = { ...connector, ...process.env, SIROCCO_SOURCE_REVISION: source, SIROCCO_APP_VERSION: version };
console.log(JSON.stringify(await preflight(runtimeEnv)));
console.log(`Sirocco Core ${version} (${source}): ${local.webOrigin}; Identity: ${local.authOrigin}.`);
console.log(compose(["up", "-d", "--build", "--wait", "--wait-timeout", "480"], {
  env: runtimeEnv,
  timeout: 1200000,
}));
