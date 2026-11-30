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
const cv = document.getElementById('c'), ctx = cv.getContext('2d');
const cache = document.createElement('canvas'), sc = cache.getContext('2d');
let W = 0, H = 0, DPR = 1;
function resize() { DPR = Math.min(2, devicePixelRatio || 1); W = innerWidth; H = innerHeight; cv.width = cache.width = Math.round(W * DPR); cv.height = cache.height = Math.round(H * DPR); dirty = true; }
let dirty = true;
const HOME = { rot: -0.5, tilt: 0.64 };
const cam = { x: 0, y: 0, zoom: 0.1, rot: HOME.rot, tilt: HOME.tilt, c: 1, s: 0, zt: 0.8 };
const camT = { rot: null, zoom: null, x: null, y: null };
function camTrig(v = cam) { v.c = Math.cos(v.rot); v.s = Math.sin(v.rot); v.zt = Math.sqrt(1 - v.tilt * v.tilt); }
function view(x, y, z = 0, v = cam) { return [x * v.c - y * v.s, (x * v.s + y * v.c) * v.tilt - z * v.zt]; }
function S(x, y, z = 0, v = cam) { const rx = x * v.c - y * v.s, ry = (x * v.s + y * v.c) * v.tilt - z * v.zt; return [(v.W || W) / 2 + (rx - v.x) * v.zoom, (v.H || H) / 2 + (ry - v.y) * v.zoom]; }
function aff(c, z = 0, v = cam) { const Z = v.zoom * (v.dpr || DPR), w = v.W || W, h = v.H || H, d = v.dpr || DPR; c.setTransform(v.c * Z, v.s * v.tilt * Z, -v.s * Z, v.c * v.tilt * Z, (w / 2 - v.x * v.zoom) * d, (h / 2 - (v.y + z * v.zt) * v.zoom) * d); }
const depth = (x, y) => x * cam.s + y * cam.c;
function unS(sx, sy) { const rx = (sx - W / 2) / cam.zoom + cam.x, ry = ((sy - H / 2) / cam.zoom + cam.y) / cam.tilt; return { x: rx * cam.c + ry * cam.s, y: -rx * cam.s + ry * cam.c }; }

// ───────────────────────── kaart opbouwen ─────────────────────────
const TS = 800, tiles = new Map(), BIG = { paths: {}, blds: [], big: true };
function bboxOf(f) { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (let i = 0; i < f.length; i += 2) { const x = f[i], y = f[i + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } return [x0, y0, x1, y1]; }
function tileFor(f) {
  const b = bboxOf(f); if (b[2] - b[0] > TS * 1.4 || b[3] - b[1] > TS * 1.4) return BIG;
  const i = Math.floor((b[0] + b[2]) / 2 / TS), j = Math.floor((b[1] + b[3]) / 2 / TS), k = i + ',' + j;
  let t = tiles.get(k); if (!t) { t = { i, j, x0: i * TS - 320, y0: j * TS - 320, x1: (i + 1) * TS + 320, y1: (j + 1) * TS + 320, cx: (i + .5) * TS, cy: (j + .5) * TS, paths: {}, bpaths: {}, blds: [] }; tiles.set(k, t); }
  return t;
}
function addPath(p, f, closed) { p.moveTo(f[0], f[1]); for (let i = 2; i < f.length; i += 2) p.lineTo(f[i], f[i + 1]); if (closed) p.closePath(); }
function add(key, f, closed, t = tileFor(f)) { addPath(t.paths[key] || (t.paths[key] = new Path2D()), f, closed); }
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
    const st = { ref, x: nose[0], y: nose[1], fx, fy }; STANDS.push(st);
    if (nt[0] < 55 && nt[0] > 6) { // brug van gevel naar de voordeur (links achter de neus)
      const lx = fy, ly = -fx, door = [nose[0] - fx * 7 + lx * 2.2, nose[1] - fy * 7 + ly * 2.2];
      const g = nearestTerm(...door), bx = door[0] + lx * 2, by = door[1] + ly * 2, L = Math.hypot(bx - g[1], by - g[2]) || 1, k = Math.max(9, L * 0.6) / L;
      // In rust staat de brug ingeschoven; dockBridges() schuift hem uit naar de deur van het toestel dat er staat.
      const br = { ax: g[1], ay: g[2], bx: g[1] + (bx - g[1]) * k, by: g[2] + (by - g[2]) * k, stand: st };
      br.rx = br.bx; br.ry = br.by; st.bridge = br; BRIDGES.push(br);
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
function addBuilding(h, t, f) {
  const n = f.length / 2; let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; a += f[2 * i] * f[2 * j + 1] - f[2 * j] * f[2 * i + 1]; cx += f[2 * i]; cy += f[2 * i + 1]; }
  cx /= n; cy /= n;
  const roof = t === 0 ? ROOF[0][(Math.abs(cx * 7.13 + cy * 3.71) | 0) & 3] : ROOF[t];
  const b = { f, h: Math.max(2, h), t, roof, wall: WALL[t], cx, cy, area: Math.abs(a) / 2, sg: a > 0 ? 1 : -1 };
  const tile = tileFor(f); tile.blds.push(b); BLDS.push(b);
  const hb = [3, 5, 7, 9, 12, 16, 22, 30, 42, 60, 90, 130].reduce((p, c) => Math.abs(c - b.h) < Math.abs(p - b.h) ? c : p);
  const k = roof + '|' + b.wall + '|' + hb; addPath(tile.bpaths[k] || (tile.bpaths[k] = new Path2D()), f, true);
}
for (const [h, t, f] of D.bld) addBuilding(h / 10, t, dm(f));
for (const t of TERMS) addBuilding(t.h, 8, t.f);
for (const [h, f] of D.tower) addBuilding(h, 9, dm(f));
const TOWER = D.tower.length ? (() => { const f = dm(D.tower[0][1]); const [x0, y0, x1, y1] = bboxOf(f); return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, h: D.tower[0][0] }; })() : null;

// lichten
const LIGHTS = new Float32Array(D.lights);
// Bij welke baan hoort elk baan- en naderingslicht (binnen 90 m van de verlengde middellijn)? Banen die niet in gebruik
// zijn, krijgen gedimde lichten.
const RWLIGHT = new Set([2, 3, 4, 5, 7, 9, 10, 11, 12]), LRW = new Int8Array(LIGHTS.length / 3).fill(-1);
for (let i = 0; i < LIGHTS.length; i += 3) {
  if (!RWLIGHT.has(LIGHTS[i + 2])) continue;
  let bd = 90; RUNWAYS.forEach((r, j) => { const vx = LIGHTS[i] - r.A.x, vy = LIGHTS[i + 1] - r.A.y, al = vx * r.fx + vy * r.fy, cr = Math.abs(vx * r.fy - vy * r.fx); if (al > -1100 && al < r.len + 1100 && cr < bd) { bd = cr; LRW[i / 3] = j; } });
}
const rwActive = (r, now = performance.now()) => r.ends.some((c) => inUse(c, 'arr', now) || inUse(c, 'dep', now));
const LCOL = ['#5b86ff', '#3dff8c', '#ffffff', '#fff1c9', '#ffffff', '#ffffff', '#ff3b30', '#ff4a3a', '#ffcc33', '#3dff8c', '#ff4a3a', '#ff4a3a', '#ff6a5a'];

// auto's op de grotere wegen
const CARS = [];
(() => {
  const r = rng(9), cols = ['#eeeeee', '#30343c', '#b8382b', '#2f5f9e', '#a8adb5', '#f5f5f5', '#556070', '#d9c9a3'];
  for (const [c, br, raw] of D.road) {
    if (c > 2) continue; const f = dm(raw); const cum = [0];
    for (let i = 2; i < f.length; i += 2) cum.push(cum[cum.length - 1] + Math.hypot(f[i] - f[i - 2], f[i + 1] - f[i - 1]));
    const len = cum[cum.length - 1]; if (len < 200) continue;
    const pl = { f, cum, len }, n = Math.round(len / (c === 0 ? 120 : 200));
    for (let i = 0; i < n; i++) CARS.push({ pl, d: r() * len, v: (c === 0 ? 29 : 16) + r() * 6, col: cols[r() * cols.length | 0] });
  }
})();
// Taxibanen en -lanen als lijnstukken in een rooster van 60 m, om snel de dichtstbijzijnde middellijn te vinden.
const TGRID = new Map(), TG = 60;
(() => {
  for (const [w, lane, raw] of D.twy) {
    const f = dm(raw);
    for (let i = 0; i + 3 < f.length; i += 2) {
      const sg = [f[i], f[i + 1], f[i + 2], f[i + 3], w, lane];
      for (let gx = Math.floor((Math.min(sg[0], sg[2]) - 30) / TG); gx <= Math.floor((Math.max(sg[0], sg[2]) + 30) / TG); gx++)
        for (let gy = Math.floor((Math.min(sg[1], sg[3]) - 30) / TG); gy <= Math.floor((Math.max(sg[1], sg[3]) + 30) / TG); gy++) { const k = gx + ',' + gy; (TGRID.get(k) || TGRID.set(k, []).get(k)).push(sg); }
    }
  }
})();
// De dichtstbijzijnde middellijn binnen maxD meter: punt erop, richting, en de breedte van de baan.
function nearTwy(x, y, maxD, lanes = true) {
  const list = TGRID.get(Math.floor(x / TG) + ',' + Math.floor(y / TG)); if (!list) return null;
  let best = null, bd = maxD;
  for (const sg of list) {
    if (!lanes && sg[5]) continue;
    const r = distSeg(x, y, sg[0], sg[1], sg[2], sg[3]);
    if (r[0] < bd) { const L = Math.hypot(sg[2] - sg[0], sg[3] - sg[1]) || 1; bd = r[0]; best = { d: r[0], x: r[1], y: r[2], ux: (sg[2] - sg[0]) / L, uy: (sg[3] - sg[1]) / L, w: sg[4] }; }
  }
  return best;
}
// Waar een auto onder een taxibaan of baan door rijdt (de A4 en A5 onder de viaducten), tekenen we hem niet.
for (const pl of new Set(CARS.map((c) => c.pl))) {
  pl.hide = []; let from = null;
  for (let d = 0; d <= pl.len; d += 4) {
    const [x, y] = along(pl, d), tw = nearTwy(x, y, 40, false);
    let under = !!(tw && tw.d < tw.w / 2 + 2);
    if (!under) for (const r of RUNWAYS) { const q = distSeg(x, y, r.A.x, r.A.y, r.B.x, r.B.y); if (q[0] < r.w / 2 + 3) { under = true; break; } }
    if (under && from == null) from = d; else if (!under && from != null) { pl.hide.push([from - 3, d + 3]); from = null; }
  }
  if (from != null) pl.hide.push([from - 3, pl.len]);
}
function along(pl, d) { const { f, cum } = pl; let i = 1; while (i < cum.length - 1 && cum[i] < d) i++; const t = (d - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1); return [lerp(f[2 * i - 2], f[2 * i], t), lerp(f[2 * i - 1], f[2 * i + 1], t)]; }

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
function visibleTiles(pad = 0) {
  const pts = [unS(-pad, -pad - 300), unS(W + pad, -pad - 300), unS(-pad, H + pad), unS(W + pad, H + pad)];
  const x0 = Math.min(...pts.map(p => p.x)), x1 = Math.max(...pts.map(p => p.x)), y0 = Math.min(...pts.map(p => p.y)), y1 = Math.max(...pts.map(p => p.y));
  const out = []; for (const t of tiles.values()) if (t.x1 > x0 && t.x0 < x1 && t.y1 > y0 && t.y0 < y1) out.push(t);
  return out;
}
let litFaces = [];
function renderStatic(hq) {
  const c = sc; litFaces = [];
  c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = cloudColor(); c.fillRect(0, 0, cache.width, cache.height);
  aff(c); c.fillStyle = '#8fa45f'; c.beginPath(); c.arc(0, 0, D.radius, 0, 7); c.fill();
  const vis = visibleTiles(), groups = [BIG, ...vis], z = cam.zoom;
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
  let nb = 0; for (const t of vis) nb += t.blds.length;
  const near = hq && z > 0.42 && nb < 7000;
  const tl = vis.slice().sort((a, b) => depth(a.cx, a.cy) - depth(b.cx, b.cy));
  if (near) {
    const list = []; const [ux0, uy0] = [0, -200]; for (const t of tl) for (const b of t.blds) { const [sx, sy] = S(b.cx, b.cy); if (sx > -400 && sx < W + 400 && sy > -300 && sy < H + 600) list.push(b); }
    list.sort((a, b) => depth(a.cx, a.cy) - depth(b.cx, b.cy));
    const bridgesAt = BRIDGES.map(b => ({ ...b, d: depth((b.ax + b.bx) / 2, (b.ay + b.by) / 2) })).sort((a, b) => a.d - b.d);
    let bi = 0;
    for (const b of list) { const d = depth(b.cx, b.cy); while (bi < bridgesAt.length && bridgesAt[bi].d < d) drawBridge(c, bridgesAt[bi++]); drawBuilding(c, b); }
    while (bi < bridgesAt.length) drawBridge(c, bridgesAt[bi++]);
  } else {
    for (const t of tl) {
      const keys = Object.keys(t.bpaths).sort((a, b) => +a.split('|')[2] - +b.split('|')[2]);
      for (const k of keys) { const [roof, wall, hb] = k.split('|'), p = t.bpaths[k], h = +hb; aff(c, 0); c.fillStyle = shade(wall, 0.8); c.fill(p); if (h > 6) { aff(c, h * 0.5); c.fill(p); } aff(c, h); c.fillStyle = roof; c.fill(p); }
    }
    if (z > 0.2) { c.setTransform(DPR, 0, 0, DPR, 0, 0); for (const b of BRIDGES) drawBridge(c, b); }
  }
  // labels in de kaart
  c.setTransform(DPR, 0, 0, DPR, 0, 0);
  if (z > 0.06 && z < 0.9) for (const r of RUNWAYS) { const [sx, sy] = S((r.A.x + r.B.x) / 2 + r.fy * 70, (r.A.y + r.B.y) / 2 - r.fx * 70), pn = performance.now(), arr = r.ends.some((e) => inUse(e, 'arr', pn)), dep = r.ends.some((e) => inUse(e, 'dep', pn)); mapLabel(c, r.name + (arr ? ' ↓' : '') + (dep ? ' ↑' : ''), sx, sy, 10.5); }
  if (z > 1.1) for (const g of D.gate) { const [sx, sy] = S(g[0], g[1], 6); mapLabel(c, g[2], sx, sy, 9); }
  if (z > 0.25 && TOWER) { const [sx, sy] = S(TOWER.x, TOWER.y, TOWER.h + 12); mapLabel(c, t('tower'), sx, sy, 9.5); }
  // nacht
  if (night > 0.01) { c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = `rgba(10,16,40,${0.62 * night})`; c.fillRect(0, 0, cache.width, cache.height); }
  c.globalCompositeOperation = 'lighter';
  if (night > 0.01) {
    c.setTransform(DPR, 0, 0, DPR, 0, 0);
    for (const [a, b, cc, d, k] of litFaces) { c.fillStyle = `rgba(255,190,105,${0.3 * night * k})`; c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.lineTo(cc[0], cc[1]); c.lineTo(d[0], d[1]); c.closePath(); c.fill(); }
    // platformverlichting
    for (const s of STANDS) { if (((s.x * 13 + s.y * 7) | 0) % 3) continue; const [sx, sy] = S(s.x - s.fx * 40, s.y - s.fy * 40); const r = Math.max(6, 70 * z); const g = c.createRadialGradient(sx, sy, 0, sx, sy, r); g.addColorStop(0, `rgba(255,205,140,${0.2 * night})`); g.addColorStop(1, 'rgba(255,205,140,0)'); c.fillStyle = g; c.fillRect(sx - r, sy - r, 2 * r, 2 * r); }
  }
  drawLights(c);
  c.globalCompositeOperation = 'source-over';
}
function drawLights(c) {
  const a = 0.28 + 0.72 * night, s = clamp(cam.zoom * 2.4, 1.1, 3.4) * DPR, Z = cam.zoom * DPR;
  const A = cam.c * Z, B = cam.s * cam.tilt * Z, C = -cam.s * Z, Dd = cam.c * cam.tilt * Z, E = (W / 2 - cam.x * cam.zoom) * DPR, F = (H / 2 - cam.y * cam.zoom) * DPR;
  c.setTransform(1, 0, 0, 1, 0, 0);
  const minor = cam.zoom > 0.08, act = RUNWAYS.map((r) => rwActive(r)), any = act.some(Boolean);
  const dim = (i) => any && LRW[i / 3] >= 0 && !act[LRW[i / 3]]; // baan niet in gebruik
  for (let col = 0; col < LCOL.length; col++) {
    if (!minor && (col === 0 || col === 1 || col === 8)) continue;
    const white = col >= 2 && col <= 5, base = white ? 0.1 + 0.9 * night : a * (col === 0 ? 0.8 : 1);
    c.fillStyle = LCOL[col];
    for (const off of [false, true]) {
      c.globalAlpha = off ? base * 0.22 : base;
      for (let i = 0; i < LIGHTS.length; i += 3) { if (LIGHTS[i + 2] !== col || dim(i) !== off) continue; const x = LIGHTS[i], y = LIGHTS[i + 1]; const sx = A * x + C * y + E, sy = B * x + Dd * y + F; if (sx < -5 || sy < -5 || sx > cache.width + 5 || sy > cache.height + 5) continue; c.fillRect(sx - s / 2, sy - s / 2, s, s); }
    }
    if (night > 0.3) { c.globalAlpha = 0.18 * night; const g = s * 3; for (let i = 0; i < LIGHTS.length; i += 3) { if (LIGHTS[i + 2] !== col || dim(i)) continue; const x = LIGHTS[i], y = LIGHTS[i + 1]; const sx = A * x + C * y + E, sy = B * x + Dd * y + F; if (sx < -5 || sy < -5 || sx > cache.width + 5 || sy > cache.height + 5) continue; c.fillRect(sx - g / 2, sy - g / 2, g, g); } }
  }
  c.globalAlpha = 1;
}
function drawRunwayNumbers(c) {
  for (const code in ENDS) {
    const e = ENDS[code], num = code.slice(0, 2), let_ = code.slice(2);
    aff(c); c.save(); c.translate(e.T.x + e.fx * 75, e.T.y + e.fy * 75); c.rotate(Math.atan2(e.fx, -e.fy));
    c.fillStyle = '#efefec'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = 'bold 20px Helvetica,Arial,sans-serif';
    c.save(); c.scale(0.8, 1.5); c.fillText(num, 0, -6); if (let_) c.fillText(let_, 0, 12); c.restore(); c.restore();
  }
}
function quadP(c, a, b, cc, d) { c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.lineTo(cc[0], cc[1]); c.lineTo(d[0], d[1]); c.closePath(); }
function drawBuilding(c, b) {
  const f = b.f, n = f.length / 2, h = b.h, z = cam.zoom;
  const win = b.t === 8 ? 1 : b.t === 3 ? 0.8 : b.t === 1 ? 0.6 : b.t === 0 ? 0.35 : 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, px = f[2 * i], py = f[2 * i + 1], qx = f[2 * j], qy = f[2 * j + 1];
    const nx = b.sg * (qy - py), ny = -b.sg * (qx - px), L = Math.hypot(nx, ny) || 1;
    const vry = (nx * cam.s + ny * cam.c) / L; if (vry <= 0) continue;
    const vrx = (nx * cam.c - ny * cam.s) / L;
    const a = S(px, py, 0), bb = S(qx, qy, 0), cc = S(qx, qy, h), d = S(px, py, h);
    quadP(c, a, bb, cc, d); c.fillStyle = shade(b.wall, 0.76 + 0.2 * vrx + 0.06 * vry); c.fill();
    if (z > 0.7 && L > 3) {
      if (b.t === 8 && h > 6) { quadP(c, S(px, py, 2.5), S(qx, qy, 2.5), S(qx, qy, h - 2), S(px, py, h - 2)); c.fillStyle = shade('#46657f', 0.85 + 0.2 * vrx); c.fill(); }
      else if ((b.t === 3 || b.t === 1) && h > 5) { c.fillStyle = shade(b.t === 3 ? '#4f6378' : '#6c737c', 0.9 + 0.15 * vrx); for (let zz = 2; zz < h - 1.5; zz += 3.3) { quadP(c, S(px, py, zz), S(qx, qy, zz), S(qx, qy, zz + 1.3), S(px, py, zz + 1.3)); c.fill(); } }
    }
    if (win) litFaces.push([a, bb, cc, d, win]);
  }
  c.beginPath(); for (let i = 0; i < n; i++) { const [x, y] = S(f[2 * i], f[2 * i + 1], h); i ? c.lineTo(x, y) : c.moveTo(x, y); } c.closePath();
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
    for (let k = 0, tries = 0; k < nu && tries < 60; tries++) { const x = x0 + r() * (x1 - x0), y = y0 + r() * (y1 - y0); if (!inside(x, y)) continue; const w = 3 + r() * 5, l = 3 + r() * 7; units.push({ pts: [[-l, -w], [l, -w], [l, w], [-l, w]].map(([a, s]) => [x + ux * a / 2 + vx * s / 2, y + uy * a / 2 + vy * s / 2]), h: 1.5 + r() * 2.5 }); k++; }
    b.det = { panels: np ? panels : null, units };
  }
  if (b.det.panels) { aff(c, b.h + 0.3); c.fillStyle = '#2c3b52'; c.fill(b.det.panels); c.setTransform(DPR, 0, 0, DPR, 0, 0); }
  for (const u of b.det.units) {
    const pts = u.pts, top = b.h + u.h;
    for (let i = 0; i < 4; i++) { const p = pts[i], q = pts[(i + 1) % 4]; quadP(c, S(p[0], p[1], b.h), S(q[0], q[1], b.h), S(q[0], q[1], top), S(p[0], p[1], top)); c.fillStyle = '#9aa1a8'; c.fill(); }
    c.beginPath(); pts.forEach((p, i) => { const [x, y] = S(p[0], p[1], top); i ? c.lineTo(x, y) : c.moveTo(x, y); }); c.closePath(); c.fillStyle = '#d4d8dc'; c.fill();
  }
}
// Een prisma op een veelhoek (wereldmeters), met zichtbare zijkanten gearceerd naar het licht en optioneel een
// raamstrook (band: [kleur, z van, z tot]) op de lange zijden.
function polyPrism(c, pts, z0, z1, top, side, band) {
  let a = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; }
  const sg = a > 0 ? 1 : -1;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    const nx = sg * (q[1] - p[1]), ny = -sg * (q[0] - p[0]), L = Math.hypot(nx, ny) || 1;
    const vry = (nx * cam.s + ny * cam.c) / L; if (vry <= 0) continue;
    const f = 0.78 + 0.2 * ((nx * cam.c - ny * cam.s) / L) + 0.06 * vry;
    quadP(c, S(p[0], p[1], z0), S(q[0], q[1], z0), S(q[0], q[1], z1), S(p[0], p[1], z1)); c.fillStyle = shade(side, f); c.fill();
    if (band && L > 3) {
      const ex = (q[0] - p[0]) / L, ey = (q[1] - p[1]) / L, i0 = 0.5;
      quadP(c, S(p[0] + ex * i0, p[1] + ey * i0, band[1]), S(q[0] - ex * i0, q[1] - ey * i0, band[1]), S(q[0] - ex * i0, q[1] - ey * i0, band[2]), S(p[0] + ex * i0, p[1] + ey * i0, band[2]));
      c.fillStyle = shade(band[0], f); c.fill();
    }
  }
  c.beginPath(); pts.forEach((p, i) => { const [x, y] = S(p[0], p[1], z1); i ? c.lineTo(x, y) : c.moveTo(x, y); }); c.closePath();
  c.fillStyle = top; c.fill();
  if (cam.zoom > 1.2) { c.strokeStyle = 'rgba(40,46,56,.35)'; c.lineWidth = 0.6; c.stroke(); }
}
const boxPts = (cx, cy, ux, uy, len, wid) => { const vx = -uy, vy = ux, l = len / 2, w = wid / 2; return [[cx - ux * l - vx * w, cy - uy * l - vy * w], [cx + ux * l - vx * w, cy + uy * l - vy * w], [cx + ux * l + vx * w, cy + uy * l + vy * w], [cx - ux * l + vx * w, cy - uy * l + vy * w]]; };

