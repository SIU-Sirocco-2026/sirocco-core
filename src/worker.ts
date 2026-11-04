// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { migrate, pool } from "./db.js";
import { ObjectStore } from "./storage.js";
import { ClamScanner } from "./scanner.js";
import { scanNextFoundationFile } from "./foundation-files.js";

const store = new ObjectStore(),
  scanner = new ClamScanner();
let stopping = false;
process.on("SIGTERM", () => {
  stopping = true;
});
process.on("SIGINT", () => {
  stopping = true;
});
await migrate();
async function lane(job: () => Promise<unknown>, interval: number) {
  while (!stopping) {
    try {
      await job();
    } catch (error) {
      console.warn("Core worker retry:", (error as Error).message);
    }
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}
console.log("Sirocco Core file worker started");
await Promise.all([
  lane(async () => {
    await store.ready();
    await scanNextFoundationFile(pool, store, scanner);
  }, 1000),
  lane(
    () =>
      pool.query(
        "INSERT INTO worker_heartbeat(id) VALUES('core-files') ON CONFLICT(id) DO UPDATE SET last_seen=now()",
      ),
    3000,
  ),
]);
await pool.end();
