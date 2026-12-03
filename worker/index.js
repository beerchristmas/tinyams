// Tiny Schiphol – the live-data proxy as a Cloudflare Worker, so the website on GitHub Pages can show real flights.
// It does what server.py does locally:
//   /api/planes            live ADS-B around Schiphol (adsb.fi, adsb.lol as backup) + parked aircraft we remember
//   /api/route?cs=KLM592   the route for a callsign (adsbdb, hexdb.io as backup)
//   /api/aircraft?hex=...  aircraft details and photo (adsbdb)
// Responses are cached with the Cache API, so many visitors share one upstream request.
// Parked aircraft: a scheduled run every two minutes (see wrangler.toml) watches who comes to a stop at Schiphol and
// keeps them in Workers KV (binding PARKED), so the gates are full even when nobody has been looking.

// adsb.lol first: adsb.fi refuses most requests that come through Cloudflare.
const SOURCES = ['https://api.adsb.lol/v2/point/52.31/4.76/25', 'https://opendata.adsb.fi/api/v2/lat/52.31/lon/4.76/dist/25'];
const AIRPORT = [52.283, 52.367, 4.7, 4.805];
const PARK_HOURS = 18;
const UA = { 'User-Agent': 'tiny-schiphol/1.0 (+https://github.com/beerchristmas/tinyams)' };
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS' };

