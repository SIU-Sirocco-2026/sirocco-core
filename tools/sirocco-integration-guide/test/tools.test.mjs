// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { strFromU8, unzipSync } from 'fflate';
import { after, before, test } from 'node:test';
import { parseReceiptV2 } from '../connection.mjs';

let child, exited, origin, scratch;
const run = promisify(execFile);
const canary = 'private-material-example-for-test-not-for-production';
const configure = (profile = 'workflow') => ({
  id: 'kiem-ket-noi', profile, gateway: 'http://127.0.0.1:1/api/core/connector',
});
const requestZip = (config, headers = {}) => fetch(origin + '/api/package', {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(config),
});
async function unpack(config, name) {
  const response = await requestZip(config);
  assert.equal(response.status, 200);
  const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
  const cwd = join(scratch, name);
  await mkdir(cwd);
  for (const [filename, bytes] of Object.entries(files)) await writeFile(join(cwd, filename), bytes);
  return { files, cwd };
}
async function check(cwd, env = {}) {
  return run(process.execPath, ['check.cjs'], {
    cwd, timeout: 25000, windowsHide: true,
    env: { ...process.env, CORE_CLIENT_ID: '', CORE_API_URL: '', CORE_CONNECTOR_TOKEN: '', ...env },
  });
}
const receiptAt = async cwd => JSON.parse(await readFile(join(cwd, 'receipt.json'), 'utf8'));

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'sirocco-connect-test-'));
  child = spawn(process.execPath, ['server.mjs', '0'], { cwd: new URL('../', import.meta.url), windowsHide: true });
  exited = once(child, 'exit');
  const [data] = await Promise.race([once(child.stdout, 'data'), exited.then(() => { throw new Error('Express chưa chạy.'); })]);
  origin = String(data).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
});
after(async () => {
  if (child && child.exitCode === null) {
    child.kill();
    await exited;
  }
});

test('Express chỉ phục vụ tài sản đã nêu và từ chối yêu cầu sai nguồn', async () => {
  const response = await fetch(origin);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-security-policy'), /connect-src 'self'/);
  assert.equal(response.headers.get('x-powered-by'), null);
  for (const path of ['.env', 'server.mjs', 'check.mjs', 'node_modules/express/package.json']) {
    assert.equal((await fetch(origin + '/' + path)).status, 404, path);
  }
  assert.equal((await requestZip(configure(), { Origin: 'https://another.example' })).status, 403);
  assert.equal((await requestZip({ ...configure(), token: canary })).status, 400);
  assert.equal((await requestZip({ ...configure(), id: '../../bad' })).status, 400);
  assert.equal((await requestZip({ ...configure(), gateway: 'https://user:password@example.org/api/core/connector' })).status, 400);
});

test('ZIP độc lập cho cả ba hồ sơ, kèm template và giấy phép, file tệp và bản ghi gọn', async () => {
  for (const profile of ['workflow', 'files', 'records']) {
    const config = configure(profile);
    const {files} = await unpack(config, profile);
    assert.deepEqual(Object.keys(files).sort(), [
      '.env.example', '.gitignore', 'BAT-DAU.md', 'LICENSE', 'NOTICE', 'THIRD-PARTY.txt',
      'check.cjs', 'connection.json', 'manifest.json', ...(profile === 'workflow' ? ['report-check.bpmn20.xml'] : []),
    ].sort());
    assert.match(strFromU8(files['.env.example']), /CORE_CONNECTOR_TOKEN=\n$/);
    assert.deepEqual(JSON.parse(strFromU8(files['connection.json'])), config);
    assert.match(strFromU8(files['THIRD-PARTY.txt']), /@nodable\/entities@3\.1\.0/);
    assert.match(strFromU8(files['THIRD-PARTY.txt']), /ac48e7ea591da372be023a481875c747535812b3\/LICENSE/);
  }
});

test('Chẩn đoán mạng và credential vẫn sinh biên nhận đã lọc', async () => {
  const config = configure();
  const {cwd} = await unpack(config, 'offline');
  await assert.rejects(check(cwd), { code: 1 });
  assert.equal(parseReceiptV2(await receiptAt(cwd), config).connection.code, 'SETUP_REQUIRED');
  await assert.rejects(check(cwd, { CORE_CONNECTOR_TOKEN: canary }), { code: 1 });
  const value = parseReceiptV2(await receiptAt(cwd), config);
  assert.equal(value.connection.code, 'NETWORK');
  assert.equal(value.revision, null);
  assert.equal(JSON.stringify(value).includes(canary), false);
  await assert.rejects(run(process.execPath, ['check.cjs', 'deploy'], { cwd }), { code: 1 });
});

test('Gateway v2 cũ giữ trạng thái chưa kiểm cho dịch vụ yêu cầu', async () => {
  const requests = [];
  const gateway = createServer((req, res) => {
    requests.push(req.method + ' ' + req.url);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(req.url.endsWith('/contract')
      ? { contract: 'sirocco.connector', version: '2.0', authentication: 'server-credential',
        isolation: 'application-resources', clientId: 'kiem-ket-noi',
        capabilities: ['operations.journal', 'records.versions.read', 'records.versions.append'] }
      : { sourceRevision: 'a'.repeat(40) }));
  });
  gateway.listen(0, '127.0.0.1');
  await once(gateway, 'listening');
  try {
    const config = { ...configure('records'), gateway: 'http://127.0.0.1:' + gateway.address().port + '/api/core/connector' };
    const {cwd} = await unpack(config, 'partial');
    await assert.rejects(check(cwd, { CORE_CONNECTOR_TOKEN: canary }), { code: 1 });
    const result = parseReceiptV2(await receiptAt(cwd), config);
    assert.equal(result.connection.status, 'partial');
    assert.deepEqual(result.connection.unchecked, ['records']);
    assert.deepEqual(requests, ['GET /api/core/connector/contract', 'GET /api/config']);
    assert.throws(() => parseReceiptV2({ ...result, id: 'app-khac' }, config));
    assert.throws(() => parseReceiptV2({ ...result, connection: { ...result.connection, token: canary } }, config));
  } finally { await new Promise(resolve => gateway.close(resolve)); }
});
