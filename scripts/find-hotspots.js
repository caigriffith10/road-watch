// Weekly "where do cops likely sit" bot. Run by .github/workflows/hotspots.yml, writes hotspots.json.
//
// No public dataset lists where officers park (Georgia DDS and AJC data are per court / per town, not per spot),
// so this infers it from OpenStreetMap using what a parked officer needs: a place to pull off next to a fast road.
//   candidates: median crossovers (found from road geometry), tagged lay-bys / pull-offs, emergency bays, rest areas,
//               parking lots and gas stations (only next to a speed-limit drop), plus mapped enforcement points
//   filters:    must be within 40 m of a road signed 45+ mph (or a motorway / trunk)
//   boosts:     a speed-limit drop (e.g. 55 -> 35) within 600 m: the classic trap setup
// Only spots scoring >= MIN_SCORE are kept, capped at MAX. Edit REGIONS (or set BBOX="south,west,north,east").
const fs = require('fs');

const REGIONS = [
  // [south, west, north, east]  default: ~50 km around central Georgia (the app's default map view)
  [32.15, -84.05, 33.05, -83.15],
];
const MAX = 40;
const MIN_SCORE = 5;   // only crossovers/pull-offs right next to a speed-limit drop
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];   // public mirrors, rotated on failure

const mph = v => {
  if (!v) return null;
  const m = String(v).match(/^(\d+)\s*(mph)?$/);
  if (!m) return null;
  return m[2] ? +m[1] : Math.round(+m[1] * 0.621371);   // bare numbers are km/h
};

async function overpass(q) {
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      const res = await fetch(OVERPASS[attempt % OVERPASS.length], { method: 'POST', body: 'data=' + encodeURIComponent(q),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'road-watch-hotspot-bot/1.0', 'Accept': '*/*' } });
      if (res.ok) return (await res.json()).elements;
    } catch {}   // dropped connection: retry
    await new Promise(r => setTimeout(r, 10000 * (attempt + 1)));
  }
  throw new Error('Overpass failed');
}

const mDist = (aLat, aLon, bLat, bLon) => Math.hypot((aLat - bLat) * 111000, (aLon - bLon) * 111000 * Math.cos(aLat * Math.PI / 180));
const cell = (lat, lon) => Math.floor(lat / 0.005) + ',' + Math.floor(lon / 0.005);

