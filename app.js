"use strict";
/* Tiny Schiphol – renderer. Kaartdata: window.TS_DATA (OpenStreetMap, zie tools/build_data.py). */
const D = window.TS_DATA;
const rad = Math.PI / 180;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
function rng(seed) { return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const hexc = {};
function hex2rgb(h) { return hexc[h] || (hexc[h] = (n => [n >> 16, (n >> 8) & 255, n & 255])(parseInt(h.slice(1), 16))); }
function shade(h, f) { const [r, g, b] = hex2rgb(h); return `rgb(${clamp(r * f | 0, 0, 255)},${clamp(g * f | 0, 0, 255)},${clamp(b * f | 0, 0, 255)})`; }
function mix(a, b, t) { const A = hex2rgb(a), B = hex2rgb(b); return `rgb(${lerp(A[0], B[0], t) | 0},${lerp(A[1], B[1], t) | 0},${lerp(A[2], B[2], t) | 0})`; }

const [LAT0, LON0] = D.origin;
const KX = 111320 * Math.cos(LAT0 * rad), KY = 110574;
const P = (lat, lon) => ({ x: (lon - LON0) * KX, y: -(lat - LAT0) * KY });
const toLL = (x, y) => [LAT0 - y / KY, LON0 + x / KX];
const dm = a => { const o = new Float32Array(a.length); for (let i = 0; i < a.length; i++) o[i] = a[i] / 10; return o; };
const ZS = 0.35; // verticale schaal voor vlieghoogte

// ───────────────────────── canvas & camera ─────────────────────────
const cv = document.getElementById('c'), ctx = cv.getContext('2d', { alpha: false });
const hiCache = document.createElement('canvas'), hiSc = hiCache.getContext('2d', { alpha: false });
const loCache = document.createElement('canvas'), loSc = loCache.getContext('2d', { alpha: false });
const hiCloud = document.createElement('canvas'), hiCc = hiCloud.getContext('2d');
const loCloud = document.createElement('canvas'), loCc = loCloud.getContext('2d');
let cache = hiCache, sc = hiSc, cloudCache = hiCloud, cc = hiCc;
const occCache = document.createElement('canvas'), oc = occCache.getContext('2d');
const CACHE_PAD = 140, LO_PAD = 80; // vaste overscan-buffers (nooit heralloceren tijdens zoom/pan!)
const cacheState = { x: 0, y: 0, wx: 0, wy: 0, zoom: 0, rot: 0, tilt: 0, W: 0, H: 0, dpr: 1, cloudScale: 1, nightQ: -1, hq: false, valid: false, cloudsValid: false, cloudsHavePixels: false, id: 0 };
const occState = { key: '', x: 0, y: 0, ox: 0, oy: 0, w: 0, h: 0, pw: 0, ph: 0, dpr: 1 };
let W = 0, H = 0, DPR = 1, LO_DPR = 1;
const labelCache = new Map();
const LBL_ATLAS = document.createElement('canvas'), lblAtlasCtx = LBL_ATLAS.getContext('2d');
let lblAx = 0, lblAy = 0, lblRowH = 0;
function resetLabelAtlas() {
  labelCache.clear();
  LBL_ATLAS.width = Math.max(512, Math.ceil(512 * DPR));
  LBL_ATLAS.height = Math.max(512, Math.ceil(512 * DPR));
  lblAx = 0; lblAy = 0; lblRowH = 0;
}
function resize() {
  const newDpr = Math.min(2, devicePixelRatio || 1);
  if (newDpr !== DPR || !LBL_ATLAS.width) { DPR = newDpr; resetLabelAtlas(); }
  LO_DPR = DPR > 1.25 ? 1 : DPR;
  W = innerWidth; H = innerHeight;
  cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
  const hiW = W + CACHE_PAD * 2, hiH = H + CACHE_PAD * 2;
  hiCache.width = Math.max(1, Math.round(hiW * DPR)); hiCache.height = Math.max(1, Math.round(hiH * DPR));
  const hiCs = Math.max(0.5, DPR * 0.5);
  hiCloud.width = Math.max(1, Math.round(hiW * hiCs)); hiCloud.height = Math.max(1, Math.round(hiH * hiCs));
  const loW = W + LO_PAD * 2, loH = H + LO_PAD * 2;
  loCache.width = Math.max(1, Math.round(loW * LO_DPR)); loCache.height = Math.max(1, Math.round(loH * LO_DPR));
  const loCs = Math.max(0.5, LO_DPR * 0.5);
  loCloud.width = Math.max(1, Math.round(loW * loCs)); loCloud.height = Math.max(1, Math.round(loH * loCs));
  cacheState.valid = false; occState.key = ''; dirty = true;
}
let dirty = true;
const HOME = { rot: -0.5, tilt: 0.64 };
const cam = { x: 0, y: 0, zoom: 0.1, rot: HOME.rot, tilt: HOME.tilt, c: 1, s: 0, zt: 0.8 };
const camT = { rot: null, zoom: null, x: null, y: null };
const SUN_SHIFT = { x: -Math.sin(250 * rad) / Math.tan(40 * rad), y: Math.cos(250 * rad) / Math.tan(40 * rad) }; // schaduw per meter hoogte
function camTrig(v = cam) { v.c = Math.cos(v.rot); v.s = Math.sin(v.rot); v.zt = Math.sqrt(1 - v.tilt * v.tilt); }
function view(x, y, z = 0, v = cam) { return [x * v.c - y * v.s, (x * v.s + y * v.c) * v.tilt - z * v.zt]; }
function S(x, y, z = 0, v = cam) { const rx = x * v.c - y * v.s, ry = (x * v.s + y * v.c) * v.tilt - z * v.zt; return [(v.W || W) / 2 + (rx - v.x) * v.zoom, (v.H || H) / 2 + (ry - v.y) * v.zoom]; }
function aff(c, z = 0, v = cam) { const Z = v.zoom * (v.dpr || DPR), w = v.W || W, h = v.H || H, d = v.dpr || DPR; c.setTransform(v.c * Z, v.s * v.tilt * Z, -v.s * Z, v.c * v.tilt * Z, (w / 2 - v.x * v.zoom) * d, (h / 2 - (v.y + z * v.zt) * v.zoom) * d); }
const depth = (x, y) => x * cam.s + y * cam.c;
function unS(sx, sy) { const rx = (sx - W / 2) / cam.zoom + cam.x, ry = ((sy - H / 2) / cam.zoom + cam.y) / cam.tilt; return { x: rx * cam.c + ry * cam.s, y: -rx * cam.s + ry * cam.c }; }

// ───────────────────────── kaart opbouwen ─────────────────────────
const TS = 800, STS = 3200, tiles = new Map(), superTiles = new Map(), BIG = { paths: {}, blds: [], big: true };
const LOW_ZOOM_SKIP = new Set(['ST', 'HD', 'MK', 'SQ', 'TC', 'TL']);
function bboxOf(f) { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (let i = 0; i < f.length; i += 2) { const x = f[i], y = f[i + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } return [x0, y0, x1, y1]; }
function superTileFor(i, j) {
  const si = Math.floor(i / 4), sj = Math.floor(j / 4), k = si + ',' + sj;
  let st = superTiles.get(k);
  if (!st) { st = { i: si, j: sj, x0: si * STS - 400, y0: sj * STS - 400, x1: (si + 1) * STS + 400, y1: (sj + 1) * STS + 400, cx: (si + .5) * STS, cy: (sj + .5) * STS, paths: {}, bpaths: {}, blayers: [] }; superTiles.set(k, st); }
  return st;
}
function tileFor(f) {
  const b = bboxOf(f); if (b[2] - b[0] > TS * 1.4 || b[3] - b[1] > TS * 1.4) return BIG;
  const i = Math.floor((b[0] + b[2]) / 2 / TS), j = Math.floor((b[1] + b[3]) / 2 / TS), k = i + ',' + j;
  let t = tiles.get(k); if (!t) { t = { i, j, x0: i * TS - 320, y0: j * TS - 320, x1: (i + 1) * TS + 320, y1: (j + 1) * TS + 320, cx: (i + .5) * TS, cy: (j + .5) * TS, paths: {}, bpaths: {}, blayers: [], blds: [], st: superTileFor(i, j) }; tiles.set(k, t); }
  return t;
}
function addPath(p, f, closed) { p.moveTo(f[0], f[1]); for (let i = 2; i < f.length; i += 2) p.lineTo(f[i], f[i + 1]); if (closed) p.closePath(); }
function add(key, f, closed, t = tileFor(f)) {
  addPath(t.paths[key] || (t.paths[key] = new Path2D()), f, closed);
  if (!t.big && !LOW_ZOOM_SKIP.has(key)) addPath(t.st.paths[key] || (t.st.paths[key] = new Path2D()), f, closed);
}
const isClosed = f => f.length > 6 && f[0] === f[f.length - 2] && f[1] === f[f.length - 1];

const LANDC = ['#88a25a', '#90a75e', '#a2ad6c', '#5a7849', '#6f8852', '#bdb7aa', '#b5afa5', '#b8a383', '#aaa286', '#7f9a63', '#97a967', '#80a05b', '#d4735f', '#74767b'];
const WATER = '#3f7491', APRON = '#c2b8a6', TWYC = '#5a5d63', RWYC = '#47494f';
const ROADW = [22, 18, 13, 10, 8, 7, 5.5, 4, 3], ROADC = ['#6b6d73', '#6e7075', '#77787c', '#7e7f82', '#848586', '#77787c', '#8c8c8d', '#908f8d', '#9a9996'];
for (const [cls, f] of D.land) add('L' + cls, dm(f), true);
for (const f of D.water) add('W', dm(f), true);
for (const [w, f] of D.wline) add('WL' + w, dm(f), false);
for (const f of D.apron) add('AP', dm(f), true);
for (const f of D.helipad) add('HP', dm(f), true);
for (const [c, br, f] of D.road) add((br ? 'RB' : 'R') + c, dm(f), false);
for (const [br, f] of D.rail) add('RL', dm(f), false);
const TWYS = [];
for (const [w, lane, f] of D.twy) { const g = dm(f); if (lane) add('TL', g, false); else { add('T' + Math.max(10, Math.round(w / 5) * 5), g, false); add('TC', g, false); TWYS.push(g); } }
for (const [w, ref, f] of D.runway) { const g = dm(f); if (!isClosed(g)) add('RW' + w, g, false, BIG); }
for (const f of D.mark) add('MK', dm(f), false);

// banen: echte uiteinden uit OSM, per richting
const RWNAME = { '18R/36L': 'Polderbaan', '18C/36C': 'Zwanenburgbaan', '18L/36R': 'Aalsmeerbaan', '06/24': 'Kaagbaan', '09/27': 'Buitenveldertbaan', '04/22': 'Oostbaan' };
const RUNWAYS = [], ENDS = {};
(() => {
  const by = {};
  for (const [w, ref, f] of D.runway) { if (!/^\d\d[LRC]?\/\d\d[LRC]?$/.test(ref)) continue; const g = dm(f); if (isClosed(g)) continue; (by[ref] = by[ref] || { w, pts: [] }).pts.push(...g); }
  for (const ref in by) {
    const p = by[ref].pts; let best = [0, 0, -1];
    for (let i = 0; i < p.length; i += 2) for (let j = i + 2; j < p.length; j += 2) { const d = Math.hypot(p[i] - p[j], p[i + 1] - p[j + 1]); if (d > best[2]) best = [i, j, d]; }
    const A = { x: p[best[0]], y: p[best[0] + 1] }, B = { x: p[best[1]], y: p[best[1] + 1] }, len = best[2];
    const fx = (B.x - A.x) / len, fy = (B.y - A.y) / len, hdgAB = (Math.atan2(fx, -fy) / rad + 360) % 360;
    const [c1, c2] = ref.split('/'); // c1 hoort bij de richting met koers ≈ c1*10
    const n1 = parseInt(c1, 10) * 10, diff = Math.abs(((hdgAB - n1 + 540) % 360) - 180);
    const [cAB, cBA] = diff < 90 ? [c1, c2] : [c2, c1];
    const r = { ref, name: RWNAME[ref] || ref, w: by[ref].w, A, B, len, fx, fy };
    ENDS[cAB] = { code: cAB, T: A, fx, fy, len, hdg: hdgAB, rw: r };
    ENDS[cBA] = { code: cBA, T: B, fx: -fx, fy: -fy, len, hdg: (hdgAB + 180) % 360, rw: r };
    r.ends = [cAB, cBA]; RUNWAYS.push(r);
  }
  RUNWAYS.sort((a, b) => Object.keys(RWNAME).indexOf(a.ref) - Object.keys(RWNAME).indexOf(b.ref));
  // baanmarkeringen als één pad
  const M = new Path2D();
  const quad = (e, d0, d1, s0, s1) => { const nx = -e.fy, ny = e.fx, q = (d, s) => [e.T.x + e.fx * d + nx * s, e.T.y + e.fy * d + ny * s]; M.moveTo(...q(d0, s0)); M.lineTo(...q(d1, s0)); M.lineTo(...q(d1, s1)); M.lineTo(...q(d0, s1)); M.closePath(); };
  for (const r of RUNWAYS) for (const code of r.ends) {
    const e = ENDS[code], hw = r.w / 2, n = r.w >= 60 ? 8 : 6;
    for (let k = 0; k < n; k++) { const s = 2.2 + k * (hw - 4) / n; quad(e, 6, 36, s, s + 1.8); quad(e, 6, 36, -s - 1.8, -s); }
    quad(e, 380, 430, hw * 0.35, hw * 0.35 + 9); quad(e, 380, 430, -hw * 0.35 - 9, -hw * 0.35);
    for (const d of [150, 300, 600, 750, 900]) for (const s of [1, -1]) for (let k = 0; k < (d < 600 ? 3 : d < 900 ? 2 : 1); k++) quad(e, d, d + 22, s * (hw * 0.35 + k * 2.6), s * (hw * 0.35 + k * 2.6 + 1.6));
    quad(e, 0, r.len / 2, hw - 1.2, hw - 0.3); quad(e, 0, r.len / 2, -hw + 0.3, -hw + 1.2);
    for (let d = 110; d < r.len / 2; d += 50) quad(e, d, d + 30, -0.45, 0.45);
  }
  BIG.paths.RWM = M;
})();

// stands, neuspunten, vliegtuigbruggen
const TERMS = D.term.map(([h, f]) => ({ h: h / 10, f: dm(f) }));
function distSeg(px, py, ax, ay, bx, by) { const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy || 1, t = clamp(((px - ax) * dx + (py - ay) * dy) / l, 0, 1); const x = ax + dx * t, y = ay + dy * t; return [Math.hypot(px - x, py - y), x, y]; }
function nearestTerm(px, py) { let best = [1e9, 0, 0]; for (const t of TERMS) { const f = t.f, n = f.length / 2; for (let i = 0; i < n; i++) { const j = (i + 1) % n; const r = distSeg(px, py, f[2 * i], f[2 * i + 1], f[2 * j], f[2 * j + 1]); if (r[0] < best[0]) best = r; } } return best; }
const BRIDGES = [], STANDS = [];
(() => {
  const SQ = new Path2D();
  for (const [ref, raw] of D.stand) {
    const f = dm(raw); if (f.length < 4) continue; add('ST', f, false);
    const n = f.length / 2, a = [f[0], f[1]], b = [f[2 * n - 2], f[2 * n - 1]];
    const da = nearestTerm(...a), db = nearestTerm(...b);
    const [nose, tail, nt] = da[0] < db[0] ? [a, [f[2], f[3]], da] : [b, [f[2 * n - 4], f[2 * n - 3]], db];
    let fx = nose[0] - tail[0], fy = nose[1] - tail[1]; const L = Math.hypot(fx, fy) || 1; fx /= L; fy /= L;
    const s = 1.8, q = (u, v) => [nose[0] + fx * u - fy * v, nose[1] + fy * u + fx * v];
    SQ.moveTo(...q(s, s)); SQ.lineTo(...q(s, -s)); SQ.lineTo(...q(-s, -s)); SQ.lineTo(...q(-s, s)); SQ.closePath();
    STANDS.push({ ref, x: nose[0], y: nose[1], fx, fy });
    if (nt[0] < 55 && nt[0] > 6) { // brug van gevel naar de voordeur (links achter de neus)
      const lx = fy, ly = -fx, door = [nose[0] - fx * 7 + lx * 2.2, nose[1] - fy * 7 + ly * 2.2];
      const g = nearestTerm(...door); BRIDGES.push({ ax: g[1], ay: g[2], bx: door[0] + lx * 2, by: door[1] + ly * 2 });
    }
  }
  for (const raw of D.jetb) { const f = dm(raw); for (let i = 0; i + 3 < f.length; i += 2) BRIDGES.push({ ax: f[i], ay: f[i + 1], bx: f[i + 2], by: f[i + 3] }); }
  BIG.paths.SQ = SQ;
})();
// wachtposities: dubbele gele strepen dwars op de taxibaan
(() => {
  const HD = new Path2D();
  for (const [x, y] of D.hold) {
    let best = [1e9, 1, 0];
    for (const g of TWYS) for (let i = 0; i + 3 < g.length; i += 2) { const r = distSeg(x, y, g[i], g[i + 1], g[i + 2], g[i + 3]); if (r[0] < best[0]) { const L = Math.hypot(g[i + 2] - g[i], g[i + 3] - g[i + 1]) || 1; best = [r[0], (g[i + 2] - g[i]) / L, (g[i + 3] - g[i + 1]) / L]; } }
    const [, fx, fy] = best, nx = -fy, ny = fx;
    for (const off of [-1.6, -0.6, 0.6, 1.6]) { const cx = x + fx * off, cy = y + fy * off; HD.moveTo(cx - nx * 11, cy - ny * 11); HD.lineTo(cx + nx * 11, cy + ny * 11); }
  }
  BIG.paths.HD = HD;
})();

// gebouwen
const ROOF = [['#9b5b4b', '#7e6a63', '#5f6670', '#a3664f'], '#9aa0a6', '#c5c8ca', '#b9bfc5', '#8f877b', '#b2b2af', '#dbe7e9', '#7a6f6a', '#dfe2e4', '#e3e3e0', '#6f6a66'];
const WALL = ['#ddd4c6', '#d2ccc2', '#aeb3b8', '#a7b1ba', '#a69d91', '#a8a8a4', '#c6d6d8', '#a09186', '#b9c0c8', '#cfcfcb', '#8a837c'];
const BLDS = [];
const HB_FINE = [3, 5, 7, 9, 12, 16, 22, 30, 42, 60, 90, 130];
const HB_COARSE = [4, 9, 18, 36, 80];
function nearestBucket(h, arr) { let best = arr[0], bd = Math.abs(best - h); for (let i = 1; i < arr.length; i++) { const d = Math.abs(arr[i] - h); if (d < bd) { bd = d; best = arr[i]; } } return best; }
function addBuilding(h, t, f) {
  const n = f.length / 2; let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; a += f[2 * i] * f[2 * j + 1] - f[2 * j] * f[2 * i + 1]; cx += f[2 * i]; cy += f[2 * i + 1]; }
  cx /= n; cy /= n;
  const roof = t === 0 ? ROOF[0][(Math.abs(cx * 7.13 + cy * 3.71) | 0) & 3] : ROOF[t];
  const area = Math.abs(a) / 2;
  const b = { id: BLDS.length, f, h: Math.max(2, h), t, roof, wall: WALL[t], wallRGB: hex2rgb(WALL[t]), cx, cy, area, rad: Math.sqrt(area), sg: a > 0 ? 1 : -1 };
  const tile = tileFor(f); tile.blds.push(b); BLDS.push(b);
  if (!tile.big) {
    const hb = nearestBucket(b.h, HB_FINE);
    const k = roof + '|' + b.wall + '|' + hb; addPath(tile.bpaths[k] || (tile.bpaths[k] = new Path2D()), f, true);
    const chb = nearestBucket(b.h, HB_COARSE);
    const ck = roof + '|' + b.wall + '|' + chb; addPath(tile.st.bpaths[ck] || (tile.st.bpaths[ck] = new Path2D()), f, true);
  }
}
for (const [h, t, f] of D.bld) addBuilding(h / 10, t, dm(f));
for (const t of TERMS) addBuilding(t.h, 8, t.f);
for (const [h, f] of D.tower) addBuilding(h, 9, dm(f));
function compileBLayers(map) {
  for (const t of map.values()) {
    const keys = Object.keys(t.bpaths);
    const layers = new Array(keys.length);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i], [roof, wall, hb] = k.split('|');
      layers[i] = { h: +hb, roof, wall: shade(wall, 0.8), p: t.bpaths[k] };
    }
    layers.sort((a, b) => a.h - b.h);
    t.blayers = layers;
    t.bpaths = null;
  }
}
compileBLayers(tiles);
compileBLayers(superTiles);
const TOWER = D.tower.length ? (() => { const f = dm(D.tower[0][1]); const [x0, y0, x1, y1] = bboxOf(f); return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, h: D.tower[0][0] }; })() : null;

// lichten: één keer per kleur gegroepeerd (i.p.v. 26x door alle 10.000 lichten lussen)
const LIGHTS = new Float32Array(D.lights);
const LCOL = ['#5b86ff', '#3dff8c', '#ffffff', '#fff1c9', '#ffffff', '#ffffff', '#ff3b30', '#ff4a3a', '#ffcc33', '#3dff8c', '#ff4a3a', '#ff4a3a', '#ff6a5a'];
const LIGHTS_BY_COL = (() => {
  const cnt = new Int32Array(LCOL.length);
  for (let i = 0; i < LIGHTS.length; i += 3) { const c = LIGHTS[i + 2] | 0; if (c >= 0 && c < cnt.length) cnt[c]++; }
  const out = LCOL.map((_, c) => ({ pts: new Float32Array(cnt[c] * 2), n: 0 }));
  for (let i = 0; i < LIGHTS.length; i += 3) {
    const c = LIGHTS[i + 2] | 0; if (c < 0 || c >= out.length) continue;
    const g = out[c]; g.pts[g.n++] = LIGHTS[i]; g.pts[g.n++] = LIGHTS[i + 1];
  }
  return out;
})();
const visLightBuf = new Float32Array(LIGHTS.length);

