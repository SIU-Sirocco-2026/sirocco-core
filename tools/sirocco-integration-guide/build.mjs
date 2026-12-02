// SPDX-License-Identifier: Apache-2.0
import { build } from 'esbuild';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

const here = import.meta.dirname;
const out = join(here, 'dist');
const entitiesLicenseRevisions = new Map([
  ['@nodable/entities@2.2.0', '1a2c08a483b5b6428f1b3d01974875c97f3b3953'],
  ['@nodable/entities@3.1.0', 'ac48e7ea591da372be023a481875c747535812b3'],
]);
const result = await build({
  absWorkingDir: here,
  entryPoints: ['check.mjs'],
  outfile: 'dist/check.cjs',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  legalComments: 'eof',
  metafile: true,
});
const licenses = new Map();
for (const input of Object.keys(result.metafile.inputs)) {
  let dir = dirname(resolve(here, input));
  while (dir.includes('node_modules')) {
    let pkg;
    try { pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (pkg?.name && pkg?.version) {
      const key = pkg.name + '@' + pkg.version;
      if (!licenses.has(key)) {
        const files = (await readdir(dir)).filter(name => /^(licen[cs]e|notice|copying)(\.|$)/i.test(name));
        const entitiesRevision = entitiesLicenseRevisions.get(key);
        if (!files.length && entitiesRevision) {
          const upstream = `https://github.com/nodable/val-parsers/blob/${entitiesRevision}/LICENSE`;
          licenses.set(key, [upstream + '\n' + await readFile(join(here, 'licenses/nodable-entities.txt'), 'utf8')]);
          break;
        }
        if (!files.length) throw new Error('Thiếu giấy phép của ' + key);
        licenses.set(key, await Promise.all(files.map(async name => name + '\n' + await readFile(join(dir, name), 'utf8'))));
      }
      break;
    }
    dir = dirname(dir);
  }
}
await mkdir(out, { recursive: true });
await writeFile(join(out, 'THIRD-PARTY.txt'), [...licenses.entries()].sort()
  .map(([key, texts]) => key + '\n' + texts.join('\n')).join('\n\n'));
