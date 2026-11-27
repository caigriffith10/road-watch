// Weekly places bot: bakes police stations, courthouses, military areas and mapped speed cameras into places.json so the app
// draws them instantly instead of waiting on the (often overloaded) public Overpass servers every time it opens.
// Run by .github/workflows/hotspots.yml. Edit REGION (or set BBOX="south,west,north,east").
const fs = require('fs');

const REGION = [32.35, -83.95, 32.90, -83.30];
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const MIL = new Set(['base', 'airfield', 'naval_base', 'barracks', 'training_area', 'danger_area', 'range', 'office']);
const NOT_POLICE = /probation|parole|records|animal|crime stoppers|evidence/i;   // OSM mislabels these as police
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function overpass(q) {
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      const res = await fetch(OVERPASS[attempt % OVERPASS.length], { method: 'POST', body: 'data=' + encodeURIComponent(q),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'road-watch-hotspot-bot/1.0', 'Accept': '*/*' }, signal: AbortSignal.timeout(120000) });
      if (res.ok) {
        const j = await res.json();
        if (!(j.remark && /error|timed out|out of memory/i.test(j.remark))) return j.elements;   // a partial result is worse than a retry
      }
    } catch {}
    await sleep(Math.min(60000, 8000 * (attempt + 1)));
  }
  throw new Error('Overpass failed');
}
const centroid = g => g && g.length ? [g.reduce((s, p) => s + p.lat, 0) / g.length, g.reduce((s, p) => s + p.lon, 0) / g.length] : null;

function parse(els, out) {
  for (const e of els) {
    const t = e.tags || {}, name = t.name || t.operator || '', id = e.type[0] + e.id;
    if (e.type === 'node' && t.highway === 'speed_camera') {
      out.set(id, { id: 'n' + e.id, kind: 'camera', lat: e.lat, lon: e.lon, name: name || ('Speed camera' + (t.maxspeed ? ' · ' + t.maxspeed : '')) });
    } else if ((t.amenity === 'police' || t.amenity === 'courthouse') && !(t.amenity === 'police' && NOT_POLICE.test(name))) {
      const c = e.type === 'node' ? [e.lat, e.lon] : centroid(e.geometry);
      if (c) out.set(id, { id, kind: t.amenity, lat: c[0], lon: c[1], name: name || (t.amenity === 'police' ? 'Police station' : 'Courthouse') });
    } else if (t.landuse === 'military' || MIL.has(t.military)) {
      let rings = [];
      if (e.type === 'way' && e.geometry) rings = [e.geometry.map(g => [g.lat, g.lon])];
      if (e.type === 'relation') rings = (e.members || []).filter(m => m.geometry && m.role !== 'inner').map(m => m.geometry.map(g => [g.lat, g.lon]));
      if (!rings.length) continue;
      const all = rings.flat();
      const box = [Math.min(...all.map(p => p[0])), Math.min(...all.map(p => p[1])), Math.max(...all.map(p => p[0])), Math.max(...all.map(p => p[1]))];
      out.set(id, { id, kind: 'military', rings, box, lat: (box[0] + box[2]) / 2, lon: (box[1] + box[3]) / 2, name: name || 'Military area' });
    }
  }
}

(async () => {
  const [s, w, n, e] = process.env.BBOX ? process.env.BBOX.split(',').map(Number) : REGION;
  const my = (s + n) / 2, mx = (w + e) / 2, out = new Map();
  for (const [a, b, c, d] of [[s, w, my, mx], [s, mx, my, e], [my, w, n, mx], [my, mx, n, e]]) {
    const bb = [a, b, c, d].join(',');
    parse(await overpass(`[out:json][timeout:90];(
      node["highway"="speed_camera"](${bb});
      node["amenity"~"^(police|courthouse)$"](${bb});
      way["amenity"~"^(police|courthouse)$"](${bb});
      way["landuse"="military"](${bb}); way["military"](${bb});
      relation["landuse"="military"](${bb}); relation["military"](${bb});
    );out geom;`), out);
  }
  const features = [...out.values()];
  fs.writeFileSync('places.json', JSON.stringify({ generated: new Date().toISOString(), box: [s, w, n, e], features }));
  const k = features.reduce((m, f) => (m[f.kind] = (m[f.kind] || 0) + 1, m), {});
  console.log('wrote', features.length, 'places', JSON.stringify(k));
})().catch(err => { console.error(err); process.exit(1); });
