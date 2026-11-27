// Weekly school-zone bot. Run by .github/workflows/hotspots.yml, writes schools.json.
//
// Real schools come from Nominatim (OpenStreetMap's search service) in small tiles; each school's camera spot is the point on
// the street in front of it, snapped with OSRM's "nearest" (also OSM data). Both are separate from the overloaded Overpass servers.
// Politeness: Nominatim allows ~1 request/second with an identifying User-Agent, so this sleeps between calls.
// Edit REGION (or set BBOX="south,west,north,east").
const fs = require('fs');

const REGION = [32.42, -83.85, 32.82, -83.35];   // Warner Robins / Centerville / Bonaire / Byron / Perry
const TILE = 0.05;                               // degrees (~5.5 km) so no tile hits Nominatim's 50-result cap
const UA = { 'User-Agent': 'road-watch-hotspot-bot/1.0 (personal project)' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const mDist = (aLat, aLon, bLat, bLon) => Math.hypot((aLat - bLat) * 111000, (aLon - bLon) * 111000 * Math.cos(aLat * Math.PI / 180));

async function getJson(url, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(30000) });
      if (r.ok) return await r.json();
    } catch {}
    await sleep(3000 * (i + 1));
  }
  return null;
}

// Closest point on a polyline (GeoJSON [lon,lat] coordinates) to a lat/lon, using a local flat projection.
function nearestOnLine(coords, lat, lon) {
  const kx = Math.cos(lat * Math.PI / 180) * 111000, ky = 111000;
  let best = null;
  for (let i = 0; i < coords.length - 1; i++) {
    const x1 = (coords[i][0] - lon) * kx, y1 = (coords[i][1] - lat) * ky, x2 = (coords[i + 1][0] - lon) * kx, y2 = (coords[i + 1][1] - lat) * ky;
    const dx = x2 - x1, dy = y2 - y1, L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / L)) : 0;
    const px = x1 + t * dx, py = y1 + t * dy, d = Math.hypot(px, py);
    if (!best || d < best.d) best = { d, lat: lat + py / ky, lon: lon + px / kx };
  }
  return best;
}
// The camera goes on the street named in the school's address, at the point nearest the school (its frontage).
// If the address has no street, fall back to the nearest named street OSRM can snap to.
async function frontage(sc) {
  if (sc.addrRoad) {
    const pad = 0.02, vb = `${(sc.lon - pad).toFixed(5)},${(sc.lat + pad).toFixed(5)},${(sc.lon + pad).toFixed(5)},${(sc.lat - pad).toFixed(5)}`;
    const j = await getJson(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(sc.addrRoad)}&viewbox=${vb}&bounded=1&limit=15&format=jsonv2&polygon_geojson=1`);
    await sleep(1100);
    let best = null;
    for (const x of j || []) {
      if (x.category !== 'highway' || !x.geojson) continue;
      const lines = x.geojson.type === 'LineString' ? [x.geojson.coordinates] : x.geojson.type === 'MultiLineString' ? x.geojson.coordinates : [];
      for (const c of lines) { const n = nearestOnLine(c, sc.lat, sc.lon); if (n && (!best || n.d < best.d)) best = { ...n, road: sc.addrRoad }; }
    }
    if (best && best.d <= 600) return best;
  }
  const j = await getJson(`https://router.project-osrm.org/nearest/v1/driving/${sc.lon},${sc.lat}?number=20`);
  await sleep(600);
  const wp = ((j && j.waypoints) || []).filter(p => p.distance <= 400);
  const c = wp.find(p => p.name) || wp[0];   // a named street if there is one, otherwise the closest road (campus entrance)
  return c ? { lat: c.location[1], lon: c.location[0], road: c.name || sc.addrRoad || '' } : null;
}

// Federal directory of public schools (NCES CCD 2023-24 via the Urban Institute API): official names, coordinates, open/closed status.
async function loadNces() {
  const j = await getJson('https://educationdata.urban.org/api/v1/schools/ccd/directory/2023/?fips=13&per_page=3000', 2);
  if (!j || !j.results) return null;
  return j.results.filter(x => x.latitude > 32.3 && x.latitude < 33.0 && x.longitude > -84.1 && x.longitude < -83.2)   // a bit wider than the search area so edge schools still match
    .map(x => ({ name: x.school_name, lat: x.latitude, lon: x.longitude, status: x.school_status, street: x.street_location }));
}

(async () => {
  const [s, w, n, e] = process.env.BBOX ? process.env.BBOX.split(',').map(Number) : REGION;
  const found = new Map();
  if (process.env.RAW) { /* items come from the raw file below */ }
  else if (process.env.RESNAP) for (const it of JSON.parse(fs.readFileSync('schools.json', 'utf8')).items) found.set('r' + it.id, { id: 'r' + it.id, name: it.name === 'School' ? '' : it.name, lat: it.lat, lon: it.lon, addrRoad: it.road || '' });
  else for (let la = s; la < n; la += TILE) for (let lo = w; lo < e; lo += TILE) {
    const vb = `${lo.toFixed(4)},${(la + TILE).toFixed(4)},${(lo + TILE).toFixed(4)},${la.toFixed(4)}`;   // west,north,east,south
    const j = await getJson(`https://nominatim.openstreetmap.org/search?q=school&viewbox=${vb}&bounded=1&limit=50&format=jsonv2&addressdetails=1&extratags=1`);
    await sleep(1100);
    for (const x of j || []) {
      if (x.category !== 'amenity' || x.type !== 'school') continue;
      found.set(x.osm_type[0] + x.osm_id, { id: x.osm_type[0] + x.osm_id, name: x.name || '', lat: +x.lat, lon: +x.lon, addrRoad: (x.address && x.address.road) || '', extra: x.extratags || {} });
    }
  }
  // Unnamed duplicates (parking lots, sub-areas tagged as school) within 200 m of a named school are dropped.
  const all = [...found.values()];
  const named = all.filter(x => x.name);
  const REAL = /elementary|primary|middle|high school|junior high|academy|school of|career|technical|prep|charter|montessori|christian|baptist|catholic|saint|st\./i;
  const score = x => (x.extra.website || x.extra['contact:website'] ? 1 : 0) + (x.extra.phone || x.extra['contact:phone'] ? 1 : 0) + (x.extra.operator ? 1 : 0) +
    (x.extra['isced:level'] ? 1 : 0) + (x.extra.wikidata || x.extra.wikipedia ? 2 : 0) + (x.extra['addr:housenumber'] ? 1 : 0) + (REAL.test(x.name) ? 1 : 0);
  for (const x of all) x.conf = score(x);
  let schools = all.filter(x => x.name || !named.some(o => mDist(o.lat, o.lon, x.lat, x.lon) < 200));
  // Same school mapped twice (two polygons on one campus): keep the better-tagged copy.
  schools = schools.sort((a, b) => b.conf - a.conf).filter((x, i, arr) => !arr.slice(0, i).some(o => o.name && o.name === x.name && mDist(o.lat, o.lon, x.lat, x.lon) < 500));
  // A junk "Elem School" style duplicate right next to a properly named school.
  schools = schools.filter(x => !(x.name && x.name.length < 12 && schools.some(o => o !== x && o.name && o.name !== x.name && mDist(o.lat, o.lon, x.lat, x.lon) < 60)));
  const items = process.env.RAW ? JSON.parse(fs.readFileSync(process.env.RAW, 'utf8')).items : [];
  for (const sc of (process.env.RAW ? [] : schools)) {
    const pick = await frontage(sc);
    items.push({ id: items.length + 1, name: sc.name || 'School', lat: +sc.lat.toFixed(5), lon: +sc.lon.toFixed(5),
      cam: pick ? [+pick.lat.toFixed(5), +pick.lon.toFixed(5)] : null, road: pick ? pick.road : (sc.addrRoad || ''), osm: sc.id, conf: sc.conf ?? null,
      tags: sc.extra ? Object.fromEntries(Object.entries(sc.extra).filter(([k]) => /website|phone|operator|isced|wikidata|wikipedia|start_date|old_name|opening|school/.test(k))) : undefined });
    process.stdout.write(items.length + '/' + schools.length + ' ');
  }
  const F = require('./schools-filter');
  const nces = await loadNces();
  let clean;
  if (nces && nces.length) {
    const merged = F.reconcile(items, nces);
    for (const it of merged) if (!it.cam) {   // schools only the federal list had: find their street frontage too
      const pick = await frontage({ lat: it.lat, lon: it.lon, addrRoad: it.road });
      if (pick) { it.cam = [+pick.lat.toFixed(5), +pick.lon.toFixed(5)]; it.road = pick.road || it.road; }
    }
    clean = merged;
    console.log('NCES reconcile:', nces.length, 'directory schools in region,', merged.filter(m => m.source === 'nces-only').length, 'added from directory,', merged.filter(m => m.source === 'osm-private').length, 'private kept');
  } else { clean = F.finalize(items); console.log('NCES directory unavailable; used fallback filter'); }
  // Schools the directory/Nominatim pass keeps losing (e.g. Thomson Middle): scripts/schools-pinned.json is always merged back in.
  for (const p of JSON.parse(fs.readFileSync(__dirname + '/schools-pinned.json', 'utf8'))) if (!clean.some(c => mDist(c.lat, c.lon, p.lat, p.lon) < 150)) clean.push({ id: clean.length + 1000, ...p });
  fs.writeFileSync('schools.json', JSON.stringify({ generated: new Date().toISOString(), source: 'OpenStreetMap via Nominatim + OSRM', items: clean }, null, 1));
  console.log('\nwrote', items.length, 'schools,', items.filter(i => !i.cam).length, 'without a road match');
})().catch(e => { console.error(e); process.exit(1); });