// Een vliegtuigbrug: draaipunt op een kolom bij de gevel, een tunnel met raamstrook, een cabine bij de deur en een
// poot met wielen. Alles in meters en getekend van achter naar voor.
function drawBridge(c, b) {
  const dx = b.bx - b.ax, dy = b.by - b.ay, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L;
  if (cam.zoom < 0.35) { // ver weg: een lichte streep is genoeg
    const p = boxPts((b.ax + b.bx) / 2, (b.ay + b.by) / 2, ux, uy, L, 3);
    c.beginPath(); p.forEach(([x, y], i) => { const [a, bb] = S(x, y, 6.3); i ? c.lineTo(a, bb) : c.moveTo(a, bb); }); c.closePath(); c.fillStyle = '#d6d9dc'; c.fill();
    return;
  }
  const tA = 2.6, tB = L - 2.0, tl = Math.max(1, tB - tA), tm = (tA + tB) / 2;
  const at = (s) => [b.ax + ux * s, b.ay + uy * s];
  const legAt = at(tA + tl * 0.72);
  // schaduw op het platform
  const sh = 5.2, sx = SUN_SHIFT.x * sh, sy = SUN_SHIFT.y * sh;
  c.fillStyle = 'rgba(20,24,30,.22)';
  c.beginPath(); boxPts(...at(L / 2), ux, uy, L, 3.4).forEach(([x, y], i) => { const [a, bb] = S(x + sx, y + sy, 0); i ? c.lineTo(a, bb) : c.moveTo(a, bb); }); c.closePath(); c.fill();
  const parts = [
    { d: depth(...legAt), f: () => { polyPrism(c, boxPts(...legAt, ux, uy, 0.7, 0.7), 0.9, 3.6, '#5a5f66', '#4a4e55'); polyPrism(c, boxPts(...legAt, ux, uy, 1.2, 3.0), 0, 0.9, '#3e4248', '#33373c'); } },
    { d: depth(b.ax, b.ay), f: () => { polyPrism(c, boxPts(b.ax, b.ay, ux, uy, 0.9, 0.9), 0, 3.2, '#8a9098', '#7a8088'); polyPrism(c, ngonPts(b.ax, b.ay, 2.6, 10), 3.2, 6.8, '#cfd3d7', '#b4bac1'); } },
    { d: depth(...at(tm)), f: () => polyPrism(c, boxPts(...at(tm), ux, uy, tl, 3.0), 3.6, 6.3, '#dadde0', '#b8bec5', ['#4a5a6b', 4.6, 5.4]) },
    { d: depth(...at(L - 1.6)), f: () => polyPrism(c, boxPts(...at(L - 1.6), ux, uy, 3.2, 4.0), 3.3, 6.6, '#cdd1d5', '#a7aeb6', ['#3b4a5a', 4.4, 5.6]) },
  ];
  parts.sort((p, q) => p.d - q.d);
  for (const p of parts) p.f();
}
// Welke brug aan welk toestel vastzit. Een geparkeerd straalvliegtuig op een opstelplaats met een brug krijgt die brug
// aan zijn linker voordeur (deur 1L): die zit bij een smalle romp zo'n 14% van de lengte achter de neus, bij een brede
// zo'n 12,5%. Verandert er iets, dan wordt de vaste laag opnieuw getekend.
let dockKey = '';
function dockBridges() {
  const docked = new Map();
  for (const o of planes.values()) {
    const st = o.stand; if (!st || !st.bridge || !o.live || o.vehicle || !o.ground || o.gs > 2) continue;
    const sh = shapeFor(o.type); if (!'nwqr'.includes(sh.fam) || Math.hypot(o.bx - (st.x - st.fx * sh.L / 2), o.by - (st.y - st.fy * sh.L / 2)) > 3) continue;
    docked.set(st.bridge, o);
  }
  const key = [...docked].map(([b, o]) => b.stand.ref + ':' + o.type).sort().join();
  if (key === dockKey) return; dockKey = key;
  for (const b of BRIDGES) {
    if (!b.stand) continue;
    const o = docked.get(b); b.plane = o || null;
    if (!o) { b.bx = b.rx; b.by = b.ry; continue; }
    const st = b.stand, sh = shapeFor(o.type), d = sh.L * (sh.fam === 'w' || sh.fam === 'q' ? 0.125 : 0.14), r = sh.F.r * 1.18 + 0.3;
    b.bx = st.x - st.fx * d + st.fy * r; b.by = st.y - st.fy * d - st.fx * r;
  }
  dirty = true;
}
const ngonPts = (cx, cy, r, n) => { const a = []; for (let i = 0; i < n; i++) a.push([cx + Math.cos((i / n) * 2 * Math.PI) * r, cy + Math.sin((i / n) * 2 * Math.PI) * r]); return a; };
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
  // Meer maatschappijen die op Schiphol komen (kleuren benaderd: romp, staart, motoren).
  TFL: ['TUI fly', '#f6f7f9', '#71c5e8', '#71c5e8', null], TOM: ['TUI Airways', '#f6f7f9', '#71c5e8', '#71c5e8', null], CFG: ['Condor', '#f6f7f9', '#f9b000', '#f9b000', null],
  AMX: ['Aeroméxico', '#f6f7f9', '#0b2343', '#0b2343', null], TSC: ['Air Transat', '#f6f7f9', '#0d3e7a', '#0d3e7a', null], WJA: ['WestJet', '#f6f7f9', '#00aaa5', '#00aaa5', null],
  SLM: ['Surinam Airways', '#f6f7f9', '#1c8c3c', '#1c8c3c', null], AEA: ['Air Europa', '#f6f7f9', '#003f87', '#003f87', null], IBS: ['Iberia Express', '#f6f7f9', '#d7192d', '#f4b400', null],
  ITY: ['ITA Airways', '#f6f7f9', '#0d1e5b', '#0d1e5b', null], VOE: ['Volotea', '#f6f7f9', '#3b3b3b', '#3b3b3b', null], KMM: ['KM Malta Airlines', '#f6f7f9', '#d71920', '#d71920', null],
  DLA: ['Air Dolomiti', '#f6f7f9', '#0a1d3d', '#0a1d3d', null], ASL: ['Air Serbia', '#f6f7f9', '#0d2d6c', '#0d2d6c', null], NOZ: ['Norwegian', '#f6f7f9', '#d81939', '#d81939', null],
  EFW: ['BA Euroflyer', '#f6f7f9', '#c8102e', '#0b2a6b', null], EAI: ['Aer Lingus Regional', '#f6f7f9', '#00826a', '#00826a', null], TAR: ['Tunisair', '#f6f7f9', '#e30613', '#e30613', null],
  MAC: ['Air Arabia Maroc', '#f6f7f9', '#e31e24', '#e31e24', null], ETH: ['Ethiopian', '#f6f7f9', '#0f8a3c', '#0f8a3c', null], GFA: ['Gulf Air', '#f6f7f9', '#8b1e3f', '#c9a227', null],
  OMA: ['Oman Air', '#f6f7f9', '#9a7d4b', '#9a7d4b', null], RJA: ['Royal Jordanian', '#f6f7f9', '#1a1a1a', '#1a1a1a', null], MEA: ['Middle East Airlines', '#f6f7f9', '#00843d', '#00843d', null],
  KZR: ['Air Astana', '#f6f7f9', '#a07c3b', '#a07c3b', null], UZB: ['Uzbekistan Airways', '#f6f7f9', '#0f4c8a', '#0f4c8a', null], AHY: ['Azerbaijan Airlines', '#f6f7f9', '#0099cc', '#0099cc', null],
  AIC: ['Air India', '#f6f7f9', '#c8102e', '#7a1f5c', null], THA: ['Thai Airways', '#f6f7f9', '#5b2a86', '#5b2a86', null], MAS: ['Malaysia Airlines', '#f6f7f9', '#0d2c6c', '#0d2c6c', null],
  GIA: ['Garuda Indonesia', '#f6f7f9', '#0c6c8c', '#0c6c8c', null], EVA: ['EVA Air', '#f6f7f9', '#00704a', '#00704a', null], AAR: ['Asiana', '#f6f7f9', '#7d6b5d', '#7d6b5d', null],
  CSN: ['China Southern', '#f6f7f9', '#5aa0d8', '#5aa0d8', null], CSG: ['Shandong Airlines', '#f6f7f9', '#c8102e', '#1b3e8f', null], CHH: ['Hainan Airlines', '#f6f7f9', '#c8102e', '#c8102e', null],
  CXA: ['Xiamen Air', '#f6f7f9', '#0b5aa6', '#0b5aa6', null], DHK: ['DHL', '#ffcc00', '#ffcc00', '#ffcc00', null], BCS: ['DHL', '#ffcc00', '#ffcc00', '#ffcc00', null],
  GEC: ['Lufthansa Cargo', '#f6f7f9', '#0a1d3d', '#0a1d3d', null], CKS: ['Kalitta Air', '#f6f7f9', '#b21f2d', '#b21f2d', null], ABR: ['ASL Airlines', '#f6f7f9', '#00508f', '#00508f', null],
  TAY: ['ASL Airlines', '#f6f7f9', '#00508f', '#00508f', null], ICV: ['Cargolux Italia', '#f6f7f9', '#1b3e8f', '#d0d4da', null], NCA: ['Nippon Cargo', '#f6f7f9', '#004aa5', '#004aa5', null],
  CAO: ['Air China Cargo', '#f6f7f9', '#c8102e', '#d0d4da', null], CKK: ['China Cargo', '#f6f7f9', '#c8102e', '#1b3e8f', null], SQC: ['Singapore Cargo', '#f6f7f9', '#f0a500', '#123c78', null],
  AZQ: ['Silk Way West', '#f6f7f9', '#1d4e9e', '#1d4e9e', null],
};
const livOf = cs => { const l = LIV[(cs || '').slice(0, 3)]; return l ? { name: l[0], short: (l[0].split(' ')[0] || '').toUpperCase(), body: l[1], tail: l[2], eng: l[3], roof: l[4] } : { name: '', short: '', body: '#f2f4f6', tail: '#8a93a6', eng: '#b9bfc7', roof: null }; };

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
    if (!o.vehicle && ground) pushback(o, p, now);
    if (!o.vehicle && !o.push && (o.parked || (ground && (a.gs || 0) < 3))) snapToStand(o);
    o.rawX = p.x; o.rawY = p.y;
  }
  for (const [id, o] of planes) if (o.live && now - o.seen > 30000) planes.delete(id);
}
// Pushback: een toestel dat achteruit van zijn opstelplaats rijdt, wordt geduwd. ADS-B geeft dan soms de
// bewegingsrichting en soms de neusrichting; we kijken daarom naar hoe het echt beweegt. De neus blijft van de
// beweging af wijzen, er komt een duwtrekker voor de neus, en de trekker blijft nog even staan als het toestel zelf
// gaat rijden.
function pushback(o, p, now) {
  const st = o.stand; if (!st) return;
  const half = shapeFor(o.type).L / 2, back = -((p.x - st.x) * st.fx + (p.y - st.y) * st.fy) - half; // meters achteruit van de parkeerplek
  if (!o.push) {
    if (o.gs >= 1 && o.gs < 12 && back > 4 && back < 120) o.pushVotes = (o.pushVotes || 0) + 1; else o.pushVotes = 0;
    if (o.pushVotes >= 2) { o.push = { t0: now }; o.nose = Math.atan2(st.fx, -st.fy); o.pushVotes = 0; }
    else return;
  }
  const dx = p.x - (o.rawX ?? p.x), dy = p.y - (o.rawY ?? p.y), d = Math.hypot(dx, dy), mv = Math.atan2(dx, -dy);
  if (d > 0.8) { if (Math.cos(mv - o.nose) > 0.5) return endPush(o, now); o.nose = mv + Math.PI; }
  o.trk = o.nose + Math.PI; // vooruitrekenen in de richting waarin het rijdt
  if (o.gs > 12 || back > 180 || now - o.push.t0 > 8 * 60000) endPush(o, now);
}
function endPush(o, now) {
  const L = shapeFor(o.type).L, h = o.nose ?? o.hdg;
  o.tug = { x: o.x + Math.sin(h) * (L / 2 + 5), y: o.y - Math.cos(h) * (L / 2 + 5), hdg: h, until: now + 25000 };
  o.push = null; o.stand = null;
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
}
function updateLive(o, dt, now) {
  const t = Math.min(20, (now - o.bt) / 1000), mv = o.gsms > (o.ground ? 1.5 : 0);
  let px = o.bx + (mv ? Math.sin(o.trk) * o.gsms * t : 0), py = o.by - (mv ? Math.cos(o.trk) * o.gsms * t : 0);
  const pz = o.ground ? 0 : Math.max(0, o.bz + o.vr * t);
  // Taxiën: op de gele middellijn blijven, met de neus langs de lijn (behalve in een bocht die de lijn niet volgt).
  o.line = null;
  if (o.ground && !o.push && !o.vehicle && o.gs > 3 && o.gs < 40) {
    const s = nearTwy(px, py, 18);
    if (s) { const a = Math.atan2(s.ux, -s.uy), h = Math.cos(a - o.trk) >= 0 ? a : a + Math.PI; if (Math.cos(h - o.trk) > 0.87) { px = s.x; py = s.y; o.line = h; } }
  }
  const k = 1 - Math.exp(-dt * 2.5);
  o.x = lerp(o.x, px, k); o.y = lerp(o.y, py, k); o.altm = lerp(o.altm, pz, k);
  const tgt = o.push ? o.nose : o.line ?? o.trk;
  if (mv || !o.ground || o.push) o.hdg += (((tgt - o.hdg + Math.PI * 3) % (Math.PI * 2)) - Math.PI) * k;
}
async function poll() {
  try {
    const r = await fetch('api/planes', { cache: 'no-store' }); if (!r.ok) throw 0;
    const j = await r.json(); if (!j.src) throw 0;
    liveSrc = j.src; liveFails = 0;
    if (mode !== 'live') { for (const [id, o] of planes) if (!o.live) planes.delete(id); mode = 'live'; }
    ingest(j.ac || []);
  } catch (e) { if (++liveFails >= 2 && mode !== 'sim') { mode = 'sim'; for (const [id, o] of planes) if (o.live) planes.delete(id); seedSim(); } }
  setTimeout(poll, mode === 'sim' ? 30000 : 3000);
}
// routes (adsbdb via server), langzaam op de achtergrond
const routes = new Map(), routeQ = [];
function wantRoute(cs) { if (!cs || routes.has(cs) || mode !== 'live' || !/^[A-Z]{3}\d/.test(cs)) return; routes.set(cs, undefined); routeQ.push(cs); }
async function routeWorker() {
  const cs = routeQ.shift();
  if (cs) { try { const j = await (await fetch('api/route?cs=' + encodeURIComponent(cs))).json(); routes.set(cs, j && j.flightroute ? j.flightroute : null); } catch (e) { routes.set(cs, null); } if (selected && selected.call === cs) fillCard(true); flightsDirty = true; }
  setTimeout(routeWorker, cs ? 450 : 1000);
}
const acInfo = new Map();
async function wantAircraft(hex) { if (!hex || acInfo.has(hex)) return; acInfo.set(hex, undefined); try { const j = await (await fetch('api/aircraft?hex=' + hex)).json(); acInfo.set(hex, j && j.aircraft ? j.aircraft : null); } catch (e) { acInfo.set(hex, null); } if (selected && selected.hex === hex) fillCard(true); }