// vooraf gerenderde lichtgloed (platformverlichting en één glow-atlas voor alle vliegtuiglichten)
function makeGlowSprite(rgb, size = 32) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'), h = size / 2;
  const gr = g.createRadialGradient(h, h, 0, h, h, h);
  gr.addColorStop(0, `rgba(${rgb},1)`); gr.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = gr; g.fillRect(0, 0, size, size);
  return c;
}
const APRON_GLOW = makeGlowSprite('255,205,140', 64);
const GLOW_ATLAS = (() => {
  const c = document.createElement('canvas'); c.width = 96; c.height = 32;
  const g = c.getContext('2d');
  const cols = ['255,55,45', '60,255,120', '255,255,255'];
  for (let i = 0; i < 3; i++) {
    const cx = i * 32 + 16, gr = g.createRadialGradient(cx, 16, 0, cx, 16, 16);
    gr.addColorStop(0, `rgba(${cols[i]},1)`); gr.addColorStop(1, `rgba(${cols[i]},0)`);
    g.fillStyle = gr; g.fillRect(i * 32, 0, 32, 32);
  }
  return c;
})();
const STAND_LIGHTS = STANDS.filter(s => !(((s.x * 13 + s.y * 7) | 0) % 3)).map(s => [s.x - s.fx * 40, s.y - s.fy * 40]);

// auto's op de grotere wegen (per weg gegroepeerd + bounding box voor culling)
const CARS = [], CAR_ROADS = [];
(() => {
  const r = rng(9), cols = ['#eeeeee', '#30343c', '#b8382b', '#2f5f9e', '#a8adb5', '#f5f5f5', '#556070', '#d9c9a3'];
  for (const [c, br, raw] of D.road) {
    if (c > 2) continue; const f = dm(raw); const cum = [0];
    for (let i = 2; i < f.length; i += 2) cum.push(cum[cum.length - 1] + Math.hypot(f[i] - f[i - 2], f[i + 1] - f[i - 1]));
    const len = cum[cum.length - 1]; if (len < 200) continue;
    const [x0, y0, x1, y1] = bboxOf(f);
    const pl = { f, cum, len, x0, y0, x1, y1 }, n = Math.round(len / (c === 0 ? 120 : 200)), cars = [];
    for (let i = 0; i < n; i++) { const car = { pl, d0: r() * len, v: (c === 0 ? 29 : 16) + r() * 6, col: cols[r() * cols.length | 0], seg: 1 }; CARS.push(car); cars.push(car); }
    CAR_ROADS.push({ pl, cars });
  }
})();
function alongFast(pl, d, hint) {
  const { f, cum } = pl; const m = cum.length - 1;
  let i = hint;
  if (i < 1 || i > m || cum[i - 1] > d || cum[i] < d) {
    let lo = 1, hi = m;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < d) lo = mid + 1; else hi = mid; }
    i = lo;
  }
  const t = (d - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1);
  return [lerp(f[2 * i - 2], f[2 * i], t), lerp(f[2 * i - 1], f[2 * i + 1], t), i];
}

// ───────────────────────── statische laag (cache) ─────────────────────────
const STY = [
  ...LANDC.map((c, i) => ({ k: 'L' + i, fill: c })),
  { k: 'W', fill: WATER },
  { k: 'WL3', stroke: WATER, w: 3, min: 0.08 }, { k: 'WL5', stroke: WATER, w: 5, min: 0.06 }, { k: 'WL18', stroke: WATER, w: 18 }, { k: 'WL25', stroke: WATER, w: 25 },
  { k: 'AP', fill: APRON },
  { k: 'RL', stroke: '#6f665e', w: 5, px: 0.8 }, { k: 'RL', stroke: '#9c9388', w: 1.2, dash: [0.6, 1.2], min: 0.9 },
  ...[8, 7, 6, 5, 4, 3, 2, 1, 0].map(c => ({ k: 'R' + c, stroke: ROADC[c], w: ROADW[c], px: c < 3 ? 1.1 : 0.5, min: c >= 7 ? 0.12 : c >= 6 ? 0.07 : 0 })),
  ...[10, 15, 20, 25, 30, 35, 40, 45].map(w => ({ k: 'T' + w, stroke: TWYC, w, px: 0.9 })),
  ...[45, 60].map(w => ({ k: 'RW' + w, stroke: RWYC, w, cap: 'butt', px: 1.4 })),
  { k: 'HP', fill: '#5f6267' },
  { k: 'TC', stroke: '#e8b93a', w: 0.45, min: 0.22 }, { k: 'TL', stroke: '#e8b93a', w: 0.35, min: 0.35 },
  { k: 'ST', stroke: '#e8b93a', w: 0.3, min: 0.7 }, { k: 'HD', stroke: '#f2c440', w: 0.45, min: 0.5 },
  { k: 'MK', stroke: '#f1f0ec', w: 0.4, min: 0.5 },
  { k: 'RWM', fill: '#efefec', min: 0.07 },
  { k: 'SQ', fill: '#cf4636', min: 0.5 },
  ...[8, 7, 6, 5, 4, 3, 2, 1, 0].map(c => ({ k: 'RB' + c, stroke: ROADC[c], w: ROADW[c] + 1, px: 1, shadow: true })),
];
function visibleBounds(pad = 0) {
  const p0 = unS(-pad, -pad - 300), p1 = unS(W + pad, -pad - 300), p2 = unS(-pad, H + pad), p3 = unS(W + pad, H + pad);
  return [Math.min(p0.x, p1.x, p2.x, p3.x), Math.max(p0.x, p1.x, p2.x, p3.x), Math.min(p0.y, p1.y, p2.y, p3.y), Math.max(p0.y, p1.y, p2.y, p3.y)];
}
function visibleTiles(pad = 0, map = tiles) {
  const [x0, x1, y0, y1] = visibleBounds(pad);
  const out = []; for (const t of map.values()) if (t.x1 > x0 && t.x0 < x1 && t.y1 > y0 && t.y0 < y1) out.push(t);
  return out;
}
let litFaces = [];
function renderStatic(hq) {
  const c = sc; litFaces = [];
  c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = cloudColor(); c.fillRect(0, 0, cache.width, cache.height);
  aff(c); c.fillStyle = '#8fa45f'; c.beginPath(); c.arc(0, 0, D.radius, 0, 7); c.fill();
  const z = cam.zoom, lowZoom = hq ? z < 0.2 : z < 0.34;
  const vis = visibleTiles(0, lowZoom ? superTiles : tiles), groups = [BIG, ...vis];
  c.lineJoin = 'round';
  for (const s of STY) {
    if (s.min && z < s.min) continue;
    if (s.fill) c.fillStyle = s.fill; else { c.strokeStyle = s.stroke; c.lineWidth = Math.max(s.w, (s.px || 0) / z); c.lineCap = s.cap || 'round'; c.setLineDash(s.dash ? s.dash.map(d => d * c.lineWidth) : []); }
    for (const t of groups) { const p = t.paths[s.k]; if (!p) continue; if (s.fill) c.fill(p); else { if (s.shadow) { c.save(); c.strokeStyle = 'rgba(0,0,0,.25)'; c.translate(2, 3); c.stroke(p); c.restore(); } c.stroke(p); } }
  }
  c.setLineDash([]);
  if (z > 0.25) drawRunwayNumbers(c);
  // gebouwen
  c.setTransform(DPR, 0, 0, DPR, 0, 0);
  let nb = 0; if (!lowZoom) for (const t of vis) nb += t.blds.length;
  const near = hq && !lowZoom && z > 0.42 && nb < 7000;
  const tl = vis.slice().sort((a, b) => depth(a.cx, a.cy) - depth(b.cx, b.cy));
  if (near) {
    const list = [];
    const cz = cam.zoom, cc0 = cam.c, cs0 = cam.s, ct0 = cam.tilt, ox = W / 2 - cam.x * cz, oy = H / 2 - cam.y * cz;
    for (const t of tl) for (const b of t.blds) {
      const sx = ox + (b.cx * cc0 - b.cy * cs0) * cz, sy = oy + (b.cx * cs0 + b.cy * cc0) * ct0 * cz;
      if (sx > -400 && sx < W + 400 && sy > -300 && sy < H + 600) list.push(b);
    }
    list.sort((a, b) => depth(a.cx, a.cy) - depth(b.cx, b.cy));
    const bridgesAt = [];
    for (const b of BRIDGES) {
      const sx = ox + (b.mx * cc0 - b.my * cs0) * cz, sy = oy + ((b.mx * cs0 + b.my * cc0) * ct0 - 4 * cam.zt) * cz;
      if (sx > -80 && sx < W + 80 && sy > -80 && sy < H + 80) bridgesAt.push({ b, d: depth(b.mx, b.my) });
    }
    bridgesAt.sort((a, b) => a.d - b.d);
    let bi = 0;
    for (const b of list) { const d = depth(b.cx, b.cy); while (bi < bridgesAt.length && bridgesAt[bi].d < d) drawBridge(c, bridgesAt[bi++].b, true); drawBuilding(c, b); }
    while (bi < bridgesAt.length) drawBridge(c, bridgesAt[bi++].b, true);
  } else {
    const zScale = z * cam.zt;
    for (const t of tl) {
      const layers = t.blayers;
      for (let i = 0; i < layers.length; i++) {
        const l = layers[i], h = l.h, hp = h * zScale;
        if (hp >= 0.7) {
          aff(c, 0); c.fillStyle = l.wall; c.fill(l.p);
          if (hq && h > 6 && hp > 3.5) { aff(c, h * 0.5); c.fill(l.p); }
        }
        aff(c, h); c.fillStyle = l.roof; c.fill(l.p);
      }
    }
    if (z > 0.2) { c.setTransform(DPR, 0, 0, DPR, 0, 0); for (const b of BRIDGES) drawBridge(c, b, hq); }
  }
  // labels in de kaart
  c.setTransform(DPR, 0, 0, DPR, 0, 0);
  if (z > 0.06 && z < 0.9) for (const r of RUNWAYS) { const [sx, sy] = S((r.A.x + r.B.x) / 2 + r.fy * 70, (r.A.y + r.B.y) / 2 - r.fx * 70); if (sx > -80 && sx < W + 80 && sy > -40 && sy < H + 40) mapLabel(c, r.name, sx, sy, 10.5); }
  if (z > 1.1) for (const g of D.gate) { const [sx, sy] = S(g[0], g[1], 6); if (sx > -40 && sx < W + 40 && sy > -20 && sy < H + 20) mapLabel(c, g[2], sx, sy, 9); }
  if (z > 0.25 && TOWER) { const [sx, sy] = S(TOWER.x, TOWER.y, TOWER.h + 12); if (sx > -80 && sx < W + 80 && sy > -40 && sy < H + 40) mapLabel(c, 'Verkeerstoren', sx, sy, 9.5); }
  // nacht
  if (night > 0.01) { c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = `rgba(10,16,40,${0.62 * night})`; c.fillRect(0, 0, cache.width, cache.height); }
  c.globalCompositeOperation = 'lighter';
  if (night > 0.01) {
    c.setTransform(DPR, 0, 0, DPR, 0, 0);
    for (let i = 0; i < litFaces.length; i++) {
      const lf = litFaces[i];
      c.fillStyle = `rgba(255,190,105,${0.3 * night * lf[8]})`;
      c.beginPath(); c.moveTo(lf[0], lf[1]); c.lineTo(lf[2], lf[3]); c.lineTo(lf[4], lf[5]); c.lineTo(lf[6], lf[7]); c.closePath(); c.fill();
    }
    // platformverlichting (vooraf gerenderde sprite i.p.v. 40 radial gradients)
    const r = Math.max(6, 70 * z), r2 = 2 * r;
    c.globalAlpha = 0.2 * night;
    for (let i = 0; i < STAND_LIGHTS.length; i++) {
      const [sx, sy] = S(STAND_LIGHTS[i][0], STAND_LIGHTS[i][1]);
      if (sx + r < 0 || sx - r > W || sy + r < 0 || sy - r > H) continue;
      c.drawImage(APRON_GLOW, sx - r, sy - r, r2, r2);
    }
    c.globalAlpha = 1;
  }
  drawLights(c, hq);
  c.globalCompositeOperation = 'source-over';
}
function drawLights(c, hq = true) {
  const a = 0.28 + 0.72 * night, s = clamp(cam.zoom * 2.4, 1.1, 3.4) * DPR, hs = s * 0.5, Z = cam.zoom * DPR;
  const A = cam.c * Z, B = cam.s * cam.tilt * Z, C = -cam.s * Z, Dd = cam.c * cam.tilt * Z, E = (W / 2 - cam.x * cam.zoom) * DPR, F = (H / 2 - cam.y * cam.zoom) * DPR;
  const cw = cache.width + 5, ch = cache.height + 5;
  c.setTransform(1, 0, 0, 1, 0, 0);
  const minor = cam.zoom > (hq ? 0.08 : 0.22), doGlow = night > 0.3 && (hq || cam.zoom > 0.22), g = s * 3, hg = g * 0.5;
  const step = (!hq && cam.zoom < 0.28) ? 4 : 2;
  for (let col = 0; col < LCOL.length; col++) {
    if (!minor && (col === 0 || col === 1 || col === 8)) continue;
    const pts = LIGHTS_BY_COL[col].pts, len = pts.length;
    if (!len) continue;
    let n = 0;
    for (let i = 0; i < len; i += step) {
      const x = pts[i], y = pts[i + 1];
      const sx = A * x + C * y + E, sy = B * x + Dd * y + F;
      if (sx < -5 || sy < -5 || sx > cw || sy > ch) continue;
      visLightBuf[n++] = sx; visLightBuf[n++] = sy;
    }
    if (!n) continue;
    const white = col >= 2 && col <= 5;
    c.fillStyle = LCOL[col]; c.globalAlpha = white ? 0.1 + 0.9 * night : a * (col === 0 ? 0.8 : 1);
    for (let i = 0; i < n; i += 2) c.fillRect(visLightBuf[i] - hs, visLightBuf[i + 1] - hs, s, s);
    if (doGlow) {
      c.globalAlpha = 0.18 * night;
      for (let i = 0; i < n; i += 2) c.fillRect(visLightBuf[i] - hg, visLightBuf[i + 1] - hg, g, g);
    }
  }
  c.globalAlpha = 1;
}
function drawRunwayNumbers(c) {
  for (const code in ENDS) {
    const e = ENDS[code], num = code.slice(0, 2), let_ = code.slice(2);
    const [sx, sy] = S(e.T.x + e.fx * 75, e.T.y + e.fy * 75);
    if (sx < -60 || sx > W + 60 || sy < -60 || sy > H + 60) continue;
    aff(c); c.save(); c.translate(e.T.x + e.fx * 75, e.T.y + e.fy * 75); c.rotate(Math.atan2(e.fx, -e.fy));
    c.fillStyle = '#efefec'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = 'bold 20px Helvetica,Arial,sans-serif';
    c.save(); c.scale(0.8, 1.5); c.fillText(num, 0, -6); if (let_) c.fillText(let_, 0, 12); c.restore(); c.restore();
  }
}
function shadeRGB(rgb, f) { return `rgb(${clamp(rgb[0] * f | 0, 0, 255)},${clamp(rgb[1] * f | 0, 0, 255)},${clamp(rgb[2] * f | 0, 0, 255)})`; }
const WIN_T8 = hex2rgb('#46657f'), WIN_T3 = hex2rgb('#4f6378'), WIN_T1 = hex2rgb('#6c737c');
function drawBuilding(c, b, collectLit = true) {
  const f = b.f, n = f.length / 2, h = b.h, z = cam.zoom;
  const cc0 = cam.c, cs0 = cam.s, ct0 = cam.tilt, czt = cam.zt;
  const ox = W / 2 - cam.x * z, oy = H / 2 - cam.y * z, dz = h * czt * z;
  const win = collectLit ? (b.t === 8 ? 1 : b.t === 3 ? 0.8 : b.t === 1 ? 0.6 : b.t === 0 ? 0.35 : 0) : 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, px = f[2 * i], py = f[2 * i + 1], qx = f[2 * j], qy = f[2 * j + 1];
    const nx = b.sg * (qy - py), ny = -b.sg * (qx - px), L = Math.hypot(nx, ny) || 1;
    const vry = (nx * cs0 + ny * cc0) / L; if (vry <= 0) continue;
    const vrx = (nx * cc0 - ny * cs0) / L;
    const ax = ox + (px * cc0 - py * cs0) * z, ay = oy + (px * cs0 + py * cc0) * ct0 * z;
    const bx = ox + (qx * cc0 - qy * cs0) * z, by = oy + (qx * cs0 + qy * cc0) * ct0 * z;
    const cy = by - dz, dy = ay - dz;
    c.beginPath(); c.moveTo(ax, ay); c.lineTo(bx, by); c.lineTo(bx, cy); c.lineTo(ax, dy); c.closePath();
    c.fillStyle = shadeRGB(b.wallRGB, 0.76 + 0.2 * vrx + 0.06 * vry); c.fill();
    if (z > 0.7 && L > 3) {
      if (b.t === 8 && h > 6) {
        const d0 = 2.5 * czt * z, d1 = (h - 2) * czt * z;
        c.beginPath(); c.moveTo(ax, ay - d0); c.lineTo(bx, by - d0); c.lineTo(bx, by - d1); c.lineTo(ax, ay - d1); c.closePath();
        c.fillStyle = shadeRGB(WIN_T8, 0.85 + 0.2 * vrx); c.fill();
      } else if ((b.t === 3 || b.t === 1) && h > 5) {
        c.fillStyle = shadeRGB(b.t === 3 ? WIN_T3 : WIN_T1, 0.9 + 0.15 * vrx);
        c.beginPath();
        for (let zz = 2; zz < h - 1.5; zz += 3.3) {
          const d0 = zz * czt * z, d1 = (zz + 1.3) * czt * z;
          c.moveTo(ax, ay - d0); c.lineTo(bx, by - d0); c.lineTo(bx, by - d1); c.lineTo(ax, ay - d1); c.closePath();
        }
        c.fill();
      }
    }
    if (win) litFaces.push([ax, ay, bx, by, bx, cy, ax, dy, win]);
  }
  c.beginPath();
  for (let i = 0; i < n; i++) {
    const px = f[2 * i], py = f[2 * i + 1];
    const x = ox + (px * cc0 - py * cs0) * z, y = oy + (px * cs0 + py * cc0) * ct0 * z - dz;
    i ? c.lineTo(x, y) : c.moveTo(x, y);
  }
  c.closePath();
  c.fillStyle = b.roof; c.fill();
  if (z > 0.6) { c.strokeStyle = 'rgba(255,255,255,.35)'; c.lineWidth = 0.6; c.stroke(); }
  if (z > 0.55 && b.area > 700 && (b.t === 2 || b.t === 3 || b.t === 8)) drawRoofDetail(c, b);
}
function pipF(x, y, f) { let ins = false; const n = f.length / 2; for (let i = 0, j = n - 1; i < n; j = i++) { const xi = f[2 * i], yi = f[2 * i + 1], xj = f[2 * j], yj = f[2 * j + 1]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) ins = !ins; } return ins; }
function drawRoofDetail(c, b) {
  if (!b.det) {
    const r = rng((b.cx * 31 + b.cy * 17) | 0), f = b.f, n = f.length / 2;
    let best = 0, ux = 1, uy = 0; for (let i = 0; i < n; i++) { const j = (i + 1) % n, dx = f[2 * j] - f[2 * i], dy = f[2 * j + 1] - f[2 * i + 1], l = Math.hypot(dx, dy); if (l > best) { best = l; ux = dx / l; uy = dy / l; } }
    const vx = -uy, vy = ux, inside = (x, y) => pipF(x, y, f), [x0, y0, x1, y1] = bboxOf(f), R = Math.hypot(x1 - x0, y1 - y0) / 2;
    const panels = new Path2D(), units = []; let np = 0;
    const solar = b.t !== 8 && r() < 0.75;
    if (solar) for (let a = -R; a < R && np < 600; a += 4.4) for (let s = -R; s < R && np < 600; s += 2.6) {
      const x = b.cx + ux * a + vx * s, y = b.cy + uy * a + vy * s, hw = 1.9, hh = 0.95;
      if (!inside(x - ux * 3 - vx * 3, y - uy * 3 - vy * 3) || !inside(x + ux * 3 + vx * 3, y + uy * 3 + vy * 3) || !inside(x + ux * 3 - vx * 3, y + uy * 3 - vy * 3) || !inside(x - ux * 3 + vx * 3, y - uy * 3 + vy * 3)) continue;
      panels.moveTo(x - ux * hw - vx * hh, y - uy * hw - vy * hh); panels.lineTo(x + ux * hw - vx * hh, y + uy * hw - vy * hh); panels.lineTo(x + ux * hw + vx * hh, y + uy * hw + vy * hh); panels.lineTo(x - ux * hw + vx * hh, y - uy * hw + vy * hh); panels.closePath(); np++;
    }
    const nu = Math.min(14, 2 + b.area / 900 | 0);
    for (let k = 0, tries = 0; k < nu && tries < 60; tries++) {
      const x = x0 + r() * (x1 - x0), y = y0 + r() * (y1 - y0); if (!inside(x, y)) continue;
      const w = 3 + r() * 5, l = 3 + r() * 7;
      const pts = [[-l, -w], [l, -w], [l, w], [-l, w]].map(([a, s]) => [x + ux * a / 2 + vx * s / 2, y + uy * a / 2 + vy * s / 2]);
      let a0 = 0; for (let i = 0; i < 4; i++) { const p = pts[i], q = pts[(i + 1) % 4]; a0 += p[0] * q[1] - q[0] * p[1]; }
      units.push({ pts, h: 1.5 + r() * 2.5, sg: a0 > 0 ? 1 : -1 }); k++;
    }
    b.det = { panels: np ? panels : null, units };
  }
  if (b.det.panels) { aff(c, b.h + 0.3); c.fillStyle = '#2c3b52'; c.fill(b.det.panels); c.setTransform(DPR, 0, 0, DPR, 0, 0); }
  const units = b.det.units;
  if (!units.length) return;
  const z = cam.zoom, cc0 = cam.c, cs0 = cam.s, ct0 = cam.tilt, czt = cam.zt;
  const ox = W / 2 - cam.x * z, oy = H / 2 - cam.y * z, dBase = b.h * czt * z;
  // alle zichtbare zijkanten in één pad, daarna alle daken in één pad
  c.beginPath();
  for (let u0 = 0; u0 < units.length; u0++) {
    const u = units[u0], pts = u.pts, dTop = (b.h + u.h) * czt * z;
    for (let i = 0; i < 4; i++) {
      const p = pts[i], q = pts[(i + 1) % 4];
      const nx = u.sg * (q[1] - p[1]), ny = -u.sg * (q[0] - p[0]);
      if (nx * cs0 + ny * cc0 <= 0) continue;
      const ax = ox + (p[0] * cc0 - p[1] * cs0) * z, ay = oy + (p[0] * cs0 + p[1] * cc0) * ct0 * z;
      const bx = ox + (q[0] * cc0 - q[1] * cs0) * z, by = oy + (q[0] * cs0 + q[1] * cc0) * ct0 * z;
      c.moveTo(ax, ay - dBase); c.lineTo(bx, by - dBase); c.lineTo(bx, by - dTop); c.lineTo(ax, ay - dTop); c.closePath();
    }
  }
  c.fillStyle = '#9aa1a8'; c.fill();
  c.beginPath();
  for (let u0 = 0; u0 < units.length; u0++) {
    const u = units[u0], pts = u.pts, dTop = (b.h + u.h) * czt * z;
    for (let i = 0; i < 4; i++) {
      const p = pts[i];
      const x = ox + (p[0] * cc0 - p[1] * cs0) * z, y = oy + (p[0] * cs0 + p[1] * cc0) * ct0 * z - dTop;
      i ? c.lineTo(x, y) : c.moveTo(x, y);
    }
    c.closePath();
  }
  c.fillStyle = '#d4d8dc'; c.fill();
}
const boxPts = (cx, cy, ux, uy, len, wid) => { const vx = -uy, vy = ux, l = len / 2, w = wid / 2; return [[cx - ux * l - vx * w, cy - uy * l - vy * w], [cx + ux * l - vx * w, cy + uy * l - vy * w], [cx + ux * l + vx * w, cy + uy * l + vy * w], [cx - ux * l + vx * w, cy - uy * l + vy * w]]; };
const ngonPts = (cx, cy, r, n) => { const a = []; for (let i = 0; i < n; i++) a.push([cx + Math.cos((i / n) * 2 * Math.PI) * r, cy + Math.sin((i / n) * 2 * Math.PI) * r]); return a; };

