// SPDX-License-Identifier: Apache-2.0
import { readFile, stat } from 'node:fs/promises';
import { makeReceipt, maxReceiptBytes } from './domain.mjs';

async function json(path) {
  if ((await stat(path)).size > maxReceiptBytes) throw new Error('Tệp đầu vào vượt quá 32 KiB.');
  const data = await readFile(path);
  const encoding = data[0] === 255 && data[1] === 254 ? 'utf16le' : 'utf8';
  return JSON.parse(data.toString(encoding).replace(/^\uFEFF/, ''));
}
try {
  const [id, gateway, revision, doctorPath, appPath, ...extra] = process.argv.slice(2);
  if (!id || !gateway || !revision || !doctorPath || extra.length) {
    throw new Error('Dùng: node make-receipt.mjs <client-id> <connector-url> <core-sha> <doctor.json|-> [app-result.json]');
  }
  const doctor = doctorPath === '-' ? undefined : await json(doctorPath);
  const app = appPath ? await json(appPath) : undefined;
  console.log(JSON.stringify(makeReceipt({id,gateway,revision,doctor,app}), null, 2));
} catch (error) {
  console.error(error instanceof SyntaxError ? 'Tệp đầu vào chưa phải JSON hợp lệ.' : error.message);
  process.exitCode = 1;
}