// simulatie (zonder server)
let simT = 0, simNext = 0, simN = 0;
// Elke maatschappij met haar eigen toestellen, bestemmingen vanaf Schiphol en registratieprefix, zodat de simulatie klopt.
const SIM_CITY = { LHR: ['Londen', 'London'], LGW: ['Londen', 'London'], CDG: ['Parijs', 'Paris'], BCN: ['Barcelona', 'Barcelona'], JFK: ['New York', 'New York'], ATL: ['Atlanta', 'Atlanta'], DTW: ['Detroit', 'Detroit'], DXB: ['Dubai', 'Dubai'], CPH: ['Kopenhagen', 'Copenhagen'], OSL: ['Oslo', 'Oslo'], FRA: ['Frankfurt', 'Frankfurt'], MUC: ['München', 'Munich'], LIS: ['Lissabon', 'Lisbon'], OPO: ['Porto', 'Porto'], HKG: ['Hongkong', 'Hong Kong'], ZRH: ['Zürich', 'Zurich'], MAD: ['Madrid', 'Madrid'], AGP: ['Málaga', 'Málaga'], ALC: ['Alicante', 'Alicante'], BSL: ['Bazel', 'Basel'], MIA: ['Miami', 'Miami'], NBO: ['Nairobi', 'Nairobi'], BLL: ['Billund', 'Billund'], BRS: ['Bristol', 'Bristol'] }; // [nl, en]
const simCity = (code) => (SIM_CITY[code] ? SIM_CITY[code][lang === 'nl' ? 0 : 1] : code);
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
  const [al, types, dests, regp] = SIM_AL[Math.random() * SIM_AL.length | 0], code3 = dests[Math.random() * dests.length | 0];
  const o = { id: 'sim' + (simN++), live: false, kind, e, s: kind === 'arr' ? -16000 + progress * 16000 : progress * 9000, v: kind === 'arr' ? 72 : progress > 0 ? 80 : 0, call: al + (100 + Math.random() * 1800 | 0), type: types[Math.random() * types.length | 0], reg: regp + (regp === 'N8' ? String(10 + Math.random() * 89 | 0) + 'DN' : rndCh(5 - regp.replace('-', '').length)), altm: 0, trail: [], alpha: 1, hdg: Math.atan2(e.fx, -e.fy), simRoute: kind === 'arr' ? [code3, 'AMS'] : ['AMS', code3] };
  planes.set(o.id, o);
}
function seedSim() { simPlane('arr', '18R', 0.25); simPlane('arr', '06', 0.6); simPlane('arr', '18R', 0.85); simPlane('dep', '24', 0.3); simPlane('dep', '36L', 0.05); }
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
      if (o.rwy) {
        o.prevKind = o.rwyKind;
        // een landing telt bij de laatste 600 voet of op de baan, een start zodra het toestel los is
        const key = code + o.rwyKind;
        if (o.logged !== key && (o.rwyKind === 'arr' ? o.ground || o.ft < 600 : !o.ground)) { o.logged = key; MOVES.push({ code, kind: o.rwyKind, t: Date.now(), call: o.call }); }
        break;
      }
    }
  }
}
const MOVES = []; // landingen en starts van het afgelopen uur, zoals we ze zagen
setInterval(() => { while (MOVES.length && Date.now() - MOVES[0].t > 3600000) MOVES.shift(); }, 60000);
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
}
const fog = document.createElement('canvas'), fc = fog.getContext('2d');
async function loadWx() {
  try {
    const r = await fetch('https://api.open-meteo.com/v1/forecast?latitude=52.31&longitude=4.76&current=temperature_2m,wind_speed_10m,wind_direction_10m,cloud_cover,precipitation,weather_code,visibility&wind_speed_unit=kn&timezone=Europe%2FAmsterdam');
    WX = (await r.json()).current; loadWx.failed = false;
  } catch (e) { loadWx.failed = true; }
  showWx();
  buildClouds(); dirty = true;
  setTimeout(loadWx, 10 * 60 * 1000);
}
function wxDesc(c) { if (c == null) return ''; return t(c === 0 ? 'wx0' : c <= 2 ? 'wx1' : c === 3 ? 'wx3' : c <= 48 ? 'wx45' : c <= 57 ? 'wx51' : c <= 67 ? 'wx61' : c <= 77 ? 'wx71' : c <= 82 ? 'wx80' : 'wx95'); }
function showWx() { $('wx').textContent = WX ? `${Math.round(WX.temperature_2m)}° · ${wxDesc(WX.weather_code)} · ${String(Math.round(WX.wind_direction_10m)).padStart(3, '0')}°/${Math.round(WX.wind_speed_10m)} kt` : t(loadWx.failed ? 'wxNA' : 'loading'); }
function drawClouds(c, dt) {
  if (cloudMode === 'off') return;
  const R0 = holeR(), sets = night > 0.5 ? PUFF.night : PUFF.day, col = hex2rgb(CLOUD_DAY).map((v, i) => lerp(v, hex2rgb(CLOUD_NIGHT)[i], night) | 0);
  c.setTransform(DPR, 0, 0, DPR, 0, 0);
  // dichte deken buiten het gat
  const rx = cam.zoom;
  // mistdeken met een zacht gat in de vorm van het vliegveld
  if (fog.width !== cv.width || fog.height !== cv.height) { fog.width = cv.width; fog.height = cv.height; }
  fc.setTransform(1, 0, 0, 1, 0, 0); fc.globalCompositeOperation = 'source-over'; fc.clearRect(0, 0, fog.width, fog.height);
  fc.fillStyle = `rgb(${col})`; fc.fillRect(0, 0, fog.width, fog.height);
  fc.globalCompositeOperation = 'destination-out'; fc.setTransform(DPR, 0, 0, DPR, 0, 0);
  for (const p of HOLE) {
    const [sx, sy] = S(p.x, p.y, 500), r1 = R0 * p.w * rx * 1.5;
    fc.save(); fc.translate(sx, sy); fc.scale(1, cam.tilt);
    const g = fc.createRadialGradient(0, 0, r1 * 0.6, 0, 0, r1); g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    fc.fillStyle = g; fc.fillRect(-r1, -r1, 2 * r1, 2 * r1); fc.restore();
  }
  c.setTransform(1, 0, 0, 1, 0, 0); c.drawImage(fog, 0, 0); c.setTransform(DPR, 0, 0, DPR, 0, 0);
  // pluizige rand
  const items = [];
  for (const p of ring) items.push([depth(p.x, p.y), p.x, p.y, p]);
  for (const p of inner) { p.x += dt * 4; items.push([depth(p.x, p.y), p.x, p.y, p]); }
  items.sort((a, b) => a[0] - b[0]);
  for (const [, x, y, p] of items) {
    const [sx, sy] = S(x, y, p.z), w = p.s * rx * 2, h = w * (0.45 + cam.tilt * 0.35);
    if (sx + w < 0 || sx - w > W || sy + h < 0 || sy - h > H) continue;
    c.globalAlpha = p.inner ? 0.4 : 0.95; c.drawImage(sets[p.v], sx - w / 2, sy - h / 2, w, h);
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
let tLast = performance.now(), tNow = 0, lastKey = '', lastChange = 0, hqDone = false, flightsDirty = true, lastDetect = 0;
const screenPlanes = [];
function frame(now) {
  const dt = Math.min(0.1, (now - tLast) / 1000); tLast = now; tNow = now / 1000;
  if (mode === 'sim') { simT += dt; if (simT > simNext) { const k = Math.random(); if (k < 0.5) simPlane('arr', Math.random() < 0.6 ? '18R' : '06'); else simPlane('dep', Math.random() < 0.55 ? '24' : '36L'); simNext = simT + 22 + Math.random() * 30; } }
  for (const o of planes.values()) {
    if (o.live) updateLive(o, dt, now); else updateSim(o, dt);
    if (!o.ground && o.altm > 5) { const t = o.trail, l = t[t.length - 1]; if (!l || Math.hypot(l.x - o.x, l.y - o.y) > 150) { t.push({ x: o.x, y: o.y, z: o.altm }); if (t.length > 80) t.shift(); } }
    if (o.live) wantRoute(o.call);
  }
  if (now - lastDetect > 1000) { detectRunways(now); dockBridges(); lastDetect = now; }
  for (const car of CARS) { car.d += car.v * dt; if (car.d > car.pl.len) car.d = 0; }
  const alt = sunAlt(Date.now(), 52.31, 4.76), tgt = lightMode === 'day' ? 0 : lightMode === 'night' ? 1 : clamp((4 - alt) / 10, 0, 1);
  const nn = lerp(night, tgt, 1 - Math.exp(-dt * 3)); if (Math.abs(nn - night) > 0.0005) night = nn;

  if (tvMode) tvTick(now);
  if (camT.rot != null) { cam.rot = lerp(cam.rot, camT.rot, 1 - Math.exp(-dt * 5)); if (Math.abs(cam.rot - camT.rot) < 0.0005) { cam.rot = camT.rot; camT.rot = null; } }
  if (tvMode) cam.rot += dt * 0.015;
  if (camT.zoom != null) { cam.zoom = Math.exp(lerp(Math.log(cam.zoom), Math.log(camT.zoom), 1 - Math.exp(-dt * 2.5))); if (Math.abs(cam.zoom / camT.zoom - 1) < 0.002) { cam.zoom = camT.zoom; camT.zoom = null; } }
  camTrig();
  if (follow && selected && planes.has(selected.id)) { const [rx, ry] = view(selected.x, selected.y, selected.altm * ZS); const k = 1 - Math.exp(-dt * 3); cam.x = lerp(cam.x, rx, k); cam.y = lerp(cam.y, ry, k); }
  else if (camT.x != null) { const k = 1 - Math.exp(-dt * 3); cam.x = lerp(cam.x, camT.x, k); cam.y = lerp(cam.y, camT.y, k); if (Math.hypot(cam.x - camT.x, cam.y - camT.y) < 0.5) camT.x = camT.y = null; }

  const key = [cam.x.toFixed(1), cam.y.toFixed(1), cam.zoom.toFixed(5), cam.rot.toFixed(4), cam.tilt.toFixed(4), W, H, (night * 60) | 0].join();
  if (key !== lastKey || dirty) { lastKey = key; dirty = false; lastChange = now; hqDone = false; renderStatic(false); }
  else if (!hqDone && now - lastChange > 160) { hqDone = true; renderStatic(true); }

  ctx.setTransform(1, 0, 0, 1, 0, 0); if (cache.width && cache.height) ctx.drawImage(cache, 0, 0); // bij het opstarten kan het venster nog 0 groot zijn
  drawDynamic(dt);
  if (!drawUI.t || now - drawUI.t > 500) { drawUI.t = now; drawUI(); }
  requestAnimationFrame(frame);
}
// ── 3D-vliegtuigen: sprites uit planes/ (gerenderd door tinyams/render/planes.mjs, camera op 40°) ──
const SPR = {};
(async () => {
  try {
    const idx = await (await fetch('planes/index.json')).json();
    const ld = (s) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = s; });
    await Promise.all(Object.entries(idx).map(async ([f, info]) => {
      const [base, mask, shadow] = await Promise.all([ld(`planes/${f}.webp`), ld(`planes/${f}-mask.png`), ld(`planes/${f}-shadow.webp`)]);
      SPR[f] = { ...info, base, mask, shadow, cache: new Map() };
    }));
  } catch (e) { console.warn('vliegtuig-sprites niet geladen', e); }
})();
const rgbOf = (h) => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const light = (h) => { const [r, g, b] = rgbOf(h); return r * 0.3 + g * 0.59 + b * 0.11 > 215; };
// Eén richting van een familie in de kleuren van een maatschappij, één keer geschilderd en bewaard.
function spriteFrame(fam, i, liv) {
  const s = SPR[fam], body = liv.roof || (light(liv.body) ? null : liv.body), key = i + liv.tail + liv.eng + body;
  let c = s.cache.get(key); if (c) return c;
  const w = s.frameW, h = s.frameH, sx = (i % s.cols) * w, sy = Math.floor(i / s.cols) * h;
  c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(s.base, sx, sy, w, h, 0, 0, w, h);
  const m = document.createElement('canvas').getContext('2d', { willReadFrequently: true }); m.canvas.width = w; m.canvas.height = h; m.drawImage(s.mask, sx, sy, w, h, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h), mk = m.getImageData(0, 0, w, h).data, d = px.data;
  const T = rgbOf(liv.tail), E = rgbOf(liv.eng || '#c3c9d0'), B = body ? rgbOf(body) : null;
  for (let k = 0; k < d.length; k += 4) {
    if (!mk[k + 3]) continue;
    const col = mk[k] > 128 ? T : mk[k + 2] > 128 ? E : mk[k + 1] > 128 ? B : null; if (!col) continue;
    const sh = Math.min(1.15, (d[k] + d[k + 1] + d[k + 2]) / (3 * 228)), g0 = (col[0] + col[1] + col[2]) / 3;
    for (let q = 0; q < 3; q++) d[k + q] = Math.min(255, (col[q] * 0.82 + g0 * 0.18) * sh * 0.94);
  }
  g.putImageData(px, 0, 0);
  if (s.cache.size > 600) s.cache.clear();
  s.cache.set(key, c);
  return c;
}
// Welke van de 32 richtingen: koers ten opzichte van de kijkrichting van de camera (die kijkt naar azimut -rot).
const frameIndex = (s, hdg, rot) => ((Math.round(((hdg + rot) / rad + 45) / (360 / s.headings)) % s.headings) + s.headings) % s.headings;
const SUN_SHIFT = { x: -Math.sin(250 * rad) / Math.tan(40 * rad), y: Math.cos(250 * rad) / Math.tan(40 * rad) }; // schaduw per meter hoogte
function drawSpritePlane(c, o, x, y, z, hdg, k, liv, v = cam, alpha = 1, gz = 0) { // gz: hoogte van de grond eronder (een dak)
  const sh = shapeFor(o.type), s = SPR[sh.fam]; if (!s) return false;
  const m = v.zoom * (sh.L / s.L) * k / s.pxPerM; // schermpixels per spritepixel
  const i = frameIndex(s, hdg, v.rot), w = s.frameW * m, h = s.frameH * m;
  c.setTransform(v.dpr || DPR, 0, 0, v.dpr || DPR, 0, 0);
  c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
  if (z - gz < 600) { // schaduw op de grond, van de zon af, vager naarmate het toestel hoger vliegt
    const h = z - gz, so = Math.min(h, 400) * 0.35, [gx, gy] = S(x + SUN_SHIFT.x * so, y + SUN_SHIFT.y * so, gz, v);
    c.globalAlpha = alpha * (h < 2 ? 0.32 : clamp(0.26 - h / 2500, 0.06, 0.26));
    c.drawImage(s.shadow, (i % s.cols) * s.frameW, Math.floor(i / s.cols) * s.frameH, s.frameW, s.frameH, gx - s.ax * m, gy - s.ay * m, w, h);
  }
  const [sx, sy] = S(x, y, z, v);
  c.globalAlpha = alpha;
  c.drawImage(spriteFrame(sh.fam, i, liv), sx - s.ax * m, sy - s.ay * m, w, h);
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
// (een pier met het toestel erachter) tekenen we daarom opnieuw, over het toestel heen.
function redrawOccluders(c, list) {
  if (cam.zoom < 0.42) return;
  const ground = list.filter((o) => o.ground && !o.vehicle && o.sx != null && o.sx > -100 && o.sx < W + 100 && o.sy > -100 && o.sy < H + 100);
  if (!ground.length) return;
  const vis = visibleTiles(), picked = new Set();
  for (const o of ground) {
    const d0 = depth(o.x, o.y), reach = shapeFor(o.type).Sp * 0.6 + 12;
    for (const tile of vis) for (const b of tile.blds) {
      if (picked.has(b) || b.h < 3) continue;
      if (Math.hypot(b.cx - o.x, b.cy - o.y) > reach + Math.sqrt(b.area)) continue;
      if (depth(b.cx, b.cy) > d0 + 2) picked.add(b);
    }
  }
  // een brug die vóór zijn toestel langs loopt, hoort er ook overheen
  const front = [];
  for (const o of ground) for (const b of BRIDGES) if (b.plane === o && depth((b.ax + b.bx) / 2, (b.ay + b.by) / 2) > depth(o.x, o.y)) front.push(b);
  if (!picked.size && !front.length) return;
  const keep = litFaces; litFaces = [];
  c.setTransform(DPR, 0, 0, DPR, 0, 0);
  const items = [...[...picked].map((b) => [depth(b.cx, b.cy), () => drawBuilding(c, b)]), ...front.map((b) => [depth((b.ax + b.bx) / 2, (b.ay + b.by) / 2), () => drawBridge(c, b)])];
  for (const [, f] of items.sort((a, b) => a[0] - b[0])) { c.setTransform(DPR, 0, 0, DPR, 0, 0); f(); }
  litFaces = keep;
}

// ───────────────────────── grondpersoneel ─────────────────────────
// Kleine dingen rond de toestellen: de duwtrekker en twee vleugelwachters bij een pushback, een marshaller op een
// opstelplaats zonder brug, wat dienstwagens bij een geparkeerd toestel, en crashtenders bij de drie brandweerposten
// van Schiphol (posities uit OpenStreetMap). Geschatte decoratie, net als de auto's.
const FIRE = [[52.30061, 4.77445], [52.3366, 4.71476], [52.31916, 4.75312]].map(([la, lo]) => {
  const c = P(la, lo); let best = [1e9, 0, 0];
  for (const g of TWYS) for (let i = 0; i + 3 < g.length; i += 2) { const r = distSeg(c.x, c.y, g[i], g[i + 1], g[i + 2], g[i + 3]); if (r[0] < best[0]) best = r; }
  const L = Math.hypot(best[1] - c.x, best[2] - c.y) || 1, ux = (best[1] - c.x) / L, uy = (best[2] - c.y) / L;
  const bld = BLDS.find((b) => pipF(c.x, c.y, b.f)); let out = 18; // uit het gebouw, naar de taxibaan toe
  if (bld) { out = 4; while (out < 80 && pipF(c.x + ux * out, c.y + uy * out, bld.f)) out += 2; out += 10; }
  return [-7, 0, 7].map((k) => ({ x: c.x + ux * out - uy * k, y: c.y + uy * out + ux * k, hdg: Math.atan2(ux, -uy) }));
}).flat();
const hash01 = (s, k) => { let h = 2166136261 ^ k; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return ((h >>> 0) % 1000) / 1000; };
// Een voertuigje van bovenaf (meters), in de stijl van de dienstwagens: schaduw, bak, cabine, zwaailicht.
function gse(c, x, y, hdg, len, wid, col, cab, beacon) {
  aff(c, 0.9); c.translate(x, y); c.rotate(hdg - Math.PI / 2);
  c.fillStyle = 'rgba(0,0,0,.26)'; c.beginPath(); c.roundRect(-len / 2 + 0.4, -wid / 2 + 0.3, len, wid, 0.4); c.fill();
  c.fillStyle = col; c.beginPath(); c.roundRect(-len / 2, -wid / 2, len, wid, 0.4); c.fill();
  c.strokeStyle = 'rgba(40,40,40,.45)'; c.lineWidth = 0.12; c.stroke();
  if (cab) { c.fillStyle = cab; c.fillRect(len / 2 - Math.min(2, len * 0.3), -wid / 2 + 0.2, Math.min(1.6, len * 0.25), wid - 0.4); }
  if (beacon && (tNow * 2.2) % 1 < 0.5) { c.fillStyle = beacon; c.fillRect(-0.3, -0.3, 0.6, 0.6); }
}
// Een mensje in een geel hesje; met lichtstaven (marshaller) of met een arm omhoog (vleugelwacht).
function person(c, x, y, wave, z = 0, camera = false, vest = '#e8f03a') {
  c.setTransform(DPR, 0, 0, DPR, 0, 0);
  const [fx, fy] = S(x, y, z), [hx, hy] = S(x, y, z + 1.75), [sx, sy] = S(x, y, z + 1.35), px = Math.max(1, cam.zoom);
  c.lineCap = 'round'; c.strokeStyle = 'rgba(0,0,0,.25)'; c.lineWidth = 0.5 * px; c.beginPath(); c.moveTo(fx, fy); c.lineTo(fx + 0.9 * px, fy + 0.4 * px); c.stroke();
  c.strokeStyle = '#2b3140'; c.lineWidth = 0.4 * px; c.beginPath(); c.moveTo(fx, fy); c.lineTo(sx, sy); c.stroke();
  c.strokeStyle = vest; c.lineWidth = 0.55 * px; c.beginPath(); c.moveTo(fx, (fy + sy) / 2); c.lineTo(sx, sy); c.stroke();
  c.fillStyle = '#e9c6a5'; c.beginPath(); c.arc(hx, hy, 0.22 * px, 0, 7); c.fill();
  if (camera) { c.fillStyle = '#20242c'; c.fillRect(hx - 0.3 * px, hy - 0.15 * px, 0.6 * px, 0.4 * px); }
  if (wave != null) {
    const a = Math.sin(tNow * 3 + wave) * 0.6;
    c.strokeStyle = '#ff7a1a'; c.lineWidth = 0.22 * px;
    for (const sg of [-1, 1]) { c.beginPath(); c.moveTo(sx + sg * 0.25 * px, sy); c.lineTo(sx + sg * (0.5 + 0.4 * Math.cos(a)) * px, sy - (0.5 + 0.6 * Math.sin(a + sg)) * px); c.stroke(); }
  }
}
function drawGroundCrew(c) {
  if (cam.zoom < 0.7) return;
  const now = performance.now(), near = (x, y) => { const [sx, sy] = S(x, y); return sx > -40 && sy > -40 && sx < W + 40 && sy < H + 40; };
  for (const f of FIRE) if (near(f.x, f.y)) gse(c, f.x, f.y, f.hdg, 12, 3, '#c8261e', '#2a3340', null);
  for (const o of planes.values()) {
    if (!o.live || o.vehicle || !o.ground || !near(o.x, o.y)) continue;
    const sh = shapeFor(o.type), hx = Math.sin(o.hdg), hy = -Math.cos(o.hdg), rx = -hy, ry = hx, L = sh.L, R = sh.F.r * 1.18;
    const at = (u, v) => [o.x + hx * u + rx * v, o.y + hy * u + ry * v];
    if (o.push) { // trekker onder de neus, vleugelwachters bij de vleugeltips
      gse(c, ...at(L / 2 + 2.6, 0), o.hdg + Math.PI, 6.2, 2.9, '#f2c230', '#2a3340', '#ff9f1a');
      if (cam.zoom > 1.2 && now - o.push.t0 < 90000) for (const sg of [-1, 1]) person(c, ...at(-L * 0.05, sg * (sh.Sp / 2 + 2)), null);
      continue;
    }
    if (o.tug && now < o.tug.until) gse(c, o.tug.x, o.tug.y, o.tug.hdg, 6.2, 2.9, '#f2c230', '#2a3340', '#ff9f1a');
    const st = o.stand, parked = st && o.gs < 2;
    // marshaller: op een opstelplaats zonder brug, als het toestel aan komt rijden en nog even daarna
    if (st && !st.bridge && cam.zoom > 1.2) {
      const dist = Math.hypot(o.x - st.x, o.y - st.y), facing = hx * st.fx + hy * st.fy;
      if (parked) o.parkedAt ??= now; else o.parkedAt = null;
      if ((!parked && o.gs < 15 && dist < 90 && facing > 0.85) || (parked && now - o.parkedAt < 60000)) person(c, st.x + st.fx * 7, st.y + st.fy * 7, 0);
    }
    if (!parked || !'nwqr'.includes(sh.fam) || cam.zoom < 1) continue;
    // dienstwagens bij een geparkeerd toestel: bagageband achter rechts, catering voor rechts, tankwagen onder de vleugel
    const id = o.hex || o.id;
    if (hash01(id, 1) < 0.7) gse(c, ...at(-L * 0.33, R + 3.2), o.hdg - Math.PI / 2 + 0.5, 7, 1.9, '#d9dcdf', '#2a3340', '#ff9f1a');
    if (hash01(id, 2) < 0.45) gse(c, ...at(L * 0.3, R + 3.4), o.hdg - Math.PI / 2, 7.5, 2.6, '#f4f5f2', '#2a3340', '#ff9f1a');
    if (hash01(id, 3) < 0.35) gse(c, ...at(L * 0.02, sh.Sp * 0.32), o.hdg, 9, 2.6, '#e6e7e3', '#2a3340', '#ff9f1a');
  }
}

// ───────────────────────── plekjes ─────────────────────────
// Echte plekken uit OpenStreetMap: de KLM Fokker 100 op het Panoramaterras (het dak van Vertrekhal 1), met bezoekers
// als het terras open is, en spotters op de spotterplaatsen bij de Polderbaan, de Buitenveldertbaan en de Kaagbaan.
const roofAt = (x, y) => { let h = 0; for (const b of BLDS) if (b.h > h && Math.abs(b.cx - x) < 400 && Math.abs(b.cy - y) < 400 && pipF(x, y, b.f)) h = b.h; return h; };
const FOKKER = (() => {
  const p = P(52.30832, 4.76553), b = BLDS.filter((b) => pipF(p.x, p.y, b.f)).sort((a, b) => b.h - a.h)[0];
  let hdg = 0; if (b) { let best = 0; const f = b.f, n = f.length / 2; for (let i = 0; i < n; i++) { const j = (i + 1) % n, dx = f[2 * j] - f[2 * i], dy = f[2 * j + 1] - f[2 * i + 1], l = Math.hypot(dx, dy); if (l > best) { best = l; hdg = Math.atan2(dx, -dy); } } }
  return { x: p.x, y: p.y, z: b ? b.h : 14, hdg, type: 'F100', call: 'KLM' };
})();
const TERRACE = (() => { const c = P(52.30889, 4.76567), z = roofAt(c.x, c.y) || FOKKER.z, r = rng(5), out = []; for (let i = 0, tries = 0; i < 16 && tries < 200; tries++) { const x = c.x + (r() - 0.5) * 50, y = c.y + (r() - 0.5) * 50; if (Math.abs(roofAt(x, y) - z) < 0.5) { out.push({ x, y, z, v: ['#d2483c', '#3c6fd2', '#2e2f33', '#e0b13a', '#8a5bd0', '#f2f2f2'][i % 6] }); i++; } } return out; })();
const SPOTS = [[52.34194, 4.70714, 9], [52.32091, 4.79317, 7], [52.28673, 4.70354, 4], [52.28638, 4.70403, 3]].map(([la, lo, n], k) => {
  const c = P(la, lo), r = rng(40 + k), cols = ['#d2483c', '#3c6fd2', '#2e2f33', '#e0b13a', '#5a8a3c', '#f2f2f2'];
  // geparkeerde auto's op de dichtstbijzijnde parkeerstrook of weg (binnen 90 m)
  const slots = [];
  for (const [cls, , raw] of D.road) {
    if (cls < 6) continue; const f = dm(raw);
    for (let i = 0; i + 3 < f.length; i += 2) {
      const L = Math.hypot(f[i + 2] - f[i], f[i + 3] - f[i + 1]); if (!L) continue;
      for (let d = 3; d < L - 3; d += 7) { const x = f[i] + (f[i + 2] - f[i]) * d / L, y = f[i + 1] + (f[i + 3] - f[i + 1]) * d / L; if (Math.hypot(x - c.x, y - c.y) < 90) slots.push({ x, y, h: Math.atan2(f[i + 2] - f[i], -(f[i + 3] - f[i + 1])) + Math.PI / 2 }); }
    }
  }
  slots.sort((a, b) => Math.hypot(a.x - c.x, a.y - c.y) - Math.hypot(b.x - c.x, b.y - c.y));
  return { x: c.x, y: c.y, people: Array.from({ length: n }, (_, i) => ({ x: c.x + (r() - 0.5) * 24, y: c.y + (r() - 0.5) * 24, v: cols[i % cols.length] })), cars: slots.slice(0, Math.ceil(n / 2)).map((sl, i) => ({ ...sl, col: cols[(i * 2 + 1) % cols.length] })) };
});
// Het Panoramaterras is van april tot en met oktober van 7 tot 21 uur open, daarna van 9 tot 17 uur; dicht bij slecht weer.
const AMS_CLOCK = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', month: 'numeric', hour: 'numeric', hour12: false });
function terraceOpen() { // hooguit één keer per minuut uitgerekend
  if (terraceOpen.t && Date.now() - terraceOpen.t < 60000) return terraceOpen.v;
  const p = AMS_CLOCK.formatToParts(new Date()), m = +p.find((x) => x.type === 'month').value, h = +p.find((x) => x.type === 'hour').value, summer = m >= 4 && m <= 10;
  terraceOpen.t = Date.now();
  return (terraceOpen.v = h >= (summer ? 7 : 9) && h < (summer ? 21 : 17) && !(WX && (WX.weather_code >= 45 || WX.wind_speed_10m > 30)));
}
function drawPlaces(c) {
  if (cam.zoom < 0.45) return;
  const onScreen = (x, y, z = 0) => { const [sx, sy] = S(x, y, z); return sx > -80 && sy > -80 && sx < W + 80 && sy < H + 80; };
  if (onScreen(FOKKER.x, FOKKER.y, FOKKER.z)) {
    if (!drawSpritePlane(c, FOKKER, FOKKER.x, FOKKER.y, FOKKER.z, FOKKER.hdg, 1, livOf('KLM'), cam, 1, FOKKER.z)) drawAircraft(c, FOKKER, FOKKER.x, FOKKER.y, FOKKER.z, FOKKER.hdg, 1, livOf('KLM'), cam, 1, tNow);
    [FOKKER.sx, FOKKER.sy] = S(FOKKER.x, FOKKER.y, FOKKER.z);
    if (cam.zoom > 1.2 && terraceOpen()) for (const p of TERRACE) person(c, p.x, p.y, null, p.z, false, p.v);
  } else FOKKER.sx = null;
  if (cam.zoom < 0.9 || night > 0.6 || (WX && WX.weather_code >= 61)) return;
  for (const sp of SPOTS) {
    if (!onScreen(sp.x, sp.y)) continue;
    for (const car of sp.cars) gse(c, car.x, car.y, car.h, 4.5, 1.9, car.col, 'rgba(30,40,55,.7)', null);
    // camera's omhoog als er een toestel laag in de buurt is
    const busy = [...planes.values()].some((o) => !o.ground && !o.vehicle && o.ft < 1500 && Math.hypot(o.x - sp.x, o.y - sp.y) < 2500);
    if (cam.zoom > 1.2) for (const p of sp.people) person(c, p.x, p.y, null, 0, busy, p.v);
  }
}

function drawDynamic(dt) {
  const c = ctx;
  // auto's
  if (cam.zoom > 0.6) for (const car of CARS) { // kleine autootjes, met de weg mee gedraaid
    if (car.pl.hide.some(([a, b]) => car.d > a && car.d < b)) continue; // onder een viaduct
    const [x, y] = along(car.pl, car.d), [x2, y2] = along(car.pl, Math.min(car.pl.len, car.d + 3));
    const [sx, sy] = S(x, y); if (sx < -10 || sy < -10 || sx > W + 10 || sy > H + 10) continue;
    const a = Math.atan2(y2 - y, x2 - x) || 0;
    aff(c, 0.8); c.translate(x, y); c.rotate(a);
    c.fillStyle = 'rgba(0,0,0,.25)'; c.beginPath(); c.roundRect(-2.1, -0.6, 4.6, 2.2, 0.6); c.fill();
    c.fillStyle = car.col; c.beginPath(); c.roundRect(-2.3, -0.95, 4.6, 1.9, 0.7); c.fill();
    c.fillStyle = 'rgba(30,40,55,.55)'; c.fillRect(-0.9, -0.75, 2.1, 1.5);
    c.fillStyle = car.col; c.fillRect(-0.5, -0.7, 1.2, 1.4);
    if (night > 0.3) { c.fillStyle = '#fff3c4'; c.fillRect(2.1, -0.8, 0.3, 0.45); c.fillRect(2.1, 0.35, 0.3, 0.45); c.fillStyle = '#ff3b30'; c.fillRect(-2.35, -0.8, 0.25, 0.4); c.fillRect(-2.35, 0.4, 0.25, 0.4); }
  }
  // vliegtuigen: grond eerst, dan lucht (ver weg eerst)
  const list = [...planes.values()].sort((a, b) => (a.ground === b.ground ? 0 : a.ground ? -1 : 1) || (a.altm - b.altm) || (depth(a.x, a.y) - depth(b.x, b.y)));
  drawGroundCrew(c); drawPlaces(c);
  if (showTrails) for (const o of list) drawTrail(c, o);
  if (selected && planes.has(selected.id)) drawRouteHint(c, selected);
  for (const o of list) {
    const z = o.altm * ZS, sh = shapeFor(o.type), minPx = o.ground ? 4 : 9, k = Math.max(1, minPx / (sh.L * cam.zoom));
    const [sx, sy] = S(o.x, o.y, z); o.sx = sx; o.sy = sy;
    if (sx < -100 || sy < -100 || sx > W + 100 || sy > H + 100) continue;
    if (o.vehicle) { drawVehicle(c, o); o.k = 0.15; continue; }
    if (!drawSpritePlane(c, o, o.x, o.y, z, o.hdg, k, livOf(o.call), cam, o.alpha ?? 1)) drawAircraft(c, o, o.x, o.y, z, o.hdg, k, livOf(o.call), cam, o.alpha ?? 1, tNow);
    o.k = k;
  }
  redrawOccluders(c, list);
  c.setTransform(DPR, 0, 0, DPR, 0, 0);
  drawPlaneLights(c, list);
  drawClouds(c, dt);
  drawRain(c);
  c.setTransform(DPR, 0, 0, DPR, 0, 0);
  // labels bovenop
  screenPlanes.length = 0;
  for (const o of list) {
    if (o.sx == null) continue; screenPlanes.push(o);
    const show = o === selected || o === hover || (showLabels && (o.vehicle ? cam.zoom > 1.6 : (!o.ground || cam.zoom > 0.45)) && (o.alpha ?? 1) > 0.3);
    if (!show) continue;
    const off = Math.max(10, shapeFor(o.type).Sp * (o.k || 1) * cam.zoom * 0.45);
    planeLabel(c, o.call, o.sx, o.sy - off, o === selected);
  }
  if (selected && planes.has(selected.id)) { const o = selected; c.strokeStyle = 'rgba(255,255,255,.9)'; c.lineWidth = 1.5; c.beginPath(); c.arc(o.sx, o.sy, Math.max(14, shapeFor(o.type).Sp * (o.k || 1) * cam.zoom * 0.65), 0, 7); c.stroke(); }
}
function planeLabel(c, t, x, y, sel) {
  c.font = `${sel ? 700 : 600} ${sel ? 12 : 10.5}px -apple-system,BlinkMacSystemFont,Segoe UI,sans-serif`; c.textAlign = 'center'; c.textBaseline = 'bottom';
  c.lineWidth = 3; c.strokeStyle = 'rgba(25,30,40,.55)'; c.strokeText(t, x, y); c.fillStyle = sel ? '#fff' : 'rgba(255,255,255,.95)'; c.fillText(t, x, y);
}
function drawTrail(c, o) {
  if (o.ground || o.trail.length < 2) return;
  c.setTransform(DPR, 0, 0, DPR, 0, 0); c.beginPath();
  o.trail.forEach((p, i) => { const [a, b] = S(p.x, p.y, p.z * ZS); i ? c.lineTo(a, b) : c.moveTo(a, b); }); const [a, b] = S(o.x, o.y, o.altm * ZS); c.lineTo(a, b);
  c.strokeStyle = o === selected ? 'rgba(255,255,255,.85)' : `rgba(255,255,255,${0.25 * (o.alpha ?? 1)})`; c.lineWidth = o === selected ? 1.8 : 1; c.stroke();
}
function routeOf(o) { if (!o.live) return o.simRoute ? { origin: { iata_code: o.simRoute[0], municipality: o.simRoute[0] === 'AMS' ? 'Amsterdam' : simCity(o.simRoute[0]) }, destination: { iata_code: o.simRoute[1], municipality: o.simRoute[1] === 'AMS' ? 'Amsterdam' : simCity(o.simRoute[1]) } } : null; const f = schedFor(o), r = routes.get(o.call);
  if (f && (!r || norm(f.cs) === norm(o.call))) { const sr = schedRoute(f); if (r) for (const k of ['origin', 'destination']) if (r[k] && sr[k] && r[k].iata_code === sr[k].iata_code) sr[k] = r[k]; return sr; }
  return r || null;
}
function bearing(lat1, lon1, lat2, lon2) { const φ1 = lat1 * rad, φ2 = lat2 * rad, Δ = (lon2 - lon1) * rad; return Math.atan2(Math.sin(Δ) * Math.cos(φ2), Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δ)); }
function drawRouteHint(c, o) {
  const r = routeOf(o); if (!r || !o.live || o.ground) return;
  const toAMS = r.destination && r.destination.icao_code === 'EHAM', other = toAMS ? r.origin : r.destination; if (!other || other.latitude == null) return;
  const [lat, lon] = toLL(o.x, o.y), b = bearing(lat, lon, other.latitude, other.longitude), dx = Math.sin(b), dy = -Math.cos(b), z = o.altm * ZS;
  c.setTransform(DPR, 0, 0, DPR, 0, 0); c.setLineDash([5, 5]); c.strokeStyle = 'rgba(255,255,255,.65)'; c.lineWidth = 1.4; c.beginPath();
  const [a1, b1] = S(o.x, o.y, z), [a2, b2] = S(o.x + dx * 9000, o.y + dy * 9000, z + (toAMS ? 900 : 1500) * ZS); c.moveTo(a1, b1); c.lineTo(a2, b2); c.stroke(); c.setLineDash([]);
  planeLabel(c, t(toAMS ? 'from' : 'to', other.municipality || other.iata_code), a2, b2 - 4, false);
}
function drawPlaneLights(c, list) {
  const blink = (tNow % 1.1) < 0.12, strobe = (tNow % 1.3) < 0.07;
  c.globalCompositeOperation = 'lighter';
  for (const o of list) {
    if (o.sx == null || o.sx < -50 || o.sy < -50 || o.sx > W + 50 || o.sy > H + 50) continue;
    const sh = shapeFor(o.type), k = o.k || 1, z = o.altm * ZS, dx = Math.sin(o.hdg), dy = -Math.cos(o.hdg), rx = Math.cos(o.hdg), ry = Math.sin(o.hdg);
    const at = (u, v) => S(o.x + dx * u * k + rx * v * k, o.y + dy * u * k + ry * v * k, z + sh.F.r * k);
    const s = Math.max(1.4, 1.6 * cam.zoom * k);
    const moving = !o.ground || o.gs > 3;
    if (moving && blink) glow(c, ...at(0, 0), s * 2, 'rgba(255,60,40,.95)');
    if (night > 0.05 || !o.ground) {
      const tip = sh.Sp / 2 - 0.6, tx = sh.F.heli ? 0 : -(sh.F.sw || 0) * tip;
      const n = Math.max(0.35, night);
      glow(c, ...at(tx, tip), s, `rgba(60,255,120,${0.9 * n})`); glow(c, ...at(tx, -tip), s, `rgba(255,50,50,${0.9 * n})`);
      if (!o.ground && strobe) { glow(c, ...at(tx, tip), s * 2.2, '#fff'); glow(c, ...at(tx, -tip), s * 2.2, '#fff'); }
      if (night > 0.1 && moving && (o.ground ? o.gs > 3 : o.altm < 900)) { const [a, b] = at(sh.L / 2, 0), [cc, d] = at(sh.L / 2 + (o.ground ? 60 : 160), 0); const g = c.createLinearGradient(a, b, cc, d); g.addColorStop(0, `rgba(255,248,215,${0.5 * night})`); g.addColorStop(1, 'rgba(255,248,215,0)'); c.strokeStyle = g; c.lineWidth = Math.max(2, 9 * cam.zoom * k); c.beginPath(); c.moveTo(a, b); c.lineTo(cc, d); c.stroke(); }
    }
  }
  c.globalCompositeOperation = 'source-over';
}
function glow(c, x, y, r, col) { const g = c.createRadialGradient(x, y, 0, x, y, r * 2.5); g.addColorStop(0, col); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(x - r * 2.5, y - r * 2.5, r * 5, r * 5); }
function drawRain(c) {
  if (!WX || !(WX.precipitation > 0 || (WX.weather_code >= 51 && WX.weather_code <= 82))) return;
  if (!rain.length) for (let i = 0; i < 240; i++) rain.push({ x: Math.random(), y: Math.random(), v: 0.6 + Math.random() * 0.6 });
  c.setTransform(DPR, 0, 0, DPR, 0, 0); c.strokeStyle = 'rgba(215,228,255,.3)'; c.lineWidth = 1; c.beginPath();
  for (const d of rain) { d.y += d.v * 0.016; d.x += 0.002; if (d.y > 1) { d.y = 0; d.x = Math.random(); } if (d.x > 1) d.x = 0; const x = d.x * W, y = d.y * H; c.moveTo(x, y); c.lineTo(x - 3, y + 11); }
  c.stroke();
}

