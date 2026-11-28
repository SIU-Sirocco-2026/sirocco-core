// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { findBrokenDocLinks } from "../scripts/check-docs-links.mjs";

test("cho phép các liên kết nội bộ và neo # tồn tại trong thư mục tạm", () => {
  const dir = mkdtempSync(join(tmpdir(), "core-doc-links-ok-"));
  try {
    mkdirSync(join(dir, "docs", "media"), { recursive: true });
    writeFileSync(join(dir, "docs", "media", "arch.svg"), "<svg></svg>");
    writeFileSync(join(dir, "docs", "GUIDE.md"), "# Hướng dẫn\n\nNội dung.\n");
    writeFileSync(
      join(dir, "README.md"),
      "# Core\n\n[Hướng dẫn](docs/GUIDE.md#hướng-dẫn)\n<img src=\"docs/media/arch.svg\" />\n[Ngoài](https://example.org/skip)\n",
    );

    const res = findBrokenDocLinks(dir, ["README.md", "docs/GUIDE.md"]);
    assert.equal(res.broken.length, 0);
    assert.equal(res.checkedLinks, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("phát hiện liên kết hỏng và báo đúng tệp cùng đường dẫn đích", () => {
  const dir = mkdtempSync(join(tmpdir(), "core-doc-links-bad-"));
  try {
    mkdirSync(join(dir, "docs"), { recursive: true });
    writeFileSync(
      join(dir, "docs", "INDEX.md"),
      "# Mục lục\n\nXem [tệp thiếu](missing-guide.md) và ảnh <img src=\"media/missing.svg\" />.\n",
    );

    const res = findBrokenDocLinks(dir, ["docs/INDEX.md"]);
    assert.equal(res.broken.length, 2);
    assert.deepEqual(res.broken[0], { file: "docs/INDEX.md", target: "missing-guide.md" });
    assert.deepEqual(res.broken[1], { file: "docs/INDEX.md", target: "media/missing.svg" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
