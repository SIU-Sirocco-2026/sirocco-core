// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { encrypt, decrypt } from '../scripts/backup-crypto.mjs';
test('backup mã hóa đọc lại đúng bytes, lỗi xác thực không tạo file đích và không ghi đè file đã có', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'core-backup-'));
  const input = join(directory, 'input'), sealed = join(directory, 'sealed'), output = join(directory, 'output');
  const bytes = Buffer.from('Dữ liệu mô phỏng cần bảo toàn\n');
  const password = 'synthetic-only-passphrase-for-test';
  await writeFile(input, bytes);
  await encrypt(input, sealed, password);
  await decrypt(pathToFileURL(sealed), pathToFileURL(output), password);
  assert.deepEqual(await readFile(output), bytes);
  await assert.rejects(decrypt(sealed, join(directory, 'wrong'), 'incorrect-passphrase-123456789'));
  await assert.rejects(access(join(directory, 'wrong')));
  await assert.rejects(decrypt(sealed, output, password));
  assert.deepEqual(await readFile(output), bytes);
  const damaged = await readFile(sealed);
  damaged[damaged.length - 20] ^= 1;
  await writeFile(join(directory, 'damaged'), damaged);
  await assert.rejects(decrypt(join(directory, 'damaged'), join(directory, 'unsafe-output'), password));
  await assert.rejects(access(join(directory, 'unsafe-output')));
});