function prepPrism(pts, z0, z1, top, side, band) {
  const n = pts.length;
  let a = 0; for (let i = 0; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; a += p[0] * q[1] - q[0] * p[1]; }
  const sg = a > 0 ? 1 : -1;
  const flat = new Float32Array(n * 2), edges = new Float32Array(n * 5); // nx, ny, L, ex, ey
  for (let i = 0; i < n; i++) {
    const p = pts[i], q = pts[(i + 1) % n];
    flat[i * 2] = p[0]; flat[i * 2 + 1] = p[1];
    const dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy) || 1;
    edges[i * 5] = sg * dy / L; edges[i * 5 + 1] = -sg * dx / L; edges[i * 5 + 2] = L;
    edges[i * 5 + 3] = dx / L; edges[i * 5 + 4] = dy / L;
  }
  return { flat, n, edges, z0, z1, top, sideRGB: hex2rgb(side), band: band ? [hex2rgb(band[0]), band[1], band[2]] : null };
}
function drawPrism(c, pr) {
  const { flat, n, edges, z0, z1, top, sideRGB, band } = pr;
  const z = cam.zoom, cc0 = cam.c, cs0 = cam.s, ct0 = cam.tilt, czt = cam.zt;
  const ox = W / 2 - cam.x * z, oy = H / 2 - cam.y * z, d0 = z0 * czt * z, d1 = z1 * czt * z;
  for (let i = 0; i < n; i++) {
    const e = i * 5, nx = edges[e], ny = edges[e + 1], L = edges[e + 2];
    const vry = nx * cs0 + ny * cc0; if (vry <= 0) continue;
    const f = 0.78 + 0.2 * (nx * cc0 - ny * cs0) + 0.06 * vry;
    const j = (i + 1) % n, px = flat[i * 2], py = flat[i * 2 + 1], qx = flat[j * 2], qy = flat[j * 2 + 1];
    const ax = ox + (px * cc0 - py * cs0) * z, ay = oy + (px * cs0 + py * cc0) * ct0 * z;
    const bx = ox + (qx * cc0 - qy * cs0) * z, by = oy + (qx * cs0 + qy * cc0) * ct0 * z;
    c.beginPath(); c.moveTo(ax, ay - d0); c.lineTo(bx, by - d0); c.lineTo(bx, by - d1); c.lineTo(ax, ay - d1); c.closePath();
    c.fillStyle = shadeRGB(sideRGB, f); c.fill();
    if (band && L > 3) {
      const ex = edges[e + 3] * 0.5, ey = edges[e + 4] * 0.5;
      const p1x = px + ex, p1y = py + ey, q1x = qx - ex, q1y = qy - ey;
      const b0 = band[1] * czt * z, b1 = band[2] * czt * z;
      const bax = ox + (p1x * cc0 - p1y * cs0) * z, bay = oy + (p1x * cs0 + p1y * cc0) * ct0 * z;
      const bbx = ox + (q1x * cc0 - q1y * cs0) * z, bby = oy + (q1x * cs0 + q1y * cc0) * ct0 * z;
      c.beginPath(); c.moveTo(bax, bay - b0); c.lineTo(bbx, bby - b0); c.lineTo(bbx, bby - b1); c.lineTo(bax, bay - b1); c.closePath();
      c.fillStyle = shadeRGB(band[0], f); c.fill();
    }
  }
  c.beginPath();
  for (let i = 0; i < n; i++) {
    const px = flat[i * 2], py = flat[i * 2 + 1];
    const x = ox + (px * cc0 - py * cs0) * z, y = oy + (px * cs0 + py * cc0) * ct0 * z - d1;
    i ? c.lineTo(x, y) : c.moveTo(x, y);
  }
  c.closePath();
  c.fillStyle = top; c.fill();
  if (z > 1.2) { c.strokeStyle = 'rgba(40,46,56,.35)'; c.lineWidth = 0.6; c.stroke(); }
}

