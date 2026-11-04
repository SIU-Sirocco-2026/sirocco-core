// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startupRevision } from "../scripts/startup-revision.mjs";
import { run, removeOwnedDirectory } from "../scripts/ops-lib.mjs";

test("startup uses its own clean or dirty Git revision", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sirocco-revision-"));
  try {
    run("git", ["init"], { cwd: directory });
    await writeFile(join(directory, "fixture.txt"), "fixture\n");
    run("git", ["add", "fixture.txt"], { cwd: directory });
    run("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-m", "fixture"], { cwd: directory });
    const source = run("git", ["rev-parse", "HEAD"], { cwd: directory }).trim();
    assert.equal(await startupRevision(directory), source);
    await writeFile(join(directory, "fixture.txt"), "changed\n");
    assert.equal(await startupRevision(directory), source + "-dirty");
  } finally {
    await removeOwnedDirectory(directory, tmpdir(), "sirocco-revision-");
  }
});

test("archive revision cannot be replaced by a parent Git checkout or malformed metadata", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sirocco-revision-"));
  try {
    run("git", ["init"], { cwd: directory });
    await writeFile(join(directory, "parent.txt"), "parent fixture\n");
    run("git", ["add", "parent.txt"], { cwd: directory });
    run("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-m", "parent fixture"], { cwd: directory });
    const archive = join(directory, "archive");
    await mkdir(archive);
    await assert.rejects(startupRevision(archive), /valid SOURCE-REVISION/);
    const source = "a".repeat(40);
    assert.notEqual(run("git", ["rev-parse", "HEAD"], { cwd: directory }).trim(), source);
    await writeFile(join(archive, "SOURCE-REVISION"), source + "\n");
    assert.equal(await startupRevision(archive), source);
    await writeFile(join(archive, "SOURCE-REVISION"), "not-a-revision\n");
    await assert.rejects(startupRevision(archive), /valid SOURCE-REVISION/);
  } finally {
    await removeOwnedDirectory(directory, tmpdir(), "sirocco-revision-");
  }
});
