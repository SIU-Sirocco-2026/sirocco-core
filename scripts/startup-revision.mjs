// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import { root, run } from "./ops-lib.mjs";

const comparable = (path) => process.platform === "win32" ? path.toLowerCase() : path;

export async function startupRevision(directory = root) {
  let ownCheckout = false;
  try {
    const top = run("git", ["rev-parse", "--show-toplevel"], { cwd: directory }).trim();
    ownCheckout = comparable(await realpath(top)) === comparable(await realpath(directory));
  } catch {
    // A source archive has no Git object store. Never borrow a parent checkout's SHA.
  }
  if (ownCheckout) {
    const source = run("git", ["rev-parse", "HEAD"], { cwd: directory }).trim();
    if (!/^[a-f0-9]{40}$/.test(source)) throw new Error("Invalid Git source revision");
    return source + (run("git", ["status", "--porcelain"], { cwd: directory }).trim() ? "-dirty" : "");
  }
  let source;
  try {
    source = (await readFile(join(directory, "SOURCE-REVISION"), "utf8")).trim();
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (!/^[a-f0-9]{40}$/.test(source || ""))
    throw new Error("Startup requires its own Git checkout or a valid SOURCE-REVISION from the source release");
  return source;
}
