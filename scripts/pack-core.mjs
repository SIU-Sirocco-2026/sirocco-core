// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { docker, ensureDocker, privateDirectory, removeOwnedDirectory, root, run, sourceRevision, utilityImage } from "./ops-lib.mjs";

const destination = process.argv[2];
if (!destination) throw new Error("Use node scripts/pack-core.mjs OUTPUT_DIRECTORY");
assert.equal(run("git", ["status", "--porcelain"]).trim(), "", "Build the artifact from a clean Core commit");
const output = resolve(destination);
const revision = sourceRevision();
const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
assert.match(pkg.version, /^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i);
assert.match(pkg.packageManager, /^pnpm@\d+\.\d+\.\d+$/);
ensureDocker();

const local = join(root, ".local");
privateDirectory(local);
const scratch = await mkdtemp(join(local, "core-pack-"));
try {
  const source = join(scratch, "source");
  const artifacts = join(scratch, "artifacts");
  const archive = join(scratch, "source.tar");
  const name = `sirocco-core-${pkg.version}.tgz`;
  await mkdir(source);
  await mkdir(artifacts);
  run("git", [
    "archive",
    "--format=tar",
    `--add-virtual-file=SOURCE-REVISION:${revision}\n`,
    "-o",
    archive,
    revision,
  ]);
  run("tar", ["-xf", archive, "-C", source]);
  // Build and pack inside the same pinned Linux image on every host.
  // Git archive supplies the committed line endings. No host secrets enter it.
  docker([
    "run", "--rm",
    "--mount", `type=bind,src=${source},dst=/input,readonly`,
    "--mount", `type=bind,src=${artifacts},dst=/output`,
    "-w", "/build", utilityImage, "sh", "-eu", "-c",
    'cp -a /input/. . && npm install --global "$1" && pnpm install --frozen-lockfile && pnpm build && pnpm pack --pack-destination /output',
    "pack-core", pkg.packageManager,
  ], { timeout: 600000 });
  const tarball = join(artifacts, name);
  const digest = createHash("sha256").update(await readFile(tarball)).digest("hex");
  await mkdir(output, { recursive: true });
  await copyFile(tarball, join(output, name), constants.COPYFILE_EXCL);
  await writeFile(join(output, name + ".sha256"), `${digest}  ${name}\n`, { flag: "wx" });
  console.log(`Core ${revision} -> ${name}\nSHA-256 ${digest}`);
} finally {
  await removeOwnedDirectory(scratch, local, "core-pack-");
}
