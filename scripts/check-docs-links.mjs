// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Strip fenced and inline code spans so example paths in code snippets do not count as links.
 */
function stripCodeBlocks(markdown) {
  return markdown
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`[^`\r\n]*`/g, "");
}

/**
 * Find broken relative links and local <img> sources in all tracked Markdown files under repoRoot.
 */
export function findBrokenDocLinks(repoRoot, files) {
  const targetFiles = files ?? execFileSync("git", ["ls-files", "-z"], {
    cwd: repoRoot,
    encoding: "utf8",
  })
    .split("\0")
    .filter((file) => file.endsWith(".md") && existsSync(resolve(repoRoot, file)));

  const broken = [];
  let checked = 0;

  for (const file of targetFiles) {
    const absFile = resolve(repoRoot, file);
    const cleaned = stripCodeBlocks(readFileSync(absFile, "utf8"));

    for (const match of cleaned.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
      let target = match[1].split(/\s+"/)[0].replace(/^<|>$/g, "").split("#")[0];
      if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
      target = decodeURIComponent(target);
      checked += 1;
      const resolved = resolve(repoRoot, dirname(file), target);
      if (!existsSync(resolved)) {
        broken.push({ file, target });
      }
    }

    for (const match of cleaned.matchAll(/<img[^>]+src="([^"]+)"/gi)) {
      let target = match[1].split("#")[0];
      if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
      target = decodeURIComponent(target);
      checked += 1;
      const resolved = resolve(repoRoot, dirname(file), target);
      if (!existsSync(resolved)) {
        broken.push({ file, target });
      }
    }
  }

  return { checkedFiles: targetFiles.length, checkedLinks: checked, broken };
}

const isEntrypoint =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  const rootDir = process.argv[2] ? resolve(process.argv[2]) : process.cwd();
  const result = findBrokenDocLinks(rootDir);
  if (result.broken.length > 0) {
    for (const item of result.broken) {
      console.error(`Liên kết nội bộ bị hỏng: ${item.file} -> ${item.target}`);
    }
    process.exit(1);
  }
  console.log(
    `Kiểm tra liên kết tài liệu đạt: ${result.checkedLinks} liên kết trong ${result.checkedFiles} tệp Markdown.`,
  );
}
