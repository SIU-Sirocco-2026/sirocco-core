// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { randomBytes, createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { root, privateDirectory } from "./ops-lib.mjs";
import { parseLocalEnv } from "./local-config.mjs";

const directory = join(root, ".local");
privateDirectory(directory);
const path = join(directory, "core-connector.env");
let existing;
try {
  existing = parseLocalEnv(await readFile(path, "utf8"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
if (existing) {
  if (
    !/^[a-f0-9]{64}$/.test(existing.CORE_CONNECTOR_TOKEN || "") ||
    !/^[a-z0-9_-]+$/.test(existing.SIROCCO_CORE_NETWORK || "")
  )
    throw new Error(
      "Cấu hình connector đã có không hợp lệ. Khôi phục bản gốc trước khi tiếp tục.",
    );
} else {
  const token = randomBytes(32).toString("hex");
  const suffix = createHash("sha256").update(root).digest("hex").slice(0, 10);
  await writeFile(
    path,
    `CORE_CONNECTOR_TOKEN=${token}\nSIROCCO_CORE_NETWORK=sirocco-core-link-${suffix}\nCORE_CONTRACT_VERSION=2.0\nCORE_CONNECTOR_MODE=scoped\nCORE_CONNECTOR_CLIENT_ID=schoolops\n`,
    { mode: 0o600, flag: "wx" },
  );
}
console.log("Core connector đã sẵn sàng trong .local/core-connector.env.");
