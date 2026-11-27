// Cleans the raw OpenStreetMap school list. Used by find-schools.js; runnable alone: `node scripts/schools-filter.js` re-filters schools.json.
//
// reconcile(): the federal school directory (NCES Common Core of Data, via the Urban Institute API) is the source of truth for PUBLIC
// schools: only schools it lists as open/new are kept, with their official name, and any public school it has that OpenStreetMap
// lacks is added at the directory's coordinates. Schools OpenStreetMap has but the directory doesn't are dropped unless they look like
// private schools (the directory doesn't cover those) with evidence they're real.
const fs = require('fs');
const mDist = (aLat, aLon, bLat, bLon) => Math.hypot((aLat - bLat) * 111000, (aLon - bLon) * 111000 * Math.cos(aLat * Math.PI / 180));

// Houston County, GA (Warner Robins, Perry, Centerville, Bonaire, Byron).
const inHome = i => i.lat >= 32.42 && i.lat <= 32.74 && i.lon >= -83.80 && i.lon <= -83.45;
// The area this app covers (Houston County plus Peach / Bibb / Twiggs edges), and things the directory lists that aren't ordinary schools.
const inScope = i => i.lat >= 32.41 && i.lat <= 32.85 && i.lon >= -83.92 && i.lon <= -83.40;
const NOT_A_SCHOOL = /juvenile|detention|youth development|virtual|etc|correction|alternative program/i;
const OPEN = new Set([1, 3, 4, 5, 8]);   // NCES school_status: 1 open, 3 new, 4 added, 5 changed boundary, 8 reopened (2 closed, 6 inactive, 7 future are excluded)
const PRIVATE = /christian|academy|baptist|catholic|saint|st\.|lutheran|montessori|prep|day school|church|covenant|chapel|adventist|methodist|presbyterian|episcopal|private/i;
// No camera: the school opted out of enforcement (41NBC, May 2025), or state law no longer allows it at that spot (Perry police chief).
const NO_CAMERA = /stratford academy|first presbyterian day|perry middle|southland academy|westfield school|christian|baptist|evergreen|covenant academy|saint |st. |catholic|windsor academy|twiggs academy|monroe academy|tattnall square|chapel hill academy|mount de sales|vineville academy|central fellowship/i;   // plus every private school: public schools keep theirs

const STOP = new Set(['school', 'the', 'of', 'and', 'at']);
const tokens = n => new Set(String(n).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(t => t && !STOP.has(t)));
const LEVEL = new Set(['elementary', 'middle', 'high', 'primary', 'junior', 'academy']);
function sim(a, b) {
  const A = tokens(a), B = tokens(b); let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (new Set([...A, ...B]).size || 1);
}
const distinctive = (a, b) => [...tokens(a)].some(t => tokens(b).has(t) && !LEVEL.has(t));

const core = n => [...tokens(n)].filter(t => !LEVEL.has(t)).join('');
function reconcile(osm, nces) {
  const open = nces.filter(n => OPEN.has(n.status) && inScope(n) && !NOT_A_SCHOOL.test(n.name));
  // Score every plausible (directory school, OSM school) pair, then assign best-first so one school can't steal another's match.
  const pairs = [];
  for (const n of open) for (const o of osm) {
    const d = mDist(o.lat, o.lon, n.lat, n.lon), sm = sim(o.name, n.name), ca = core(o.name), cb = core(n.name);
    const coreOk = ca && cb && (ca === cb || (ca.length >= 5 && cb.length >= 5 && (ca.includes(cb) || cb.includes(ca))));
    const ok = (sm >= 0.6 && d < 1500) || (coreOk && d < 2000) || (d < 150 && distinctive(o.name, n.name)) || (sm >= 0.8 && d < 4000);
    if (ok) pairs.push({ n, o, score: sm + (coreOk ? 0.3 : 0) + (1500 - Math.min(d, 1500)) / 3000 });
  }
  pairs.sort((a, b) => b.score - a.score);
  const matchOf = new Map(), usedO = new Set();
  for (const p of pairs) if (!matchOf.has(p.n) && !usedO.has(p.o)) { matchOf.set(p.n, p.o); usedO.add(p.o); }
  const out = [];
  for (const n of open) {
    const o = matchOf.get(n), street = (n.street || '').replace(/^\d+\s*/, '');
    out.push(o ? { ...o, name: n.name, source: 'nces+osm', road: o.road || street }
      : { name: n.name, lat: n.lat, lon: n.lon, cam: null, road: street, source: 'nces-only' });
  }
  // OSM schools the directory doesn't know: keep only plausible private schools with evidence.
  for (const o of osm) if (!usedO.has(o) && inScope(o) && o.name !== 'School' && PRIVATE.test(o.name) && (o.conf ?? 1) >= 1) out.push({ ...o, source: 'osm-private' });
  return out.map((i, n) => ({ ...i, id: n + 1, nocam: NO_CAMERA.test(i.name) ? true : undefined, unverified: undefined }));
}

// Fallback when the directory can't be fetched: dedupe + drop weak entries outside the home county.
function finalize(items) {
  const named = items.filter(i => i.name && i.name !== 'School');
  let out = items.filter(i => (i.name && i.name !== 'School') || !named.some(o => mDist(o.lat, o.lon, i.lat, i.lon) < 350));
  out = out.filter(i => inHome(i) || (i.conf ?? 1) >= 1);
  return out.map((i, n) => ({ ...i, id: n + 1, nocam: NO_CAMERA.test(i.name) ? true : undefined,
    name: i.name === 'School' && i.tags && i.tags.operator ? i.tags.operator.replace(/ School District$/, '') + ' school (unnamed)' : i.name,
    unverified: (i.conf ?? 1) === 0 ? true : undefined }));
}
module.exports = { reconcile, finalize, inHome, NO_CAMERA };

if (require.main === module) {
  const j = JSON.parse(fs.readFileSync('schools.json', 'utf8'));
  const before = j.items.length;
  j.items = finalize(j.items);
  fs.writeFileSync('schools.json', JSON.stringify(j, null, 1));
  console.log(before, '->', j.items.length, 'schools');
}
