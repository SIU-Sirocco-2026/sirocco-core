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
ensureDocker();
// This explicit operator command can enable a revoked client. Normal startup never provisions clients.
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
      "register",
      link.CORE_CONNECTOR_CLIENT_ID,
      "workflow.read,workflow.deploy,workflow.start,workflow.complete,workflow.assign,objects.read,objects.write,objects.promote,scanner.scan" + (link.CORE_IDENTITY_ADMIN_ENABLED === "true" ? ",identity.manage" : ""),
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