async function region([s, w, n, e]) {
  const bb = `${s},${w},${n},${e}`;
  const roads = await overpass(`[out:json][timeout:180];way["highway"~"^(motorway|trunk|primary|secondary)$"](${bb});out geom;`);
  const cands = await overpass(`[out:json][timeout:120];(
    way["highway"="service"]["service"="crossover"](${bb});
    node["highway"="rest_area"](${bb}); way["highway"="rest_area"](${bb});
    node["highway"="emergency_bay"](${bb});
    way["amenity"="parking"]["parking"="layby"](${bb});
    node["amenity"="parking"]["parking"="layby"](${bb});
    way["amenity"="parking"]["layby"="yes"](${bb});
    way["amenity"="parking"]["access"!~"^(private|customers)$"](${bb});
    node["amenity"="fuel"](${bb}); way["amenity"="fuel"](${bb});
    node["enforcement"]["highway"!="speed_camera"](${bb});
  );out center;`);
  // Short side roads that touch a fast road: candidates for median crossovers on divided highways.
  const conn = await overpass(`[out:json][timeout:180];way["highway"~"^(motorway|trunk|primary|secondary)$"](${bb})->.fast;node(w.fast)->.fn;way(bn.fn)["highway"~"^(service|unclassified|track)$"];out geom;`);

  // Index fast-road vertices (and remember each way's endpoints for limit-drop detection).
  const grid = new Map();
  const ends = new Map();
  const nodeRoads = new Map();   // node id -> [{ id, oneway }] of fast roads through it
  for (const r of roads) {
    if (!r.geometry) continue;
    const ow = (r.tags || {}).oneway === 'yes';
    for (const id of r.nodes) { const a = nodeRoads.get(id) || []; a.push({ id: r.id, ow }); nodeRoads.set(id, a); }
    const t = r.tags || {};
    const sp = mph(t.maxspeed) ?? (/^(motorway|trunk)$/.test(t.highway) ? 65 : null);
    for (const g of r.geometry) {
      const k = cell(g.lat, g.lon);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push({ lat: g.lat, lon: g.lon, speed: sp, road: t.name || t.ref || '' });
    }
    if (sp) for (const i of [0, r.nodes.length - 1]) {
      const g = r.geometry[i], arr = ends.get(r.nodes[i]) || [];
      arr.push({ speed: sp, lat: g.lat, lon: g.lon });
      ends.set(r.nodes[i], arr);
    }
  }
  const nearVerts = (lat, lon) => {
    const out = [], c = cell(lat, lon).split(',').map(Number);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) out.push(...(grid.get((c[0] + dy) + ',' + (c[1] + dx)) || []));
    return out;
  };
  const drops = [];
  for (const arr of ends.values()) {
    if (arr.length < 2) continue;
    const hi = Math.max(...arr.map(a => a.speed)), lo = Math.min(...arr.map(a => a.speed));
    if (hi - lo >= 10 && hi >= 45) drops.push({ lat: arr[0].lat, lon: arr[0].lon, hi, lo });
  }

  const spots = [];
  // Median crossover = short connector whose two ends sit on two different one-way carriageways.
  for (const w of conn) {
    if (!w.geometry || w.nodes.length < 2) continue;
    const a = nodeRoads.get(w.nodes[0]) || [], b = nodeRoads.get(w.nodes.at(-1)) || [];
    const g = w.geometry, len = mDist(g[0].lat, g[0].lon, g.at(-1).lat, g.at(-1).lon);
    if (len > 200 || !a.some(x => x.ow) || !b.some(x => x.ow)) continue;
    if (!a.some(x => b.every(y => y.id !== x.id))) continue;
    const mid = g[Math.floor(g.length / 2)];
    const near = nearVerts(mid.lat, mid.lon).find(v => v.road);
    const drop = drops.find(d => mDist(mid.lat, mid.lon, d.lat, d.lon) < 600);
    spots.push({ lat: mid.lat, lon: mid.lon, score: 3 + (drop ? 2 : 0), name: 'Median crossover' + (near ? ' · ' + near.road : ''),
      why: 'median crossover on a divided road' + (drop ? `, limit drops ${drop.hi} to ${drop.lo} mph nearby` : '') });
  }
  for (const el of cands) {
    const lat = el.lat ?? el.center?.lat, lon = el.lon ?? el.center?.lon, t = el.tags || {};
    if (lat == null) continue;
    const kind = t.enforcement ? 'enforcement' : t.service === 'crossover' ? 'crossover' : t.highway === 'emergency_bay' ? 'bay'
      : t.highway === 'rest_area' ? 'rest' : t.amenity === 'fuel' ? 'lot' : t.amenity === 'parking' && t.parking !== 'layby' && t.layby !== 'yes' ? 'lot' : 'pulloff';
    let near = null, best = 40;
    for (const v of nearVerts(lat, lon)) {
      const d = mDist(lat, lon, v.lat, v.lon);
      if (d < best && (v.speed == null || v.speed >= 45)) { best = d; near = v; }
    }
    if (!near && kind !== 'enforcement') continue;   // not beside a fast road
    let score = { enforcement: 3, crossover: 3, bay: 1.5, rest: 1.5, pulloff: 2, lot: 1 }[kind];
    const why = [];
    if (kind === 'crossover') why.push('median crossover');
    else if (kind === 'enforcement') why.push('mapped enforcement (' + t.enforcement + ')');
    else why.push(kind === 'lot' ? 'lot beside a fast road' : 'road pull-off');
    if (near && near.speed) why.push(near.speed + ' mph road');
    const drop = drops.find(d => mDist(lat, lon, d.lat, d.lon) < 600);
    if (kind === 'lot' && !drop) continue;   // plain lots are everywhere: only count them next to a speed-limit drop
    if (drop) { score += 2; why.push(`limit drops ${drop.hi} to ${drop.lo} mph nearby`); }
    spots.push({ lat, lon, score, name: (near && near.road ? 'Pull-off · ' + near.road : 'Pull-off by fast road'), why: why.join(', ') });
  }
  return spots;
}

// Merge spots within ~250 m so one trap isn't listed five times.
function merge(spots) {
  const out = [];
  for (const s of spots.sort((a, b) => b.score - a.score)) {
    const dup = out.find(o => mDist(o.lat, o.lon, s.lat, s.lon) < 250);
    if (dup) dup.score += 0.5; else out.push({ ...s });
  }
  return out.filter(s => s.score >= MIN_SCORE).sort((a, b) => b.score - a.score).slice(0, MAX);
}

(async () => {
  const regions = process.env.BBOX ? [process.env.BBOX.split(',').map(Number)] : REGIONS;
  let all = [];
  // Big boxes make Overpass drop the connection, so query each region in 2x2 tiles.
  for (const [s, w, n, e] of regions) {
    const my = (s + n) / 2, mx = (w + e) / 2;
    for (const t of [[s, w, my, mx], [s, mx, my, e], [my, w, n, mx], [my, mx, n, e]]) all = all.concat(await region(t));
  }
  const items = merge(all).map((s, i) => ({ id: i + 1, lat: +s.lat.toFixed(5), lon: +s.lon.toFixed(5), name: s.name, why: s.why, score: +s.score.toFixed(1) }));
  fs.writeFileSync('hotspots.json', JSON.stringify({ generated: new Date().toISOString(), note: 'Inferred from OpenStreetMap pull-offs beside fast roads, not live police positions.', items }, null, 1));
  console.log('wrote', items.length, 'hotspots');
})().catch(e => { console.error(e); process.exit(1); });