const json = (body, maxAge) => new Response(typeof body === 'string' ? body : JSON.stringify(body), {
  headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${maxAge}`, ...CORS },
});
const key = (name) => new Request(`https://tinyams-cache.internal/${name}`);

async function getJSON(url) {
  const r = await fetch(url, { headers: UA, cf: { cacheTtl: 0 } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

// Cached for `ttl` seconds in this Cloudflare location.
async function cached(name, ttl, make) {
  const cache = caches.default, hit = await cache.match(key(name));
  if (hit) return hit.text();
  const body = JSON.stringify(await make());
  await cache.put(key(name), new Response(body, { headers: { 'Cache-Control': `max-age=${ttl}` } }));
  return body;
}

// Parked aircraft: most switch their transponder off at the gate. Remember every aircraft that came to a stop at
// Schiphol (for PARK_HOURS) until it moves again, and keep one per stand.
function updateParked(parked, ac) {
  const now = Date.now() / 1000;
  for (const a of ac) {
    const { hex, lat, lon } = a; if (!hex || lat == null || lon == null) continue;
    const alt = a.alt_baro, gs = a.gs || 0;
    const ground = alt === 'ground' || (typeof alt === 'number' && alt < 30 && gs < 60);
    const atAirport = lat > AIRPORT[0] && lat < AIRPORT[1] && lon > AIRPORT[2] && lon < AIRPORT[3];
    if (ground && atAirport && gs < 3) {
      const keep = {}; for (const k of ['hex', 'flight', 'r', 't', 'desc', 'year', 'ownOp', 'lat', 'lon', 'track', 'true_heading']) keep[k] = a[k] ?? null;
      keep.flight = (keep.flight || '').replace(/@/g, '').trim() || parked[hex]?.flight || null;
      parked[hex] = { ...keep, since: parked[hex]?.since ?? now, last: now };
      // one aircraft per stand: an older one on (nearly) the same spot has left without us seeing it taxi
      for (const [h, p] of Object.entries(parked)) if (h !== hex && ((p.lat - lat) * 111320) ** 2 + ((p.lon - lon) * 68000) ** 2 < 35 ** 2) delete parked[h];
    } else delete parked[hex];
  }
  for (const [h, p] of Object.entries(parked)) if (now - p.last > PARK_HOURS * 3600) delete parked[h];
  return parked;
}

async function fetchADSB() {
  const errors = [];
  for (const url of SOURCES) {
    try { const d = (await getJSON(url)) || {}; return { ac: d.aircraft || d.ac || [], src: new URL(url).host }; } catch (e) { errors.push(String(e.message || e)); }
  }
  return { ac: null, errors };
}

async function planes(env) {
  const cache = caches.default, hit = await cache.match(key('planes'));
  if (hit) return hit.text();
  const { ac, src, errors } = await fetchADSB();
  if (ac) {
    const parked = env.PARKED ? (await env.PARKED.get('parked', { type: 'json', cacheTtl: 60 })) || {} : {};
    const live = new Set(ac.map((a) => a.hex)), now = Date.now() / 1000;
    const quiet = Object.values(parked).filter((p) => !live.has(p.hex) && now - p.last < PARK_HOURS * 3600)
      .map((p) => ({ ...p, alt_baro: 'ground', gs: 0, parked: true, seen: Math.round(now - p.last), seen_pos: 0 }));
    const body = JSON.stringify({ ac: ac.concat(quiet), src, t: now });
    await cache.put(key('planes'), new Response(body, { headers: { 'Cache-Control': 'max-age=3' } }));
    await cache.put(key('planes-last'), new Response(body, { headers: { 'Cache-Control': 'max-age=120' } })); // for hiccups
    return body;
  }
  // Both sources hiccuped: hand out the last good answer (up to two minutes old) rather than nothing.
  const last = await cache.match(key('planes-last'));
  if (last) return last.text();
  return JSON.stringify({ ac: [], src: null, errors });
}

async function airport(icao) {
  let a = {}; try { a = (await getJSON(`https://hexdb.io/api/v1/airport/icao/${icao}`)) || {}; } catch (e) {}
  const name = a.airport || icao, city = name.split(/\s+(?:International\s+)?Air(?:port|field)\b/)[0].trim() || name;
  return { icao_code: icao, iata_code: a.iata || icao, name, municipality: city, latitude: a.latitude, longitude: a.longitude };
}

async function route(cs) {
  return cached('route-' + cs, 6 * 3600, async () => {
    let fr = null;
    try { const r = (await getJSON(`https://api.adsbdb.com/v0/callsign/${cs}`))?.response; fr = r && typeof r === 'object' ? r.flightroute : null; } catch (e) {}
    const ams = (a) => !!a && a.icao_code === 'EHAM';
    if (!fr || !(ams(fr.origin) || ams(fr.destination))) {
      try {
        const legs = ((await getJSON(`https://hexdb.io/api/v1/route/icao/${cs}`))?.route || '').split('-');
        if (legs.length >= 2 && legs.includes('EHAM')) fr = { ...(fr || { callsign: cs }), origin: await airport(legs[0]), destination: await airport(legs.at(-1)), source: 'hexdb' };
      } catch (e) {}
    }
    return fr ? { flightroute: fr } : null;
  });
}

async function aircraft(hex) {
  return cached('aircraft-' + hex, 24 * 3600, async () => {
    try { const r = (await getJSON(`https://api.adsbdb.com/v0/aircraft/${hex}`))?.response; return r && typeof r === 'object' ? r : null; } catch (e) { return null; }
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
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
    const u = new URL(request.url);
    if (u.pathname === '/api/planes') return json(await planes(env), 2);
    if (u.pathname === '/api/route') {
      const cs = (u.searchParams.get('cs') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
      return json(cs ? await route(cs) : 'null', 3600);
    }
    // Meerdere routes in één verzoek (max 10): scheelt tientallen verzoeken per bezoek.
    if (u.pathname === '/api/routes') {
      const list = [...new Set((u.searchParams.get('cs') || '').toUpperCase().split(',').map((c) => c.replace(/[^A-Z0-9]/g, '').slice(0, 8)).filter(Boolean))].slice(0, 10);
      const out = {}; for (const cs of list) { try { const r = JSON.parse(await route(cs)); out[cs] = r && r.flightroute ? r.flightroute : null; } catch (e) { out[cs] = null; } }
      return json(JSON.stringify(out), 3600);
    }
    if (u.pathname === '/api/aircraft') {
      const hex = (u.searchParams.get('hex') || '').toLowerCase().replace(/[^a-f0-9]/g, '').slice(0, 6);
      return json(hex ? await aircraft(hex) : 'null', 86400);
    }
    return new Response('Tiny Schiphol live-data proxy. See https://github.com/beerchristmas/tinyams', { headers: CORS });
  },
};
