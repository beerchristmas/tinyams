// Take a picture of render/preview.html: every aircraft family in airline colours.  node render/preview.mjs [out.png]
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { chromium } from 'playwright';

const ROOT = resolve(import.meta.dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp' };
const server = createServer(async (req, res) => {
  let decoded;
  try { decoded = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return res.writeHead(400).end(); }
  if (decoded.includes('\0')) return res.writeHead(400).end();
  const filePath = resolve(ROOT, '.' + decoded);
  if (filePath !== ROOT && !filePath.startsWith(ROOT + sep)) return res.writeHead(403).end();
  let body; try { body = await readFile(filePath); } catch { return res.writeHead(404).end(); } res.writeHead(200, { 'content-type': TYPES[extname(filePath)] || 'application/octet-stream' }).end(body);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1800, height: 1250 } });
page.on('pageerror', (e) => console.error('page error:', e.message));
const dir = process.argv[3] || '../planes';
await page.goto(`http://127.0.0.1:${server.address().port}/render/preview.html?dir=${encodeURIComponent(dir)}`);
await page.waitForFunction(() => window.done, null, { timeout: 60_000 });
const out = process.argv[2] || join(ROOT, 'out', 'planes-preview.png');
await page.locator('#c').screenshot({ path: out });
console.log('wrote', out);
await browser.close();
server.close();
