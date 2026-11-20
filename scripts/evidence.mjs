// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { root, compose, docker } from "./ops-lib.mjs";
import { startupRevision } from "./startup-revision.mjs";
export async function evidenceContext() {
  const revision = await startupRevision();
  const sourceDirty = revision.endsWith("-dirty");
  const version = JSON.parse(
    readFileSync(join(root, "package.json"), "utf8"),
  ).version;
  const runtimeRevisions = {};
  for (const service of ["api", "worker"]) {
    const id = compose(["ps", "-q", service]).trim();
    runtimeRevisions[service] = id
      ? JSON.parse(docker(["inspect", id]))[0].Config.Labels?.[
          "org.opencontainers.image.revision"
        ] || "unknown"
      : "missing";
  }
  return {
    sourceSha: revision.replace(/-dirty$/, ""),
    version,
    sourceDirty,
    runtimeRevisions,
  };
}
