// Render the aircraft sprite sheets (render/planes.js) into viewer/planes/.
//   node render/planes.mjs            every family
//   node render/planes.mjs n w        only these
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { chromium } from 'playwright';

const ROOT = resolve(import.meta.dirname, '..');
const ALLOWED_FAMS = new Set(['n', 'w', 'q', 'r', 't', 'b', 'g', 'h']);
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(`--${k}`); if (i < 0) return d; const v = argv[i + 1]; argv.splice(i, 2); return v; };
const OUT = resolve(opt('out', join(ROOT, 'viewer', 'planes')));
const ELEV = opt('elev', '30');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript' };

const server = createServer(async (req, res) => {
  let decoded;
  try { decoded = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return res.writeHead(400).end(); }
  if (decoded.includes('\0')) return res.writeHead(400).end();
  const filePath = resolve(ROOT, '.' + decoded);
  if (filePath !== ROOT && !filePath.startsWith(ROOT + sep)) return res.writeHead(403).end();
  try { res.writeHead(200, { 'content-type': TYPES[extname(filePath)] || 'application/octet-stream' }).end(await readFile(filePath)); } catch { res.writeHead(404).end(); }
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const browser = await chromium.launch({ headless: true, args: ['--use-angle=metal', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
page.on('pageerror', (e) => console.error('page error:', e.message)); page.on('console', (m) => console.log('console:', m.text()));
await page.goto(`http://127.0.0.1:${server.address().port}/render/planes.html?elev=${encodeURIComponent(ELEV)}`);
await page.waitForFunction(() => window.ready, null, { timeout: 60_000 });

const fams = argv.length ? argv.filter((f) => ALLOWED_FAMS.has(f)) : [...ALLOWED_FAMS];
await mkdir(OUT, { recursive: true });
const index = {};
for (const fam of fams) {
  const t0 = Date.now();
  const r = await page.evaluate((f) => window.renderFamily(f), fam);
  for (const [k, ext, name] of [['base', 'webp', `${fam}.webp`], ['mask', 'png', `${fam}-mask.png`], ['shadow', 'webp', `${fam}-shadow.webp`]]) {
    await writeFile(join(OUT, name), Buffer.from(r[k].split(',')[1], 'base64'));
    delete r[k];
  }
  index[fam] = r;
  console.log(`${fam}: ${r.frameW}x${r.frameH} x ${r.headings} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}
let old = {};
try { old = JSON.parse(await readFile(join(OUT, 'index.json'), 'utf8')); } catch {}
await writeFile(join(OUT, 'index.json'), JSON.stringify({ ...old, ...index }));
await browser.close();
server.close();