// Alle 128 vliegtuigbruggen eenmalig voorberekenen (geen per-frame allocaties + frustum culling)
for (const b of BRIDGES) {
  const dx = b.bx - b.ax, dy = b.by - b.ay, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L;
  b.mx = (b.ax + b.bx) / 2; b.my = (b.ay + b.by) / 2;
  const tA = 2.6, tB = L - 2.0, tl = Math.max(1, tB - tA), tm = (tA + tB) / 2;
  const atx = (s) => b.ax + ux * s, aty = (s) => b.ay + uy * s;
  const lx = atx(tA + tl * 0.72), ly = aty(tA + tl * 0.72);
  b.simplePts = boxPts(b.mx, b.my, ux, uy, L, 3);
  const sh = 5.2, sx = SUN_SHIFT.x * sh, sy = SUN_SHIFT.y * sh;
  b.shPts = boxPts(atx(L / 2), aty(L / 2), ux, uy, L, 3.4).map(([x, y]) => [x + sx, y + sy]);
  b.parts = [
    { x: lx, y: ly, prisms: [prepPrism(boxPts(lx, ly, ux, uy, 0.7, 0.7), 0.9, 3.6, '#5a5f66', '#4a4e55'), prepPrism(boxPts(lx, ly, ux, uy, 1.2, 3.0), 0, 0.9, '#3e4248', '#33373c')] },
    { x: b.ax, y: b.ay, prisms: [prepPrism(boxPts(b.ax, b.ay, ux, uy, 0.9, 0.9), 0, 3.2, '#8a9098', '#7a8088'), prepPrism(ngonPts(b.ax, b.ay, 2.6, 10), 3.2, 6.8, '#cfd3d7', '#b4bac1')] },
    { x: atx(tm), y: aty(tm), prisms: [prepPrism(boxPts(atx(tm), aty(tm), ux, uy, tl, 3.0), 3.6, 6.3, '#dadde0', '#b8bec5', ['#4a5a6b', 4.6, 5.4])] },
    { x: atx(L - 1.6), y: aty(L - 1.6), prisms: [prepPrism(boxPts(atx(L - 1.6), aty(L - 1.6), ux, uy, 3.2, 4.0), 3.3, 6.6, '#cdd1d5', '#a7aeb6', ['#3b4a5a', 4.4, 5.6])] },
  ];
}
const bridgeOrder = [0, 1, 2, 3], bridgeDepth = [0, 0, 0, 0];
function drawBridge(c, b, hq = true) {
  const z = cam.zoom, cc0 = cam.c, cs0 = cam.s, ct0 = cam.tilt, czt = cam.zt;
  const ox = W / 2 - cam.x * z, oy = H / 2 - cam.y * z;
  const msx = ox + (b.mx * cc0 - b.my * cs0) * z, msy = oy + ((b.mx * cs0 + b.my * cc0) * ct0 - 4 * czt) * z;
  if (msx < -80 || msx > W + 80 || msy < -80 || msy > H + 80) return;
  if (z < 0.35 || (!hq && z < 0.75)) {
    const p = b.simplePts, d6 = 6.3 * czt * z;
    c.beginPath();
    for (let i = 0; i < 4; i++) { const x = ox + (p[i][0] * cc0 - p[i][1] * cs0) * z, y = oy + (p[i][0] * cs0 + p[i][1] * cc0) * ct0 * z - d6; i ? c.lineTo(x, y) : c.moveTo(x, y); }
    c.closePath(); c.fillStyle = '#d6d9dc'; c.fill();
    return;
  }
  const sp = b.shPts;
  c.fillStyle = 'rgba(20,24,30,.22)';
  c.beginPath();
  for (let i = 0; i < 4; i++) { const x = ox + (sp[i][0] * cc0 - sp[i][1] * cs0) * z, y = oy + (sp[i][0] * cs0 + sp[i][1] * cc0) * ct0 * z; i ? c.lineTo(x, y) : c.moveTo(x, y); }
  c.closePath(); c.fill();
  const parts = b.parts;
  for (let i = 0; i < 4; i++) { bridgeDepth[i] = parts[i].x * cs0 + parts[i].y * cc0; bridgeOrder[i] = i; }
  for (let i = 1; i < 4; i++) { const k = bridgeOrder[i], dk = bridgeDepth[k]; let j = i - 1; while (j >= 0 && bridgeDepth[bridgeOrder[j]] > dk) { bridgeOrder[j + 1] = bridgeOrder[j]; j--; } bridgeOrder[j + 1] = k; }
  for (let i = 0; i < 4; i++) { const ps = parts[bridgeOrder[i]].prisms; for (let j = 0; j < ps.length; j++) drawPrism(c, ps[j]); }
}
function mapLabel(c, t, x, y, size) { c.font = `600 ${size}px -apple-system,BlinkMacSystemFont,Segoe UI,sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineWidth = 3; c.strokeStyle = 'rgba(30,35,45,.55)'; c.strokeText(t, x, y); c.fillStyle = 'rgba(255,255,255,.92)'; c.fillText(t, x, y); }

// ───────────────────────── vliegtuigen ─────────────────────────
const TYPES = {
  A318: [31.4, 34.1, 'n'], A319: [33.8, 35.8, 'n'], A320: [37.6, 35.8, 'n'], A20N: [37.6, 35.8, 'n'], A321: [44.5, 35.8, 'n'], A21N: [44.5, 35.8, 'n'], A19N: [33.8, 35.8, 'n'],
  B736: [31.2, 34.3, 'n'], B737: [33.6, 35.8, 'n'], B738: [39.5, 35.8, 'n'], B739: [42.1, 35.8, 'n'], B37M: [35.6, 35.9, 'n'], B38M: [39.5, 35.9, 'n'], B39M: [42.2, 35.9, 'n'], B752: [47.3, 38, 'n'], B753: [54.4, 38, 'n'],
  E170: [29.9, 26, 'n'], E75L: [31.7, 26, 'n'], E75S: [31.7, 26, 'n'], E190: [36.2, 28.7, 'n'], E195: [38.7, 28.7, 'n'], E290: [36.3, 33.7, 'n'], E295: [41.5, 35.1, 'n'], BCS1: [35, 35.1, 'n'], BCS3: [38.7, 35.1, 'n'],
  CRJ7: [32.5, 23.2, 'r'], CRJ9: [36.4, 24.9, 'r'], CRJX: [39.1, 26.2, 'r'], F70: [30.9, 28.1, 'r'], F100: [35.5, 28.1, 'r'], MD82: [45, 32.9, 'r'],
  A332: [58.8, 60.3, 'w'], A333: [63.7, 60.3, 'w'], A338: [58.8, 64, 'w'], A339: [63.7, 64, 'w'], A359: [66.8, 64.8, 'w'], A35K: [73.8, 64.8, 'w'], A306: [54.1, 44.8, 'w'], A310: [46.7, 43.9, 'w'],
  B762: [48.5, 47.6, 'w'], B763: [54.9, 47.6, 'w'], B764: [61.4, 51.9, 'w'], B772: [63.7, 60.9, 'w'], B77L: [63.7, 64.8, 'w'], B77W: [73.9, 64.8, 'w'], B778: [70.9, 71.8, 'w'], B779: [76.7, 71.8, 'w'],
  B788: [56.7, 60.1, 'w'], B789: [62.8, 60.1, 'w'], B78X: [68.3, 60.1, 'w'], MD11: [61.6, 51.7, 'w'],
  B744: [70.7, 64.4, 'q'], B74F: [70.7, 64.4, 'q'], B748: [76.3, 68.4, 'q'], A388: [72.7, 79.8, 'q'], A343: [63.7, 60.3, 'q'], A346: [75.4, 63.5, 'q'], A124: [69.1, 73.3, 'q'], C17: [53, 51.8, 'q'],
  AT43: [22.7, 24.6, 't'], AT45: [22.7, 24.6, 't'], AT72: [27.2, 27.1, 't'], AT75: [27.2, 27.1, 't'], AT76: [27.2, 27.1, 't'], DH8D: [32.8, 28.4, 't'], DH8C: [25.7, 27.4, 't'], SF34: [19.7, 21.4, 't'], C130: [29.8, 40.4, 't'],
  C172: [8.3, 11, 'g'], C182: [8.8, 11, 'g'], P28A: [7.3, 10.7, 'g'], PC12: [14.4, 16.3, 'g'], DA40: [8, 11.9, 'g'], SR22: [7.9, 11.7, 'g'], C208: [11.5, 15.9, 'g'], BE20: [13.3, 16.6, 't'], B350: [14.2, 17.7, 't'],
  GLF4: [26.9, 23.7, 'b'], GLF5: [29.4, 28.5, 'b'], GLF6: [30.4, 30.4, 'b'], G280: [20.3, 19.2, 'b'], GLEX: [30.3, 28.7, 'b'], GL5T: [29.5, 28.7, 'b'], GL7T: [33.8, 31.7, 'b'], CL35: [20.9, 21, 'b'], CL60: [20.9, 19.6, 'b'],
  FA7X: [23.2, 26.2, 'b'], FA8X: [24.5, 26.3, 'b'], F2TH: [20.2, 19.3, 'b'], F900: [20.2, 19.3, 'b'], C56X: [16, 16.5, 'b'], C68A: [19.4, 22, 'b'], C25A: [14.4, 15.5, 'b'], E55P: [15.6, 16.2, 'b'], E35L: [26.3, 21, 'b'], LJ45: [17.7, 14.6, 'b'], PC24: [16.9, 17, 'b'],
  EC35: [10.2, 10.2, 'h'], EC45: [13, 11, 'h'], EC30: [10.8, 10.7, 'h'], A139: [16.7, 13.8, 'h'], AS65: [13.7, 11.9, 'h'], H160: [14, 13.4, 'h'], EC55: [14.3, 12.6, 'h'], R44: [11.7, 10.1, 'h'],
};
function typeDims(t) { if (TYPES[t]) return TYPES[t]; if (/^(EC|AS|H1|R4|A1[0-9]|B4|S7)/.test(t || '')) return [12, 11, 'h']; return [37.6, 35.8, 'n']; }
const FAM = { // r, sweep, rootLE, rootChord, tipF, stabSpan, engY[], engL, engD, finH
  n: { r: 2, sw: 0.47, le: 0.06, rc: 0.17, tip: 0.28, st: 0.34, ey: [0.36], el: 0.12, ed: 2.1, fh: 0.16 },
  w: { r: 2.9, sw: 0.58, le: 0.09, rc: 0.19, tip: 0.24, st: 0.33, ey: [0.32], el: 0.095, ed: 3.4, fh: 0.15 },
  q: { r: 3.2, sw: 0.64, le: 0.1, rc: 0.2, tip: 0.24, st: 0.31, ey: [0.36, 0.64], el: 0.075, ed: 2.8, fh: 0.13 },
  t: { r: 1.35, sw: 0.04, le: 0.1, rc: 0.09, tip: 0.6, st: 0.3, ey: [0.3], el: 0.22, ed: 1.2, fh: 0.2, prop: 1 },
  r: { r: 1.5, sw: 0.45, le: -0.02, rc: 0.15, tip: 0.3, st: 0.36, ey: [], el: 0.13, ed: 1.6, fh: 0.17, rear: 1 },
  b: { r: 1.1, sw: 0.5, le: -0.02, rc: 0.16, tip: 0.32, st: 0.36, ey: [], el: 0.14, ed: 1.2, fh: 0.18, rear: 1 },
  g: { r: 0.6, sw: 0, le: 0.14, rc: 0.15, tip: 0.85, st: 0.33, ey: [], el: 0.1, ed: 0.6, fh: 0.16, nose: 1 },
  h: { r: 0.9, heli: 1, fh: 0.14 },
};
const shapeCache = {};
function shapeFor(type) {
  if (shapeCache[type]) return shapeCache[type];
  const [L, Sp, fam] = typeDims(type), F = FAM[fam], r = F.r * 1.18, hs = Sp / 2, nose = L / 2, tail = -L / 2;
  const S_ = { L, Sp, fam, F, wing: new Path2D(), stab: new Path2D(), eng: new Path2D(), intake: new Path2D(), fus: new Path2D(), roof: new Path2D(), cock: new Path2D(), props: [], all: new Path2D() };
  const mirror = (p, pts) => { for (const sgn of [1, -1]) { pts.forEach(([x, y], i) => i ? p.lineTo(x, y * sgn) : p.moveTo(x, y * sgn)); p.closePath(); } };
  if (F.heli) {
    S_.fus.ellipse(L * 0.18, 0, L * 0.3, r * 1.3, 0, 0, 7);
    S_.fus.moveTo(L * 0.0, r * 0.35); S_.fus.lineTo(tail + 0.5, r * 0.25); S_.fus.lineTo(tail + 0.5, -r * 0.25); S_.fus.lineTo(L * 0.0, -r * 0.35); S_.fus.closePath();
    mirror(S_.stab, [[tail + 2.2, 0], [tail + 1.6, 1.5], [tail + 1, 1.5], [tail + 1.2, 0]]);
    S_.cock.ellipse(L * 0.38, 0, L * 0.1, r * 1.0, 0, 0, 7); S_.rotor = Sp / 2;
  } else {
    S_.fus.moveTo(nose, 0); S_.fus.quadraticCurveTo(nose, r * 0.95, nose - 2.6 * r, r); S_.fus.lineTo(tail + 0.24 * L, r); S_.fus.quadraticCurveTo(tail + 0.05 * L, r * 0.7, tail, r * 0.18);
    S_.fus.lineTo(tail, -r * 0.18); S_.fus.quadraticCurveTo(tail + 0.05 * L, -r * 0.7, tail + 0.24 * L, -r); S_.fus.lineTo(nose - 2.6 * r, -r); S_.fus.quadraticCurveTo(nose, -r * 0.95, nose, 0); S_.fus.closePath();
    S_.win = new Path2D(); for (let x = nose - 3.2 * r; x > tail + 0.24 * L; x -= 0.95) for (const sg of [1, -1]) S_.win.rect(x - 0.22, sg * r * 0.86 - 0.12, 0.44, 0.24);
    S_.hl = new Path2D(); S_.hl.moveTo(nose - 1.8 * r, 0); S_.hl.lineTo(tail + 0.12 * L, 0);
    const rw = r * 0.72; S_.roof.moveTo(nose - 2.2 * r, rw * 0.8); S_.roof.lineTo(tail + 0.2 * L, rw); S_.roof.lineTo(tail + 0.07 * L, rw * 0.5); S_.roof.lineTo(tail + 0.07 * L, -rw * 0.5); S_.roof.lineTo(tail + 0.2 * L, -rw); S_.roof.lineTo(nose - 2.2 * r, -rw * 0.8); S_.roof.closePath();
    mirror(S_.cock, [[nose - 1.05 * r, 0.12 * r], [nose - 1.15 * r, 0.7 * r], [nose - 1.6 * r, 0.82 * r], [nose - 1.55 * r, 0.12 * r]]);
    const le0 = F.le * L, c0 = F.rc * L, span = hs - r, tipLE = le0 - span * F.sw, ct = c0 * F.tip;
    mirror(S_.wing, [[le0, r * 0.9], [tipLE, hs], [tipLE - ct, hs], [le0 - c0 + span * 0.32 * F.sw * 0.9, r + span * 0.32], [le0 - c0, r * 0.9]]);
    const ss = Sp * F.st / 2, sle = F.rear ? tail + 0.12 * L : tail + 0.2 * L, sc0 = 0.12 * L, ssw = F.sw ? 0.62 : 0.1;
    mirror(S_.stab, [[sle, r * 0.25], [sle - ss * ssw, ss], [sle - ss * ssw - sc0 * 0.42, ss], [sle - sc0, r * 0.25]]);
    const LE = y => le0 - (y - r) * F.sw, el = F.el * L, ed = F.ed;
    S_.c0 = c0; S_.r = r; S_.engs = [];
    for (const k of F.ey) { const y = k * hs, xc = LE(y) + el * (F.prop ? 0.45 : 0.3); for (const sg of [1, -1]) { S_.engs.push([xc, sg * y, el, ed]); S_.eng.roundRect(xc - el / 2, sg * y - ed / 2, el, ed, ed * 0.45); S_.intake.ellipse(xc + el / 2 - ed * 0.12, sg * y, ed * 0.14, ed * 0.36, 0, 0, 7); if (F.prop) S_.props.push([xc + el / 2 + 0.2, sg * y, 1.95]); } }
    if (F.rear) for (const sg of [1, -1]) { const xc = tail + 0.27 * L, y = sg * (r + ed * 0.6); S_.engs.push([xc, y, el, ed]); S_.eng.roundRect(xc - el / 2, y - ed / 2, el, ed, ed * 0.45); S_.intake.ellipse(xc + el / 2 - ed * 0.12, y, ed * 0.14, ed * 0.36, 0, 0, 7); }
    if (F.nose) S_.props.push([nose + 0.15, 0, 0.95]);
    S_.finA = tail + 0.03 * L; S_.finB = tail + (F.rear ? 0.22 : 0.19) * L; S_.finH = F.fh * L;
  }
  for (const k of ['wing', 'stab', 'eng', 'fus']) S_.all.addPath(S_[k]);
  return (shapeCache[type] = S_);
}
const LIV = {
  KLM: ['KLM', '#f6f7f9', '#00a1de', '#00a1de', '#00a1de'], KLC: ['KLM Cityhopper', '#f6f7f9', '#00a1de', '#00a1de', '#00a1de'], MPH: ['Martinair Cargo', '#f6f7f9', '#e34234', '#0b4d8c', null],
  TRA: ['Transavia', '#f6f7f9', '#00d26a', '#00d26a', null], TVF: ['Transavia France', '#f6f7f9', '#00d26a', '#00d26a', null],
  EZY: ['easyJet', '#f6f7f9', '#ff6600', '#ff6600', null], EJU: ['easyJet Europe', '#f6f7f9', '#ff6600', '#ff6600', null], EZS: ['easyJet Switzerland', '#f6f7f9', '#ff6600', '#ff6600', null],
  RYR: ['Ryanair', '#f6f7f9', '#073590', '#073590', null], RUK: ['Ryanair UK', '#f6f7f9', '#073590', '#073590', null], WZZ: ['Wizz Air', '#f6f7f9', '#c6007e', '#c6007e', null],
  DLH: ['Lufthansa', '#f6f7f9', '#0a1d3d', '#0a1d3d', null], CLH: ['Lufthansa CityLine', '#f6f7f9', '#0a1d3d', '#0a1d3d', null], BAW: ['British Airways', '#f6f7f9', '#c8102e', '#0b2a6b', null], CFE: ['BA CityFlyer', '#f6f7f9', '#c8102e', '#0b2a6b', null],
  AFR: ['Air France', '#f6f7f9', '#0a2a6b', '#d0d4da', null], HOP: ['Air France Hop', '#f6f7f9', '#0a2a6b', '#d0d4da', null], DAL: ['Delta', '#f6f7f9', '#c01933', '#1b2f5b', null],
  UAL: ['United', '#f6f7f9', '#1b3c82', '#1b3c82', null], AAL: ['American Airlines', '#d9dde2', '#b52d3a', '#c9ced4', null], ACA: ['Air Canada', '#f6f7f9', '#111111', '#111111', null],
  UAE: ['Emirates', '#f6f7f9', '#d71921', '#d0d4da', null], QTR: ['Qatar Airways', '#f6f7f9', '#5c0632', '#5c0632', null], ETD: ['Etihad', '#f2efe9', '#b8986b', '#b8986b', null],
  SAS: ['SAS', '#f6f7f9', '#1c2b5a', '#1c2b5a', null], FIN: ['Finnair', '#f6f7f9', '#0b1560', '#0b1560', null], NAX: ['Norwegian', '#f6f7f9', '#d81939', '#d81939', null], NSZ: ['Norwegian', '#f6f7f9', '#d81939', '#d81939', null],
  SWR: ['Swiss', '#f6f7f9', '#d51e29', '#d0d4da', null], AUA: ['Austrian', '#f6f7f9', '#d51e29', '#d51e29', null], BEL: ['Brussels Airlines', '#f6f7f9', '#0b2a5b', '#0b2a5b', null],
  IBE: ['Iberia', '#f6f7f9', '#d7192d', '#f4b400', null], VLG: ['Vueling', '#f6f7f9', '#ffcc00', '#2c2c2c', null], TAP: ['TAP Air Portugal', '#f6f7f9', '#d1232a', '#1f9d55', null],
  THY: ['Turkish Airlines', '#f6f7f9', '#c8102e', '#d0d4da', null], PGT: ['Pegasus', '#f6f7f9', '#ffcc00', '#ffcc00', null], AEE: ['Aegean', '#f6f7f9', '#1b3e8f', '#1b3e8f', null],
  LOT: ['LOT', '#f6f7f9', '#123c78', '#123c78', null], EIN: ['Aer Lingus', '#f6f7f9', '#00826a', '#00826a', null], ICE: ['Icelandair', '#f6f7f9', '#0d2d6c', '#0d2d6c', null],
  CPA: ['Cathay Pacific', '#f6f7f9', '#00655b', '#00655b', null], SIA: ['Singapore Airlines', '#f6f7f9', '#f0a500', '#123c78', null], KAL: ['Korean Air', '#dfeefa', '#1d4e9e', '#dfeefa', '#bcd8f0'],
  CAL: ['China Airlines', '#f6f7f9', '#d1a0b4', '#d1a0b4', null], CES: ['China Eastern', '#f6f7f9', '#c8102e', '#1b3e8f', null], CCA: ['Air China', '#f6f7f9', '#c8102e', '#d0d4da', null],
  KQA: ['Kenya Airways', '#f6f7f9', '#c8102e', '#c8102e', null], MAU: ['Air Mauritius', '#f6f7f9', '#c8102e', '#c8102e', null], SVA: ['Saudia', '#f6f7f9', '#1c6a4f', '#1c6a4f', null],
  ELY: ['El Al', '#f6f7f9', '#0b2a6b', '#0b2a6b', null], MSR: ['EgyptAir', '#f6f7f9', '#0b2a6b', '#0b2a6b', null], RAM: ['Royal Air Maroc', '#f6f7f9', '#c8102e', '#c8102e', null],
  CLX: ['Cargolux', '#f6f7f9', '#1b3e8f', '#d0d4da', null], GTI: ['Atlas Air', '#f6f7f9', '#1b3e8f', '#d0d4da', null], FDX: ['FedEx', '#f6f7f9', '#4d148c', '#ff6600', '#4d148c'], UPS: ['UPS', '#5a3b23', '#5a3b23', '#5a3b23', '#5a3b23'],
  CTN: ['Croatia Airlines', '#f6f7f9', '#173f86', '#173f86', null], ROT: ['TAROM', '#f6f7f9', '#173f86', '#173f86', null], BTI: ['airBaltic', '#f6f7f9', '#b5d334', '#b5d334', null],
  JAF: ['TUI fly Belgium', '#f6f7f9', '#71c5e8', '#71c5e8', null], TUI: ['TUI', '#f6f7f9', '#71c5e8', '#71c5e8', null], CXI: ['Corendon', '#f6f7f9', '#d71920', '#d71920', null], CND: ['Corendon Dutch', '#f6f7f9', '#d71920', '#d71920', null],
  EXS: ['Jet2', '#f6f7f9', '#d71920', '#d71920', null], SXS: ['SunExpress', '#f6f7f9', '#f6a800', '#f6a800', null], EWG: ['Eurowings', '#f6f7f9', '#a3195b', '#a3195b', null], LGL: ['Luxair', '#f6f7f9', '#4fb1e3', '#4fb1e3', null],
  SYP: ['', '#f6f7f9', '#58606c', '#b8bec6', null], NJE: ['NetJets', '#f6f7f9', '#2a2a2a', '#d0d4da', null],
};
const LIV_DEF = { name: '', short: '', body: '#f2f4f6', tail: '#8a93a6', eng: '#b9bfc7', roof: null };
const LIV_OBJ = Object.fromEntries(Object.entries(LIV).map(([k, l]) => [k, { name: l[0], short: (l[0].split(' ')[0] || '').toUpperCase(), body: l[1], tail: l[2], eng: l[3], roof: l[4] }]));
const livOf = cs => (cs && cs.length >= 3 && LIV_OBJ[cs.slice(0, 3)]) || LIV_DEF;

function drawAircraft(c, o, x, y, z, hdg, k, liv, v = cam, alpha = 1, t = 0) {
  const sh = shapeFor(o.type), F = sh.F, r = F.r * k;
  const rot = hdg - Math.PI / 2, lw = 0.7 / (v.zoom * k);
  c.globalAlpha = alpha;
  // schaduw
  const so = (5 + Math.min(z, 400) * 0.18) * Math.max(1, k * 0.6);
  aff(c, 0, v); c.translate(x + so * 0.75, y + so * 0.55); c.rotate(rot); c.scale(k, k);
  c.fillStyle = `rgba(15,22,18,${z > 2 ? clamp(0.22 - z / 2200, 0.05, 0.22) : 0.26})`; c.fill(sh.all);
  const at = zz => { aff(c, zz, v); c.translate(x, y); c.rotate(rot); c.scale(k, k); };
  const R = sh.r || F.r, outline = 'rgba(55,64,78,.38)', px = v.zoom * k; // px per meter
  const slices = (h) => clamp(Math.round(h * px * 0.9), 1, 12);
  c.lineWidth = lw; c.lineJoin = 'round';
  // motoren: cilinders die onder de vleugel hangen
  const ec = liv.eng || '#c3c9d0';
  for (const [x0, y0, el, ed] of sh.engs || []) {
    const n = slices(ed), zb = z + (F.rear ? R * 0.9 : 0.15) * k;
    for (let i = 0; i <= n; i++) {
      at(zb + ed * k * i / n);
      if (i < n) { c.fillStyle = shade(ec, 0.6 + 0.3 * i / n); c.beginPath(); c.roundRect(x0 - el / 2, y0 - ed / 2, el, ed, ed * 0.48); c.fill(); }
      else { const g = c.createLinearGradient(0, y0 - ed / 2, 0, y0 + ed / 2); g.addColorStop(0, shade(ec, 0.82)); g.addColorStop(0.45, mix(ec, '#ffffff', 0.4)); g.addColorStop(1, shade(ec, 0.8)); c.fillStyle = g; c.beginPath(); c.roundRect(x0 - el / 2, y0 - ed / 2, el, ed, ed * 0.48); c.fill(); c.strokeStyle = outline; c.stroke(); c.fillStyle = '#262c35'; c.beginPath(); c.ellipse(x0 + el / 2 - ed * 0.1, y0, ed * 0.12, ed * 0.38, 0, 0, 7); c.fill(); }
    }
  }
  // vleugels + hoogteroer: lichtgrijs met flaps-band achteraan, onderkant als dunne rand
  const wz = z + R * (F.rear || F.prop || F.nose ? 1.5 : 0.75) * k;
  for (const [p, fwd, zz] of [[sh.wing, (sh.c0 || 4) * 0.2, wz], [sh.stab, (sh.c0 || 4) * 0.08, z + R * (F.rear ? 3.2 : 1.4) * k]]) {
    at(zz - 0.5 * k); c.fillStyle = '#9aa3ae'; c.fill(p);
    at(zz);
    c.fillStyle = '#b7bfc9'; c.fill(p);
    c.save(); c.clip(p); c.translate(fwd, 0); c.fillStyle = '#e4e8ec'; c.fill(p); c.translate(fwd * 0.3, 0); c.fillStyle = '#f0f2f5'; c.fill(p); c.restore();
    c.strokeStyle = outline; c.stroke(p);
  }
  // romp: gestapelde plakjes → ronde buis met zichtbare zijkant
  const body = liv.roof || liv.body, n = slices(2 * R);
  for (let i = 0; i < n; i++) { at(z + 2 * R * k * i / n); c.fillStyle = shade(body, 0.58 + 0.34 * i / n); c.fill(sh.fus); }
  at(z + 2 * R * k);
  const gb = c.createLinearGradient(0, -R, 0, R);
  gb.addColorStop(0, shade(body, 0.74)); gb.addColorStop(0.3, shade(body, 0.95)); gb.addColorStop(0.5, mix(body, '#ffffff', 0.45)); gb.addColorStop(0.7, shade(body, 0.95)); gb.addColorStop(1, shade(body, 0.72));
  c.fillStyle = gb; c.fill(sh.fus); c.strokeStyle = outline; c.stroke(sh.fus);
  if (sh.win && px > 2.2) { c.fillStyle = 'rgba(35,45,60,.5)'; c.fill(sh.win); }
  c.fillStyle = '#1b222c'; c.fill(sh.cock);
  if (liv.short && px > 2 && !F.heli) { // naam op de romp
    c.save(); c.fillStyle = liv.roof ? '#ffffff' : liv.tail; c.font = `bold ${R * 0.95}px Helvetica,Arial,sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(liv.short, sh.L * 0.12, 0); c.restore();
  }
  for (const [px, py, rr] of sh.props) { c.fillStyle = 'rgba(60,64,70,.35)'; c.beginPath(); c.ellipse(px, py, 0.25, rr, 0, 0, 7); c.fill(); }
  if (sh.rotor) { c.fillStyle = 'rgba(40,44,50,.16)'; c.beginPath(); c.arc(L0(sh), 0, sh.rotor, 0, 7); c.fill(); c.strokeStyle = 'rgba(40,44,50,.7)'; c.lineWidth = 0.35; for (let i = 0; i < 4; i++) { const a = t * 25 + i * Math.PI / 2; c.beginPath(); c.moveTo(L0(sh), 0); c.lineTo(L0(sh) + Math.cos(a) * sh.rotor, Math.sin(a) * sh.rotor); c.stroke(); } }
  // staartvin (verticaal)
  if (sh.finA != null) {
    const dx = Math.cos(rot), dy = Math.sin(rot), base = z + R * 1.95 * k, Hf = sh.finH * 1.2 * k, ch = sh.finB - sh.finA;
    const pt = (u, zz) => S(x + dx * u * k, y + dy * u * k, zz, v);
    // gepijlde staartvin: voorrand loopt schuin naar achteren
    const a = pt(sh.finB, base), b = pt(sh.finA + 0.3, base), cc = pt(sh.finA - ch * 0.05, base + Hf), d = pt(sh.finA + ch * 0.38, base + Hf);
    c.setTransform(v.dpr || DPR, 0, 0, v.dpr || DPR, 0, 0);
    c.beginPath(); c.moveTo(...a); c.lineTo(...b); c.lineTo(...cc); c.lineTo(...d); c.closePath();
    const side = Math.sin(rot - (v.rot || 0)); // welke kant van de vin we zien → licht of donker
    c.fillStyle = shade(liv.tail, 0.88 + 0.14 * side); c.fill(); c.lineWidth = 0.6; c.strokeStyle = 'rgba(30,35,45,.4)'; c.stroke();
  }
  c.globalAlpha = 1;
}
const L0 = sh => sh.L * 0.18;

// live data
// Waar de live data vandaan komt: lokaal van server.py, op de website van de Cloudflare Worker (zie worker/).
const API = window.TINY_API || '';
const planes = new Map();
let mode = 'init', liveFails = 0, liveSrc = null;
function ingest(list) {
  const now = performance.now();
  for (const a of list) {
    if (a.lat == null || a.lon == null) continue;
    const ground = a.alt_baro === 'ground' || (typeof a.alt_baro === 'number' && a.alt_baro < 30 && (a.gs || 0) < 80);
    const ft = ground ? 0 : (typeof a.alt_baro === 'number' ? a.alt_baro : (a.alt_geom || 0));
    if (ft > 18000) continue;
    const p = P(a.lat, a.lon), id = a.hex;
    let o = planes.get(id);
    const trk = (a.track ?? a.true_heading ?? a.mag_heading ?? (o ? o.trk / rad : 0)) * rad;
    if (!o) { o = { id, live: true, x: p.x, y: p.y, altm: Math.max(0, ft * 0.3048), hdg: trk, trail: [] }; planes.set(id, o); }
    Object.assign(o, {
      bx: p.x, by: p.y, bz: Math.max(0, ft * 0.3048), bt: now - (a.seen_pos || 0) * 1000, trk, gsms: (a.gs || 0) * 0.5144, vr: (a.baro_rate ?? a.geom_rate ?? 0) * 0.00508,
      call: (a.flight || '').replace(/@/g, '').trim() || a.r || a.hex.toUpperCase(), type: a.t || '', reg: a.r || '', desc: a.desc || '', year: a.year || '', owner: a.ownOp || '',
      ground, ft, gs: a.gs || 0, vs: a.baro_rate ?? a.geom_rate ?? 0, seen: now, seenAgo: a.seen || 0, hex: a.hex, squawk: a.squawk || '', lat: a.lat, lon: a.lon,
      parked: !!a.parked,
      // Dienstvoertuigen op het platform (follow-me, bevoorrading, ambulance) zenden ook ADS-B uit: categorie C1/C2.
      vehicle: /^C/.test(a.category || '') || ['GND', 'EMER', 'SERV', 'TWR'].includes(a.t), emer: a.category === 'C1' || a.t === 'EMER',
    });
    if (!o.vehicle && (o.parked || (ground && (a.gs || 0) < 3))) snapToStand(o);
  }
  for (const [id, o] of planes) if (o.live && now - o.seen > 30000) planes.delete(id);
}
// Een stilstaand toestel staat netjes op zijn opstelplaats: neus bij de stopmarkering, met de neus naar de pier.
function snapToStand(o) {
  let best = null, bd = 60;
  for (const s of STANDS) { const d = Math.hypot(s.x - o.bx, s.y - o.by); if (d < bd) { bd = d; best = s; } }
  if (!best) return;
  const half = shapeFor(o.type).L / 2;
  o.bx = best.x - best.fx * half; o.by = best.y - best.fy * half; o.gsms = 0;
  o.trk = Math.atan2(best.fx, -best.fy);
  if (o.stand !== best) { o.x = o.bx; o.y = o.by; o.hdg = o.trk; o.stand = best; }
  // Eén toestel per opstelplaats: van twee toestellen op dezelfde plek is de oudste herinnering al vertrokken.
  for (const [id, q] of planes) {
    if (q === o || q.stand !== best) continue;
    const age = (x) => (x.parked ? x.seenAgo : 0); // live gezien = 0 s oud
    planes.delete(age(q) >= age(o) ? id : o.id);
    if (!planes.has(o.id)) return;
  }
}
function updateLive(o, dt, now) {
  const t = Math.min(20, (now - o.bt) / 1000), mv = o.gsms > (o.ground ? 1.5 : 0);
  const px = o.bx + (mv ? Math.sin(o.trk) * o.gsms * t : 0), py = o.by - (mv ? Math.cos(o.trk) * o.gsms * t : 0), pz = o.ground ? 0 : Math.max(0, o.bz + o.vr * t);
  const k = 1 - Math.exp(-dt * 2.5);
  o.x = lerp(o.x, px, k); o.y = lerp(o.y, py, k); o.altm = lerp(o.altm, pz, k);
  if (mv || !o.ground) o.hdg += (((o.trk - o.hdg + Math.PI * 3) % (Math.PI * 2)) - Math.PI) * k;
}
async function poll() {
  try {
    const r = await fetch(API + 'api/planes', { cache: 'no-store' }); if (!r.ok) throw 0;
    const j = await r.json(); if (!j.src) throw 0;
    liveSrc = j.src; liveFails = 0;
    if (mode !== 'live') { for (const [id, o] of planes) if (!o.live) planes.delete(id); mode = 'live'; }
    ingest(j.ac || []);
  } catch (e) { if (++liveFails >= (mode === 'live' ? 20 : 4) && mode !== 'sim') { mode = 'sim'; for (const [id, o] of planes) if (o.live) planes.delete(id); seedSim(); } } // eenmaal live: een hapering overbruggen
  setTimeout(poll, mode === 'sim' ? 30000 : 3000);
}
// routes (adsbdb via server), langzaam op de achtergrond
const routes = new Map(), routeQ = [];
function wantRoute(cs) { if (!cs || routes.has(cs) || mode !== 'live' || !/^[A-Z]{3}\d/.test(cs)) return; routes.set(cs, undefined); routeQ.push(cs); }
async function routeWorker() {
  const cs = routeQ.shift();
  if (cs) { try { const j = await (await fetch(API + 'api/route?cs=' + encodeURIComponent(cs))).json(); routes.set(cs, j && j.flightroute ? j.flightroute : null); } catch (e) { routes.set(cs, null); } if (selected && selected.call === cs) fillCard(true); flightsDirty = true; }
  setTimeout(routeWorker, cs ? 450 : 1000);
}
const acInfo = new Map();
async function wantAircraft(hex) { if (!hex || acInfo.has(hex)) return; acInfo.set(hex, undefined); try { const j = await (await fetch(API + 'api/aircraft?hex=' + hex)).json(); acInfo.set(hex, j && j.aircraft ? j.aircraft : null); } catch (e) { acInfo.set(hex, null); } if (selected && selected.hex === hex) fillCard(true); }

