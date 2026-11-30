// Tiny Schiphol: live aircraft on the isometric map.
// Uses the viewer's own globals (index.html): viewer, M, VIEW, groundToImage, wgsToRd, rdToLocal, L.
// Planes come from api/planes (server.py proxies adsb.fi / adsb.lol); routes and aircraft details from adsbdb via
// api/route and api/aircraft. Without that API (e.g. a static host) the map shows simulated traffic.
(() => {
  'use strict';
  const API = window.TS_API || 'api/';
  const rad = Math.PI / 180, clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, t) => a + (b - a) * t;
  const ZS = 0.4; // altitude shown at this fraction, so approaches stay on the map
  const SUN_AZ = 250 * rad, SUN_EL = 40 * rad;
  const SHADOW = { x: -Math.sin(SUN_AZ) / Math.tan(SUN_EL), z: Math.cos(SUN_AZ) / Math.tan(SUN_EL) }; // ground shift per meter up

  // ── aircraft types → sprite family and real length ─────────────────────────────────────────
  const TYPES = {
    A318: [31.4, 'n'], A319: [33.8, 'n'], A320: [37.6, 'n'], A20N: [37.6, 'n'], A321: [44.5, 'n'], A21N: [44.5, 'n'], A19N: [33.8, 'n'],
    B736: [31.2, 'n'], B737: [33.6, 'n'], B738: [39.5, 'n'], B739: [42.1, 'n'], B37M: [35.6, 'n'], B38M: [39.5, 'n'], B39M: [42.2, 'n'], B752: [47.3, 'n'], B753: [54.4, 'n'],
    E170: [29.9, 'n'], E75L: [31.7, 'n'], E75S: [31.7, 'n'], E190: [36.2, 'n'], E195: [38.7, 'n'], E290: [36.3, 'n'], E295: [41.5, 'n'], BCS1: [35, 'n'], BCS3: [38.7, 'n'],
    CRJ7: [32.5, 'r'], CRJ9: [36.4, 'r'], CRJX: [39.1, 'r'], F70: [30.9, 'r'], F100: [35.5, 'r'], MD82: [45, 'r'],
    A332: [58.8, 'w'], A333: [63.7, 'w'], A338: [58.8, 'w'], A339: [63.7, 'w'], A359: [66.8, 'w'], A35K: [73.8, 'w'], A306: [54.1, 'w'], A310: [46.7, 'w'],
    B762: [48.5, 'w'], B763: [54.9, 'w'], B764: [61.4, 'w'], B772: [63.7, 'w'], B77L: [63.7, 'w'], B77W: [73.9, 'w'], B778: [70.9, 'w'], B779: [76.7, 'w'],
    B788: [56.7, 'w'], B789: [62.8, 'w'], B78X: [68.3, 'w'], MD11: [61.6, 'w'],
    B744: [70.7, 'q'], B74F: [70.7, 'q'], B748: [76.3, 'q'], A388: [72.7, 'q'], A343: [63.7, 'q'], A346: [75.4, 'q'], A124: [69.1, 'q'], C17: [53, 'q'],
    AT43: [22.7, 't'], AT45: [22.7, 't'], AT72: [27.2, 't'], AT75: [27.2, 't'], AT76: [27.2, 't'], DH8D: [32.8, 't'], DH8C: [25.7, 't'], SF34: [19.7, 't'], C130: [29.8, 't'], BE20: [13.3, 't'], B350: [14.2, 't'],
    C172: [8.3, 'g'], C182: [8.8, 'g'], P28A: [7.3, 'g'], PC12: [14.4, 'g'], DA40: [8, 'g'], SR22: [7.9, 'g'], C208: [11.5, 'g'],
    GLF4: [26.9, 'b'], GLF5: [29.4, 'b'], GLF6: [30.4, 'b'], G280: [20.3, 'b'], GLEX: [30.3, 'b'], GL5T: [29.5, 'b'], GL7T: [33.8, 'b'], CL35: [20.9, 'b'], CL60: [20.9, 'b'],
    FA7X: [23.2, 'b'], FA8X: [24.5, 'b'], F2TH: [20.2, 'b'], F900: [20.2, 'b'], C56X: [16, 'b'], C68A: [19.4, 'b'], C25A: [14.4, 'b'], E55P: [15.6, 'b'], E35L: [26.3, 'b'], LJ45: [17.7, 'b'], PC24: [16.9, 'b'],
    EC35: [10.2, 'h'], EC45: [13, 'h'], EC30: [10.8, 'h'], A139: [16.7, 'h'], AS65: [13.7, 'h'], H160: [14, 'h'], EC55: [14.3, 'h'], R44: [11.7, 'h'],
  };
  const typeOf = (t) => TYPES[t] || (/^(EC|AS3|H1|R4|A1[0-9]|S76)/.test(t || '') ? [12, 'h'] : [37.6, 'n']);

  // ── liveries: name, tail, engines, fuselage (null = white) ──────────────────────────────────
  const LIV = {
    KLM: ['KLM', '#00a1de', '#00a1de', '#6fbfe0'], KLC: ['KLM Cityhopper', '#00a1de', '#00a1de', '#6fbfe0'], MPH: ['Martinair Cargo', '#e34234', '#0b4d8c'],
    TRA: ['Transavia', '#00d26a', '#00d26a'], TVF: ['Transavia France', '#00d26a', '#00d26a'], EZY: ['easyJet', '#ff6600', '#ff6600'], EJU: ['easyJet Europe', '#ff6600', '#ff6600'], EZS: ['easyJet Switzerland', '#ff6600', '#ff6600'],
    RYR: ['Ryanair', '#073590', '#073590'], RUK: ['Ryanair UK', '#073590', '#073590'], WZZ: ['Wizz Air', '#c6007e', '#c6007e'],
    DLH: ['Lufthansa', '#0a1d3d', '#0a1d3d'], CLH: ['Lufthansa CityLine', '#0a1d3d', '#0a1d3d'], BAW: ['British Airways', '#0b2a6b', '#c9ced4'], CFE: ['BA CityFlyer', '#0b2a6b', '#c9ced4'],
    AFR: ['Air France', '#0a2a6b', '#d0d4da'], HOP: ['Air France Hop', '#0a2a6b', '#d0d4da'], DAL: ['Delta', '#c01933', '#1b2f5b'], UAL: ['United', '#1b3c82', '#1b3c82'], AAL: ['American Airlines', '#b52d3a', '#c9ced4', '#c9ced4'],
    ACA: ['Air Canada', '#1c1c1c', '#1c1c1c'], UAE: ['Emirates', '#d71921', '#d0d4da'], QTR: ['Qatar Airways', '#5c0632', '#5c0632'], ETD: ['Etihad', '#b8986b', '#b8986b'],
    SAS: ['SAS', '#1c2b5a', '#1c2b5a'], FIN: ['Finnair', '#0b1560', '#0b1560'], NAX: ['Norwegian', '#d81939', '#d81939'], NSZ: ['Norwegian', '#d81939', '#d81939'],
    SWR: ['Swiss', '#d51e29', '#d0d4da'], AUA: ['Austrian', '#d51e29', '#d51e29'], BEL: ['Brussels Airlines', '#0b2a5b', '#0b2a5b'], IBE: ['Iberia', '#d7192d', '#f4b400'], VLG: ['Vueling', '#ffcc00', '#2c2c2c'],
    TAP: ['TAP Air Portugal', '#d1232a', '#1f9d55'], THY: ['Turkish Airlines', '#c8102e', '#d0d4da'], PGT: ['Pegasus', '#ffcc00', '#ffcc00'], AEE: ['Aegean', '#1b3e8f', '#1b3e8f'], LOT: ['LOT', '#123c78', '#123c78'],
    EIN: ['Aer Lingus', '#00826a', '#00826a'], ICE: ['Icelandair', '#0d2d6c', '#0d2d6c'], CPA: ['Cathay Pacific', '#00655b', '#00655b'], SIA: ['Singapore Airlines', '#f0a500', '#123c78'],
    KAL: ['Korean Air', '#1d4e9e', '#dfeefa', '#bcd8f0'], CAL: ['China Airlines', '#d1a0b4', '#d1a0b4'], CES: ['China Eastern', '#c8102e', '#1b3e8f'], CCA: ['Air China', '#c8102e', '#d0d4da'],
    KQA: ['Kenya Airways', '#c8102e', '#c8102e'], SVA: ['Saudia', '#1c6a4f', '#1c6a4f'], ELY: ['El Al', '#0b2a6b', '#0b2a6b'], MSR: ['EgyptAir', '#0b2a6b', '#0b2a6b'], RAM: ['Royal Air Maroc', '#c8102e', '#c8102e'],
    CLX: ['Cargolux', '#1b3e8f', '#d0d4da'], GTI: ['Atlas Air', '#1b3e8f', '#d0d4da'], FDX: ['FedEx', '#4d148c', '#ff6600', '#4d148c'], UPS: ['UPS', '#5a3b23', '#5a3b23', '#5a3b23'],
    BTI: ['airBaltic', '#b5d334', '#b5d334'], JAF: ['TUI fly Belgium', '#71c5e8', '#71c5e8'], TUI: ['TUI', '#71c5e8', '#71c5e8'], CXI: ['Corendon', '#d71920', '#d71920'], CND: ['Corendon Dutch', '#d71920', '#d71920'],
    EXS: ['Jet2', '#d71920', '#d71920'], SXS: ['SunExpress', '#f6a800', '#f6a800'], EWG: ['Eurowings', '#a3195b', '#a3195b'], LGL: ['Luxair', '#4fb1e3', '#4fb1e3'], NJE: ['NetJets', '#2a2a2a', '#d0d4da'],
  };
  const livOf = (cs) => { const l = LIV[(cs || '').slice(0, 3)]; return l ? { key: cs.slice(0, 3), name: l[0], tail: l[1], eng: l[2], body: l[3] || null } : { key: '_', name: '', tail: '#8a93a6', eng: '#c3c9d0', body: null }; };

  // ── runways (thresholds), for runway-in-use and the simulation ───────────────────────────────
  const RWY = [['Polderbaan', '18R', [52.3622, 4.7119], '36L', [52.3286, 4.7111]], ['Zwanenburgbaan', '18C', [52.3314, 4.7400], '36C', [52.2969, 4.7374]],
    ['Aalsmeerbaan', '18L', [52.3214, 4.7801], '36R', [52.2906, 4.7773]], ['Kaagbaan', '06', [52.2878, 4.7342], '24', [52.3044, 4.7783]],
    ['Buitenveldertbaan', '09', [52.3166, 4.7466], '27', [52.3182, 4.7969]], ['Oostbaan', '04', [52.3004, 4.7835], '22', [52.3138, 4.7973]]];
  let ENDS = {};
  const loc = (lat, lon) => { const [X, Y] = wgsToRd(lat, lon); return rdToLocal(X, Y); };
  function buildEnds() {
    ENDS = {};
    for (const [name, c1, p1, c2, p2] of RWY) {
      const A = loc(...p1), B = loc(...p2), len = Math.hypot(B.x - A.x, B.z - A.z), fx = (B.x - A.x) / len, fz = (B.z - A.z) / len;
      ENDS[c1] = { code: c1, name, T: A, fx, fz, len, hdg: (Math.atan2(fx, -fz) / rad + 360) % 360 };
      ENDS[c2] = { code: c2, name, T: B, fx: -fx, fz: -fz, len, hdg: (Math.atan2(-fx, fz) / rad + 360) % 360 };
    }
  }

  // ── sprites ─────────────────────────────────────────────────────────────────────────────────
  const SPR = {};
  const img = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
  async function loadSprites() {
    const idx = await (await fetch('planes/index.json')).json();
    await Promise.all(Object.entries(idx).map(async ([f, info]) => {
      const [base, mask, shadow] = await Promise.all([img(`planes/${f}.webp`), img(`planes/${f}-mask.png`), img(`planes/${f}-shadow.webp`)]);
      SPR[f] = { ...info, base, mask, shadow, maskData: null, cache: new Map() };
    }));
  }
  const hexRgb = (h) => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
  // One frame of a family in an airline's colours, painted once and kept.
  function frameFor(fam, i, liv) {
    const s = SPR[fam], key = i + liv.key;
    let c = s.cache.get(key); if (c) return c;
    const w = s.frameW, h = s.frameH, sx = (i % s.cols) * w, sy = Math.floor(i / s.cols) * h;
    c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(s.base, sx, sy, w, h, 0, 0, w, h);
    const m = document.createElement('canvas').getContext('2d', { willReadFrequently: true }); m.canvas.width = w; m.canvas.height = h; m.drawImage(s.mask, sx, sy, w, h, 0, 0, w, h);
    const px = g.getImageData(0, 0, w, h), mk = m.getImageData(0, 0, w, h).data, d = px.data;
    const tail = hexRgb(liv.tail), eng = hexRgb(liv.eng), body = liv.body ? hexRgb(liv.body) : null;
    for (let k = 0; k < d.length; k += 4) {
      if (!mk[k + 3]) continue;
      const col = mk[k] > 128 ? tail : mk[k + 2] > 128 ? eng : mk[k + 1] > 128 ? body : null;
      if (!col) continue;
      const shade = Math.min(1.15, (d[k] + d[k + 1] + d[k + 2]) / (3 * 228));
      const g0 = (col[0] + col[1] + col[2]) / 3; for (let c = 0; c < 3; c++) d[k + c] = Math.min(255, (col[c] * 0.82 + g0 * 0.18) * shade * 0.94);
    }
    g.putImageData(px, 0, 0);
    if (s.cache.size > 600) s.cache.clear();
    s.cache.set(key, c);
    return c;
  }

  // ── planes ──────────────────────────────────────────────────────────────────────────────────
  const planes = new Map(), routes = new Map(), routeQ = [], acInfo = new Map();
  let mode = 'init', fails = 0, src = null;
  function ingest(list) {
    const now = performance.now();
    for (const a of list) {
      if (a.lat == null || a.lon == null) continue;
      const ground = a.alt_baro === 'ground' || (typeof a.alt_baro === 'number' && a.alt_baro < 30 && (a.gs || 0) < 80);
      const ft = ground ? 0 : (typeof a.alt_baro === 'number' ? a.alt_baro : (a.alt_geom || 0));
      if (ft > 20000) continue;
      const p = loc(a.lat, a.lon);
      let o = planes.get(a.hex);
      const trk = (a.track ?? a.true_heading ?? a.mag_heading ?? (o ? o.trk / rad : 0)) * rad;
      if (!o) { o = { id: a.hex, live: true, x: p.x, z: p.z, alt: Math.max(0, ft * 0.3048), hdg: trk, trail: [] }; planes.set(a.hex, o); }
      Object.assign(o, { bx: p.x, bz: p.z, balt: Math.max(0, ft * 0.3048), bt: now - (a.seen_pos || 0) * 1000, trk, gsms: (a.gs || 0) * 0.5144, vr: (a.baro_rate ?? a.geom_rate ?? 0) * 0.00508,
        call: (a.flight || '').trim() || a.r || a.hex.toUpperCase(), type: a.t || '', reg: a.r || '', desc: a.desc || '', year: a.year || '', owner: a.ownOp || '',
        ground, ft, gs: a.gs || 0, vs: a.baro_rate ?? a.geom_rate ?? 0, seen: now, seenAgo: a.seen || 0, hex: a.hex, squawk: a.squawk || '', parked: !!a.parked });
      if (o.parked || (ground && (a.gs || 0) < 3)) snapToStand(o);
      if (/^[A-Z]{3}\d/.test(o.call) && !routes.has(o.call)) { routes.set(o.call, undefined); routeQ.push(o.call); }
    }
    for (const [id, o] of planes) if (o.live && now - o.seen > 30000) planes.delete(id);
  }
  // Parked planes stand neatly on their stand: nose at the stop mark, facing the pier (stands.json, from OSM).
  let STANDS = [];
  fetch('stands.json').then((r) => r.json()).then((s) => { STANDS = s.map((t) => { const p = loc(...rdToWgsPair(t.nose)); return { x: p.x, z: p.z, fx: t.dir[0], fz: -t.dir[1] }; }); }).catch(() => {});
  function rdToWgsPair([X, Y]) { return rdToWgs(X, Y); }
  function snapToStand(o) {
    let best = null, bd = 55;
    for (const s of STANDS) { const d = Math.hypot(s.x - o.bx, s.z - o.bz); if (d < bd) { bd = d; best = s; } }
    if (!best) return;
    const half = typeOf(o.type)[0] / 2;
    o.bx = best.x - best.fx * half; o.bz = best.z - best.fz * half; o.gsms = 0;
    o.trk = Math.atan2(best.fx, -best.fz);
    if (o.snapped !== best) { o.x = o.bx; o.z = o.bz; o.hdg = o.trk; o.snapped = best; }
  }
  async function poll() {
    try {
      const r = await fetch(API + 'planes', { cache: 'no-store' }); if (!r.ok) throw 0;
      const j = await r.json(); if (!j.src) throw 0;
      src = j.src; fails = 0;
      if (mode !== 'live') { for (const [id, o] of planes) if (!o.live) planes.delete(id); mode = 'live'; }
      ingest(j.ac || []);
    } catch { if (++fails >= 2 && mode !== 'sim') { mode = 'sim'; planes.clear(); seedSim(); } }
    setTimeout(poll, mode === 'sim' ? 30000 : 3000);
  }
  async function routeWorker() {
    const cs = routeQ.shift();
    if (cs) { try { const j = await (await fetch(API + 'route?cs=' + encodeURIComponent(cs))).json(); routes.set(cs, j && j.flightroute ? j.flightroute : null); } catch { routes.set(cs, null); } if (sel && sel.call === cs) card(); }
    setTimeout(routeWorker, cs ? 450 : 1000);
  }
  async function wantAircraft(hex) {
    if (!hex || acInfo.has(hex)) return; acInfo.set(hex, undefined);
    try { const j = await (await fetch(API + 'aircraft?hex=' + hex)).json(); acInfo.set(hex, j && j.aircraft ? j.aircraft : null); } catch { acInfo.set(hex, null); }
    if (sel && sel.hex === hex) card();
  }
  function update(o, dt, now) {
    if (!o.live) return simStep(o, dt);
    const t = Math.min(20, (now - o.bt) / 1000), mv = o.gsms > (o.ground ? 1.5 : 0);
    const px = o.bx + (mv ? Math.sin(o.trk) * o.gsms * t : 0), pz = o.bz - (mv ? Math.cos(o.trk) * o.gsms * t : 0), pa = o.ground ? 0 : Math.max(0, o.balt + o.vr * t);
    const k = 1 - Math.exp(-dt * 2.5);
    o.x = lerp(o.x, px, k); o.z = lerp(o.z, pz, k); o.alt = lerp(o.alt, pa, k);
    if (mv || !o.ground) o.hdg += (((o.trk - o.hdg + Math.PI * 3) % (Math.PI * 2)) - Math.PI) * k;
  }

  // simulation (static host without the API)
  let simT = 0, simNext = 0, simN = 0;
  const SIM_AL = [['KLM', ['B738', 'B77W', 'B789', 'A21N', 'A333']], ['KLC', ['E190', 'E295', 'E75L']], ['TRA', ['B738', 'A21N']], ['EZY', ['A320', 'A21N']], ['DLH', ['A20N']], ['BAW', ['A320']], ['DAL', ['A339']], ['UAE', ['B77W', 'A388']], ['CPA', ['A359']], ['MPH', ['B744']]];
  function simPlane(kind, code, prog = 0) {
    const e = ENDS[code]; if (!e) return;
    const [al, types] = SIM_AL[Math.random() * SIM_AL.length | 0];
    planes.set('sim' + simN, { id: 'sim' + simN++, live: false, kind, e, s: kind === 'arr' ? -15000 + prog * 15000 : prog * 9000, v: kind === 'arr' ? 72 : prog ? 80 : 0, call: al + (100 + Math.random() * 1800 | 0),
      type: types[Math.random() * types.length | 0], reg: '', alt: 0, alpha: 1, hdg: Math.atan2(e.fx, -e.fz), trail: [], ground: kind !== 'arr', gs: 0, vs: 0, ft: 0 });
  }
  function seedSim() { simPlane('arr', '18R', 0.3); simPlane('arr', '06', 0.65); simPlane('dep', '24', 0.3); simPlane('dep', '36L', 0.02); }
  function simStep(o, dt) {
    const e = o.e;
    if (o.kind === 'arr') { if (o.s < 0) { o.v = 72; o.alt = -o.s * Math.tan(3 * rad); o.vs = -700; o.ground = false; } else { o.v = Math.max(12, o.v - 2.6 * dt); o.alt = 0; o.vs = 0; o.ground = true; if (o.s > Math.min(2300, e.len - 200)) o.alpha -= dt * 0.5; } }
    else { o.v = Math.min(95, o.v + (o.s < 1900 ? 2.4 : 1.2) * dt); if (o.s > 1700) { o.alt += 11 * dt; o.ground = false; o.vs = 2100; } else { o.ground = true; o.vs = 0; } if (o.s > 14000) o.alpha -= dt * 0.5; }
    o.s += o.v * dt; o.x = e.T.x + e.fx * o.s; o.z = e.T.z + e.fz * o.s; o.gs = o.v / 0.5144; o.ft = o.alt / 0.3048;
    if (o.alpha <= 0) planes.delete(o.id);
  }

  // runway in use, from the traffic itself
  const use = {};
  function detect(now) {
    for (const o of planes.values()) {
      o.rwy = null;
      for (const code in ENDS) {
        const e = ENDS[code], vx = o.x - e.T.x, vz = o.z - e.T.z, al = vx * e.fx + vz * e.fz, cr = Math.abs(vx * e.fz - vz * e.fx);
        if (Math.abs((((o.hdg / rad) - e.hdg + 540) % 360) - 180) > 22) continue;
        if (!o.ground && o.vs < -150 && o.ft < 3500 && al < 0 && al > -16000 && cr < 300 - al * 0.03) { o.rwy = code; o.kind2 = 'arr'; (use[code] = use[code] || {}).arr = now; }
        else if (!o.ground && o.vs > 150 && o.ft < 4000 && al > 300 && al < e.len + 9000 && cr < 300 + Math.max(0, al - e.len) * 0.08) { o.rwy = code; o.kind2 = 'dep'; (use[code] = use[code] || {}).dep = now; }
        else if (o.ground && o.gs > 45 && al > -50 && al < e.len + 50 && cr < 40) { o.rwy = code; o.kind2 = o.prev || 'dep'; }
        if (o.rwy) { o.prev = o.kind2; break; }
      }
    }
  }
  const inUse = (c, k, now) => use[c] && use[c][k] && now - use[c][k] < 240000;

  // ── drawing ─────────────────────────────────────────────────────────────────────────────────
  let canvas, ctx, glowC, gctx, sel = null, hover = null, follow = false, showTrails = true;
  const screen = [];
  function toScreen(x, z, h) {
    const p = viewer.viewport.imageToViewerElementCoordinates(groundToImage(x, z, h));
    return [p.x, p.y];
  }
  function evening() { return document.body.classList.contains('evening'); }
  function draw(now) {
    const dpr = window.devicePixelRatio || 1, el = viewer.element, W = el.clientWidth, H = el.clientHeight;
    for (const c of [canvas, glowC]) if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    gctx.setTransform(dpr, 0, 0, dpr, 0, 0); gctx.clearRect(0, 0, W, H);
    const imgZoom = viewer.viewport.viewportToImageZoom(viewer.viewport.getZoom(true)), ppm = imgZoom * M.scale; // screen px per meter
    const list = [...planes.values()].sort((a, b) => (a.ground === b.ground ? 0 : a.ground ? -1 : 1) || a.alt - b.alt);
    screen.length = 0;
    // trails
    if (showTrails) for (const o of list) {
      if (o.ground || o.trail.length < 2) continue;
      ctx.beginPath(); o.trail.forEach((p, i) => { const [a, b] = toScreen(p.x, p.z, p.a * ZS); i ? ctx.lineTo(a, b) : ctx.moveTo(a, b); });
      const [a, b] = toScreen(o.x, o.z, o.alt * ZS); ctx.lineTo(a, b);
      ctx.strokeStyle = o === sel ? 'rgba(242,193,78,.9)' : 'rgba(236,230,214,.28)'; ctx.lineWidth = o === sel ? 2 : 1; ctx.stroke();
    }
    const blink = (now / 1000) % 1.1 < 0.12, strobe = (now / 1000) % 1.3 < 0.07, night = evening();
    for (const o of list) {
      const [Lm, fam] = typeOf(o.type), s = SPR[fam]; if (!s) continue;
      const h = o.alt * ZS, [sx, sy] = toScreen(o.x, o.z, h);
      if (sx < -200 || sy < -200 || sx > W + 200 || sy > H + 200) { o.sx = null; continue; }
      const k = Math.max(Lm / s.L, (o.ground ? 9 : 16) / (s.L * ppm)); // real size, but never smaller than a few pixels
      const f = (s.pxPerM / ppm) / k; // sprite px per screen px
      const rel = ((o.hdg / rad) - (VIEW.look - 45) + 360) % 360, i = Math.round(rel / (360 / s.headings)) % s.headings;
      const w = s.frameW / f, hh = s.frameH / f, a = o.alpha ?? 1;
      // shadow: on the ground, shifted away from the sun by the height, fading as the plane climbs
      const so = Math.min(o.alt, 1200);
      if (o.alt < 1500) {
        const [gx, gy] = toScreen(o.x + SHADOW.x * so * 0.35, o.z + SHADOW.z * so * 0.35, 0);
        ctx.globalAlpha = a * (o.ground ? 0.32 : clamp(0.28 - o.alt / 5000, 0.06, 0.28));
        ctx.drawImage(s.shadow, (i % s.cols) * s.frameW, Math.floor(i / s.cols) * s.frameH, s.frameW, s.frameH, gx - s.ax / f, gy - s.ay / f, w, hh);
      }
      ctx.globalAlpha = a;
      ctx.imageSmoothingEnabled = f > 1.05;
      ctx.drawImage(frameFor(fam, i, livOf(o.call)), sx - s.ax / f, sy - s.ay / f, w, hh);
      ctx.globalAlpha = 1;
      o.sx = sx; o.sy = sy - (s.ay / f) * 0.35; o.r = Math.max(10, (Lm * ppm * k) * 0.45);
      screen.push(o);
      // lights: red beacon, white strobes in the air, nav lights in the evening
      const mv = !o.ground || o.gs > 3, lp = Math.max(1.5, 0.9 * ppm * k);
      if (mv && blink) dot(gctx, sx, o.sy, lp * 2, 'rgba(255,60,40,.95)');
      if (!o.ground && strobe) dot(gctx, sx, o.sy, lp * 2.4, 'rgba(255,255,255,.95)');
      if (night) dot(gctx, sx, o.sy, lp * 3, 'rgba(255,240,200,.35)');
    }
    // labels
    ctx.font = '500 11px "IBM Plex Mono", ui-monospace, monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; ctx.lineJoin = 'round';
    for (const o of screen) {
      const show = o === sel || o === hover || !o.ground || ppm > 2.2;
      if (!show) continue;
      const t = o.call, y = o.sy - o.r * 0.9;
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(23,26,33,.8)'; ctx.strokeText(t, o.sx, y);
      ctx.fillStyle = o === sel ? '#f2c14e' : '#ece6d6'; ctx.fillText(t, o.sx, y);
    }
    if (sel && planes.has(sel.id) && sel.sx != null) { ctx.strokeStyle = '#f2c14e'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(sel.sx, sel.sy, sel.r + 4, 0, 7); ctx.stroke(); }
  }
  function dot(c, x, y, r, col) { const g = c.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, col); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(x - r, y - r, 2 * r, 2 * r); }

  let tLast = performance.now(), lastDetect = 0;
  function frame(now) {
    const dt = Math.min(0.1, (now - tLast) / 1000); tLast = now;
    if (mode === 'sim') { simT += dt; if (simT > simNext) { if (Math.random() < 0.5) simPlane('arr', Math.random() < 0.6 ? '18R' : '06'); else simPlane('dep', Math.random() < 0.55 ? '24' : '36L'); simNext = simT + 25 + Math.random() * 30; } }
    for (const o of planes.values()) {
      update(o, dt, now);
      if (!o.ground && o.alt > 5) { const t = o.trail, l = t[t.length - 1]; if (!l || Math.hypot(l.x - o.x, l.z - o.z) > 150) { t.push({ x: o.x, z: o.z, a: o.alt }); if (t.length > 70) t.shift(); } }
    }
    if (now - lastDetect > 1000) { detect(now); lastDetect = now; }
    if (follow && sel && planes.has(sel.id)) viewer.viewport.panTo(viewer.viewport.imageToViewportCoordinates(groundToImage(sel.x, sel.z, sel.alt * ZS)), false);
    draw(now);
    if (now - (frame.ui || 0) > 600) { frame.ui = now; panel(); if (sel) { if (!planes.has(sel.id)) select(null); else card(); } }
    requestAnimationFrame(frame);
  }

  // ── panel & card (in the viewer's own night-sky style) ──────────────────────────────────────
  const css = document.createElement('style');
  css.textContent = `
  #live { top: calc(16px + env(safe-area-inset-top, 0px)); right: max(16px, env(safe-area-inset-right, 0px)); width: min(320px, calc(100vw - 32px)); padding: 12px 14px; display: grid; gap: 8px; max-height: calc(100vh - 220px); overflow: auto; }
  #live h2 { margin: 0; font: 600 18px/1.1 var(--display); display: flex; align-items: center; gap: 8px; }
  #live h2 small { font: 400 11px var(--mono); color: var(--muted); margin-left: auto; }
  #live .dot { width: 7px; height: 7px; border-radius: 50%; background: #6fcf7f; box-shadow: 0 0 6px #6fcf7f; animation: lp 1.6s infinite; }
  #live .dot.sim { background: var(--peat); box-shadow: none; animation: none; }
  @keyframes lp { 50% { opacity: .3 } }
  #live .rw { font: 12px var(--mono); color: var(--muted); display: flex; flex-wrap: wrap; gap: 4px 10px; }
  #live .rw b { color: var(--fg); font-weight: 500; }
  #live .tabs { display: flex; gap: 4px; }
  #live .tabs button { flex: 1; font-size: 12px; padding: 4px; }
  #live .tabs button[aria-pressed=true] { background: var(--peat); color: #171a21; border-color: var(--peat); }
  #live .fl { display: grid; grid-template-columns: 4px 1fr auto; gap: 1px 8px; padding: 5px 2px; border-top: 1px solid var(--line); cursor: pointer; align-items: center; }
  #live .fl:hover { background: #ffffff0d; }
  #live .fl i { grid-row: span 2; align-self: stretch; border-radius: 2px; }
  #live .fl b { font: 500 13px var(--mono); }
  #live .fl span { font-size: 11.5px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  #live .fl em { font: normal 11.5px var(--mono); color: var(--muted); text-align: right; }
  #live .back { cursor: pointer; color: var(--muted); font-size: 12px; }
  #live .route { display: flex; align-items: center; gap: 8px; }
  #live .route div { flex: 1; min-width: 0; } #live .route div:last-child { text-align: right; }
  #live .route b { display: block; font: 600 24px/1 var(--display); }
  #live .route span { display: block; font-size: 11.5px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  #live dl { margin: 0; display: grid; grid-template-columns: auto 1fr; gap: 4px 10px; font-size: 12.5px; }
  #live dt { color: var(--muted); } #live dd { margin: 0; text-align: right; font-family: var(--mono); font-size: 12px; }
  #live h3 { margin: 4px 0 0; font: 600 12px var(--body); color: var(--peat); text-transform: uppercase; letter-spacing: .06em; }
  #live .photo img { width: 100%; border-radius: 4px; display: block; }
  #live .photo small { font-size: 10px; color: var(--muted); }
  #live .acts { display: flex; gap: 6px; } #live .acts button, #live .acts a { flex: 1; font-size: 12px; padding: 5px; text-align: center; text-decoration: none; }
  #live .acts button[aria-pressed=true] { background: var(--peat); color: #171a21; }
  #live.min .body { display: none; }
  #air-glow { mix-blend-mode: screen; }
  @media (max-width: 640px) { #live { top: auto; bottom: 150px; max-height: 40vh; } }`;
  document.head.appendChild(css);
  const box = document.createElement('section'); box.id = 'live'; box.className = 'panel';
  document.body.appendChild(box);
  let tab = 'arr';
  const nf = (n) => Math.round(n).toLocaleString(L('nl-NL', 'en-GB'));
  const routeOf = (o) => (o.live ? routes.get(o.call) || null : null);
  function cat(o) {
    const r = routeOf(o);
    if (o.ground) return 'gnd'; if (o.rwy) return o.kind2;
    if (r?.destination?.icao_code === 'EHAM') return 'arr'; if (r?.origin?.icao_code === 'EHAM') return 'dep';
    if (!o.live) return o.kind; return o.vs < -200 ? 'arr' : 'dep';
  }
  function status(o) {
    if (o.ground) { if (o.gs > 40 && o.rwy) return (o.kind2 === 'dep' ? L('Start ', 'Takeoff ') : L('Landing ', 'Landing ')) + o.rwy; return o.gs > 2 ? L('Taxiën', 'Taxiing') : L('Geparkeerd', 'Parked'); }
    if (o.rwy) return (o.kind2 === 'arr' ? L('Nadering ', 'Approach ') : L('Vertrek ', 'Departure ')) + o.rwy;
    return o.vs > 300 ? L('Klimt', 'Climbing') : o.vs < -300 ? L('Daalt', 'Descending') : L('Kruist', 'Cruising');
  }
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function panel() {
    if (sel) return;
    const now = performance.now(), all = [...planes.values()];
    const arr = [], dep = []; for (const c in ENDS) { if (inUse(c, 'arr', now)) arr.push(c); if (inUse(c, 'dep', now)) dep.push(c); }
    const list = all.filter((o) => cat(o) === tab && (o.alpha ?? 1) > 0.3).sort((a, b) => tab === 'gnd' ? b.gs - a.gs : a.alt - b.alt);
    const scroll = box.scrollTop;
    box.innerHTML = `<h2><span class="dot ${mode === 'live' ? '' : 'sim'}"></span>${mode === 'live' ? L('Live verkeer', 'Live traffic') : L('Simulatie', 'Simulation')}<small>${all.filter((o) => !o.ground).length} ${L('in de lucht', 'airborne')} · ${all.filter((o) => o.ground).length} ${L('grond', 'ground')}</small></h2>
      <div class="body" style="display:grid;gap:8px">
      <div class="rw">${arr.length ? `<span>${L('Landen', 'Landing')} <b>${arr.join(' ')}</b></span>` : ''}${dep.length ? `<span>${L('Starten', 'Departing')} <b>${dep.join(' ')}</b></span>` : ''}${!arr.length && !dep.length ? `<span>${L('Baangebruik wordt bepaald…', 'Working out runways in use…')}</span>` : ''}</div>
      <div class="tabs">${[['arr', L('Naderend', 'Arriving')], ['dep', L('Vertrekkend', 'Departing')], ['gnd', L('Grond', 'Ground')]].map(([k, t]) => `<button type="button" data-tab="${k}" aria-pressed="${tab === k}">${t}</button>`).join('')}</div>
      <div>${list.length ? list.slice(0, 40).map((o) => { const r = routeOf(o), l = livOf(o.call);
        const rt = r ? `${esc(r.origin?.municipality || r.origin?.iata_code || '?')} → ${esc(r.destination?.municipality || r.destination?.iata_code || '?')}` : esc(l.name || o.type);
        return `<div class="fl" data-id="${esc(o.id)}"><i style="background:${l.tail}"></i><b>${esc(r?.callsign_iata || o.call)}</b><em>${o.ground ? status(o) : nf(o.ft) + ' ft'}</em><span>${rt}${o.type ? ' · ' + esc(o.type) : ''}</span></div>`; }).join('')
        : `<div class="fl" style="cursor:default"><span>${L('Geen vluchten in deze lijst', 'No flights in this list')}</span></div>`}</div>
      ${mode === 'sim' ? `<p style="margin:0;font-size:11.5px;color:var(--muted)">${L('Zonder live-server zie je gesimuleerd verkeer. Start server.py voor echte vluchten.', 'Without the live server this is simulated traffic. Run server.py for real flights.')}</p>` : `<p style="margin:0;font-size:11px;color:var(--muted)">ADS-B: ${esc(src)} · ${L('routes', 'routes')}: adsbdb</p>`}
      </div>`;
    box.scrollTop = scroll;
  }
  const ago = (s) => s < 90 ? L('net', 'just now') : s < 5400 ? `${Math.round(s / 60)} ${L('min geleden', 'min ago')}` : `${Math.round(s / 3600)} ${L('uur geleden', 'h ago')}`;
  function titleCase(s) { return (s || '').toLowerCase().replace(/\b([a-zà-ÿ])/g, (m) => m.toUpperCase()).replace(/\b(Inc|Llc|Bv|Nv|Plc|Ltd|Ag|Sa)\b/g, (m) => m.toUpperCase()).replace(/\bKlm\b/g, 'KLM'); }
  function model(o, info) {
    let d = o.desc || (info ? `${info.manufacturer || ''} ${info.type || ''}` : '') || o.type || '–';
    d = d.replace(/\bA-(\d)/g, 'A$1').trim();
    return d.split(' ').map((w) => (/^[A-Z]{4,}$/.test(w) ? w[0] + w.slice(1).toLowerCase() : w)).join(' ');
  }
  function card() {
    const o = sel; if (!o) return;
    const r = routeOf(o), l = livOf(o.call), info = o.live ? acInfo.get(o.hex) : null, yr = parseInt(o.year, 10);
    const ph = info && (info.url_photo_thumbnail || info.url_photo);
    box.innerHTML = `<div class="back" data-back>‹ ${L('Alle vluchten', 'All flights')}</div>
      <h2>${esc(r?.callsign_iata ? r.callsign_iata + ' · ' + o.call : o.call)}<small>${esc(status(o))}</small></h2>
      <div class="route"><div><b>${esc(r?.origin?.iata_code || '···')}</b><span>${esc(r?.origin?.municipality || r?.origin?.name || (routes.get(o.call) === null ? L('onbekend', 'unknown') : ''))}</span></div><span style="color:var(--peat)">✈</span><div><b>${esc(r?.destination?.iata_code || '···')}</b><span>${esc(r?.destination?.municipality || r?.destination?.name || '')}</span></div></div>
      <h3>${L('Vlucht', 'Flight')}</h3>
      <dl><dt>${L('Maatschappij', 'Airline')}</dt><dd>${esc(r?.airline?.name || l.name || '–')}</dd><dt>${L('Hoogte', 'Altitude')}</dt><dd>${o.ground ? L('grond', 'ground') : nf(Math.max(0, o.ft)) + ' ft'}</dd>
      <dt>${L('Snelheid', 'Speed')}</dt><dd>${nf(o.gs)} kt</dd><dt>${L('Klim/daal', 'Vertical')}</dt><dd>${(o.vs > 0 ? '+' : '') + nf(o.vs || 0)} ft/min</dd><dt>Squawk</dt><dd>${esc(o.squawk || '–')}</dd>${o.parked ? `<dt>${L('Laatst gehoord', 'Last heard')}</dt><dd>${ago(o.seenAgo)}</dd>` : ''}</dl>
      <h3>${L('Toestel', 'Aircraft')}</h3>
      <dl><dt>Model</dt><dd>${esc(model(o, info))}</dd><dt>${L('Registratie', 'Registration')}</dt><dd>${esc(o.reg || info?.registration || '–')}</dd>
      <dt>${L('Leeftijd', 'Age')}</dt><dd>${yr ? `≈${new Date().getFullYear() - yr} ${L('jaar', 'years')} (${yr})` : '–'}</dd><dt>${L('Eigenaar', 'Owner')}</dt><dd>${esc(titleCase(o.owner || info?.registered_owner || '') || '–')}</dd></dl>
      ${ph ? `<div class="photo"><img src="${esc(ph)}" alt=""><small>${L('Foto', 'Photo')}: airport-data.com</small></div>` : ''}
      <div class="acts"><button type="button" data-follow aria-pressed="${follow}">${follow ? L('Volgt', 'Following') : L('Volgen', 'Follow')}</button>${o.live ? `<a href="https://globe.adsb.fi/?icao=${esc(o.hex)}" target="_blank" rel="noopener">adsb.fi ↗</a>` : ''}</div>`;
  }
  function select(o) {
    sel = o; follow = false;
    if (o) { if (o.live) { wantAircraft(o.hex); const i = routeQ.indexOf(o.call); if (i > 0) { routeQ.splice(i, 1); routeQ.unshift(o.call); } } card(); } else panel();
  }
  box.addEventListener('click', (e) => {
    const t = e.target.closest('[data-tab],[data-id],[data-back],[data-follow]'); if (!t) return;
    if (t.dataset.tab) { tab = t.dataset.tab; panel(); }
    else if (t.dataset.id) { const o = planes.get(t.dataset.id); if (o) { select(o); follow = true; const vp = viewer.viewport; vp.zoomTo(vp.imageToViewportZoom(o.ground ? 1.2 : 0.6)); card(); } }
    else if ('back' in t.dataset) select(null);
    else if ('follow' in t.dataset) { follow = !follow; card(); }
  });
  const pick = (x, y) => { let best = null, bd = 1e9; for (const o of screen) { const d = Math.hypot(o.sx - x, o.sy - y); if (d < Math.max(14, o.r) && d < bd) { bd = d; best = o; } } return best; };
  window.liveClick = (e) => { const o = pick(e.position.x, e.position.y); if (!o) return false; select(o); return true; };

  // ── start once the map is open ──────────────────────────────────────────────────────────────
  const wait = setInterval(() => {
    // viewer and M are top-level `let`s of index.html: shared globals, but not properties of window.
    if (typeof viewer === 'undefined' || !viewer || !viewer.world || !viewer.world.getItemCount() || typeof M === 'undefined' || !M) return;
    clearInterval(wait);
    buildEnds();
    canvas = document.createElement('canvas'); canvas.id = 'air-layer';
    glowC = document.createElement('canvas'); glowC.id = 'air-glow'; glowC.className = 'glow';
    for (const c of [canvas, glowC]) { c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none'; viewer.drawer.canvas.parentNode.appendChild(c); }
    ctx = canvas.getContext('2d'); gctx = glowC.getContext('2d');
    viewer.element.addEventListener('mousemove', (e) => { const r = viewer.element.getBoundingClientRect(); hover = pick(e.clientX - r.left, e.clientY - r.top); viewer.element.style.cursor = hover ? 'pointer' : ''; });
    viewer.addHandler('canvas-drag', () => { follow = false; });
    loadSprites().then(() => { poll(); routeWorker(); requestAnimationFrame(frame); });
    panel();
  }, 200);
})();
