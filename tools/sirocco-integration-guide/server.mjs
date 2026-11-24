import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/app.mjs', ['app.mjs', 'text/javascript; charset=utf-8']],
  ['/domain.mjs', ['domain.mjs', 'text/javascript; charset=utf-8']],
  ['/README.md', ['README.md', 'text/plain; charset=utf-8']],
  ['/team-sirocco.png', ['team-sirocco.png', 'image/png']],
  ['/samples/client.py', ['samples/client.py', 'text/plain; charset=utf-8']],
  ['/samples/report-check.bpmn20.xml', ['samples/report-check.bpmn20.xml', 'application/xml']],
]);
const port = Number(process.argv[2] ?? 4178);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Cổng không hợp lệ.');
createServer(async (req, res) => {
  const asset = assets.get((req.url ?? '').split('?')[0]);
  if (!asset || !['GET', 'HEAD'].includes(req.method)) { res.writeHead(404).end(); return; }
  try {
    const body = await readFile(new URL(asset[0], import.meta.url));
    res.writeHead(200, {
      'content-type': asset[1],
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    res.writeHead(500).end('Không đọc được tài nguyên.');
  }
}).listen(port, '127.0.0.1', function () {
  console.log('Sirocco · http://127.0.0.1:' + this.address().port);
});