// simulatie (zonder server)
let simT = 0, simNext = 0, simN = 0;
// Elke maatschappij met haar eigen toestellen, bestemmingen vanaf Schiphol en registratieprefix, zodat de simulatie klopt.
const SIM_CITY = { LHR: 'Londen', LGW: 'Londen', CDG: 'Parijs', BCN: 'Barcelona', JFK: 'New York', ATL: 'Atlanta', DTW: 'Detroit', DXB: 'Dubai', CPH: 'Kopenhagen', OSL: 'Oslo', FRA: 'Frankfurt', MUC: 'München', LIS: 'Lissabon', OPO: 'Porto', HKG: 'Hongkong', ZRH: 'Zürich', MAD: 'Madrid', AGP: 'Málaga', ALC: 'Alicante', BSL: 'Bazel', MIA: 'Miami', NBO: 'Nairobi', BLL: 'Billund', BRS: 'Bristol' };
const SIM_AL = [
  ['KLM', ['B738', 'B739', 'B77W', 'B789', 'B78X', 'A21N', 'A333'], ['LHR', 'CDG', 'BCN', 'JFK', 'ATL', 'HKG', 'LIS', 'MAD', 'NBO'], 'PH-'],
  ['KLC', ['E190', 'E195', 'E295', 'E75L'], ['LHR', 'CPH', 'OSL', 'ZRH', 'FRA', 'MUC', 'BLL', 'BRS'], 'PH-'],
  ['TRA', ['B738', 'A21N'], ['BCN', 'AGP', 'ALC', 'LIS', 'OPO', 'MAD'], 'PH-'],
  ['EZY', ['A320', 'A21N'], ['LGW', 'BSL', 'BRS', 'LIS', 'AGP'], 'G-E'],
  ['DLH', ['A20N', 'A321'], ['FRA', 'MUC'], 'D-AI'],
  ['BAW', ['A320', 'A321'], ['LHR'], 'G-EU'],
  ['DAL', ['A339', 'B764'], ['ATL', 'JFK', 'DTW'], 'N8'],
  ['UAE', ['B77W', 'A388'], ['DXB'], 'A6-E'],
  ['SAS', ['A20N'], ['CPH', 'OSL'], 'SE-R'],
  ['CPA', ['A359'], ['HKG'], 'B-L'],
  ['MPH', ['B744'], ['MIA', 'NBO'], 'PH-'],
  ['TAP', ['A20N'], ['LIS', 'OPO'], 'CS-T'],
  ['SWR', ['BCS3'], ['ZRH'], 'HB-J'],
];
const rndCh = (n) => Array.from({ length: n }, () => String.fromCharCode(65 + Math.random() * 26 | 0)).join('');
function simPlane(kind, code, progress = 0) {
  const e = ENDS[code]; if (!e) return;
  const [al, types, dests, regp] = SIM_AL[Math.random() * SIM_AL.length | 0], code3 = dests[Math.random() * dests.length | 0], city = [code3, SIM_CITY[code3]];
  const o = { id: 'sim' + (simN++), live: false, kind, e, s: kind === 'arr' ? -16000 + progress * 16000 : progress * 9000, v: kind === 'arr' ? 72 : progress > 0 ? 80 : 0, call: al + (100 + Math.random() * 1800 | 0), type: types[Math.random() * types.length | 0], reg: regp + (regp === 'N8' ? String(10 + Math.random() * 89 | 0) + 'DN' : rndCh(5 - regp.replace('-', '').length)), altm: 0, trail: [], alpha: 1, hdg: Math.atan2(e.fx, -e.fy), simRoute: kind === 'arr' ? [city, ['AMS', 'Amsterdam']] : [['AMS', 'Amsterdam'], city] };
  planes.set(o.id, o);
}
// Zuidelijke baanconfiguratie, zoals Schiphol die vaak gebruikt: landen op de Polderbaan (18R) en Zwanenburgbaan (18C),
// opstijgen vanaf de Kaagbaan (24) en Aalsmeerbaan (18L). Geen baan wordt dus in twee richtingen tegelijk gebruikt.
const SIM_ARR = ['18R', '18C'], SIM_DEP = ['24', '18L'];
// Een baan is bezet zolang er een toestel op landt of vanaf vertrekt; dan wacht het volgende.
const runwayBusy = (code) => [...planes.values()].some((o) => !o.live && o.e && o.e.rw === ENDS[code]?.rw && (o.kind === 'arr' ? o.s > -5000 && o.s < o.e.len : o.s < 2500));
function seedSim() { simPlane('arr', '18R', 0.25); simPlane('arr', '18C', 0.6); simPlane('arr', '18R', 0.85); simPlane('dep', '24', 0.3); simPlane('dep', '18L', 0.05); }
function updateSim(o, dt) {
  const e = o.e;
  if (o.kind === 'arr') { if (o.s < 0) { o.v = 72; o.altm = -o.s * Math.tan(3 * rad); o.vs = -700; o.ground = false; } else { o.v = Math.max(12, o.v - 2.6 * dt); o.altm = 0; o.vs = 0; o.ground = true; if (o.s > Math.min(2300, e.len - 200)) o.alpha -= dt * 0.5; } }
  else { o.v = Math.min(95, o.v + (o.s < 1900 ? 2.4 : 1.2) * dt); if (o.s > 1700) { o.altm += 11 * dt; o.ground = false; o.vs = 2100; } else { o.ground = true; o.vs = 0; } if (o.s > 15000) o.alpha -= dt * 0.5; }
  o.s += o.v * dt; o.x = e.T.x + e.fx * o.s; o.y = e.T.y + e.fy * o.s; o.gs = o.v / 0.5144; o.ft = o.altm / 0.3048;
  if (o.alpha <= 0) planes.delete(o.id);
}

// baangebruik afleiden uit het verkeer
const rwyUse = {}; // code → {arr:t, dep:t}
function detectRunways(now) {
  for (const o of planes.values()) {
    o.rwy = null; if (!o.live && mode === 'live') continue;
    for (const code in ENDS) {
      const e = ENDS[code], vx = o.x - e.T.x, vy = o.y - e.T.y, al = vx * e.fx + vy * e.fy, cr = Math.abs(vx * e.fy - vy * e.fx);
      const hd = Math.abs((((o.hdg / rad) - e.hdg + 540) % 360) - 180);
      if (hd > 22) continue;
      if (!o.ground && o.vs < -150 && o.ft < 3500 && al < 0 && al > -16000 && cr < 300 - al * 0.03) { o.rwy = code; o.rwyKind = 'arr'; (rwyUse[code] = rwyUse[code] || {}).arr = now; }
      else if (!o.ground && o.vs > 150 && o.ft < 4000 && al > 300 && al < e.len + 9000 && cr < 300 + Math.max(0, al - e.len) * 0.08) { o.rwy = code; o.rwyKind = 'dep'; (rwyUse[code] = rwyUse[code] || {}).dep = now; }
      else if (o.ground && o.gs > 45 && al > -50 && al < e.len + 50 && cr < 40) { o.rwy = code; o.rwyKind = o.prevKind || (o.gs > 0 && o.vs >= 0 ? 'dep' : 'arr'); }
      if (o.rwy) { o.prevKind = o.rwyKind; break; }
    }
  }
}
const inUse = (code, kind, now) => rwyUse[code] && rwyUse[code][kind] && now - rwyUse[code][kind] < 240000;

// ───────────────────────── wolken & weer ─────────────────────────
let WX = null, lightMode = 'auto', cloudMode = 'auto', night = 0, rain = [];
const PUFF = { day: [], night: [] };
function makePuff(seed, top, bot) {
  const s = 256, c = document.createElement('canvas'); c.width = c.height = s; const g = c.getContext('2d'), r = rng(seed);
  const base = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2); base.addColorStop(0, `rgba(${bot},0.5)`); base.addColorStop(0.55, `rgba(${bot},0.28)`); base.addColorStop(1, `rgba(${bot},0)`);
  g.fillStyle = base; g.fillRect(0, 0, s, s);
  for (let i = 0; i < 70; i++) {
    const a = r() * 7, d = Math.pow(r(), 0.7) * s * 0.3, x = s / 2 + Math.cos(a) * d, y = s / 2 + Math.sin(a) * d * 0.75, rr = s * (0.05 + r() * 0.11);
    const gr = g.createRadialGradient(x - rr * 0.3, y - rr * 0.35, 0, x, y, rr); gr.addColorStop(0, `rgba(${top},0.22)`); gr.addColorStop(0.7, `rgba(${bot},0.08)`); gr.addColorStop(1, `rgba(${bot},0)`);
    g.fillStyle = gr; g.beginPath(); g.arc(x, y, rr, 0, 7); g.fill();
  }
  return c;
}
for (let i = 0; i < 4; i++) { PUFF.day.push(makePuff(10 + i, '250,251,253', '196,202,212')); PUFF.night.push(makePuff(10 + i, '86,94,112', '44,50,64')); }
const CLOUD_DAY = '#cfd4dc', CLOUD_NIGHT = '#2d323e';
const cloudColor = () => mix(CLOUD_DAY, CLOUD_NIGHT, night);
let ring = [], inner = [];
const HC = P(52.3235, 4.7520); // midden van het vliegveld (incl. Polderbaan)
// het gat volgt het vliegveld zelf: cirkels langs alle banen + terminalgebied
const HOLE = (() => {
  const pts = [];
  for (const r of RUNWAYS) { const n = Math.max(2, Math.ceil(r.len / 700)); for (let i = 0; i <= n; i++) pts.push({ x: lerp(r.A.x, r.B.x, i / n), y: lerp(r.A.y, r.B.y, i / n), w: 1 }); }
  for (const [la, lo, w] of [[52.3095, 4.7640, 1.5], [52.3060, 4.7560, 1.2], [52.3130, 4.7700, 1.2], [52.3020, 4.7720, 1.1], [52.3110, 4.7880, 1.1], [52.3000, 4.7450, 1], [52.3280, 4.7300, 0.9]]) pts.push({ ...P(la, lo), w });
  return pts;
})();
function holeR() { if (cloudMode === 'ring') return 1700; const cc = WX ? WX.cloud_cover : 40; return lerp(2000, 1600, clamp(cc / 100, 0, 1)); }
function holeDist(x, y) { let d = 1e9; for (const p of HOLE) d = Math.min(d, Math.hypot(x - p.x, y - p.y) - holeR() * p.w); return d; }
function buildClouds() {
  const r = rng(77); ring = []; inner = [];
  for (let i = 0, tries = 0; i < 520 && tries < 20000; tries++) {
    const x = HC.x + (r() - 0.5) * 22000, y = HC.y + (r() - 0.5) * 22000, d = holeDist(x, y);
    if (d < 0 || d > 4500 || r() > Math.pow(1 - d / 4600, 2)) continue;
    ring.push({ x, y, s: 500 + r() * 800, v: r() * 4 | 0, z: 350 + r() * 300 }); i++;
  }
  const n = WX ? Math.round(clamp((WX.cloud_cover - 60) / 40, 0, 1) * 5) : 0;
  for (let i = 0; i < n; i++) { const p = HOLE[r() * HOLE.length | 0]; inner.push({ x: p.x + (r() - 0.5) * 800, y: p.y + (r() - 0.5) * 800, s: 400 + r() * 400, v: r() * 4 | 0, z: 700 + r() * 200, inner: 1 }); }
  cacheState.cloudsValid = false; dirty = true;
}
// Eén herbruikbare radiale gradiënt-stempel voor het wolkgat (i.p.v. 35 createRadialGradient-calls per frame)
const holeStamp = (() => {
  const s = 128, c = document.createElement('canvas'); c.width = c.height = s;
  const g = c.getContext('2d'), h = s / 2;
  const gr = g.createRadialGradient(h, h, h * 0.6, h, h, h);
  gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, s, s);
  return c;
})();
async function loadWx() {
  try {
    const r = await fetch('https://api.open-meteo.com/v1/forecast?latitude=52.31&longitude=4.76&current=temperature_2m,wind_speed_10m,wind_direction_10m,cloud_cover,precipitation,weather_code,visibility&wind_speed_unit=kn&timezone=Europe%2FAmsterdam');
    WX = (await r.json()).current;
    $('wx').textContent = `${Math.round(WX.temperature_2m)}° · ${wxDesc(WX.weather_code)} · ${String(Math.round(WX.wind_direction_10m)).padStart(3, '0')}°/${Math.round(WX.wind_speed_10m)} kt`;
  } catch (e) { $('wx').textContent = 'niet beschikbaar'; }
  buildClouds(); dirty = true;
  setTimeout(loadWx, 10 * 60 * 1000);
}
function wxDesc(c) { if (c == null) return ''; if (c === 0) return 'helder'; if (c <= 2) return 'licht bewolkt'; if (c === 3) return 'bewolkt'; if (c <= 48) return 'mist'; if (c <= 57) return 'motregen'; if (c <= 67) return 'regen'; if (c <= 77) return 'sneeuw'; if (c <= 82) return 'buien'; return 'onweer'; }
function renderCloudCache(cDpr) {
  if (cloudMode === 'off') { cacheState.cloudsHavePixels = false; return; }
  const R0 = holeR(), rx = cam.zoom;
  // Controleer of het hele zichtbare vak volledig in één heldere cirkel van HOLE ligt (convexiteit!)
  const dz500 = 500 * cam.zt * rx;
  const c0 = unS(0, dz500), c1 = unS(W, dz500), c2 = unS(0, H + dz500), c3 = unS(W, H + dz500);
  let fogAllClear = false;
  for (let i = 0; i < HOLE.length; i++) {
    const p = HOLE[i], rClear = R0 * p.w * 0.88, r2 = rClear * rClear;
    if ((c0.x - p.x) ** 2 + (c0.y - p.y) ** 2 < r2 && (c1.x - p.x) ** 2 + (c1.y - p.y) ** 2 < r2 &&
        (c2.x - p.x) ** 2 + (c2.y - p.y) ** 2 < r2 && (c3.x - p.x) ** 2 + (c3.y - p.y) ** 2 < r2) {
      fogAllClear = true; break;
    }
  }
  // Verzamel alleen zichtbare ring-wolken (culling vóór sorteren!)
  const visRing = [];
  const cc0 = cam.c, cs0 = cam.s, ct0 = cam.tilt, czt = cam.zt, ox = W / 2 - cam.x * rx, oy = H / 2 - cam.y * rx, hf = 0.45 + ct0 * 0.35;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], w = p.s * rx * 2, h = w * hf;
    const sx = ox + (p.x * cc0 - p.y * cs0) * rx, sy = oy + ((p.x * cs0 + p.y * cc0) * ct0 - p.z * czt) * rx;
    if (sx + w * 0.5 < 0 || sx - w * 0.5 > W || sy + h * 0.5 < 0 || sy - h * 0.5 > H) continue;
    visRing.push({ d: p.x * cs0 + p.y * cc0, sx, sy, w, h, v: p.v });
  }
  if (fogAllClear && !visRing.length) { cacheState.cloudsHavePixels = false; return; }
  cacheState.cloudsHavePixels = true;
  // Wolken zijn zacht/pluizig: halve resolutie t.o.v. static cache bespaart 75% GPU-fillrate zonder kwaliteitsverlies
  const scale = Math.max(0.5, cDpr * 0.5);
  cacheState.cloudScale = scale;
  const cw = cloudCache.width, ch = cloudCache.height;
  if (!cw || !ch) { cacheState.cloudsHavePixels = false; return; }
  cc.setTransform(1, 0, 0, 1, 0, 0); cc.globalCompositeOperation = 'source-over'; cc.clearRect(0, 0, cw, ch);
  if (!fogAllClear) {
    const dRgb = hex2rgb(CLOUD_DAY), nRgb = hex2rgb(CLOUD_NIGHT);
    cc.fillStyle = `rgb(${lerp(dRgb[0], nRgb[0], night) | 0},${lerp(dRgb[1], nRgb[1], night) | 0},${lerp(dRgb[2], nRgb[2], night) | 0})`;
    cc.fillRect(0, 0, cw, ch);
    cc.globalCompositeOperation = 'destination-out'; cc.setTransform(scale, 0, 0, scale, 0, 0);
    for (let i = 0; i < HOLE.length; i++) {
      const p = HOLE[i], r1 = R0 * p.w * rx * 1.5, ry1 = r1 * ct0;
      const sx = ox + (p.x * cc0 - p.y * cs0) * rx, sy = oy + ((p.x * cs0 + p.y * cc0) * ct0 - 500 * czt) * rx;
      if (sx + r1 < 0 || sx - r1 > W || sy + ry1 < 0 || sy - ry1 > H) continue;
      cc.drawImage(holeStamp, sx - r1, sy - ry1, r1 * 2, ry1 * 2);
    }
    cc.globalCompositeOperation = 'source-over';
  }
  if (visRing.length) {
    const sets = night > 0.5 ? PUFF.night : PUFF.day;
    visRing.sort((a, b) => a.d - b.d);
    cc.setTransform(scale, 0, 0, scale, 0, 0); cc.globalAlpha = 0.95;
    for (let i = 0; i < visRing.length; i++) { const q = visRing[i]; cc.drawImage(sets[q.v], q.sx - q.w * 0.5, q.sy - q.h * 0.5, q.w, q.h); }
    cc.globalAlpha = 1;
  }
}
function drawCachedLayer(c, src, srcScale, smooth) {
  const scale = cam.zoom / cacheState.zoom;
  const dRot = cam.rot - cacheState.rot, dTilt = cam.tilt - cacheState.tilt;
  if (Math.abs(dRot) < 1e-5 && Math.abs(dTilt) < 1e-5 && Math.abs(scale - 1) < 1e-4) {
    const dx = W * 0.5 + (cacheState.x - cam.x) * cam.zoom - cacheState.W * 0.5;
    const dy = H * 0.5 + (cacheState.y - cam.y) * cam.zoom - cacheState.H * 0.5;
    if (dx <= 0.5 && dy <= 0.5 && dx + cacheState.W >= W - 0.5 && dy + cacheState.H >= H - 0.5) {
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.imageSmoothingEnabled = smooth;
      c.imageSmoothingQuality = 'low';
      c.drawImage(src, -dx * srcScale, -dy * srcScale, W * srcScale, H * srcScale, 0, 0, cv.width, cv.height);
      return;
    }
  }
  const [px, py] = S(cacheState.wx, cacheState.wy, 0, cam);
  c.save();
  c.setTransform(DPR, 0, 0, DPR, 0, 0);
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = 'low';
  c.translate(px, py);
  if (Math.abs(dRot) > 1e-5 || Math.abs(dTilt) > 1e-5) {
    c.scale(1, cam.tilt);
    c.rotate(dRot);
    c.scale(scale, scale / cacheState.tilt);
  } else {
    c.scale(scale, scale);
  }
  c.drawImage(src, -cacheState.W * 0.5, -cacheState.H * 0.5, cacheState.W, cacheState.H);
  c.restore();
}
function drawClouds(c, dt) {
  if (cloudMode === 'off') return;
  if (cacheState.cloudsHavePixels && cloudCache.width && cloudCache.height) {
    drawCachedLayer(c, cloudCache, cacheState.cloudScale, true);
  }
  if (!inner.length) return;
  const sets = night > 0.5 ? PUFF.night : PUFF.day, rx = cam.zoom, hf = 0.45 + cam.tilt * 0.35;
  c.setTransform(DPR, 0, 0, DPR, 0, 0); c.globalAlpha = 0.4;
  for (let i = 0; i < inner.length; i++) {
    const p = inner[i]; p.x += dt * 4;
    const [sx, sy] = S(p.x, p.y, p.z), w = p.s * rx * 2, h = w * hf;
    if (sx + w * 0.5 < 0 || sx - w * 0.5 > W || sy + h * 0.5 < 0 || sy - h * 0.5 > H) continue;
    c.drawImage(sets[p.v], sx - w * 0.5, sy - h * 0.5, w, h);
  }
  c.globalAlpha = 1;
}
function sunAlt(ms, lat, lon) {
  const d = ms / 86400000 - 10957.5, g = (357.529 + 0.98560028 * d) * rad, q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * rad, e = (23.439 - 0.00000036 * d) * rad;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = ((18.697374558 + 24.06570982441908 * d) % 24 + 24) % 24, ha = (gmst * 15 + lon) * rad - ra;
  return Math.asin(Math.sin(lat * rad) * Math.sin(dec) + Math.cos(lat * rad) * Math.cos(dec) * Math.cos(ha)) / rad;
}