// ───────────────────────── talen ─────────────────────────
// Alle tekst van de pagina in het Nederlands en het Engels. In index.html wijzen data-t (tekst), data-t-title (tooltip)
// en data-t-html (opmaak) naar een sleutel hieronder. {0}, {1}… worden ingevuld door t().
const STR = {
  nl: {
    loading: 'laden…', intro: 'Een klein, levend model van Schiphol. Vliegtuigen, routes, weer en dag/nacht zijn live. Klik op een toestel.',
    flights: 'Vluchten', runways: 'Banen', display: 'Weergave', sources: 'Bronnen', weather: 'Weer', localTime: 'Lokale tijd',
    tabArr: 'Naderend', tabDep: 'Vertrekkend', tabGnd: 'Grond', runwaysTitle: 'Start- en landingsbanen',
    light: 'Licht', auto: 'Auto', day: 'Dag', night: 'Nacht', clouds: 'Wolken', cloudsWx: 'Weer', cloudsRing: 'Rand', off: 'Uit',
    tv: 'TV-modus', showLabels: 'Callsigns tonen', showTrails: 'Vliegroutes (sporen)', rotate: 'Draaien', rotL: 'Linksom', rotR: 'Rechtsom', home: 'Beginpositie', language: 'Taal',
    attribution: 'Kaartdata, gebouwen en baanverlichting © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>-bijdragers (ODbL)<br>Toestellen: adsb.fi (reserve: adsb.lol)<br>Vluchtschema (met eigen sleutel): Schiphol Flight API<br>Routes &amp; toestelfoto\'s: adsbdb.com / airport-data.com<br>Weer: Open-Meteo<br>Auto\'s, grondpersoneel en dienstwagens zijn geschatte decoratie, geen live verkeer. Brandweerposten, Panoramaterras en spotterplaatsen: OpenStreetMap.<br>Geïnspireerd door Tiny SFO.',
    listenAtc: 'Luister naar Schiphol ATC', close: 'Sluiten',
    flight: 'Vlucht', airline: 'Maatschappij', altitude: 'Hoogte', speed: 'Snelheid', vs: 'Klim/daal', squawk: 'Squawk', aircraft: 'Toestel', model: 'Model', reg: 'Registratie', age: 'Leeftijd', owner: 'Eigenaar',
    follow: 'Volgen', following: 'Volgt',
    hint: 'slepen = schuiven · scrollen = zoomen · rechts-slepen of shift = draaien & kantelen · / = zoeken',
    atcTitle: 'Luister live naar de luchtverkeersleiding van Schiphol op LiveATC (opent in een nieuw tabblad)',
    arrivals: 'Aankomsten', departures: 'Vertrekken', colFlight: 'Vlucht', colFrom: 'Van', colTo: 'Naar', colStatus: 'Status',
    boardFoot: 'Live uit ADS-B; tijden zijn geschat uit afstand en snelheid.',
    live: 'live', sim: 'simulatie', source: 'Bron: {0}', noLive: 'Geen live data – start server.py voor live vliegtuigen',
    counts: '{0} in de lucht · {1} grond', landingOn: 'landen {0}', departingFrom: 'starten {0}', noFlights: 'Geen vluchten in deze lijst',
    stTakeoff: 'Start {0}', stLanding: 'Landing {0}', stTaxi: 'Taxiën', stParked: 'Geparkeerd', stApproach: 'Nadering {0}', stDeparture: 'Vertrek {0}', stClimb: 'Klimt', stDescend: 'Daalt', stCruise: 'Kruist',
    ground: 'grond', years: '≈{0} jaar ({1})', routeUnknown: 'route onbekend', photo: 'Foto: {0}', parkedDot: 'Geparkeerd · ', lastHeard: 'laatst gehoord {0} geleden', secs: '{0} s', mins: '{0} min', hours: '{0} uur',
    bLandsOn: 'Landt op {0}', bApproach: 'In nadering', bEnRoute: 'Onderweg', bLanded: 'Geland', bTaxiIn: 'Taxiet naar gate', bAtGate: 'Aan gate', bTakeoff: 'Start {0}', bTakeoffNow: 'Start', bTaxiOut: 'Taxiet naar baan', bAirborne: 'Opgestegen {0}', bDeparted: 'Vertrokken', unknown: 'onbekend',
    noArr: 'Nu geen naderende vluchten in beeld.', noDep: 'Nu geen vertrekkende vluchten in beeld.', from: 'van {0}', to: 'naar {0}', tower: 'Verkeerstoren',
    searchPh: 'Zoek vlucht, callsign of registratie', notInView: '{0} is nu niet in beeld', share: 'Delen', linkCopied: 'Link gekopieerd', viewLink: 'Link naar deze weergave',
    menu: 'Menu in- of uitklappen', collection: 'Collectie', collIntro: 'Elke maatschappij en elk toesteltype dat je live op de kaart ziet, komt hier. Bewaard in deze browser.', airlinesTab: 'Maatschappijen', typesTab: 'Toestellen',
    collReset: 'Collectie wissen', collSure: 'Zeker? Tik nog eens', collNew: 'Nieuw in je collectie: {0} ({1}/{2})', collEmpty: 'Nog niets gezien. Kijk rond op de kaart.', firstSeen: 'voor het eerst gezien {0}', notSeen: 'nog niet gezien',
    boardFootSched: 'Schema van Schiphol; posities en aankomsttijden in de lucht live uit ADS-B.', gateN: 'Gate {0}', pierN: 'pier {0}', notYet: 'nu niet in beeld', schedule: 'Schema',
    scheduled: 'Gepland', expected: 'Verwacht', landedAt: 'Geland', offBlockAt: 'Vertrokken van gate', gate: 'Gate', belt: 'Bagageband', statusLbl: 'Status', codeshares: 'Ook als',
    sSCH: 'Gepland', sAIR: 'Onderweg', sEXP: 'Verwacht', sFIR: 'Boven Nederland', sLND: 'Geland', sFIB: 'Bagage op band {0}', sARR: 'Aangekomen', sDIV: 'Uitgeweken', sCNX: 'Geannuleerd', sTOM: 'Morgen',
    sDEL: 'Vertraagd', sWIL: 'Wacht in lounge', sGTO: 'Gate open', sBRD: 'Boarding', sGCL: 'Gate sluit', sGTD: 'Gate dicht', sDEP: 'Vertrokken', sGCH: 'Gatewijziging',
    perHour: '{0} in het laatste uur', lastLanding: 'laatste landing {0} {1} geleden', lastTakeoff: 'laatste start {0} {1} geleden', rwFoot: 'Baangebruik zoals het hier te zien is (uit ADS-B), geen officiële bron. Lichten van banen die nu niet gebruikt worden, zijn gedimd.',
    fokker: 'Een echte KLM Fokker 100, op het Panoramaterras op het dak van Vertrekhal 1',
    wxNA: 'niet beschikbaar', wx0: 'helder', wx1: 'licht bewolkt', wx3: 'bewolkt', wx45: 'mist', wx51: 'motregen', wx61: 'regen', wx71: 'sneeuw', wx80: 'buien', wx95: 'onweer',
  },
  en: {
    loading: 'loading…', intro: 'A small, living model of Schiphol. Aircraft, routes, weather and day/night are live. Click an aircraft.',
    flights: 'Flights', runways: 'Runways', display: 'Display', sources: 'Sources', weather: 'Weather', localTime: 'Local time',
    tabArr: 'Arriving', tabDep: 'Departing', tabGnd: 'Ground', runwaysTitle: 'Runways',
    light: 'Light', auto: 'Auto', day: 'Day', night: 'Night', clouds: 'Clouds', cloudsWx: 'Weather', cloudsRing: 'Edge', off: 'Off',
    tv: 'TV mode', showLabels: 'Show callsigns', showTrails: 'Flight trails', rotate: 'Rotate', rotL: 'Anticlockwise', rotR: 'Clockwise', home: 'Home view', language: 'Language',
    attribution: 'Map data, buildings and airfield lights © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors (ODbL)<br>Aircraft: adsb.fi (fallback: adsb.lol)<br>Flight schedule (with your own key): Schiphol Flight API<br>Routes &amp; aircraft photos: adsbdb.com / airport-data.com<br>Weather: Open-Meteo<br>Cars, ground crew and service vehicles are estimated decoration, not live traffic. Fire stations, Panorama Terrace and spotting places: OpenStreetMap.<br>Inspired by Tiny SFO.',
    listenAtc: 'Listen to Schiphol ATC', close: 'Close',
    flight: 'Flight', airline: 'Airline', altitude: 'Altitude', speed: 'Speed', vs: 'Climb/descent', squawk: 'Squawk', aircraft: 'Aircraft', model: 'Model', reg: 'Registration', age: 'Age', owner: 'Owner',
    follow: 'Follow', following: 'Following',
    hint: 'drag = pan · scroll = zoom · right-drag or shift = rotate & tilt · / = search',
    atcTitle: 'Listen live to Schiphol air traffic control on LiveATC (opens in a new tab)',
    arrivals: 'Arrivals', departures: 'Departures', colFlight: 'Flight', colFrom: 'From', colTo: 'To', colStatus: 'Status',
    boardFoot: 'Live from ADS-B; times are estimated from distance and speed.',
    live: 'live', sim: 'simulation', source: 'Source: {0}', noLive: 'No live data – run server.py for live aircraft',
    counts: '{0} airborne · {1} on the ground', landingOn: 'landing {0}', departingFrom: 'departing {0}', noFlights: 'No flights in this list',
    stTakeoff: 'Takeoff {0}', stLanding: 'Landing {0}', stTaxi: 'Taxiing', stParked: 'Parked', stApproach: 'Approach {0}', stDeparture: 'Departure {0}', stClimb: 'Climbing', stDescend: 'Descending', stCruise: 'Cruising',
    ground: 'ground', years: '≈{0} years ({1})', routeUnknown: 'route unknown', photo: 'Photo: {0}', parkedDot: 'Parked · ', lastHeard: 'last heard {0} ago', secs: '{0} s', mins: '{0} min', hours: '{0} h',
    bLandsOn: 'Landing on {0}', bApproach: 'On approach', bEnRoute: 'En route', bLanded: 'Landed', bTaxiIn: 'Taxiing to gate', bAtGate: 'At gate', bTakeoff: 'Taking off {0}', bTakeoffNow: 'Taking off', bTaxiOut: 'Taxiing to runway', bAirborne: 'Departed {0}', bDeparted: 'Departed', unknown: 'unknown',
    noArr: 'No arriving flights in view right now.', noDep: 'No departing flights in view right now.', from: 'from {0}', to: 'to {0}', tower: 'Control tower',
    searchPh: 'Search flight, callsign or registration', notInView: '{0} is not in view right now', share: 'Share', linkCopied: 'Link copied', viewLink: 'Link to this view',
    menu: 'Collapse or expand the menu', collection: 'Collection', collIntro: 'Every airline and aircraft type you see live on the map is collected here. Saved in this browser.', airlinesTab: 'Airlines', typesTab: 'Aircraft',
    collReset: 'Clear collection', collSure: 'Sure? Tap again', collNew: 'New in your collection: {0} ({1}/{2})', collEmpty: 'Nothing seen yet. Look around the map.', firstSeen: 'first seen {0}', notSeen: 'not seen yet',
    boardFootSched: 'Schedule from Schiphol; positions and airborne arrival times live from ADS-B.', gateN: 'Gate {0}', pierN: 'pier {0}', notYet: 'not in view right now', schedule: 'Schedule',
    scheduled: 'Scheduled', expected: 'Expected', landedAt: 'Landed', offBlockAt: 'Left the gate', gate: 'Gate', belt: 'Baggage belt', statusLbl: 'Status', codeshares: 'Also as',
    sSCH: 'Scheduled', sAIR: 'Airborne', sEXP: 'Expected', sFIR: 'Over the Netherlands', sLND: 'Landed', sFIB: 'Baggage on belt {0}', sARR: 'Arrived', sDIV: 'Diverted', sCNX: 'Cancelled', sTOM: 'Tomorrow',
    sDEL: 'Delayed', sWIL: 'Wait in lounge', sGTO: 'Gate open', sBRD: 'Boarding', sGCL: 'Gate closing', sGTD: 'Gate closed', sDEP: 'Departed', sGCH: 'Gate change',
    perHour: '{0} in the last hour', lastLanding: 'last landing {0} {1} ago', lastTakeoff: 'last takeoff {0} {1} ago', rwFoot: 'Runway use as seen here (from ADS-B), not an official source. Lights of runways not in use right now are dimmed.',
    fokker: 'A real KLM Fokker 100, on the Panorama Terrace on the roof of Departures 1',
    wxNA: 'unavailable', wx0: 'clear', wx1: 'partly cloudy', wx3: 'overcast', wx45: 'fog', wx51: 'drizzle', wx61: 'rain', wx71: 'snow', wx80: 'showers', wx95: 'thunderstorm',
  },
};
const LANGS = Object.keys(STR);
let lang = (() => {
  const q = new URLSearchParams(location.search).get('lang'); if (LANGS.includes(q)) return q;
  try { const s = localStorage.getItem('tams-lang'); if (LANGS.includes(s)) return s; } catch (e) { /* geen opslag */ }
  return /^nl\b/i.test(navigator.language || '') ? 'nl' : 'en';
})();
function t(k, ...a) { let s = STR[lang][k] ?? STR.nl[k] ?? k; a.forEach((v, i) => { s = s.replace('{' + i + '}', v); }); return s; }
const LOC = () => (lang === 'nl' ? 'nl-NL' : 'en-GB');

