// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const folder = process.argv[2];
if (!folder || process.argv.length !== 3) throw new Error('Dùng npm run pack:local -- THU_MUC_DAU_RA');
const destination = resolve(folder);
const name = 'sirocco-ket-noi-express.tar.gz';
const archive = join(destination, name);
const files = [
  'README.md', 'LICENSE', 'NOTICE', 'package.json', 'package-lock.json', 'server.mjs', 'app.mjs',
  'connection.mjs', 'domain.mjs', 'make-receipt.mjs', 'topology.mjs', 'index.html', 'style.css', 'team-sirocco.png',
  'samples/client.py', 'samples/report-check.bpmn20.xml', 'dist/check.cjs', 'dist/THIRD-PARTY.txt',
];
await mkdir(destination, { recursive: true });
execFileSync('tar', ['-czf', archive, '-C', import.meta.dirname, ...files], { windowsHide: true, timeout: 30000 });
const sha256 = createHash('sha256').update(await readFile(archive)).digest('hex');
await writeFile(join(destination, 'SHA256SUMS'), sha256 + '  ' + name + '\n');
console.log(JSON.stringify({ archive, sha256 }));