// ───────────────────────── frame ─────────────────────────
let selected = null, follow = false, hover = null, tvMode = false, tvNext = 0, showLabels = true, showTrails = true;
let tLast = performance.now(), tNow = 0, lastChange = 0, lastDrawT = 0, flightsDirty = true, lastDetect = 0, lastSunT = -1e9, cachedSunAlt = 0;
let prevCamX = 0, prevCamY = 0, prevCamZoom = 0, prevCamRot = 0, prevCamTilt = 0;
const screenPlanes = [], planeList = [];
function rebuildStatic(hq, leadX = 0, leadY = 0) {
  if (!W || !H) return;
  const pad = hq ? CACHE_PAD : LO_PAD;
  const cDpr = hq ? DPR : LO_DPR;
  cache = hq ? hiCache : loCache; sc = hq ? hiSc : loSc;
  cloudCache = hq ? hiCloud : loCloud; cc = hq ? hiCc : loCc;
  const cW = W + pad * 2, cH = H + pad * 2;
  const cx = cam.x + leadX, cy = cam.y + leadY;
  const ry0 = cy / cam.tilt;
  cacheState.wx = cx * cam.c + ry0 * cam.s;
  cacheState.wy = -cx * cam.s + ry0 * cam.c;
  const sW = W, sH = H, sD = DPR, sx0 = cam.x, sy0 = cam.y;
  W = cW; H = cH; DPR = cDpr; cam.x = cx; cam.y = cy;
  try {
    renderStatic(hq);
    renderCloudCache(cDpr);
  } finally {
    W = sW; H = sH; DPR = sD; cam.x = sx0; cam.y = sy0;
  }
  cacheState.x = cx; cacheState.y = cy; cacheState.zoom = cam.zoom;
  cacheState.rot = cam.rot; cacheState.tilt = cam.tilt;
  cacheState.W = cW; cacheState.H = cH; cacheState.dpr = cDpr;
  cacheState.nightQ = (night * 60) | 0; cacheState.hq = hq;
  cacheState.valid = true; cacheState.cloudsValid = true; cacheState.id++;
}
let rafId = 0, idleTimer = 0;
function wakeNow() {
  lastChange = performance.now();
  lastDrawT = 0;
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = 0; }
  if (!rafId) rafId = requestAnimationFrame(frame);
}
function frame(now) {
  rafId = 0;
  const dt = Math.min(0.1, (now - tLast) / 1000); tLast = now; tNow = now / 1000;
  if (mode === 'sim') { simT += dt; if (simT > simNext) { const k = Math.random(); const kind = k < 0.5 ? 'arr' : 'dep', code = (kind === 'arr' ? SIM_ARR : SIM_DEP)[Math.random() < 0.6 ? 0 : 1]; if (!ENDS[code] || runwayBusy(code)) simNext = simT + 4; else { simPlane(kind, code); simNext = simT + 22 + Math.random() * 30; } } }
  for (const o of planes.values()) {
    if (o.live) updateLive(o, dt, now); else updateSim(o, dt);
    if (!o.ground && o.altm > 5) { const t = o.trail, l = t[t.length - 1]; if (!l || (l.x - o.x) ** 2 + (l.y - o.y) ** 2 > 22500) { t.push({ x: o.x, y: o.y, z: o.altm }); if (t.length > 80) t.shift(); } }
    if (o.live) wantRoute(o.call);
  }
  if (now - lastDetect > 1000) { detectRunways(now); lastDetect = now; }
  if (now - lastSunT > 2000) { cachedSunAlt = sunAlt(Date.now(), 52.31, 4.76); lastSunT = now; }
  const tgt = lightMode === 'day' ? 0 : lightMode === 'night' ? 1 : clamp((4 - cachedSunAlt) / 10, 0, 1);
  const nn = lerp(night, tgt, 1 - Math.exp(-dt * 3));
  const nightChanging = Math.abs(nn - night) > 0.0005;
  if (nightChanging) night = nn;

  if (snd.n) { if (selected && planes.has(selected.id)) sndUpdate(selected); else sndStop(); }
  if (tvMode) tvTick(now);
  if (camT.rot != null) { cam.rot = lerp(cam.rot, camT.rot, 1 - Math.exp(-dt * 5)); if (Math.abs(cam.rot - camT.rot) < 0.0005) { cam.rot = camT.rot; camT.rot = null; } }
  if (tvMode) cam.rot += dt * 0.015;
  if (camT.zoom != null) { cam.zoom = Math.exp(lerp(Math.log(cam.zoom), Math.log(camT.zoom), 1 - Math.exp(-dt * 2.5))); if (Math.abs(cam.zoom / camT.zoom - 1) < 0.002) { cam.zoom = camT.zoom; camT.zoom = null; } }
  camTrig();
  if (follow && selected && planes.has(selected.id)) { const [rx, ry] = view(selected.x, selected.y, selected.altm * ZS); const k = 1 - Math.exp(-dt * 3); cam.x = lerp(cam.x, rx, k); cam.y = lerp(cam.y, ry, k); }
  else if (camT.x != null) { const k = 1 - Math.exp(-dt * 3); cam.x = lerp(cam.x, camT.x, k); cam.y = lerp(cam.y, camT.y, k); if (Math.hypot(cam.x - camT.x, cam.y - camT.y) < 0.5) camT.x = camT.y = null; }

  const camMoved = Math.abs(cam.x - prevCamX) > 0.05 || Math.abs(cam.y - prevCamY) > 0.05 || Math.abs(cam.zoom - prevCamZoom) > 1e-6 || Math.abs(cam.rot - prevCamRot) > 1e-5 || Math.abs(cam.tilt - prevCamTilt) > 1e-5;
  const vx = cam.x - prevCamX, vy = cam.y - prevCamY;
  prevCamX = cam.x; prevCamY = cam.y; prevCamZoom = cam.zoom; prevCamRot = cam.rot; prevCamTilt = cam.tilt;
  if (camMoved) lastChange = now;

  const nightQ = (night * 60) | 0;
  let needRebuild = !cacheState.valid || dirty || !cacheState.cloudsValid || nightQ !== cacheState.nightQ;
  let panOnly = false;
  if (!needRebuild) {
    const rotDiff = Math.abs(cam.rot - cacheState.rot), tiltDiff = Math.abs(cam.tilt - cacheState.tilt);
    const scale = cam.zoom / cacheState.zoom;
    const [px, py] = S(cacheState.wx, cacheState.wy, 0, cam);
    const rotMargin = Math.abs(rotDiff) * Math.max(W, H) * 0.6;
    const dw = cacheState.W * scale - rotMargin * 2, dh = cacheState.H * scale - rotMargin * 2;
    const covered = px - dw * 0.5 <= 0.5 && py - dh * 0.5 <= 0.5 && px + dw * 0.5 >= W - 0.5 && py + dh * 0.5 >= H - 0.5;
    panOnly = rotDiff < 0.0003 && tiltDiff < 0.0003 && Math.abs(scale - 1) < 0.001;
    if (rotDiff > 0.022 || tiltDiff > 0.015 || !covered || scale > 1.38 || scale < 0.72) needRebuild = true;
  }
  let didRebuild = false;
  if (needRebuild) {
    dirty = false; didRebuild = true;
    const maxLead = LO_PAD * 0.55 / cam.zoom;
    const leadX = panOnly ? clamp(vx * 8, -maxLead, maxLead) : 0;
    const leadY = panOnly ? clamp(vy * 8, -maxLead, maxLead) : 0;
    rebuildStatic(false, leadX, leadY);
  } else {
    const staleTransform = Math.abs(cam.zoom / cacheState.zoom - 1) > 0.001 || Math.abs(cam.rot - cacheState.rot) > 0.0003 || Math.abs(cam.tilt - cacheState.tilt) > 0.0003;
    if ((!cacheState.hq || staleTransform) && now - lastChange > 150) { rebuildStatic(true, 0, 0); didRebuild = true; }
  }

  const drawDt = lastDrawT ? Math.min(0.1, (now - lastDrawT) / 1000) : dt;
  lastDrawT = now;
  if (cache.width && cache.height && cacheState.valid) {
    drawCachedLayer(ctx, cache, cacheState.dpr, cacheState.dpr !== DPR);
  }
  drawDynamic(drawDt);
  if (!drawUI.t || now - drawUI.t > 500) { drawUI.t = now; drawUI(); }

  // Adaptieve idle-pacing: volle 60fps bij interactie/beweging/regen; laat compositor echt slapen in rust
  const rainActive = WX && (WX.precipitation > 0 || (WX.weather_code >= 51 && WX.weather_code <= 82));
  const interactive = ptrs.size > 0 || camMoved || didRebuild || !cacheState.hq || camT.x != null || camT.zoom != null || camT.rot != null || follow || tvMode || rainActive || nightChanging || (now - lastChange < 350);
  if (interactive) {
    rafId = requestAnimationFrame(frame);
  } else {
    const waitMs = cam.zoom >= 0.4 ? 32 : 48;
    idleTimer = setTimeout(() => { idleTimer = 0; if (!rafId) rafId = requestAnimationFrame(frame); }, waitMs);
  }
}
// ── 3D-vliegtuigen: sprites uit planes/ (gerenderd door tinyams/render/planes.mjs, camera op 40°) ──
const SPR = {};
const SPR_ATLAS = document.createElement('canvas'); SPR_ATLAS.width = 2048; SPR_ATLAS.height = 2048;
const sprAtlasCtx = SPR_ATLAS.getContext('2d');
let sprAx = 0, sprAy = 0, sprRowH = 0;
const sprBuild = document.createElement('canvas'), sprBuildCtx = sprBuild.getContext('2d');
const sprScratch = document.createElement('canvas'), sprScratchCtx = sprScratch.getContext('2d');
(async () => {
  try {
    const idx = await (await fetch('planes/index.json')).json();
    const ld = (s) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = s; });
    await Promise.all(Object.entries(idx).map(async ([f, info]) => {
      const [base, mask, shadow] = await Promise.all([ld(`planes/${f}.webp`), ld(`planes/${f}-mask.png`), ld(`planes/${f}-shadow.webp`)]);
      SPR[f] = { ...info, base, mask, shadow, cache: new Map(), masksReady: false, mScale: info.frameW >= 250 ? 0.5 : 1 };
    }));
  } catch (e) { console.warn('vliegtuig-sprites niet geladen', e); }
})();
const rgbOf = (h) => hex2rgb(h);
const light = (h) => { const [r, g, b] = rgbOf(h); return r * 0.3 + g * 0.59 + b * 0.11 > 215; };
// Eenmalig per toestelfamilie: splits het RGB-masker in 3 alpha-maskers (staart/motor/romp) zodat
// elke beschildering daarna 100% op de GPU in één enkele gedeelde atlas gebeurt (geen getImageData-stalls!).
function ensureMasks(s) {
  if (s.masksReady) return;
  s.masksReady = true;
  const sc0 = s.mScale, mw = Math.round(s.mask.width * sc0), mh = Math.round(s.mask.height * sc0);
  const tmp = document.createElement('canvas'); tmp.width = mw; tmp.height = mh;
  const tg = tmp.getContext('2d', { willReadFrequently: true });
  tg.drawImage(s.mask, 0, 0, mw, mh);
  const mk = tg.getImageData(0, 0, mw, mh).data;
  const mkCanvas = () => { const c = document.createElement('canvas'); c.width = mw; c.height = mh; return c; };
  const cT = mkCanvas(), cE = mkCanvas(), cB = mkCanvas();
  const gT = cT.getContext('2d'), gE = cE.getContext('2d'), gB = cB.getContext('2d');
  const iT = gT.createImageData(mw, mh), iE = gE.createImageData(mw, mh), iB = gB.createImageData(mw, mh);
  const dT = iT.data, dE = iE.data, dB = iB.data;
  for (let k = 0; k < mk.length; k += 4) {
    if (!mk[k + 3]) continue;
    if (mk[k] > 128) { dT[k] = dT[k + 1] = dT[k + 2] = dT[k + 3] = 255; }
    else if (mk[k + 2] > 128) { dE[k] = dE[k + 1] = dE[k + 2] = dE[k + 3] = 255; }
    else if (mk[k + 1] > 128) { dB[k] = dB[k + 1] = dB[k + 2] = dB[k + 3] = 255; }
  }
  gT.putImageData(iT, 0, 0); gE.putImageData(iE, 0, 0); gB.putImageData(iB, 0, 0);
  s.mT = cT; s.mE = cE; s.mB = cB;
  if (sc0 < 1) {
    const sh = document.createElement('canvas'); sh.width = mw; sh.height = mh;
    sh.getContext('2d').drawImage(s.shadow, 0, 0, mw, mh);
    s.shadowSm = sh;
  }
}
function tintHex(h) {
  const [r, g, b] = rgbOf(h), g0 = (r + g + b) / 3, f = 0.94 * 255 / 228;
  return `rgb(${clamp((r * 0.82 + g0 * 0.18) * f | 0, 0, 255)},${clamp((g * 0.82 + g0 * 0.18) * f | 0, 0, 255)},${clamp((b * 0.82 + g0 * 0.18) * f | 0, 0, 255)})`;
}
function paintRole(g, sheet, mx, my, mw, mh, cw, ch, colHex) {
  if (sprScratch.width < cw || sprScratch.height < ch) { sprScratch.width = Math.max(sprScratch.width, cw); sprScratch.height = Math.max(sprScratch.height, ch); }
  const mg = sprScratchCtx;
  mg.globalCompositeOperation = 'copy';
  mg.drawImage(sheet, mx, my, mw, mh, 0, 0, cw, ch);
  mg.globalCompositeOperation = 'source-in';
  mg.fillStyle = tintHex(colHex);
  mg.fillRect(0, 0, cw, ch);
  g.globalCompositeOperation = 'multiply';
  g.drawImage(sprScratch, 0, 0, cw, ch, 0, 0, cw, ch);
  g.globalCompositeOperation = 'source-over';
}
// Alle beschilderde vliegtuigsprites in één gedeelde GPU-atlas (voorkomt tientallen losse Skia-canvassen per frame).
function spriteFrame(fam, i, liv, hiRes = false) {
  const s = SPR[fam], body = liv.roof || (light(liv.body) ? null : liv.body), key = (hiRes ? 'H' : 'L') + i + liv.tail + liv.eng + body;
  let rect = s.cache.get(key); if (rect) return rect;
  ensureMasks(s);
  const w = s.frameW, h = s.frameH, sx = (i % s.cols) * w, sy = Math.floor(i / s.cols) * h;
  const sc0 = s.mScale, mw = Math.round(w * sc0), mh = Math.round(h * sc0), mx = Math.round(sx * sc0), my = Math.round(sy * sc0);
  const cw = hiRes ? w : mw, ch = hiRes ? h : mh;
  if (sprBuild.width < cw || sprBuild.height < ch) { sprBuild.width = Math.max(sprBuild.width, cw); sprBuild.height = Math.max(sprBuild.height, ch); }
  const g = sprBuildCtx;
  g.globalCompositeOperation = 'copy';
  g.drawImage(s.base, sx, sy, w, h, 0, 0, cw, ch);
  paintRole(g, s.mT, mx, my, mw, mh, cw, ch, liv.tail);
  paintRole(g, s.mE, mx, my, mw, mh, cw, ch, liv.eng || '#c3c9d0');
  if (body) paintRole(g, s.mB, mx, my, mw, mh, cw, ch, body);
  if (sprAx + cw + 1 > SPR_ATLAS.width) { sprAx = 0; sprAy += sprRowH + 1; sprRowH = 0; }
  if (sprAy + ch + 1 > SPR_ATLAS.height) {
    sprAtlasCtx.clearRect(0, 0, SPR_ATLAS.width, SPR_ATLAS.height);
    for (const k in SPR) SPR[k].cache.clear();
    sprAx = 0; sprAy = 0; sprRowH = 0;
  }
  const ax = sprAx, ay = sprAy;
  sprAtlasCtx.clearRect(ax, ay, cw, ch);
  sprAtlasCtx.drawImage(sprBuild, 0, 0, cw, ch, ax, ay, cw, ch);
  sprAx += cw + 1; if (ch > sprRowH) sprRowH = ch;
  rect = { x: ax, y: ay, w: cw, h: ch };
  s.cache.set(key, rect);
  return rect;
}
// Welke van de 32 richtingen: koers ten opzichte van de kijkrichting van de camera (die kijkt naar azimut -rot).
const frameIndex = (s, hdg, rot) => ((Math.round(((hdg + rot) / rad + 45) / (360 / s.headings)) % s.headings) + s.headings) % s.headings;
function drawSpritePlane(c, o, x, y, z, hdg, k, liv, v = cam, alpha = 1, hiRes = false) {
  const sh = shapeFor(o.type), s = SPR[sh.fam]; if (!s) return false;
  const m = v.zoom * (sh.L / s.L) * k / s.pxPerM; // schermpixels per spritepixel
  const i = frameIndex(s, hdg, v.rot), w = s.frameW * m, h = s.frameH * m;
  const dpr = v.dpr || DPR;
  if (hiRes) { c.setTransform(dpr, 0, 0, dpr, 0, 0); c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high'; }
  const wantHi = hiRes || (m * dpr > 0.65 && s.mScale < 1);
  const rect = spriteFrame(sh.fam, i, liv, wantHi);
  if (z < 600) { // schaduw op de grond, van de zon af, vager naarmate het toestel hoger vliegt
    const so = Math.min(z, 400) * 0.35, [gx, gy] = S(x + SUN_SHIFT.x * so, y + SUN_SHIFT.y * so, 0, v);
    c.globalAlpha = alpha * (z < 2 ? 0.32 : clamp(0.26 - z / 2500, 0.06, 0.26));
    if (!wantHi && s.shadowSm) {
      const sw = Math.round(s.frameW * s.mScale), shh = Math.round(s.frameH * s.mScale);
      c.drawImage(s.shadowSm, (i % s.cols) * sw, Math.floor(i / s.cols) * shh, sw, shh, gx - s.ax * m, gy - s.ay * m, w, h);
    } else {
      c.drawImage(s.shadow, (i % s.cols) * s.frameW, Math.floor(i / s.cols) * s.frameH, s.frameW, s.frameH, gx - s.ax * m, gy - s.ay * m, w, h);
    }
  }
  const [sx, sy] = S(x, y, z, v);
  c.globalAlpha = alpha;
  c.drawImage(SPR_ATLAS, rect.x, rect.y, rect.w, rect.h, sx - s.ax * m, sy - s.ay * m, w, h);
  c.globalAlpha = 1;
  return true;
}

// Een dienstwagen op het platform: geel busje, of wit met rode streep en blauw zwaailicht voor hulpdiensten.
function drawVehicle(c, o) {
  const s = Math.max(1, 3 / (6 * cam.zoom)); // minstens een paar pixels groot
  aff(c, 0.9); c.translate(o.x, o.y); c.rotate((o.hdg || 0) - Math.PI / 2); c.scale(s, s);
  c.fillStyle = 'rgba(0,0,0,.28)'; c.beginPath(); c.roundRect(-2.6, -0.8, 6, 2.6, 0.5); c.fill();
  c.fillStyle = o.emer ? '#eeeeea' : '#f0c330'; c.beginPath(); c.roundRect(-3, -1.15, 6, 2.3, 0.5); c.fill();
  c.strokeStyle = 'rgba(40,40,40,.55)'; c.lineWidth = 0.15; c.stroke();
  if (o.emer) { c.fillStyle = '#d8312a'; c.fillRect(-3, -0.25, 6, 0.5); }
  c.fillStyle = 'rgba(30,40,55,.7)'; c.fillRect(1.4, -1.0, 0.9, 2.0);
  const on = (tNow * 2.5) % 1 < 0.5;
  c.fillStyle = o.emer ? (on ? '#3b6cff' : '#9bb4ff') : (on ? '#ff9f1a' : '#a86410'); c.fillRect(0.2, -0.5, 0.6, 1.0);
  const [sx, sy] = S(o.x, o.y, 1); o.sx = sx; o.sy = sy;
}

// Vliegtuigen staan in een eigen laag bovenop de kaart. Een gebouw dat in beeld vóór een toestel aan de grond staat
// (een pier met het toestel erachter) tekenen we daarom opnieuw, over het toestel heen. Gecachet per bouwset + view.
function redrawOccluders(c, list) {
  if (cam.zoom < 0.42 || !cacheState.hq) return;
  const picked = new Set();
  for (let i = 0; i < list.length; i++) {
    const o = list[i];
    if (!o.ground || o.vehicle || o.sx == null || o.sx < -100 || o.sx > W + 100 || o.sy < -100 || o.sy > H + 100) continue;
    const d0 = depth(o.x, o.y), reach = shapeFor(o.type).Sp * 0.6 + 12, pad = reach + 200;
    const i0 = Math.floor((o.x - pad) / TS), i1 = Math.floor((o.x + pad) / TS);
    const j0 = Math.floor((o.y - pad) / TS), j1 = Math.floor((o.y + pad) / TS);
    for (let ti = i0; ti <= i1; ti++) for (let tj = j0; tj <= j1; tj++) {
      const tile = tiles.get(ti + ',' + tj); if (!tile) continue;
      const blds = tile.blds;
      for (let bi = 0; bi < blds.length; bi++) {
        const b = blds[bi];
        if (picked.has(b) || b.h < 3) continue;
        const r = reach + b.rad, dx = b.cx - o.x, dy = b.cy - o.y;
        if (dx * dx + dy * dy > r * r) continue;
        if (depth(b.cx, b.cy) > d0 + 2) picked.add(b);
      }
    }
  }
  if (!picked.size) return;
  const arr = [...picked].sort((a, b) => depth(a.cx, a.cy) - depth(b.cx, b.cy));
  const nightQ = (night * 60) | 0;
  let idKey = `${cam.zoom.toFixed(4)}|${cam.rot.toFixed(4)}|${cam.tilt.toFixed(4)}|${DPR}|${nightQ}|`;
  for (let i = 0; i < arr.length; i++) idKey += arr[i].id + ',';
  const shiftX = (occState.x - cam.x) * cam.zoom, shiftY = (occState.y - cam.y) * cam.zoom;
  if (occState.key === idKey && Math.abs(shiftX) < 120 && Math.abs(shiftY) < 120 && occState.w > 0) {
    c.setTransform(DPR, 0, 0, DPR, 0, 0);
    c.drawImage(occCache, 0, 0, occState.pw, occState.ph, occState.ox + shiftX, occState.oy + shiftY, occState.w, occState.h);
    return;
  }
  // Bereken krappe scherm-bounding-box rond de occluder-gebouwen
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  const z = cam.zoom, cc0 = cam.c, cs0 = cam.s, ct0 = cam.tilt, czt = cam.zt, ox0 = W / 2 - cam.x * z, oy0 = H / 2 - cam.y * z;
  for (let i = 0; i < arr.length; i++) {
    const b = arr[i], f = b.f, dz = (b.h + 5) * czt * z;
    for (let k = 0; k < f.length; k += 2) {
      const px = f[k], py = f[k + 1], sx = ox0 + (px * cc0 - py * cs0) * z, sy = oy0 + (px * cs0 + py * cc0) * ct0 * z;
      if (sx < x0) x0 = sx; if (sx > x1) x1 = sx; if (sy - dz < y0) y0 = sy - dz; if (sy > y1) y1 = sy;
    }
  }
  const bx0 = Math.max(-120, Math.floor(x0 - 8)), by0 = Math.max(-120, Math.floor(y0 - 8));
  const bx1 = Math.min(W + 120, Math.ceil(x1 + 8)), by1 = Math.min(H + 120, Math.ceil(y1 + 8));
  const bw = bx1 - bx0, bh = by1 - by0;
  if (bw <= 0 || bh <= 0) return;
  const pw = Math.round(bw * DPR), ph = Math.round(bh * DPR);
  if (occCache.width < pw || occCache.height < ph) { occCache.width = Math.max(occCache.width, pw); occCache.height = Math.max(occCache.height, ph); }
  oc.setTransform(1, 0, 0, 1, 0, 0); oc.clearRect(0, 0, pw, ph);
  oc.setTransform(DPR, 0, 0, DPR, -bx0 * DPR, -by0 * DPR);
  for (let i = 0; i < arr.length; i++) drawBuilding(oc, arr[i], false);
  if (night > 0.01) {
    oc.setTransform(1, 0, 0, 1, 0, 0);
    oc.globalCompositeOperation = 'source-atop';
    oc.fillStyle = `rgba(10,16,40,${0.62 * night})`;
    oc.fillRect(0, 0, pw, ph);
    oc.globalCompositeOperation = 'source-over';
  }
  occState.key = idKey; occState.x = cam.x; occState.y = cam.y; occState.ox = bx0; occState.oy = by0; occState.w = bw; occState.h = bh; occState.pw = pw; occState.ph = ph; occState.dpr = DPR;
  c.setTransform(DPR, 0, 0, DPR, 0, 0);
  c.drawImage(occCache, 0, 0, pw, ph, bx0, by0, bw, bh);
}

function drawDynamic(dt) {
  const c = ctx;
  // auto's: alleen op zichtbare wegen berekenen en tekenen
  if (cam.zoom > 0.6) {
    const [bx0, bx1, by0, by1] = visibleBounds(20);
    for (let ri = 0; ri < CAR_ROADS.length; ri++) {
      const road = CAR_ROADS[ri], pl = road.pl;
      if (pl.x1 < bx0 || pl.x0 > bx1 || pl.y1 < by0 || pl.y0 > by1) continue;
      const cars = road.cars;
      for (let ci = 0; ci < cars.length; ci++) {
        const car = cars[ci], d = (car.d0 + tNow * car.v) % pl.len;
        const [x, y, seg] = alongFast(pl, d, car.seg); car.seg = seg;
        const [sx, sy] = S(x, y); if (sx < -10 || sy < -10 || sx > W + 10 || sy > H + 10) continue;
        const [x2, y2] = alongFast(pl, Math.min(pl.len, d + 3), seg);
        const a = Math.atan2(y2 - y, x2 - x) || 0;
        aff(c, 0.8); c.translate(x, y); c.rotate(a);
        c.fillStyle = 'rgba(0,0,0,.25)'; c.beginPath(); c.roundRect(-2.1, -0.6, 4.6, 2.2, 0.6); c.fill();
        c.fillStyle = car.col; c.beginPath(); c.roundRect(-2.3, -0.95, 4.6, 1.9, 0.7); c.fill();
        c.fillStyle = 'rgba(30,40,55,.55)'; c.fillRect(-0.9, -0.75, 2.1, 1.5);
        c.fillStyle = car.col; c.fillRect(-0.5, -0.7, 1.2, 1.4);
        if (night > 0.3) { c.fillStyle = '#fff3c4'; c.fillRect(2.1, -0.8, 0.3, 0.45); c.fillRect(2.1, 0.35, 0.3, 0.45); c.fillStyle = '#ff3b30'; c.fillRect(-2.35, -0.8, 0.25, 0.4); c.fillRect(-2.35, 0.4, 0.25, 0.4); }
      }
    }
  }
  // vliegtuigen: grond eerst, dan lucht (ver weg eerst)
  planeList.length = 0;
  for (const o of planes.values()) planeList.push(o);
  planeList.sort((a, b) => (a.ground === b.ground ? 0 : a.ground ? -1 : 1) || (a.altm - b.altm) || (depth(a.x, a.y) - depth(b.x, b.y)));
  if (showTrails) drawTrails(c, planeList);
  if (selected && planes.has(selected.id)) drawRouteHint(c, selected);
  c.setTransform(DPR, 0, 0, DPR, 0, 0);
  c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'low';
  let needTf = false;
  for (let i = 0; i < planeList.length; i++) {
    const o = planeList[i];
    const z = o.altm * ZS, sh = shapeFor(o.type), minPx = o.ground ? 4 : 9, k = Math.max(1, minPx / (sh.L * cam.zoom));
    const [sx, sy] = S(o.x, o.y, z); o.sx = sx; o.sy = sy;
    if (sx < -100 || sy < -100 || sx > W + 100 || sy > H + 100) continue;
    if (o.vehicle) { drawVehicle(c, o); o.k = 0.15; needTf = true; continue; }
    if (needTf) { c.setTransform(DPR, 0, 0, DPR, 0, 0); needTf = false; }
    if (!drawSpritePlane(c, o, o.x, o.y, z, o.hdg, k, livOf(o.call), cam, o.alpha ?? 1)) { drawAircraft(c, o, o.x, o.y, z, o.hdg, k, livOf(o.call), cam, o.alpha ?? 1, tNow); needTf = true; }
    o.k = k;
  }
  redrawOccluders(c, planeList);
  c.setTransform(DPR, 0, 0, DPR, 0, 0);
  drawPlaneLights(c, planeList);
  drawClouds(c, dt);
  drawRain(c);
  c.setTransform(DPR, 0, 0, DPR, 0, 0);
  c.imageSmoothingEnabled = false;
  // labels bovenop (alles uit één enkele label-atlas)
  screenPlanes.length = 0;
  for (let i = 0; i < planeList.length; i++) {
    const o = planeList[i];
    if (o.sx == null) continue; screenPlanes.push(o);
    if (o.sx < -80 || o.sy < -40 || o.sx > W + 80 || o.sy > H + 40) continue;
    const show = o === selected || o === hover || (showLabels && (o.vehicle ? cam.zoom > 1.6 : (!o.ground || cam.zoom > 0.45)) && (o.alpha ?? 1) > 0.3);
    if (!show) continue;
    const off = Math.max(10, shapeFor(o.type).Sp * (o.k || 1) * cam.zoom * 0.45);
    planeLabel(c, o.call, o.sx, o.sy - off, o === selected);
  }
  if (selected && planes.has(selected.id)) { const o = selected; c.strokeStyle = 'rgba(255,255,255,.9)'; c.lineWidth = 1.5; c.beginPath(); c.arc(o.sx, o.sy, Math.max(14, shapeFor(o.type).Sp * (o.k || 1) * cam.zoom * 0.65), 0, 7); c.stroke(); }
}
function planeLabel(c, t, x, y, sel) {
  const key = (sel ? '1' : '0') + t;
  let item = labelCache.get(key);
  if (!item) {
    if (!LBL_ATLAS.width) resetLabelAtlas();
    const g = lblAtlasCtx, font = `${sel ? 700 : 600} ${sel ? 12 : 10.5}px -apple-system,BlinkMacSystemFont,Segoe UI,sans-serif`;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.font = font;
    const w = Math.ceil(g.measureText(t).width) + 8, h = sel ? 18 : 16;
    const pw = Math.ceil(w * DPR), ph = Math.ceil(h * DPR);
    if (lblAx + pw + 2 > LBL_ATLAS.width) { lblAx = 0; lblAy += lblRowH + 2; lblRowH = 0; }
    if (lblAy + ph + 2 > LBL_ATLAS.height) {
      g.clearRect(0, 0, LBL_ATLAS.width, LBL_ATLAS.height);
      labelCache.clear(); lblAx = 0; lblAy = 0; lblRowH = 0;
    }
    const sx = lblAx, sy = lblAy;
    g.clearRect(sx, sy, pw, ph);
    g.save();
    g.setTransform(DPR, 0, 0, DPR, sx, sy);
    g.font = font; g.textAlign = 'center'; g.textBaseline = 'bottom';
    g.lineWidth = 3; g.lineJoin = 'round'; g.strokeStyle = 'rgba(25,30,40,.55)';
    g.strokeText(t, w * 0.5, h - 2);
    g.fillStyle = sel ? '#fff' : 'rgba(255,255,255,.95)';
    g.fillText(t, w * 0.5, h - 2);
    g.restore();
    lblAx += pw + 2; if (ph > lblRowH) lblRowH = ph;
    item = { sx, sy, sw: pw, sh: ph, w, h };
    labelCache.set(key, item);
  }
  c.drawImage(LBL_ATLAS, item.sx, item.sy, item.sw, item.sh, Math.round(x - item.w * 0.5), Math.round(y - item.h + 2), item.w, item.h);
}
function drawTrails(c, list) {
  c.setTransform(DPR, 0, 0, DPR, 0, 0);
  const z = cam.zoom, cc0 = cam.c, cs0 = cam.s, ct0 = cam.tilt, czt = cam.zt, ox = W / 2 - cam.x * z, oy = H / 2 - cam.y * z;
  let hasBatch = false;
  c.beginPath();
  for (let i = 0; i < list.length; i++) {
    const o = list[i];
    if (o.ground || o.trail.length < 2) continue;
    const isSel = o === selected, alpha = o.alpha ?? 1;
    if (!isSel && alpha > 0.98) {
      const tr = o.trail;
      for (let j = 0; j < tr.length; j++) {
        const p = tr[j], sx = ox + (p.x * cc0 - p.y * cs0) * z, sy = oy + ((p.x * cs0 + p.y * cc0) * ct0 - p.z * ZS * czt) * z;
        j ? c.lineTo(sx, sy) : c.moveTo(sx, sy);
      }
      c.lineTo(ox + (o.x * cc0 - o.y * cs0) * z, oy + ((o.x * cs0 + o.y * cc0) * ct0 - o.altm * ZS * czt) * z);
      hasBatch = true;
    }
  }
  if (hasBatch) { c.strokeStyle = 'rgba(255,255,255,.25)'; c.lineWidth = 1; c.stroke(); }
  for (let i = 0; i < list.length; i++) {
    const o = list[i];
    if (o.ground || o.trail.length < 2) continue;
    const isSel = o === selected, alpha = o.alpha ?? 1;
    if (!isSel && alpha > 0.98) continue;
    const tr = o.trail;
    c.beginPath();
    for (let j = 0; j < tr.length; j++) {
      const p = tr[j], sx = ox + (p.x * cc0 - p.y * cs0) * z, sy = oy + ((p.x * cs0 + p.y * cc0) * ct0 - p.z * ZS * czt) * z;
      j ? c.lineTo(sx, sy) : c.moveTo(sx, sy);
    }
    c.lineTo(ox + (o.x * cc0 - o.y * cs0) * z, oy + ((o.x * cs0 + o.y * cc0) * ct0 - o.altm * ZS * czt) * z);
    c.strokeStyle = isSel ? 'rgba(255,255,255,.85)' : `rgba(255,255,255,${0.25 * alpha})`;
    c.lineWidth = isSel ? 1.8 : 1; c.stroke();
  }
}
function routeOf(o) { if (!o.live) return o.simRoute ? { origin: { iata_code: o.simRoute[0][0], municipality: o.simRoute[0][1] }, destination: { iata_code: o.simRoute[1][0], municipality: o.simRoute[1][1] } } : null; return routes.get(o.call) || null; }
function bearing(lat1, lon1, lat2, lon2) { const φ1 = lat1 * rad, φ2 = lat2 * rad, Δ = (lon2 - lon1) * rad; return Math.atan2(Math.sin(Δ) * Math.cos(φ2), Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δ)); }
function drawRouteHint(c, o) {
  const r = routeOf(o); if (!r || !o.live || o.ground) return;
  const toAMS = r.destination && r.destination.icao_code === 'EHAM', other = toAMS ? r.origin : r.destination; if (!other || other.latitude == null) return;
  const [lat, lon] = toLL(o.x, o.y), b = bearing(lat, lon, other.latitude, other.longitude), dx = Math.sin(b), dy = -Math.cos(b), z = o.altm * ZS;
  c.setTransform(DPR, 0, 0, DPR, 0, 0); c.setLineDash([5, 5]); c.strokeStyle = 'rgba(255,255,255,.65)'; c.lineWidth = 1.4; c.beginPath();
  const [a1, b1] = S(o.x, o.y, z), [a2, b2] = S(o.x + dx * 9000, o.y + dy * 9000, z + (toAMS ? 900 : 1500) * ZS); c.moveTo(a1, b1); c.lineTo(a2, b2); c.stroke(); c.setLineDash([]);
  planeLabel(c, (toAMS ? 'van ' : 'naar ') + (other.municipality || other.iata_code), a2, b2 - 4, false);
}
function drawGlowSprite(c, idx, x, y, r, alpha) {
  const R = r * 2.5;
  c.globalAlpha = alpha;
  c.drawImage(GLOW_ATLAS, idx * 32, 0, 32, 32, x - R, y - R, R * 2, R * 2);
}
function drawPlaneLights(c, list) {
  const blink = (tNow % 1.1) < 0.12, strobe = (tNow % 1.3) < 0.07;
  c.globalCompositeOperation = 'lighter';
  c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'low';
  for (let i = 0; i < list.length; i++) {
    const o = list[i];
    if (o.sx == null || o.sx < -50 || o.sy < -50 || o.sx > W + 50 || o.sy > H + 50) continue;
    const sh = shapeFor(o.type), k = o.k || 1, z = o.altm * ZS, dx = Math.sin(o.hdg), dy = -Math.cos(o.hdg), rx = Math.cos(o.hdg), ry = Math.sin(o.hdg);
    const at = (u, v) => S(o.x + dx * u * k + rx * v * k, o.y + dy * u * k + ry * v * k, z + sh.F.r * k);
    const s = Math.max(1.4, 1.6 * cam.zoom * k);
    const moving = !o.ground || o.gs > 3;
    if (moving && blink) { const [lx, ly] = at(0, 0); drawGlowSprite(c, 0, lx, ly, s * 2, 0.95); }
    if (night > 0.05 || !o.ground) {
      const tip = sh.Sp / 2 - 0.6, tx = sh.F.heli ? 0 : -(sh.F.sw || 0) * tip;
      const n = Math.max(0.35, night);
      const [gx1, gy1] = at(tx, tip), [gx2, gy2] = at(tx, -tip);
      drawGlowSprite(c, 1, gx1, gy1, s, 0.9 * n);
      drawGlowSprite(c, 0, gx2, gy2, s, 0.9 * n);
      if (!o.ground && strobe) { drawGlowSprite(c, 2, gx1, gy1, s * 2.2, 1); drawGlowSprite(c, 2, gx2, gy2, s * 2.2, 1); }
      if (night > 0.1 && moving && (o.ground ? o.gs > 3 : o.altm < 900)) { c.globalAlpha = 1; const [a, b] = at(sh.L / 2, 0), [cc0, d] = at(sh.L / 2 + (o.ground ? 60 : 160), 0); const g = c.createLinearGradient(a, b, cc0, d); g.addColorStop(0, `rgba(255,248,215,${0.5 * night})`); g.addColorStop(1, 'rgba(255,248,215,0)'); c.strokeStyle = g; c.lineWidth = Math.max(2, 9 * cam.zoom * k); c.beginPath(); c.moveTo(a, b); c.lineTo(cc0, d); c.stroke(); }
    }
  }
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'source-over';
}
function drawRain(c) {
  if (!WX || !(WX.precipitation > 0 || (WX.weather_code >= 51 && WX.weather_code <= 82))) return;
  if (!rain.length) for (let i = 0; i < 240; i++) rain.push({ x: Math.random(), y: Math.random(), v: 0.6 + Math.random() * 0.6 });
  c.setTransform(DPR, 0, 0, DPR, 0, 0); c.strokeStyle = 'rgba(215,228,255,.3)'; c.lineWidth = 1; c.beginPath();
  for (const d of rain) { d.y += d.v * 0.016; d.x += 0.002; if (d.y > 1) { d.y = 0; d.x = Math.random(); } if (d.x > 1) d.x = 0; const x = d.x * W, y = d.y * H; c.moveTo(x, y); c.lineTo(x - 3, y + 11); }
  c.stroke();
}

