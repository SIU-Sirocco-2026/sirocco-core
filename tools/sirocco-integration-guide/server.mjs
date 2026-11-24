// SPDX-License-Identifier: Apache-2.0
import express from 'express';
import { strToU8, zipSync } from 'fflate';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { envSample } from './domain.mjs';
import { integrationManifest, sampleFile, setup } from './connection.mjs';

const root = import.meta.dirname;
const port = Number(process.argv[2] ?? process.env.GUIDE_PORT ?? 4178);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Cổng web cần nằm trong khoảng 0–65535.');

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(req.hostname)) {
    return res.sendStatus(421);
  }
  res.set({
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  next();
});

const assets = new Map([
  ['/', 'index.html'],
  ...['index.html', 'app.mjs', 'connection.mjs', 'domain.mjs', 'style.css', 'topology.mjs', 'team-sirocco.png']
    .map(name => ['/' + name, name]),
  ...['three.module.js', 'three.core.js'].map(name => ['/vendor/' + name, 'node_modules/three/build/' + name]),
  ...['latin', 'vietnamese'].flatMap(subset => [400, 600, 700].map(weight => {
    const file = 'be-vietnam-pro-' + subset + '-' + weight + '-normal.woff2';
    return ['/fonts/' + file, 'node_modules/@fontsource/be-vietnam-pro/files/' + file];
  })),
  ['/samples/client.py', 'samples/client.py'],
  ['/samples/' + sampleFile, 'samples/' + sampleFile],
]);
for (const [url, filename] of assets) {
  app.get(url, (_req, res) => res.sendFile(join(root, filename)));
}

app.post('/api/package', (req, res, next) => {
  const origin = req.get('origin');
  if (origin && origin !== 'http://' + req.get('host')) return res.sendStatus(403);
  if (!req.is('application/json')) return res.sendStatus(415);
  next();
}, express.json({ limit: '2kb' }), async (req, res) => {
  let config;
  try {
    const { id, gateway, profile, ...extra } = req.body || {};
    if (Object.keys(extra).length || [id, gateway, profile].some(value => typeof value !== 'string')) {
      throw new Error('Cần mã ứng dụng, URL Gateway và dịch vụ.');
    }
    config = setup(id, gateway, profile);
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }

  const json = value => strToU8(JSON.stringify(value, null, 2) + '\n');
  const files = {
    'manifest.json': json(integrationManifest(config)),
    'connection.json': json(config),
    '.env.example': strToU8(envSample(config)),
    '.gitignore': strToU8('.env\nreceipt.json\n.sirocco-run.json\n.sirocco-definition.json\n'),
    'BAT-DAU.md': strToU8([
      '# Kết nối ' + config.id + ' với Sirocco Core', '',
      'Dùng Node.js 22.16+ từ thư mục gói. Điền CORE_CONNECTOR_TOKEN vào .env bằng credential của app.',
      'Chạy từ môi trường backend để kiểm đúng Gateway và đường mạng của app.', '',
      '    node --env-file-if-exists=.env check.cjs', '',
      'Kết quả hiện trong terminal và ở receipt.json. Có thể mở tệp này trong web hướng dẫn.',
      ...(config.profile === 'workflow' ? [
        '', 'Thử BPMN trong sandbox sau khi người vận hành cấp quyền triển khai.',
        '    node --env-file-if-exists=.env check.cjs deploy --sandbox',
        '', 'Nhờ người vận hành bỏ workflow.deploy, rồi chạy:',
        '    node --env-file-if-exists=.env check.cjs sample --sandbox',
        '', 'Giữ .sirocco-run.json để tiếp tục cùng lượt nếu gián đoạn.',
      ] : []), '',
    ].join('\n')),
  };
  const include = ['dist/check.cjs', 'dist/THIRD-PARTY.txt', 'LICENSE', 'NOTICE'];
  if (config.profile === 'workflow') include.push('samples/' + sampleFile);
  for (const file of include) files[basename(file)] = await readFile(join(root, file));
  res.type('application/zip').attachment(config.id + '-sirocco.zip').send(Buffer.from(zipSync(files, { level: 6 })));
});

app.use((_req, res) => res.sendStatus(404));
app.use((error, _req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.status === 404) return res.sendStatus(404);
  const status = [400, 413, 415].includes(error.status) ? error.status : 503;
  res.status(status).json({ message: status === 503
    ? 'Gói kết nối chưa được build. Chạy npm run build ở thư mục công cụ.'
    : 'Yêu cầu tạo gói chưa hợp lệ.' });
});

await readFile(join(root, 'dist/check.cjs'));
const server = app.listen(port, '127.0.0.1', () => {
  console.log('Kết nối ứng dụng · http://127.0.0.1:' + server.address().port);
});