// ───────────────────────── UI ─────────────────────────
const $ = id => document.getElementById(id);
const nf = n => Math.round(n).toLocaleString(LOC());
function titleCase(s) { return (s || '').toLowerCase().replace(/\b([a-zà-ÿ])/g, m => m.toUpperCase()).replace(/\b(Inc|Llc|Bv|Nv|Plc|Ltd|Ag|Sa)\b/g, m => m.toUpperCase()).replace(/\bKlm\b/g, 'KLM'); }
function prettyModel(o, info) {
  let d = o.desc || (info ? `${info.manufacturer || ''} ${info.type || ''}` : '') || o.type || '–';
  d = d.replace(/\bA-(\d)/g, 'A$1').replace(/\bERJ-/g, 'E').trim();
  return d.split(' ').map(w => /^[A-Z]{4,}$/.test(w) ? w[0] + w.slice(1).toLowerCase() : w).join(' ');
}
// Een baan met naam en nummer: "Polderbaan (18R)".
const rwLabel = (c) => (ENDS[c]?.rw?.name ? `${ENDS[c].rw.name} (${c})` : c);
const rwName = (c) => ENDS[c]?.rw?.name || c; // korter, voor het bord
function status(o) {
  if (o.ground) { if (o.gs > 40 && o.rwy) return t(o.rwyKind === 'dep' ? 'stTakeoff' : 'stLanding', rwLabel(o.rwy)); return t(o.gs > 2 ? 'stTaxi' : 'stParked'); }
  if (o.rwy) return t(o.rwyKind === 'arr' ? 'stApproach' : 'stDeparture', rwLabel(o.rwy));
  return t(o.vs > 300 ? 'stClimb' : o.vs < -300 ? 'stDescend' : 'stCruise');
}
function flightCat(o) { const r = routeOf(o); if (o.vehicle) return 'vehicle'; if (o.ground) return 'gnd'; if (o.rwyKind === 'arr' && o.rwy) return 'arr'; if (o.rwyKind === 'dep' && o.rwy) return 'dep'; if (r && r.destination && r.destination.icao_code === 'EHAM') return 'arr'; if (r && r.origin && r.origin.icao_code === 'EHAM') return 'dep'; return o.vs < -200 ? 'arr' : 'dep'; }
let flTab = 'arr';
function drawUI() {
  renderBoard(); checkPending(); collect(); if (document.activeElement === $('q')) renderSearch();
  const now = performance.now(), arr = [...planes.values()];
  $('clock').textContent = new Date().toLocaleTimeString(LOC(), { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit' });
  const lv = $('live'); if (mode === 'live') { lv.textContent = t('live'); lv.className = 'pill live'; lv.title = t('source', liveSrc); } else if (mode === 'sim') { lv.textContent = t('sim'); lv.className = 'pill'; lv.title = t('noLive'); }
  $('nFl').textContent = t('counts', arr.filter(o => !o.ground && !o.vehicle).length, arr.filter(o => o.ground && !o.vehicle).length);
  const L = [], Dp = []; for (const code in ENDS) { if (inUse(code, 'arr', now)) L.push(code); if (inUse(code, 'dep', now)) Dp.push(code); }
  const rk = RUNWAYS.map((r) => r.ends.map((e) => (inUse(e, 'arr', now) ? 'a' : '') + (inUse(e, 'dep', now) ? 'd' : '')).join('')).join(); if (rk !== drawUI.rk) { drawUI.rk = rk; dirty = true; } // lichten en labels
  $('rwyUse').textContent = (L.length ? '↓ ' + L.join(' ') : '') + (L.length && Dp.length ? '  ' : '') + (Dp.length ? '↑ ' + Dp.join(' ') : '') || '–';
  if ($('rwys').classList.contains('open')) renderRunways(now);
  if ($('flights').classList.contains('open')) renderFlights();
  if (selected) { if (!planes.has(selected.id)) select(null); else fillCard(false); }
}
const agoShort = (ms) => (ms < 90000 ? t('secs', Math.round(ms / 1000)) : t('mins', Math.round(ms / 60000)));
function renderRunways(now) {
  $('rwList').innerHTML = RUNWAYS.map((r, i) => {
    const tags = r.ends.map(code => (inUse(code, 'arr', now) ? `<span class="use">${t('landingOn', code)}</span>` : '') + (inUse(code, 'dep', now) ? `<span class="use dep">${t('departingFrom', code)}</span>` : '')).join('');
    const mv = MOVES.filter((m) => r.ends.includes(m.code)), last = mv[mv.length - 1];
    const stat = mv.length ? ` · ${t('perHour', mv.length)} · ${t(last.kind === 'arr' ? 'lastLanding' : 'lastTakeoff', last.code, agoShort(Date.now() - last.t))}` : '';
    return `<div class="rw" data-i="${i}"><b>${r.name}</b>${tags ? `<div style="display:flex;gap:4px">${tags}</div>` : '<span></span>'}<span>${r.ref} · ${(r.len / 1000).toLocaleString(LOC(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km × ${r.w} m${stat}</span></div>`;
  }).join('');
}
function renderFlights() {
  const arr = [...planes.values()].filter(o => flightCat(o) === flTab && (o.alpha ?? 1) > 0.3);
  arr.sort((a, b) => flTab === 'gnd' ? b.gs - a.gs : a.altm - b.altm);
  $('flList').innerHTML = arr.length ? arr.map(o => {
    const r = routeOf(o), l = livOf(o.call), cs = r && r.callsign_iata ? r.callsign_iata : o.call;
    const rt = r ? `${(r.origin && (r.origin.municipality || r.origin.iata_code)) || '?'} → ${(r.destination && (r.destination.municipality || r.destination.iata_code)) || '?'}` : (l.name || o.type || '');
    return `<div class="fl" data-id="${o.id}"><div class="sw" style="background:${l.tail}"></div><b>${cs}</b><span class="a">${o.ground ? status(o) : nf(o.ft) + ' ft'}</span><span class="r">${rt}${o.type ? ' · ' + o.type : ''}</span></div>`;
  }).join('') : `<div class="row" style="color:var(--mute)">${t('noFlights')}</div>`;
}
function fillCard(full) {
  const o = selected; if (!o) return;
  const l = livOf(o.call), r = routeOf(o), info = o.live ? acInfo.get(o.hex) : null;
  $('cCs').textContent = r && r.callsign_iata ? `${r.callsign_iata} · ${o.call}` : o.call;
  $('cSt').textContent = status(o);
  $('cAl').textContent = (r && r.airline && r.airline.name) || l.name || '–';
  $('cAlt').textContent = o.ground ? t('ground') : nf(Math.max(0, o.ft)) + ' ft'; $('cGs').textContent = nf(o.gs) + ' kt';
  $('cVs').textContent = (o.vs > 0 ? '+' : '') + nf(o.vs || 0) + ' ft/min'; $('cSq').textContent = o.squawk || '–';
  $('cMd').textContent = prettyModel(o, info); $('cRg').textContent = o.reg || (info && info.registration) || '–';
  const yr = parseInt(o.year, 10); $('cAge').textContent = yr ? t('years', new Date().getFullYear() - yr, yr) : '–';
  $('cOw').textContent = titleCase(o.owner || (info && info.registered_owner) || '') || '–';
  if (r) { $('cO').textContent = r.origin ? r.origin.iata_code : '···'; $('cOn').textContent = r.origin ? (r.origin.municipality || r.origin.name) : ''; $('cD').textContent = r.destination ? r.destination.iata_code : '···'; $('cDn').textContent = r.destination ? (r.destination.municipality || r.destination.name) : ''; }
  else { $('cO').textContent = $('cD').textContent = '···'; $('cOn').textContent = $('cDn').textContent = routes.has(o.call) && routes.get(o.call) === null ? t('routeUnknown') : ''; }
  const f = schedFor(o); $('cSchH').hidden = $('cSch').hidden = !f;
  if (f) {
    const rowsS = [[t('scheduled'), hhmm(f.ts)], f.ta ? [t(f.dir === 'A' ? 'landedAt' : 'offBlockAt'), hhmm(f.ta)] : f.te !== f.ts ? [t('expected'), hhmm(f.te)] : null,
      f.gate ? [t('gate'), f.gate + (f.pier ? ' · ' + t('pierN', f.pier) : '')] : null, f.belt && f.dir === 'A' ? [t('belt'), f.belt] : null, [t('statusLbl'), schedStatus(f) || '–']].filter(Boolean);
    $('cSch').innerHTML = rowsS.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
    if (f.shares && f.shares.length) $('cSch').innerHTML += `<dt>${esc(t('codeshares'))}</dt><dd>${esc(f.shares.slice(0, 4).join(', ') + (f.shares.length > 4 ? '…' : ''))}</dd>`;
  }
  const ph = info && (info.url_photo_thumbnail || info.url_photo);
  $('cPh').hidden = !ph; if (ph && $('cImg').src !== ph) { $('cImg').src = ph; $('cPc').textContent = t('photo', 'airport-data.com'); }
  const a = $('cLink'); if (o.live) { a.style.display = ''; a.href = 'https://globe.adsb.fi/?icao=' + o.hex; } else a.style.display = 'none';
  $('cF').classList.toggle('on', follow); $('cF').textContent = t(follow ? 'following' : 'follow');
  const ago = Math.round((performance.now() - o.seen) / 1000 + (o.seenAgo || 0));
  const agoTxt = ago < 90 ? t('secs', ago) : ago < 5400 ? t('mins', Math.round(ago / 60)) : t('hours', Math.round(ago / 3600));
  $('cSeen').textContent = o.live ? (o.ground && o.gs < 2 ? t('parkedDot') : '') + t('lastHeard', agoTxt) : t('sim');
  if (full) drawCardPlane();
}
function drawCardPlane() { if (selected) drawThumb($('cPlane'), selected, livOf(selected.call), 268, 120); }
// Een toestel als plaatje (kaart van het toestel, de collectie): schuin van voren, passend in w × h css-pixels.
function drawThumb(cvs, o, liv, w, h, alpha = 1) {
  const c = cvs.getContext('2d'); cvs.width = w * 2; cvs.height = h * 2; c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, cvs.width, cvs.height);
  const v = { x: 0, y: 0, zoom: 1, rot: 0, tilt: 0.78, W: w, H: h, dpr: 2 }, sh = shapeFor(o.type);
  v.zoom = Math.min(170 / sh.Sp, 150 / sh.L, 105 / (Math.max(sh.L, sh.Sp) * 0.62)) * Math.min(w / 268, h / 120) * (w < 150 ? 1.3 : 1); camTrig(v);
  const [, ry] = view(0, 0, (sh.F.r || 1) * 1.6 + (sh.finH || 0) * 0.3, v); v.y = ry;
  if (!drawSpritePlane(c, o, 0, 0, 0, -0.85, 1, liv, v, alpha)) drawAircraft(c, o, 0, 0, 0, -0.85, 1, liv, v, alpha, tNow);
}

// ───────────────────────── collectie ─────────────────────────
// Elke maatschappij (in haar kleuren) en elk toesteltype dat je live op de kaart ziet, bewaard in deze browser.
const COLL_KEY = 'tams-collection-v1';
const COLL = (() => { try { const j = JSON.parse(localStorage.getItem(COLL_KEY)); if (j && j.al && j.ty) return j; } catch (e) { /* leeg of kapot */ } return { al: {}, ty: {}, hex: [] }; })();
COLL.hex = Array.isArray(COLL.hex) ? COLL.hex : [];
const collHex = new Set(COLL.hex);
let collSaveT = 0, collTab = 'al', collNew = new Set();
// Eén verzamelobject per kleurstelling: maatschappijen met dezelfde naam (Norwegian, DHL…) tellen als één.
const ALNAMES = [...new Set(Object.values(LIV).map((l) => l[0]).filter(Boolean))].sort((a, b) => a.localeCompare(b));
const alIcao = (name) => Object.keys(LIV).find((k) => LIV[k][0] === name);
function collTotal() { const extra = Object.keys(COLL.al).filter((n) => !ALNAMES.includes(n)).length; return ALNAMES.length + extra; }
function collect() {
  if (mode !== 'live' || document.hidden) return;
  const now = Date.now(); let changed = false;
  for (const o of screenPlanes) {
    if (!o.live || o.vehicle || (o.alpha ?? 1) < 0.5 || o.sx < 0 || o.sy < 0 || o.sx > W || o.sy > H || collHex.has(o.hex)) continue;
    const pre = (o.call || '').slice(0, 3), r = routeOf(o);
    const name = /^[A-Z]{3}\d/.test(o.call || '') ? (LIV[pre] ? LIV[pre][0] : (r && r.airline && r.airline.name) || '') : '';
    collHex.add(o.hex); COLL.hex.push(o.hex); if (COLL.hex.length > 4000) collHex.delete(COLL.hex.shift());
    if (name) {
      const e = COLL.al[name];
      if (e) { e.n++; e.last = now; } else { COLL.al[name] = { n: 1, first: now, last: now, type: o.type, icao: pre }; collNew.add(name); toast(t('collNew', name, Object.keys(COLL.al).length, collTotal())); }
    }
    if (o.type) { const e = COLL.ty[o.type]; if (e) { e.n++; e.last = now; } else COLL.ty[o.type] = { n: 1, first: now, last: now, name: prettyModel(o, acInfo.get(o.hex)), icao: pre }; }
    changed = true;
  }
  if (changed) { $('nColl').textContent = `${Object.keys(COLL.al).length}/${collTotal()}`; if ($('coll').classList.contains('open')) renderCollection(); }
  if (changed && now - collSaveT > 5000) saveColl();
}
function saveColl() { collSaveT = Date.now(); try { localStorage.setItem(COLL_KEY, JSON.stringify(COLL)); } catch (e) { /* vol of geen opslag */ } }
addEventListener('pagehide', saveColl);
const dmy = (ms) => new Date(ms).toLocaleDateString(LOC(), { day: 'numeric', month: 'short', year: 'numeric' });
function renderCollection() {
  const list = $('collList');
  for (const b of $('collTabs').children) b.classList.toggle('on', b.dataset.tab === collTab);
  if (collTab === 'ty') {
    const rows = Object.entries(COLL.ty).sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0]));
    list.innerHTML = rows.length ? rows.map(([k, e]) => `<div class="rw" title="${esc(t('firstSeen', dmy(e.first)))}"><b>${esc(e.name || k)}</b><span class="use">${e.n}×</span><span>${esc(k)} · ${esc(t('firstSeen', dmy(e.first)))}</span></div>`).join('')
      : `<div class="qmiss">${esc(t('collEmpty'))}</div>`;
    return;
  }
  const names = [...Object.keys(COLL.al).filter((n) => !ALNAMES.includes(n)).sort(), ...ALNAMES];
  const got = names.filter((n) => COLL.al[n]).sort((a, b) => COLL.al[b].first - COLL.al[a].first), rest = names.filter((n) => !COLL.al[n]);
  list.innerHTML = `<div class="cgrid">${[...got, ...rest].map((n) => { const e = COLL.al[n]; return `<div class="ct${e ? '' : ' no'}${collNew.has(n) ? ' new' : ''}" title="${esc(e ? t('firstSeen', dmy(e.first)) : t('notSeen'))}"><canvas data-n="${esc(n)}"></canvas><b>${esc(n)}</b><span>${e ? (e.n > 1 ? e.n + '× · ' : '') + esc(e.type || '') : '?'}</span></div>`; }).join('')}</div>`;
  const grey = { body: '#e9ecf0', tail: '#c4cad3', eng: '#c4cad3', roof: null };
  for (const cv of list.querySelectorAll('canvas')) {
    const n = cv.dataset.n, e = COLL.al[n], icao = (e && e.icao) || alIcao(n) || '';
    drawThumb(cv, { type: (e && e.type) || 'A320' }, e ? livOf(icao) : grey, 76, 40, e ? 1 : 0.5);
  }
}
$('collTabs').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; collTab = b.dataset.tab; renderCollection(); };
$('collReset').onclick = () => {
  const b = $('collReset');
  if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = t('collSure'); setTimeout(() => { delete b.dataset.sure; b.textContent = t('collReset'); }, 3500); return; }
  COLL.al = {}; COLL.ty = {}; COLL.hex = []; collHex.clear(); collNew.clear(); saveColl(); delete b.dataset.sure; b.textContent = t('collReset');
  $('nColl').textContent = `0/${collTotal()}`; renderCollection();
};
function select(o) {
  selected = o; $('card').hidden = !o; $('side').style.display = o ? 'none' : '';
  if (!tvMode) setHash(o);
  if (!o) { follow = false; return; }
  if (o.live) { wantAircraft(o.hex); if (routes.get(o.call) === undefined) { const i = routeQ.indexOf(o.call); if (i > 0) { routeQ.splice(i, 1); routeQ.unshift(o.call); } } }
  fillCard(true);
}
$('cX').onclick = () => { select(null); if (tvMode) { $('tv').checked = false; tvMode = false; } };
$('cF').onclick = () => { follow = !follow; if (follow) camT.zoom = Math.max(cam.zoom, 0.9); fillCard(false); };
$('tv').onchange = e => { tvMode = e.target.checked; tvNext = 0; if (!tvMode) follow = false; };
$('lbl').onchange = e => showLabels = e.target.checked;
$('trl').onchange = e => showTrails = e.target.checked;
for (const el of document.querySelectorAll('[data-open]')) el.onclick = () => { $('home').style.display = 'none'; $(el.dataset.open).classList.add('open'); drawUI(); if (el.dataset.open === 'coll') renderCollection(); };
for (const el of document.querySelectorAll('[data-close]')) el.onclick = () => { if (el.parentElement.id === 'coll') collNew.clear(); el.parentElement.classList.remove('open'); $('home').style.display = ''; };
$('flTabs').onclick = e => { const b = e.target.closest('button'); if (!b) return; flTab = b.dataset.tab; [...$('flTabs').children].forEach(x => x.classList.toggle('on', x === b)); renderFlights(); };
$('flList').onclick = e => { const el = e.target.closest('.fl'); if (!el) return; const o = planes.get(el.dataset.id); if (o) focusPlane(o); };
$('rwList').onclick = e => { const el = e.target.closest('.rw'); if (!el) return; const r = RUNWAYS[+el.dataset.i]; follow = false; camTrig(); const [rx, ry] = view((r.A.x + r.B.x) / 2, (r.A.y + r.B.y) / 2); camT.x = rx; camT.y = ry; camT.zoom = Math.min(W, H) * 0.85 / r.len; };
const seg = (id, fn) => $(id).onclick = e => { const b = e.target.closest('button'); if (!b) return; [...$(id).children].forEach(c => c.classList.toggle('on', c === b)); fn(b.dataset.v); };
seg('light', v => lightMode = v);
// Taal wisselen: alle teksten in de pagina opnieuw invullen, de kaart (labels) en de lijsten opnieuw tekenen.
function applyLang() {
  document.documentElement.lang = lang;
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = t(el.dataset.t);
  for (const el of document.querySelectorAll('[data-t-title]')) el.title = t(el.dataset.tTitle);
  for (const el of document.querySelectorAll('[data-t-html]')) el.innerHTML = t(el.dataset.tHtml);
  for (const el of document.querySelectorAll('[data-t-ph]')) el.placeholder = t(el.dataset.tPh);
  for (const b of $('lang').children) b.classList.toggle('on', b.dataset.v === lang);
  showWx(); dirty = true; drawUI.t = 0;
  if (selected) fillCard(true);
}
seg('lang', v => { lang = v; try { localStorage.setItem('tams-lang', v); } catch (e) { /* geen opslag */ } applyLang(); });
applyLang();
$('nColl').textContent = `${Object.keys(COLL.al).length}/${collTotal()}`;
seg('cloudMode', v => { cloudMode = v; buildClouds(); });
$('rl').onclick = () => camT.rot = (camT.rot ?? cam.rot) - Math.PI / 4;
$('rr').onclick = () => camT.rot = (camT.rot ?? cam.rot) + Math.PI / 4;
$('rh').onclick = () => { camT.rot = HOME.rot; cam.tilt = HOME.tilt; follow = false; const t = homeTarget(); camT.x = t.x; camT.y = t.y; camT.zoom = t.zoom; };