// ───────────────────────── UI ─────────────────────────
const $ = id => document.getElementById(id);
const nf = n => Math.round(n).toLocaleString('nl-NL');
const TIME_FMT = new Intl.DateTimeFormat('nl-NL', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit' });
let lastClockMin = -1, lastFlTxt = '', lastRwyTxt = '', lastRwHtml = '', lastFlHtml = '', lastBoardHtml = '';
function titleCase(s) { return (s || '').toLowerCase().replace(/\b([a-zà-ÿ])/g, m => m.toUpperCase()).replace(/\b(Inc|Llc|Bv|Nv|Plc|Ltd|Ag|Sa)\b/g, m => m.toUpperCase()).replace(/\bKlm\b/g, 'KLM'); }
function prettyModel(o, info) {
  let d = o.desc || (info ? `${info.manufacturer || ''} ${info.type || ''}` : '') || o.type || '–';
  d = d.replace(/\bA-(\d)/g, 'A$1').replace(/\bERJ-/g, 'E').trim();
  return d.split(' ').map(w => /^[A-Z]{4,}$/.test(w) ? w[0] + w.slice(1).toLowerCase() : w).join(' ');
}
// Een baan met naam en nummer: "Polderbaan (18R)".
const rwLabel = (c) => (ENDS[c]?.rw?.name ? `${ENDS[c].rw.name} (${c})` : c);
function status(o) {
  if (o.ground) { if (o.gs > 40 && o.rwy) return (o.rwyKind === 'dep' ? 'Start ' : 'Landing ') + rwLabel(o.rwy); return o.gs > 2 ? 'Taxiën' : 'Geparkeerd'; }
  if (o.rwy) return (o.rwyKind === 'arr' ? 'Nadering ' : 'Vertrek ') + rwLabel(o.rwy);
  if (o.vs > 300) return 'Klimt'; if (o.vs < -300) return 'Daalt'; return 'Kruist';
}
function flightCat(o) { const r = routeOf(o); if (o.vehicle) return 'vehicle'; if (o.ground) return 'gnd'; if (o.rwyKind === 'arr' && o.rwy) return 'arr'; if (o.rwyKind === 'dep' && o.rwy) return 'dep'; if (r && r.destination && r.destination.icao_code === 'EHAM') return 'arr'; if (r && r.origin && r.origin.icao_code === 'EHAM') return 'dep'; return o.vs < -200 ? 'arr' : 'dep'; }
let flTab = 'arr';
function drawUI() {
  renderBoard();
  const now = performance.now(), nowMs = Date.now(), min = Math.floor(nowMs / 60000);
  if (min !== lastClockMin) { lastClockMin = min; $('clock').textContent = TIME_FMT.format(nowMs); }
  const lv = $('live');
  if (mode === 'live' && lv.textContent !== 'live') { lv.textContent = 'live'; lv.className = 'pill live'; lv.title = 'Bron: ' + liveSrc; }
  else if (mode === 'sim' && lv.textContent !== 'simulatie') { lv.textContent = 'simulatie'; lv.className = 'pill'; lv.title = 'Geen live data – start server.py voor live vliegtuigen'; }
  let nAir = 0, nGnd = 0;
  for (const o of planes.values()) if (!o.vehicle) { if (o.ground) nGnd++; else nAir++; }
  const flTxt = `${nAir} in de lucht · ${nGnd} grond`;
  if (flTxt !== lastFlTxt) { lastFlTxt = flTxt; $('nFl').textContent = flTxt; }
  const L = [], Dp = []; for (const code in ENDS) { if (inUse(code, 'arr', now)) L.push(code); if (inUse(code, 'dep', now)) Dp.push(code); }
  const rwyTxt = (L.length ? '↓ ' + L.join(' ') : '') + (L.length && Dp.length ? '  ' : '') + (Dp.length ? '↑ ' + Dp.join(' ') : '') || '–';
  if (rwyTxt !== lastRwyTxt) { lastRwyTxt = rwyTxt; $('rwyUse').textContent = rwyTxt; }
  if ($('rwys').classList.contains('open')) renderRunways(now);
  if ($('flights').classList.contains('open')) renderFlights();
  if (selected) { if (!planes.has(selected.id)) select(null); else fillCard(false); }
}
function renderRunways(now) {
  const html = RUNWAYS.map((r, i) => {
    const tags = r.ends.map(code => (inUse(code, 'arr', now) ? `<span class="use">landen ${code}</span>` : '') + (inUse(code, 'dep', now) ? `<span class="use dep">starten ${code}</span>` : '')).join('');
    return `<div class="rw" data-i="${i}"><b>${r.name}</b>${tags ? `<div style="display:flex;gap:4px">${tags}</div>` : '<span></span>'}<span>${r.ref} · ${(r.len / 1000).toFixed(1).replace('.', ',')} km × ${r.w} m</span></div>`;
  }).join('');
  if (html !== lastRwHtml) { lastRwHtml = html; $('rwList').innerHTML = html; }
}
function renderFlights() {
  const arr = [...planes.values()].filter(o => flightCat(o) === flTab && (o.alpha ?? 1) > 0.3);
  arr.sort((a, b) => flTab === 'gnd' ? b.gs - a.gs : a.altm - b.altm);
  const html = arr.length ? arr.map(o => {
    const r = routeOf(o), l = livOf(o.call), cs = r && r.callsign_iata ? r.callsign_iata : o.call;
    const rt = r ? `${(r.origin && (r.origin.municipality || r.origin.iata_code)) || '?'} → ${(r.destination && (r.destination.municipality || r.destination.iata_code)) || '?'}` : (l.name || o.type || '');
    return `<div class="fl" data-id="${o.id}"><div class="sw" style="background:${l.tail}"></div><b>${cs}</b><span class="a">${o.ground ? status(o) : nf(o.ft) + ' ft'}</span><span class="r">${rt}${o.type ? ' · ' + o.type : ''}</span></div>`;
  }).join('') : '<div class="row" style="color:var(--mute)">Geen vluchten in deze lijst</div>';
  if (html !== lastFlHtml) { lastFlHtml = html; $('flList').innerHTML = html; }
}
function fillCard(full) {
  const o = selected; if (!o) return;
  const l = livOf(o.call), r = routeOf(o), info = o.live ? acInfo.get(o.hex) : null;
  $('cCs').textContent = r && r.callsign_iata ? `${r.callsign_iata} · ${o.call}` : o.call;
  $('cSt').textContent = status(o);
  $('cAl').textContent = (r && r.airline && r.airline.name) || l.name || '–';
  $('cAlt').textContent = o.ground ? 'grond' : nf(Math.max(0, o.ft)) + ' ft'; $('cGs').textContent = nf(o.gs) + ' kt';
  $('cVs').textContent = (o.vs > 0 ? '+' : '') + nf(o.vs || 0) + ' ft/min'; $('cSq').textContent = o.squawk || '–';
  $('cMd').textContent = prettyModel(o, info); $('cRg').textContent = o.reg || (info && info.registration) || '–';
  const yr = parseInt(o.year, 10); $('cAge').textContent = yr ? `≈${new Date().getFullYear() - yr} jaar (${yr})` : '–';
  $('cOw').textContent = titleCase(o.owner || (info && info.registered_owner) || '') || '–';
  if (r) { $('cO').textContent = r.origin ? r.origin.iata_code : '···'; $('cOn').textContent = r.origin ? (r.origin.municipality || r.origin.name) : ''; $('cD').textContent = r.destination ? r.destination.iata_code : '···'; $('cDn').textContent = r.destination ? (r.destination.municipality || r.destination.name) : ''; }
  else { $('cO').textContent = $('cD').textContent = '···'; $('cOn').textContent = $('cDn').textContent = routes.has(o.call) && routes.get(o.call) === null ? 'route onbekend' : ''; }
  const ph = info && (info.url_photo_thumbnail || info.url_photo);
  $('cPh').hidden = !ph; if (ph && $('cImg').src !== ph) { $('cImg').src = ph; $('cPc').textContent = 'Foto: airport-data.com'; }
  const a = $('cLink'); if (o.live) { a.style.display = ''; a.href = 'https://globe.adsb.fi/?icao=' + o.hex; } else a.style.display = 'none';
  $('cF').classList.toggle('on', follow); $('cF').textContent = follow ? 'Volgt' : 'Volgen';
  const ago = Math.round((performance.now() - o.seen) / 1000 + (o.seenAgo || 0));
  const agoTxt = ago < 90 ? `${ago} s` : ago < 5400 ? `${Math.round(ago / 60)} min` : `${Math.round(ago / 3600)} uur`;
  $('cSeen').textContent = o.live ? (o.ground && o.gs < 2 ? 'Geparkeerd · ' : '') + `laatst gehoord ${agoTxt} geleden` : 'simulatie';
  if (full) drawCardPlane();
}
const cardView = { x: 0, y: 0, zoom: 1, rot: 0, tilt: 0.78, W: 268, H: 120, dpr: 2 };
function drawCardPlane() {
  const o = selected; if (!o) return; const cvs = $('cPlane'), c = cvs.getContext('2d');
  cvs.width = 268 * 2; cvs.height = 120 * 2; c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, cvs.width, cvs.height);
  const sh = shapeFor(o.type); cardView.zoom = Math.min(170 / sh.Sp, 150 / sh.L, 105 / (Math.max(sh.L, sh.Sp) * 0.62)); camTrig(cardView);
  const [, ry] = view(0, 0, (sh.F.r || 1) * 1.6 + (sh.finH || 0) * 0.3, cardView); cardView.y = ry;
  if (!drawSpritePlane(c, o, 0, 0, 0, -0.85, 1, livOf(o.call), cardView, 1, true)) drawAircraft(c, o, 0, 0, 0, -0.85, 1, livOf(o.call), cardView, 1, tNow);
}
function select(o) {
  selected = o; wakeNow(); $('card').hidden = !o; $('side').style.display = o ? 'none' : '';
  if (!o) { follow = false; sndStop(); return; }
  sndSync();
  if (o.live) { wantAircraft(o.hex); if (routes.get(o.call) === undefined) { const i = routeQ.indexOf(o.call); if (i > 0) { routeQ.splice(i, 1); routeQ.unshift(o.call); } } }
  fillCard(true);
}
// ───────────────────────── geluid ─────────────────────────
// Het motorgeluid van het aangeklikte toestel, zelf gemaakt met Web Audio (geen geluidsbestanden): een laag
// gerommel, een ruisend gebrul en een fluitende turbine. Het zwelt rustig aan en dooft weer uit; het wordt luider
// als het toestel gas geeft voor de start en zachter als het hoger en verder weg is, of als je uitzoomt.
const snd = { ctx: null, n: null, on: localStorage.getItem('tsSound') !== '0', brownBuf: null, whiteBuf: null };
function noiseBuffer(ctx, brown) {
  const key = brown ? 'brownBuf' : 'whiteBuf';
  if (snd[key]) return snd[key];
  const len = ctx.sampleRate * 3, b = ctx.createBuffer(1, len, ctx.sampleRate), d = b.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w; }
  return (snd[key] = b);
}
function sndStart() {
  if (!snd.ctx) snd.ctx = new (window.AudioContext || window.webkitAudioContext)();
  const ctx = snd.ctx; ctx.resume();
  if (snd.n) return;
  const t = ctx.currentTime, loop = (buf) => { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.start(t, Math.random() * 2); return s; };
  const master = ctx.createGain(); master.gain.value = 0;
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -18; comp.ratio.value = 4;
  master.connect(comp).connect(ctx.destination);
  const rumble = loop(noiseBuffer(ctx, true)), lp = ctx.createBiquadFilter(), gR = ctx.createGain();
  lp.type = 'lowpass'; lp.frequency.value = 300; rumble.connect(lp).connect(gR).connect(master);
  const roar = loop(noiseBuffer(ctx, false)), bp = ctx.createBiquadFilter(), gN = ctx.createGain();
  bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 0.7; gN.gain.value = 0.25; roar.connect(bp).connect(gN).connect(master);
  const o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), wf = ctx.createBiquadFilter(), gW = ctx.createGain();
  o1.type = o2.type = 'sawtooth'; o1.frequency.value = 900; o2.frequency.value = 905; wf.type = 'bandpass'; wf.Q.value = 9; gW.gain.value = 0.02;
  o1.connect(wf); o2.connect(wf); wf.connect(gW).connect(master); o1.start(t); o2.start(t);
  // een langzame, onregelmatige golving, zoals wind en afstand dat doen
  const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 0.23; lg.gain.value = 0.08; lfo.connect(lg).connect(gR.gain); lfo.start(t);
  snd.n = { master, lp, bp, gR, gN, wf, gW, o1, o2, srcs: [rumble, roar, o1, o2, lfo] };
}
function sndStop() {
  const n = snd.n; if (!n) return; snd.n = null;
  const t = snd.ctx.currentTime; n.master.gain.cancelScheduledValues(t); n.master.gain.setTargetAtTime(0, t, 0.6);
  setTimeout(() => n.srcs.forEach((s) => { try { s.stop(); } catch (e) {} }), 4000);
}
function sndUpdate(o) {
  const n = snd.n; if (!n) return;
  const kt = o.live ? o.gs || 0 : (o.v || 0) * 1.944, alt = o.altm || 0, vs = o.vs || 0;
  // hoeveel gas: stationair aan de gate, taxiën, startrol, klimmen of naderen
  let thrust = 0.12;
  if (o.ground) thrust = kt < 4 ? 0.12 : kt < 35 ? 0.25 : Math.min(1, 0.55 + kt / 300);
  else thrust = vs > 300 ? 1 : vs < -300 ? 0.35 : 0.6;
  const far = 1 / (1 + alt / 500), zoomF = clamp(0.3 + cam.zoom * 0.45, 0.25, 1);
  const level = Math.min(0.32, 0.32 * (0.25 + 0.75 * thrust) * far * zoomF);
  const t = snd.ctx.currentTime, set = (p, v, tau) => p.setTargetAtTime(v, t, tau);
  set(n.master.gain, level, 0.9);                                // traag: geen plotselinge sprongen, ook niet bij het begin
  set(n.lp.frequency, (180 + 650 * thrust) * (0.45 + 0.55 * far), 0.8); // verder weg = doffer
  set(n.bp.frequency, 500 + 900 * thrust * far, 0.8);
  set(n.gN.gain, 0.1 + 0.35 * thrust * far, 0.8);
  const spool = 700 + 2300 * thrust; set(n.o1.frequency, spool, 1.5); set(n.o2.frequency, spool * 1.006, 1.5);
  set(n.wf.frequency, spool, 1.5); set(n.gW.gain, (0.008 + 0.03 * thrust) * far * far, 0.8);
}
function sndSync() {
  $('cSnd').classList.toggle('on', snd.on); $('cSnd').textContent = snd.on ? '🔊 Geluid' : '🔈 Geluid';
  if (snd.on && selected && !selected.vehicle) sndStart(); else sndStop();
}
$('cSnd').onclick = () => { snd.on = !snd.on; localStorage.setItem('tsSound', snd.on ? '1' : '0'); sndSync(); };
$('cX').onclick = () => { select(null); if (tvMode) { $('tv').checked = false; tvMode = false; } };
$('cF').onclick = () => { follow = !follow; if (follow) camT.zoom = Math.max(cam.zoom, 0.9); fillCard(false); wakeNow(); };
$('tv').onchange = e => { tvMode = e.target.checked; tvNext = 0; if (!tvMode) follow = false; wakeNow(); };
$('lbl').onchange = e => { showLabels = e.target.checked; wakeNow(); };
$('trl').onchange = e => { showTrails = e.target.checked; wakeNow(); };
for (const el of document.querySelectorAll('[data-open]')) el.onclick = () => { $('home').style.display = 'none'; $(el.dataset.open).classList.add('open'); drawUI(); };
for (const el of document.querySelectorAll('[data-close]')) el.onclick = () => { el.parentElement.classList.remove('open'); $('home').style.display = ''; };
$('flTabs').onclick = e => { const b = e.target.closest('button'); if (!b) return; flTab = b.dataset.t; [...$('flTabs').children].forEach(x => x.classList.toggle('on', x === b)); renderFlights(); };
$('flList').onclick = e => { const el = e.target.closest('.fl'); if (!el) return; const o = planes.get(el.dataset.id); if (!o) return; select(o); follow = true; camT.zoom = Math.max(cam.zoom, o.ground ? 1.4 : 0.7); wakeNow(); };
$('rwList').onclick = e => { const el = e.target.closest('.rw'); if (!el) return; const r = RUNWAYS[+el.dataset.i]; follow = false; camTrig(); const [rx, ry] = view((r.A.x + r.B.x) / 2, (r.A.y + r.B.y) / 2); camT.x = rx; camT.y = ry; camT.zoom = Math.min(W, H) * 0.85 / r.len; wakeNow(); };
const seg = (id, fn) => $(id).onclick = e => { const b = e.target.closest('button'); if (!b) return; [...$(id).children].forEach(c => c.classList.toggle('on', c === b)); fn(b.dataset.v); };
seg('light', v => { lightMode = v; wakeNow(); });
seg('cloudMode', v => { cloudMode = v; buildClouds(); wakeNow(); });
$('rl').onclick = () => { camT.rot = (camT.rot ?? cam.rot) - Math.PI / 4; wakeNow(); };
$('rr').onclick = () => { camT.rot = (camT.rot ?? cam.rot) + Math.PI / 4; wakeNow(); };
$('rh').onclick = () => { camT.rot = HOME.rot; cam.tilt = HOME.tilt; follow = false; const t = homeTarget(); camT.x = t.x; camT.y = t.y; camT.zoom = t.zoom; wakeNow(); };

