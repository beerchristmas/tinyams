// Tiny Schiphol – the live-data proxy as a Cloudflare Worker, so the website on GitHub Pages can show real flights.
// It does what server.py does locally:
//   /api/planes            live ADS-B around Schiphol (adsb.lol, adsb.fi as backup) + parked aircraft we remember
//   /api/route?cs=KLM592   the route for a callsign (adsbdb, hexdb.io as backup)
//   /api/aircraft?hex=...  aircraft details and photo (adsbdb)
// Responses are cached with the Cache API, so many visitors share one upstream request.
// Parked aircraft: a scheduled run every two minutes (see wrangler.toml) watches who comes to a stop at Schiphol and
// keeps them in Workers KV (binding PARKED), so the gates are full even when nobody has been looking.

// adsb.lol first: adsb.fi refuses most requests that come through Cloudflare.
const SOURCES = ['https://api.adsb.lol/v2/point/52.31/4.76/25', 'https://opendata.adsb.fi/api/v2/lat/52.31/lon/4.76/dist/25'];
const AIRPORT = [52.283, 52.367, 4.7, 4.805];
const PARK_HOURS = 18;
const MAX_PARKED = 500;
const UPSTREAM_TIMEOUT_MS = 8000;
const ERROR_TTL = 60;
const HEX_RE = /^[0-9a-f]{6}$/;
const ICAO_RE = /^[A-Z0-9]{4}$/;
const UA = { 'User-Agent': 'tiny-schiphol/1.0 (+https://github.com/beerchristmas/tinyams)' };
const ALLOWED_ORIGINS = new Set([
  'https://beerchristmas.github.io',
  'https://thequietblock.github.io',
]);

function corsHeaders(request) {
  const origin = request.headers.get('Origin');
  const headers = { 'X-Content-Type-Options': 'nosniff', Vary: 'Origin' };
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, HEAD, OPTIONS';
  }
  return headers;
}