// ───────────────────────── vluchtschema (optioneel) ─────────────────────────
// Draait server.py met een sleutel voor de Schiphol Flight API, dan geeft /api/flights het schema van een uur geleden
// tot drie uur vooruit: vluchtnummer, geplande en verwachte tijd, gate, bagageband en status. Een vlucht hoort bij een
// toestel op de kaart via de callsign (KLM1234 = KLM + 1234) of anders de registratie.
let SCHED = null;
async function pollFlights() {
  if (mode === 'sim') return;
  if (mode === 'live') {
    let j;
    try { j = await (await fetch('api/flights', { cache: 'no-store' })).json(); } catch (e) { return; } // statische site: geen schema
    if (j === null) return; // server zonder sleutel
    if (j && j.flights && j.flights.length) indexSched(j);
  }
  setTimeout(pollFlights, mode === 'live' ? 60000 : 3000);
}
function indexSched(j) {
  const byCs = new Map(), byReg = new Map(), byFn = new Map(), add = (m, k, f) => { if (k) (m.get(k) || m.set(k, []).get(k)).push(f); };
  for (const f of j.flights) {
    f.ts = Date.parse(f.sched); f.te = f.est ? Date.parse(f.est) : f.ts; f.ta = f.act ? Date.parse(f.act) : null;
    add(byCs, norm(f.cs), f); add(byReg, norm(f.reg), f);
    for (const n of [f.fn, ...(f.shares || [])]) for (const k of flightForms(norm(n))) if (!byFn.has(k)) byFn.set(k, f);
  }
  SCHED = { ...j, byCs, byReg, byFn }; flightsDirty = true;
}
// De vlucht die nu bij dit toestel hoort: eerst dezelfde callsign, dan de richting, dan de tijd die het dichtst bij nu ligt.
function schedFor(o) {
  if (!SCHED || !o.live || o.vehicle) return null;
  const cs = norm(o.call), cands = [...(SCHED.byCs.get(cs) || []), ...(o.reg ? SCHED.byReg.get(norm(o.reg)) || [] : [])];
  if (!cands.length) return null;
  const r = routes.get(o.call), now = Date.now();
  let want = isAMS(r && r.destination) ? 'A' : isAMS(r && r.origin) ? 'D' : null;
  if (!want && !o.ground) want = o.vs < -200 || o.rwyKind === 'arr' ? 'A' : 'D';
  let best = null, bs = -Infinity;
  for (const f of cands) {
    if (want && f.dir !== want && norm(f.cs) !== cs) continue; // alleen de registratie, en de verkeerde kant op: een andere vlucht van dit toestel
    let sc = -Math.abs((f.ta || f.te) - now) / 60000;
    if (norm(f.cs) === cs) sc += 600;
    if (want && f.dir === want) sc += 300;
    if (o.ground && f.dir === 'A' && f.state === 'ARR' && now - (f.ta || f.te) > 45 * 60000) sc -= 400; // lang geleden aangekomen: nu de volgende vlucht
    if (f.dir === 'D' && f.state === 'DEP' && o.ground) sc -= 400;
    if (sc > bs) { bs = sc; best = f; }
  }
  return best;
}
const SCH_ST = { SCH: 'sSCH', AIR: 'sAIR', EXP: 'sEXP', FIR: 'sFIR', LND: 'sLND', FIB: 'sFIB', ARR: 'sARR', DIV: 'sDIV', CNX: 'sCNX', TOM: 'sTOM', DEL: 'sDEL', WIL: 'sWIL', GTO: 'sGTO', BRD: 'sBRD', GCL: 'sGCL', GTD: 'sGTD', DEP: 'sDEP', GCH: 'sGCH' };
const schedStatus = (f) => (SCH_ST[f.state] ? t(SCH_ST[f.state], f.belt || '') : '');
const placeName = (code) => { const p = SCHED && SCHED.places && SCHED.places[code]; return p ? p[lang] || p.city || code : code; };
const schedPlace = (f) => (f.route.length ? f.route[f.dir === 'A' ? 0 : f.route.length - 1] : null);
// Een route in de vorm van adsbdb, uit het schema (voor toestellen waar adsbdb niets of iets oudst weet).
function schedRoute(f) {
  const there = schedPlace(f), ams = { iata_code: 'AMS', icao_code: 'EHAM', municipality: 'Amsterdam' }, p = there ? { iata_code: there, municipality: placeName(there) } : null;
  return { callsign_iata: f.fn, origin: f.dir === 'A' ? p : ams, destination: f.dir === 'A' ? ams : p, fromSchedule: true };
}
setTimeout(pollFlights, 1500);