// ───────────────────────── bord rechts: aankomsten en vertrekken ─────────────────────────
const AP = P(52.3086, 4.7639); // Schiphol, voor de geschatte aankomsttijd
let bTab = 'arr';
const isAMS = (a) => a && (a.icao_code === 'EHAM' || a.iata_code === 'AMS');
const hhmm = (ms) => TIME_FMT.format(ms);
function boardRows(kind) {
  const now = Date.now(), rows = [];
  for (const o of planes.values()) {
    if (o.vehicle || (o.alpha ?? 1) < 0.3) continue;
    const r = routeOf(o);
    let k = isAMS(r?.destination) ? 'arr' : isAMS(r?.origin) ? 'dep' : null;
    if (!k) {
      if (!o.live) k = o.kind === 'arr' ? 'arr' : 'dep';
      else if (!o.ground && o.ft < 12000) k = o.vs < -200 || o.rwyKind === 'arr' ? 'arr' : o.vs > 200 || o.rwyKind === 'dep' ? 'dep' : null;
    }
    if (k !== kind) continue;
    let st, cls = '', sort, time = '';
    if (kind === 'arr') {
      if (!o.ground) {
        const eta = Math.hypot(o.x - AP.x, o.y - AP.y) / Math.max(65, o.gs * 0.5144);
        time = hhmm(now + eta * 1000); sort = eta;
        if (o.rwy && o.rwyKind === 'arr') { st = `Landt op ${rwLabel(o.rwy)}`; cls = 'now'; } else st = o.ft < 10000 ? 'In nadering' : 'Onderweg';
      } else if (o.gs > 40) { st = 'Geland'; cls = 'now'; sort = 1e6; }
      else if (o.gs > 2) { st = 'Taxiet naar gate'; cls = 'go'; sort = 1e6 + 1; }
      else { st = 'Aan gate'; cls = 'go'; sort = 2e6; }
    } else {
      if (o.ground && o.gs > 40) { st = o.rwy ? `Start ${rwLabel(o.rwy)}` : 'Start'; cls = 'now'; sort = 0; }
      else if (o.ground && o.gs > 2) { st = 'Taxiet naar baan'; cls = 'now'; sort = 1; }
      else if (o.ground) { st = 'Aan gate'; cls = 'go'; sort = 2; }
      else { st = o.rwy ? `Opgestegen ${rwLabel(o.rwy)}` : 'Vertrokken'; cls = 'gone'; time = Math.round(o.ft / 100) * 100 >= 1000 ? `${Math.round(o.ft).toLocaleString('nl-NL')} ft` : ''; sort = 3 + o.ft / 1e5; }
    }
    const place = kind === 'arr' ? r?.origin : r?.destination;
    rows.push({ o, sort, st, cls, time, flight: r?.callsign_iata || o.call, type: o.type || '', city: place ? (place.municipality || place.name || place.iata_code) : (o.live && routes.get(o.call) === null ? 'onbekend' : '…'), tail: livOf(o.call).tail });
  }
  return rows.sort((a, b) => a.sort - b.sort);
}
function renderBoard() {
  const board = $('board'), list = $('bList'); if (!board || !list || board.offsetParent === null) return;
  const rows = boardRows(bTab);
  const cityTxt = bTab === 'arr' ? 'Van' : 'Naar';
  if ($('bCity').textContent !== cityTxt) $('bCity').textContent = cityTxt;
  const html = rows.length ? rows.slice(0, 60).map((r) => `<div class="brow" data-id="${r.o.id}"><i style="background:${r.tail}"></i><div><b>${esc(r.flight)}</b><small>${esc(r.type)}</small></div><div class="city">${esc(r.city)}</div><div class="st ${r.cls}">${r.time ? `<em>${esc(r.time)}</em>` : ''}${esc(r.st)}</div></div>`).join('')
    : `<div class="bempty">${bTab === 'arr' ? 'Nu geen naderende vluchten in beeld.' : 'Nu geen vertrekkende vluchten in beeld.'}</div>`;
  if (html !== lastBoardHtml) { const keep = list.scrollTop; lastBoardHtml = html; list.innerHTML = html; list.scrollTop = keep; }
}
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
$('bTabs').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; bTab = b.dataset.t; [...$('bTabs').children].forEach((x) => x.classList.toggle('on', x === b)); $('bList').scrollTop = 0; renderBoard(); };
$('bList').onclick = (e) => { const el = e.target.closest('.brow'); if (!el) return; const o = planes.get(el.dataset.id); if (!o) return; select(o); follow = true; camT.zoom = Math.max(cam.zoom, o.ground ? 1.6 : 0.7); };

function tvTick(now) {
  if (now < tvNext && selected && planes.has(selected.id)) return;
  const c = [...planes.values()].filter(o => (o.alpha ?? 1) > 0.5 && Math.hypot(o.x, o.y) < 7000 && (o.ground ? o.gs > 5 : o.altm < 2500));
  const pool = c.length ? c : [...planes.values()]; if (!pool.length) return;
  const o = pool[Math.random() * pool.length | 0]; select(o); follow = true; camT.zoom = o.ground ? 1.2 + Math.random() * 0.8 : 0.5 + Math.random() * 0.4; tvNext = now + 25000;
}

// ───────────────────────── invoer ─────────────────────────
const ptrs = new Map(); let dragMode = null, moved = 0, pinch = null;
cv.addEventListener('contextmenu', e => e.preventDefault());
cv.addEventListener('pointerdown', e => {
  cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); moved = 0; dragMode = (e.button === 2 || e.shiftKey) ? 'rot' : 'pan'; cv.classList.add('drag');
  if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: cam.zoom, a: Math.atan2(b.y - a.y, b.x - a.x), r: cam.rot }; }
  wakeNow();
});
cv.addEventListener('pointermove', e => {
  const p = ptrs.get(e.pointerId);
  if (!p) { const h = pickPlane(e.clientX, e.clientY); if (h !== hover) { hover = h; wakeNow(); } cv.style.cursor = hover ? 'pointer' : ''; return; }
  const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; moved += Math.abs(dx) + Math.abs(dy);
  if (ptrs.size === 2 && pinch) { const [a, b] = [...ptrs.values()]; cam.zoom = clamp(pinch.z * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d, 0.025, 8); cam.rot = pinch.r + (Math.atan2(b.y - a.y, b.x - a.x) - pinch.a); camT.zoom = camT.rot = null; wakeNow(); return; }
  if (moved > 4) { follow = false; if (tvMode) { tvMode = false; $('tv').checked = false; } }
  if (dragMode === 'rot') { camT.rot = null; cam.rot += dx * 0.006; cam.tilt = clamp(cam.tilt - dy * 0.003, 0.3, 0.98); }
  else { cam.x -= dx / cam.zoom; cam.y -= dy / cam.zoom; camT.x = camT.y = null; }
  wakeNow();
});
const up = e => { ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null; if (!ptrs.size) cv.classList.remove('drag'); if (moved < 5 && e.type === 'pointerup') { const o = pickPlane(e.clientX, e.clientY); select(o); if (o && tvMode) { tvMode = false; $('tv').checked = false; } } };
cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
cv.addEventListener('wheel', e => {
  e.preventDefault(); camT.zoom = null;
  const f = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), nz = clamp(cam.zoom * f, 0.025, 8);
  if (!follow) { const mx = e.clientX - W / 2, my = e.clientY - H / 2; cam.x += mx / cam.zoom - mx / nz; cam.y += my / cam.zoom - my / nz; }
  cam.zoom = nz; wakeNow();
}, { passive: false });
function pickPlane(x, y) { let best = null, bd = 20; for (const o of screenPlanes) { const d = Math.hypot(o.sx - x, o.sy - y); if (d < bd) { bd = d; best = o; } } return best; }
addEventListener('keydown', e => { if (e.key === 'Escape') select(null); });

function homeTarget() {
  const save = { ...cam }; cam.rot = HOME.rot; camTrig();
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (const p of HOLE) { const [a, b] = view(p.x, p.y); x0 = Math.min(x0, a); x1 = Math.max(x1, a); y0 = Math.min(y0, b); y1 = Math.max(y1, b); }
  const m = holeR() * 1.3, z = clamp(Math.min((W - (W > 700 ? 300 : 20)) / (x1 - x0 + 2 * m), H / (y1 - y0 + 2 * m * cam.tilt)), 0.025, 2);
  const rx = (x0 + x1) / 2, ry = (y0 + y1) / 2; Object.assign(cam, save); camTrig();
  return { x: rx - (W > 700 ? 130 : 0) / z, y: ry, zoom: z };
}
let touched = false; cv.addEventListener('pointerdown', () => touched = true); cv.addEventListener('wheel', () => touched = true);
addEventListener('resize', () => { resize(); if (!touched) Object.assign(cam, homeTarget()); wakeNow(); });
resize(); camTrig(); buildClouds(); Object.assign(cam, homeTarget());
loadWx(); poll(); routeWorker();
rafId = requestAnimationFrame(frame);
