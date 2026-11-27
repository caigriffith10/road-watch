// Weekly "where do cops likely sit" bot. Run by .github/workflows/hotspots.yml, writes hotspots.json.
//
// It does NOT see live police positions (nobody publishes those). It looks at public OpenStreetMap data
// for the places speed enforcement tends to happen:
//   1. mapped enforcement points (enforcement=* tags) that aren't already plain speed cameras
//   2. speed-limit drops (e.g. 55 -> 35 mph where a road enters a town): the classic trap spot
//   3. school zones on roads signed 30+ mph
// Each spot gets a score; the top MAX are kept. Edit REGIONS (or set BBOX="south,west,north,east") for your area.
const fs = require('fs');

const REGIONS = [
  // [south, west, north, east]  default: ~50 km around central Georgia (the app's default map view)
  [32.15, -84.05, 33.05, -83.15],
];
const MAX = 40;
const MIN_SCORE = 4.5;   // only spots that matter: steep (20+ mph) speed-limit drops and mapped enforcement
const OVERPASS = 'https://overpass-api.de/api/interpreter';

const mph = v => {
  if (!v) return null;
  const m = String(v).match(/^(\d+)\s*(mph)?$/);
  if (!m) return null;
  return m[2] ? +m[1] : Math.round(+m[1] * 0.621371);   // bare numbers are km/h
};

async function overpass(q) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(OVERPASS, { method: 'POST', body: 'data=' + encodeURIComponent(q),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'road-watch-hotspot-bot/1.0', 'Accept': '*/*' } });
    if (res.ok) return (await res.json()).elements;
    await new Promise(r => setTimeout(r, 15000 * (attempt + 1)));
  }
  throw new Error('Overpass failed');
}

async function region([s, w, n, e]) {
  const bb = `${s},${w},${n},${e}`;
  const els = await overpass(`[out:json][timeout:120];(
    node["enforcement"]["highway"!="speed_camera"](${bb});
    way["highway"]["maxspeed"](${bb});
  );out geom;`);
  const spots = [];

  // 1. mapped enforcement points
  for (const el of els) {
    if (el.type === 'node' && el.tags && el.tags.enforcement) {
      spots.push({ lat: el.lat, lon: el.lon, score: 3, name: 'Enforcement point', why: 'mapped enforcement (' + el.tags.enforcement + ')' });
    }
  }

  // 2. speed-limit drops: a node shared by two roads where the limit falls by 10+ mph
  const ends = new Map();   // node id -> [{ speed, lat, lon, name }]
  for (const el of els) {
    if (el.type !== 'way' || !el.nodes || !el.geometry || !el.tags) continue;
    const sp = mph(el.tags.maxspeed);
    if (!sp || !/^(motorway|trunk|primary|secondary|tertiary|unclassified|residential)/.test(el.tags.highway)) continue;
    for (const i of [0, el.nodes.length - 1]) {
      const g = el.geometry[i];
      const arr = ends.get(el.nodes[i]) || [];
      arr.push({ speed: sp, lat: g.lat, lon: g.lon, name: el.tags.name || el.tags.ref || '' });
      ends.set(el.nodes[i], arr);
    }
  }
  for (const arr of ends.values()) {
    if (arr.length < 2) continue;
    const hi = Math.max(...arr.map(a => a.speed)), lo = Math.min(...arr.map(a => a.speed));
    if (hi - lo < 10 || hi < 45) continue;
    const road = (arr.find(a => a.name) || {}).name;
    spots.push({ lat: arr[0].lat, lon: arr[0].lon, score: 2 + Math.min(2, (hi - lo) / 10),
      name: 'Speed limit drop' + (road ? ' · ' + road : ''), why: `${hi} to ${lo} mph` });
  }
  return spots;
}

async function schools(bb) {
  const els = await overpass(`[out:json][timeout:90];(node["amenity"="school"](${bb});way["amenity"="school"](${bb}););out center;`);
  return els.map(e => ({ lat: e.lat ?? e.center?.lat, lon: e.lon ?? e.center?.lon, score: 1.5, name: (e.tags && e.tags.name) || 'School zone', why: 'school zone' }))
    .filter(s => s.lat != null);
}

// Merge spots within ~250 m so one trap isn't listed five times.
function merge(spots) {
  const out = [];
  for (const s of spots.sort((a, b) => b.score - a.score)) {
    const dup = out.find(o => Math.hypot((o.lat - s.lat) * 111000, (o.lon - s.lon) * 111000 * Math.cos(s.lat * Math.PI / 180)) < 250);
    if (dup) dup.score += 0.5; else out.push({ ...s });
  }
  return out.filter(s => s.score >= MIN_SCORE).sort((a, b) => b.score - a.score).slice(0, MAX);
}

(async () => {
  const regions = process.env.BBOX ? [process.env.BBOX.split(',').map(Number)] : REGIONS;
  let all = [];
  for (const r of regions) {
    all = all.concat(await region(r));
    all = all.concat(await schools(r.join(',')));
  }
  const items = merge(all).map((s, i) => ({ id: i + 1, lat: +s.lat.toFixed(5), lon: +s.lon.toFixed(5), name: s.name, why: s.why, score: +s.score.toFixed(1) }));
  fs.writeFileSync('hotspots.json', JSON.stringify({ generated: new Date().toISOString(), note: 'Inferred from OpenStreetMap, not live police positions.', items }, null, 1));
  console.log('wrote', items.length, 'hotspots');
})().catch(e => { console.error(e); process.exit(1); });