// ───────────────────────── bord rechts: aankomsten en vertrekken ─────────────────────────
const AP = P(52.3086, 4.7639); // Schiphol, voor de geschatte aankomsttijd
let bTab = 'arr';
const isAMS = (a) => a && (a.icao_code === 'EHAM' || a.iata_code === 'AMS');
const hhmm = (ms) => new Date(ms).toLocaleTimeString(LOC(), { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit' });
function boardRows(kind) {
  const now = Date.now(), rows = [], seen = new Set();
  for (const o of planes.values()) {
    if (o.vehicle || (o.alpha ?? 1) < 0.3) continue;
    const r = routeOf(o), f = schedFor(o);
    let k = f ? (f.dir === 'A' ? 'arr' : 'dep') : isAMS(r?.destination) ? 'arr' : isAMS(r?.origin) ? 'dep' : null;
    if (!k) {
      if (!o.live) k = o.kind === 'arr' ? 'arr' : 'dep';
      else if (!o.ground && o.ft < 12000) k = o.vs < -200 || o.rwyKind === 'arr' ? 'arr' : o.vs > 200 || o.rwyKind === 'dep' ? 'dep' : null;
    }
    if (k !== kind) continue;
    if (f) seen.add(f);
    let st, cls = '', sort, time = '';
    if (kind === 'arr') {
      if (!o.ground) {
        const eta = Math.hypot(o.x - AP.x, o.y - AP.y) / Math.max(65, o.gs * 0.5144);
        time = hhmm(now + eta * 1000); sort = [0, eta];
        if (o.rwy && o.rwyKind === 'arr') { st = t('bLandsOn', rwName(o.rwy)); cls = 'now'; } else st = t(o.ft < 10000 ? 'bApproach' : 'bEnRoute');
      } else if (o.gs > 40) { st = t('bLanded'); cls = 'now'; sort = [1, 0]; }
      else if (o.gs > 2) { st = t('bTaxiIn'); cls = 'go'; sort = [1, 1]; }
      else { st = t('bAtGate'); cls = 'go'; sort = [2, f ? f.ta || f.te : 0]; }
    } else {
      if (o.ground && o.gs > 40) { st = o.rwy ? t('bTakeoff', rwName(o.rwy)) : t('bTakeoffNow'); cls = 'now'; sort = [0, 0]; }
      else if (o.ground && o.gs > 2) { st = t('bTaxiOut'); cls = 'now'; sort = [1, 0]; }
      else if (o.ground) { st = f ? schedStatus(f) || t('bAtGate') : t('bAtGate'); cls = 'go'; sort = [2, f ? f.te : 9e15]; if (f) time = hhmm(f.te); }
      else { st = o.rwy ? t('bAirborne', rwName(o.rwy)) : t('bDeparted'); cls = 'gone'; time = Math.round(o.ft / 100) * 100 >= 1000 ? `${nf(o.ft)} ft` : ''; sort = [3, o.ft]; }
    }
    const place = kind === 'arr' ? r?.origin : r?.destination;
    rows.push({ o, f, sort, st, cls, time, flight: r?.callsign_iata || o.call, type: o.type || '', gate: f && f.gate, city: place ? (place.municipality || place.name || place.iata_code) : (o.live && routes.get(o.call) === null ? t('unknown') : '…'), tail: livOf(o.call).tail });
  }
  // Vluchten uit het schema die (nog) niet op de kaart staan: nog onderweg, of al aan de gate zonder transponder.
  if (SCHED) for (const f of SCHED.flights) {
    if (seen.has(f) || f.dir !== (kind === 'arr' ? 'A' : 'D') || f.state === 'CNX' && f.ts < now) continue;
    const tt = f.ta || f.te, done = kind === 'arr' ? ['ARR', 'FIB'].includes(f.state) || f.state === 'LND' : f.state === 'DEP';
    if (done ? now - tt > 20 * 60000 : tt < now - 60 * 60000 || tt > now + 150 * 60000) continue;
    const late = f.te - f.ts > 5 * 60000;
    rows.push({ o: null, f, sort: kind === 'arr' ? (done ? [2, tt] : [0, Math.max(0, (tt - now) / 1000)]) : (done ? [3, -tt] : [2, tt]), st: schedStatus(f), cls: done ? 'gone' : late ? 'now' : '', time: hhmm(tt), flight: f.fn, type: f.type || '', gate: f.gate, city: placeName(schedPlace(f)) || '…', tail: livOf(f.cs).tail });
  }
  return rows.sort((a, b) => a.sort[0] - b.sort[0] || a.sort[1] - b.sort[1]);
}
function renderBoard() {
  const list = $('bList'); if (!list) return;
  const rows = boardRows(bTab), keep = list.scrollTop;
  $('bCity').textContent = t(bTab === 'arr' ? 'colFrom' : 'colTo'); $('bFoot').textContent = t(SCHED ? 'boardFootSched' : 'boardFoot');
  list.innerHTML = rows.length ? rows.slice(0, 60).map((r) => `<div class="brow${r.o ? '' : ' off'}" data-id="${r.o ? esc(r.o.id) : ''}" data-fn="${esc(r.flight)}"><i style="background:${r.tail}"></i><div><b>${esc(r.flight)}</b><small>${esc(r.type)}</small></div><div class="city">${esc(r.city)}${r.gate ? `<small>${esc(t('gateN', r.gate))}</small>` : ''}</div><div class="st ${r.cls}">${r.time ? `<em>${esc(r.time)}</em>` : ''}${esc(r.st)}</div></div>`).join('')
    : `<div class="bempty">${t(bTab === 'arr' ? 'noArr' : 'noDep')}</div>`;
  list.scrollTop = keep;
}
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
$('bTabs').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; bTab = b.dataset.tab; [...$('bTabs').children].forEach((x) => x.classList.toggle('on', x === b)); $('bList').scrollTop = 0; renderBoard(); };
$('bList').onclick = (e) => { const el = e.target.closest('.brow'); if (!el) return; const o = planes.get(el.dataset.id); if (!o) { toast(t('notInView', el.dataset.fn)); return; } focusPlane(o, o.ground ? 1.6 : 0.7); $('board').classList.remove('open'); };

// ───────────────────────── zoeken, links en sneltoetsen ─────────────────────────
// Een vlucht vinden op vluchtnummer (KL1234), callsign (KLM1234) of registratie (PH-BXA), net als op het bord.
const IATA_ICAO = { KL: 'KLM', WA: 'KLC', HV: 'TRA', TO: 'TVF', U2: 'EZY', EC: 'EJU', DS: 'EZS', BA: 'BAW', LH: 'DLH', AF: 'AFR', DL: 'DAL', UA: 'UAL', AA: 'AAL', AC: 'ACA', EK: 'UAE', QR: 'QTR', EY: 'ETD', SK: 'SAS', AY: 'FIN', DY: 'NAX', D8: 'NSZ', LX: 'SWR', OS: 'AUA', SN: 'BEL', IB: 'IBE', VY: 'VLG', TP: 'TAP', TK: 'THY', PC: 'PGT', A3: 'AEE', LO: 'LOT', EI: 'EIN', FI: 'ICE', CX: 'CPA', SQ: 'SIA', KE: 'KAL', CI: 'CAL', MU: 'CES', CA: 'CCA', CZ: 'CSN', KQ: 'KQA', MK: 'MAU', SV: 'SVA', LY: 'ELY', MS: 'MSR', AT: 'RAM', OU: 'CTN', RO: 'ROT', BT: 'BTI', OR: 'TFL', XQ: 'SXS', EW: 'EWG', LG: 'LGL', XC: 'CXI', CD: 'CND', LS: 'EXS', TB: 'JAF', AM: 'AMX', TG: 'THA', GA: 'GIA', BR: 'EVA', MH: 'MAS', ET: 'ETH', WS: 'WJA', PY: 'SLM', UX: 'AEA', AZ: 'ITY', JU: 'ASL', KC: 'KZR', HY: 'UZB', AI: 'AIC', OZ: 'AAR', HU: 'CHH', MF: 'CXA', DE: 'CFG', TS: 'TSC', MP: 'MPH' };
const norm = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
// "KL0605" en "KL605" zijn dezelfde vlucht; "KL605" is ook "KLM605".
function flightForms(n) {
  const out = new Set([n]), m = n.match(/^([A-Z]{3}|[A-Z0-9]{2})(0*)(\d{1,4}[A-Z]?)$/);
  if (m) { out.add(m[1] + m[3]); if (IATA_ICAO[m[1]]) out.add(IATA_ICAO[m[1]] + m[3]); }
  return out;
}
function planeKeys(o) {
  const r = routeOf(o), info = o.live ? acInfo.get(o.hex) : null, keys = new Set();
  const sf = schedFor(o);
  for (const k of [o.call, r && r.callsign_iata, r && r.callsign_icao, o.reg, info && info.registration, o.hex, sf && sf.fn, ...(sf ? sf.shares || [] : [])]) if (k) for (const f of flightForms(norm(k))) keys.add(f);
  return keys;
}
function findPlanes(q, exactOnly) {
  const forms = flightForms(norm(q)); if (norm(q).length < 2) return [];
  const out = [];
  for (const o of planes.values()) {
    if ((o.alpha ?? 1) < 0.3) continue;
    let score = 0;
    for (const k of planeKeys(o)) for (const f of forms) { if (k === f) score = 3; else if (!exactOnly && k.startsWith(f)) score = Math.max(score, 2); else if (!exactOnly && f.length >= 3 && k.includes(f)) score = Math.max(score, 1); }
    if (score) out.push([score, o]);
  }
  return out.sort((a, b) => b[0] - a[0] || (a[1].vehicle ? 1 : 0) - (b[1].vehicle ? 1 : 0) || a[1].call.localeCompare(b[1].call)).map((x) => x[1]);
}
function focusPlane(o, zoom) { select(o); follow = true; camT.zoom = Math.max(cam.zoom, zoom || (o.ground ? 1.4 : 0.7)); }
let qHi = 0;
function renderSearch() {
  const q = $('q').value, res = $('qRes');
  if (norm(q).length < 2) { res.innerHTML = ''; return; }
  const hits = findPlanes(q).slice(0, 6); qHi = Math.min(qHi, Math.max(0, hits.length - 1));
  res.innerHTML = hits.length ? hits.map((o, i) => {
    const r = routeOf(o), l = livOf(o.call), cs = r && r.callsign_iata ? r.callsign_iata : o.call;
    const rt = r ? `${(r.origin && (r.origin.municipality || r.origin.iata_code)) || '?'} → ${(r.destination && (r.destination.municipality || r.destination.iata_code)) || '?'}` : (l.name || '');
    return `<div class="fl${i === qHi ? ' hi' : ''}" data-id="${esc(o.id)}"><div class="sw" style="background:${l.tail}"></div><b>${esc(cs)}</b><span class="a">${esc(o.ground ? status(o) : nf(o.ft) + ' ft')}</span><span class="r">${esc([rt, o.type, o.reg].filter(Boolean).join(' · '))}</span></div>`;
  }).join('') : `<div class="qmiss">${esc(schedLine(q) || t('notInView', q.trim().toUpperCase()))}</div>`;
}
$('q').addEventListener('input', () => { qHi = 0; renderSearch(); });
$('q').addEventListener('keydown', (e) => {
  const items = [...$('qRes').querySelectorAll('.fl')];
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (items.length) { qHi = (qHi + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length; renderSearch(); } }
  else if (e.key === 'Enter') { const el = items[qHi]; if (el) pickResult(el); }
  else if (e.key === 'Escape') { e.stopPropagation(); $('q').value = ''; renderSearch(); $('q').blur(); }
});
$('qRes').onclick = (e) => { const el = e.target.closest('.fl'); if (el) pickResult(el); };
// Staat een gezochte vlucht wel in het schema maar niet op de kaart: zeg wanneer en waar.
function schedLine(q) {
  if (!SCHED) return ''; let f = null; for (const k of flightForms(norm(q))) if ((f = SCHED.byFn.get(k))) break;
  if (!f) return '';
  return [f.fn, (f.dir === 'A' ? t('from', placeName(schedPlace(f))) : t('to', placeName(schedPlace(f)))), hhmm(f.te), f.gate && t('gateN', f.gate), schedStatus(f), t('notYet')].filter(Boolean).join(' · ');
}
function pickResult(el) { const o = planes.get(el.dataset.id); if (!o) return; $('q').value = ''; renderSearch(); $('q').blur(); focusPlane(o); }

// De link van de pagina volgt het gekozen toestel: tiny-schiphol/#KLM1234. Wie die link opent, krijgt het toestel
// zodra het in de live data zit (of een melding als het er na een halve minuut nog niet is).
const shareId = (o) => norm(o.call) || o.hex || o.id;
function setHash(o) { const h = o ? '#' + encodeURIComponent(shareId(o)) : ''; if ((location.hash || '') !== h) history.replaceState(null, '', location.pathname + location.search + h); }
let pending = null;
function wantFromHash() { const h = decodeURIComponent(location.hash.slice(1)).trim(); pending = h ? { q: h, until: performance.now() + 30000 } : null; checkPending(); }
function checkPending() {
  if (!pending || mode === 'init') return;
  const hit = findPlanes(pending.q, true)[0];
  if (hit) { pending = null; focusPlane(hit); }
  else if (performance.now() > pending.until) { toast(t('notInView', pending.q.toUpperCase())); pending = null; }
}
addEventListener('hashchange', wantFromHash);
// ?view=lat,lon,zoom,draaiing  ?sky=day|night  ?clouds=off|ring  ?tv=1  ?lang=en
function applyParams() {
  const q = new URLSearchParams(location.search), v = (q.get('view') || '').split(',').map(Number);
  if (v.length >= 3 && v.slice(0, 3).every(Number.isFinite)) {
    if (Number.isFinite(v[3])) cam.rot = v[3] * rad; camTrig();
    const p = P(v[0], v[1]), [rx, ry] = view(p.x, p.y); cam.x = rx; cam.y = ry; cam.zoom = clamp(v[2], 0.025, 8); touched = true;
  }
  const pickSeg = (id, val) => { const b = $(id).querySelector(`[data-v="${val}"]`); if (b) b.click(); };
  if (['day', 'night'].includes(q.get('sky'))) pickSeg('light', q.get('sky'));
  if (['off', 'ring'].includes(q.get('clouds'))) pickSeg('cloudMode', q.get('clouds'));
  if (q.get('tv') === '1') { $('tv').checked = true; tvMode = true; }
  wantFromHash();
}
function viewLink(withPlane) {
  const c = unS(W / 2, H / 2), [la, lo] = toLL(c.x, c.y), q = new URLSearchParams(location.search);
  q.set('view', [la.toFixed(5), lo.toFixed(5), cam.zoom.toFixed(3), Math.round(cam.rot / rad)].join(','));
  return location.origin + location.pathname + '?' + q.toString().replace(/%2C/g, ',') + (withPlane && selected ? '#' + encodeURIComponent(shareId(selected)) : '');
}
async function share(url, title) {
  try { if (navigator.share && matchMedia('(pointer:coarse)').matches) { await navigator.share({ title, url }); return; } } catch (e) { return; /* geannuleerd */ }
  try { await navigator.clipboard.writeText(url); toast(t('linkCopied')); return; } catch (e) { /* geen klembord-API (http) */ }
  const ta = document.createElement('textarea'); ta.value = url; ta.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(ta); ta.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch (e) { /* niet ondersteund */ }
  ta.remove(); toast(ok ? t('linkCopied') : url);
}
$('cShare').onclick = () => share(location.origin + location.pathname + location.search + '#' + encodeURIComponent(shareId(selected)), 'Tiny Schiphol · ' + selected.call);
$('viewLink').onclick = () => share(viewLink(false), 'Tiny Schiphol');
function toast(msg) { const el = $('toast'); el.textContent = msg; el.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('on'), 3200); }

