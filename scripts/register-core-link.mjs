// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { compose, ensureDocker, root } from "./ops-lib.mjs";
import { parseLocalEnv } from "./local-config.mjs";

const link = parseLocalEnv(
  await readFile(join(root, ".local/core-connector.env"), "utf8"),
);
if (
  link.CORE_CONNECTOR_MODE !== "scoped" ||
  link.CORE_CONTRACT_VERSION !== "2.0" ||
  !/^[a-z][a-z0-9_-]{0,39}$/.test(link.CORE_CONNECTOR_CLIENT_ID ?? "") ||
  !/^[a-f0-9]{64}$/.test(link.CORE_CONNECTOR_TOKEN ?? "")
)
  throw new Error(
    "Initialize a new v2 link, or complete the documented legacy migration before registering.",
  );
const [option, scopes, ...extra] = process.argv.slice(2);
const action = option?.slice(2) || "register";
if (extra.length || (option && (!["--create", "--grant", "--revoke"].includes(option) || (action === "create" ? scopes : !scopes))))
  throw new Error("Dùng register-core-link.mjs [--create | --grant <scopes> | --revoke <scopes>].");
const defaults = "workflow.read,workflow.deploy,workflow.start,workflow.complete,workflow.assign,objects.read,objects.write,objects.promote,scanner.scan";
ensureDocker();
console.log(
  compose(
    [
      "exec",
      "-T",
      "-e",
      "CORE_CLIENT_TOKEN",
      "api",
      "node",
      "scripts/connector-client.mjs",
      action,
      link.CORE_CONNECTOR_CLIENT_ID,
      scopes || defaults,
    ],
    {
      env: {
        ...link,
        ...process.env,
        CORE_CLIENT_TOKEN: link.CORE_CONNECTOR_TOKEN,
      },
    },
  ),
);