const json = (body, maxAge, request) => new Response(typeof body === 'string' ? body : JSON.stringify(body), {
  headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${maxAge}`, ...corsHeaders(request) },
});
const key = (name) => new Request(`https://tinyams-cache.internal/${name}`);

async function getJSON(url) {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS), cf: { cacheTtl: 0 } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

// Cached for `ttl` seconds (or `ERROR_TTL` on transient upstream failure) in this Cloudflare location.
async function cached(name, ttl, make) {
  const cache = caches.default, hit = await cache.match(key(name));
  if (hit) return { body: await hit.text(), ok: hit.headers.get('X-Upstream-Ok') !== '0' };
  const { value, ok } = await make();
  const body = JSON.stringify(value);
  await cache.put(key(name), new Response(body, {
    headers: { 'Cache-Control': `max-age=${ok ? ttl : ERROR_TTL}`, 'X-Upstream-Ok': ok ? '1' : '0' },
  }));
  return { body, ok };
}

// Parked aircraft: most switch their transponder off at the gate. Remember every aircraft that came to a stop at
// Schiphol (for PARK_HOURS) until it moves again, and keep one per stand.
function updateParked(rawParked, ac) {
  const parked = Object.create(null);
  if (rawParked && typeof rawParked === 'object') {
    for (const [k, v] of Object.entries(rawParked)) {
      const hx = k.toLowerCase();
      if (HEX_RE.test(hx) && v && typeof v === 'object') parked[hx] = v;
    }
  }
  const now = Date.now() / 1000;
  for (const a of ac) {
    if (!a || typeof a !== 'object') continue;
    const hex = typeof a.hex === 'string' ? a.hex.trim().toLowerCase() : '';
    const { lat, lon } = a;
    if (!HEX_RE.test(hex) || typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const alt = a.alt_baro, gs = typeof a.gs === 'number' && Number.isFinite(a.gs) ? a.gs : 0;
    const ground = alt === 'ground' || (typeof alt === 'number' && alt < 30 && gs < 60);
    const atAirport = lat > AIRPORT[0] && lat < AIRPORT[1] && lon > AIRPORT[2] && lon < AIRPORT[3];
    if (ground && atAirport && gs < 3) {
      const keep = {}; for (const k of ['hex', 'flight', 'r', 't', 'desc', 'year', 'ownOp', 'lat', 'lon', 'track', 'true_heading']) keep[k] = a[k] ?? null;
      keep.hex = hex;
      const flight = typeof keep.flight === 'string' ? keep.flight : '';
      keep.flight = flight.replace(/@/g, '').trim() || parked[hex]?.flight || null;
      parked[hex] = { ...keep, since: parked[hex]?.since ?? now, last: now };
      // one aircraft per stand: an older one on (nearly) the same spot has left without us seeing it taxi
      for (const [h, p] of Object.entries(parked)) if (h !== hex && ((p.lat - lat) * 111320) ** 2 + ((p.lon - lon) * 68000) ** 2 < 35 ** 2) delete parked[h];
    } else delete parked[hex];
  }
  for (const [h, p] of Object.entries(parked)) if (now - (p.last || 0) > PARK_HOURS * 3600) delete parked[h];
  const entries = Object.entries(parked);
  if (entries.length > MAX_PARKED) {
    entries.sort((a, b) => (a[1].last || 0) - (b[1].last || 0));
    for (const [h] of entries.slice(0, entries.length - MAX_PARKED)) delete parked[h];
  }
  return parked;
}

async function fetchADSB() {
  const errors = [];
  for (const url of SOURCES) {
    try {
      const d = (await getJSON(url)) || {};
      const ac = Array.isArray(d.aircraft) ? d.aircraft : Array.isArray(d.ac) ? d.ac : [];
      return { ac, src: new URL(url).host };
    } catch (e) { errors.push(String(e.message || e)); }
  }
  return { ac: null, errors };
}

async function planes(env) {
  const cache = caches.default, hit = await cache.match(key('planes'));
  if (hit) return hit.text();
  const { ac, src, errors } = await fetchADSB();
  if (ac) {
    const parked = env.PARKED ? (await env.PARKED.get('parked', { type: 'json', cacheTtl: 60 })) || {} : {};
    const live = new Set(ac.map((a) => (typeof a?.hex === 'string' ? a.hex.trim().toLowerCase() : ''))), now = Date.now() / 1000;
    const quiet = Object.values(parked).filter((p) => p && typeof p.hex === 'string' && !live.has(p.hex.toLowerCase()) && now - p.last < PARK_HOURS * 3600)
      .map((p) => ({ ...p, alt_baro: 'ground', gs: 0, parked: true, seen: Math.round(now - p.last), seen_pos: 0 }));
    const body = JSON.stringify({ ac: ac.concat(quiet), src, t: now });
    await cache.put(key('planes'), new Response(body, { headers: { 'Cache-Control': 'max-age=3' } }));
    await cache.put(key('planes-last'), new Response(body, { headers: { 'Cache-Control': 'max-age=120' } })); // for hiccups
    return body;
  }
  // Both sources hiccuped: hand out the last good answer (up to two minutes old) rather than nothing.
  console.error('ADSB fetch failed:', errors.join('; '));
  const last = await cache.match(key('planes-last'));
  if (last) return last.text();
  return JSON.stringify({ ac: [], src: null });
}

async function airport(icao) {
  const code = typeof icao === 'string' ? icao.trim().toUpperCase() : '';
  if (!ICAO_RE.test(code)) return null;
  let a = {}; try { a = (await getJSON(`https://hexdb.io/api/v1/airport/icao/${code}`)) || {}; } catch (e) {}
  const name = a.airport || code, city = name.split(/\s+(?:International\s+)?Air(?:port|field)\b/)[0].trim() || name;
  return { icao_code: code, iata_code: a.iata || code, name, municipality: city, latitude: a.latitude, longitude: a.longitude };
}

async function route(cs) {
  return cached('route-' + cs, 6 * 3600, async () => {
    let fr = null, ok = true;
    try { const r = (await getJSON(`https://api.adsbdb.com/v0/callsign/${cs}`))?.response; fr = r && typeof r === 'object' ? r.flightroute : null; } catch (e) { ok = false; }
    const ams = (a) => !!a && a.icao_code === 'EHAM';
    if (!fr || !(ams(fr.origin) || ams(fr.destination))) {
      try {
        const raw = (await getJSON(`https://hexdb.io/api/v1/route/icao/${cs}`))?.route || '';
        const legs = raw.split('-').map((s) => s.trim().toUpperCase()).filter(Boolean);
        if (legs.length >= 2 && legs.includes('EHAM') && ICAO_RE.test(legs[0]) && ICAO_RE.test(legs.at(-1))) {
          const [origin, destination] = await Promise.all([airport(legs[0]), airport(legs.at(-1))]);
          if (origin && destination) {
            fr = { ...(fr || { callsign: cs }), origin, destination, source: 'hexdb' };
            ok = true;
          }
        }
      } catch (e) { ok = false; }
    }
    return { value: fr ? { flightroute: fr } : null, ok };
  });
}

async function aircraft(hex) {
  return cached('aircraft-' + hex, 24 * 3600, async () => {
    try {
      const r = (await getJSON(`https://api.adsbdb.com/v0/aircraft/${hex}`))?.response;
      return { value: r && typeof r === 'object' ? r : null, ok: true };
    } catch (e) {
      return { value: null, ok: false };
    }
  });
}

export default {
  // every two minutes: remember who is parked (KV allows 1000 writes a day on the free plan; this is 720)
  async scheduled(event, env) {
    if (!env.PARKED) return;
    const { ac } = await fetchADSB(); if (!ac) return;
    const parked = (await env.PARKED.get('parked', { type: 'json' })) || {};
    await env.PARKED.put('parked', JSON.stringify(updateParked(parked, ac)));
  },
  async fetch(request, env) {
    const ch = corsHeaders(request);
    if (request.method === 'OPTIONS') {
      const headers = { ...ch };
      if (headers['Access-Control-Allow-Origin']) headers['Access-Control-Max-Age'] = '86400';
      return new Response(null, { status: 204, headers });
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD, OPTIONS', ...ch } });
    }
    const u = new URL(request.url);
    if (u.pathname === '/api/planes') return json(await planes(env), 2, request);
    if (u.pathname === '/api/route') {
      const cs = (u.searchParams.get('cs') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
      if (!cs) return json('null', 3600, request);
      const { body, ok } = await route(cs);
      return json(body, ok ? 3600 : ERROR_TTL, request);
    }
    if (u.pathname === '/api/aircraft') {
      const hex = (u.searchParams.get('hex') || '').toLowerCase().replace(/[^a-f0-9]/g, '').slice(0, 6);
      if (!HEX_RE.test(hex)) return json('null', 86400, request);
      const { body, ok } = await aircraft(hex);
      return json(body, ok ? 86400 : ERROR_TTL, request);
    }
    return new Response('Tiny Schiphol live-data proxy. See https://github.com/beerchristmas/tinyams', { headers: ch });
  },
};
