// Weekly school-zone bot. Run by .github/workflows/hotspots.yml, writes schools.json.
// For every school in the region it records where the school is and the spot on the nearest main road in front of it,
// which is where the app puts the one speed camera for that school zone. Resolved here, ahead of time, so the app
// doesn't depend on a live Overpass query (the public servers are often overloaded).
// Edit REGIONS (or set BBOX="south,west,north,east").
const fs = require('fs');

const REGIONS = [
  [32.15, -84.05, 33.05, -83.15],   // ~50 km around central Georgia (the app's default map view)
];
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];

async function overpass(q) {
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      const res = await fetch(OVERPASS[attempt % OVERPASS.length], { method: 'POST', body: 'data=' + encodeURIComponent(q),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'road-watch-hotspot-bot/1.0', 'Accept': '*/*' },
        signal: AbortSignal.timeout(120000) });
      if (res.ok) return (await res.json()).elements;
    } catch {}
    await new Promise(r => setTimeout(r, Math.min(60000, 8000 * (attempt + 1))));
  }
  throw new Error('Overpass failed');
}
const mDist = (aLat, aLon, bLat, bLon) => Math.hypot((aLat - bLat) * 111000, (aLon - bLon) * 111000 * Math.cos(aLat * Math.PI / 180));

async function tile([s, w, n, e]) {
  const bb = `${s},${w},${n},${e}`;
  const schools = (await overpass(`[out:json][timeout:90];(node["amenity"="school"](${bb});way["amenity"="school"](${bb}););out center;`))
    .map(el => ({ id: el.type[0] + el.id, name: (el.tags && el.tags.name) || 'School', lat: el.lat ?? el.center?.lat, lon: el.lon ?? el.center?.lon }))
    .filter(x => x.lat != null);
  if (!schools.length) return [];
  const roads = await overpass(`[out:json][timeout:120];way["highway"~"^(primary|secondary|tertiary|unclassified)$"](${bb});out geom;`);
  const pts = roads.filter(r => r.geometry).flatMap(r => r.geometry.map(g => ({ lat: g.lat, lon: g.lon, road: (r.tags && (r.tags.name || r.tags.ref)) || '' })));
  return schools.map(sc => {
    let best = null, bd = 250;
    for (const p of pts) {
      if (Math.abs(p.lat - sc.lat) > 0.003 || Math.abs(p.lon - sc.lon) > 0.004) continue;
      const d = mDist(sc.lat, sc.lon, p.lat, p.lon);
      if (d < bd) { bd = d; best = p; }
    }
    return { ...sc, cam: best ? [+best.lat.toFixed(5), +best.lon.toFixed(5)] : null, road: best ? best.road : '' };
  });
}

(async () => {
  const regions = process.env.BBOX ? [process.env.BBOX.split(',').map(Number)] : REGIONS;
  const out = new Map();
  for (const [s, w, n, e] of regions) {
    const dy = (n - s) / 3, dx = (e - w) / 3;   // 3x3 tiles keep each Overpass request small
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      for (const sc of await tile([s + dy * i, w + dx * j, s + dy * (i + 1), w + dx * (j + 1)])) out.set(sc.id, sc);
    }
  }
  const items = [...out.values()].map((x, i) => ({ id: i + 1, name: x.name, lat: +x.lat.toFixed(5), lon: +x.lon.toFixed(5), cam: x.cam, road: x.road }));
  fs.writeFileSync('schools.json', JSON.stringify({ generated: new Date().toISOString(), items }, null, 1));
  console.log('wrote', items.length, 'schools');
})().catch(e => { console.error(e); process.exit(1); });