// Sneltoetsen: / zoeken, Esc sluiten, f volgen, h beginpositie, t tv-modus, l labels.
addEventListener('keydown', (e) => {
  if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable]')) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key;
  if (k === 'Escape') { select(null); return; }
  if (k === '/') { e.preventDefault(); if (selected) select(null); for (const el of document.querySelectorAll('.sub.open')) el.classList.remove('open'); $('home').style.display = ''; $('q').focus(); }
  else if (k === 'f' && selected) $('cF').click();
  else if (k === 'h') $('rh').click();
  else if (k === 't') { $('tv').checked = !$('tv').checked; $('tv').dispatchEvent(new Event('change')); }
  else if (k === 'l') { $('lbl').checked = !$('lbl').checked; $('lbl').dispatchEvent(new Event('change')); }
});

// Op een smal scherm is het bord een paneel onderaan: tik op de kop om het open of dicht te doen.
const narrow = (px) => matchMedia(`(max-width:${px}px)`).matches;
$('bHead').onclick = (e) => { if (e.target.closest('a') || !narrow(900)) return; $('board').classList.toggle('open'); };
$('sideMin').onclick = () => { const min = $('side').classList.toggle('min'); $('sideMin').setAttribute('aria-expanded', String(!min)); };
if (narrow(600)) { $('side').classList.add('min'); $('sideMin').setAttribute('aria-expanded', 'false'); }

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
});
cv.addEventListener('pointermove', e => {
  const p = ptrs.get(e.pointerId);
  if (!p) { hover = pickPlane(e.clientX, e.clientY); cv.style.cursor = hover ? 'pointer' : ''; return; }
  const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; moved += Math.abs(dx) + Math.abs(dy);
  if (ptrs.size === 2 && pinch) { const [a, b] = [...ptrs.values()]; cam.zoom = clamp(pinch.z * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d, 0.025, 8); cam.rot = pinch.r + (Math.atan2(b.y - a.y, b.x - a.x) - pinch.a); camT.zoom = camT.rot = null; return; }
  if (moved > 4) { follow = false; if (tvMode) { tvMode = false; $('tv').checked = false; } }
  if (dragMode === 'rot') { camT.rot = null; cam.rot += dx * 0.006; cam.tilt = clamp(cam.tilt - dy * 0.003, 0.3, 0.98); }
  else { cam.x -= dx / cam.zoom; cam.y -= dy / cam.zoom; camT.x = camT.y = null; }
});
const up = e => { ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null; if (!ptrs.size) cv.classList.remove('drag'); if (moved < 5 && e.type === 'pointerup') { const o = pickPlane(e.clientX, e.clientY); if (!o && FOKKER.sx != null && Math.hypot(FOKKER.sx - e.clientX, FOKKER.sy - e.clientY) < 18) toast(t('fokker')); select(o); if (o && tvMode) { tvMode = false; $('tv').checked = false; } } };
cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
cv.addEventListener('wheel', e => {
  e.preventDefault(); camT.zoom = null;
  const f = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), nz = clamp(cam.zoom * f, 0.025, 8);
  if (!follow) { const mx = e.clientX - W / 2, my = e.clientY - H / 2; cam.x += mx / cam.zoom - mx / nz; cam.y += my / cam.zoom - my / nz; }
  cam.zoom = nz;
}, { passive: false });
function pickPlane(x, y) { let best = null, bd = 20; for (const o of screenPlanes) { const d = Math.hypot(o.sx - x, o.sy - y); if (d < bd) { bd = d; best = o; } } return best; }

function homeTarget() {
  const save = { ...cam }; cam.rot = HOME.rot; camTrig();
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (const p of HOLE) { const [a, b] = view(p.x, p.y); x0 = Math.min(x0, a); x1 = Math.max(x1, a); y0 = Math.min(y0, b); y1 = Math.max(y1, b); }
  const m = holeR() * 1.3, z = clamp(Math.min((W - (W > 700 ? 300 : 20)) / (x1 - x0 + 2 * m), H / (y1 - y0 + 2 * m * cam.tilt)), 0.025, 2);
  const rx = (x0 + x1) / 2, ry = (y0 + y1) / 2; Object.assign(cam, save); camTrig();
  return { x: rx - (W > 700 ? 130 : 0) / z, y: ry, zoom: z };
}
let touched = false; cv.addEventListener('pointerdown', () => touched = true); cv.addEventListener('wheel', () => touched = true);
addEventListener('resize', () => { resize(); if (!touched) Object.assign(cam, homeTarget()); });
resize(); camTrig(); buildClouds(); Object.assign(cam, homeTarget()); applyParams();
loadWx(); poll(); routeWorker();
requestAnimationFrame(frame);
