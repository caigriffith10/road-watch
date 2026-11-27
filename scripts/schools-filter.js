// Cleans the raw school list: drops duplicates and stale entries, flags the unverified ones. Used by find-schools.js
// and runnable on its own: `node scripts/schools-filter.js` re-filters schools.json in place.
const fs = require('fs');
const mDist = (aLat, aLon, bLat, bLon) => Math.hypot((aLat - bLat) * 111000, (aLon - bLon) * 111000 * Math.cos(aLat * Math.PI / 180));
// Houston County, GA (Warner Robins, Perry, Centerville, Bonaire, Byron): every school here is kept, weak ones are marked unverified.
const inHome = i => i.lat >= 32.42 && i.lat <= 32.74 && i.lon >= -83.80 && i.lon <= -83.45;

function finalize(items) {
  const named = items.filter(i => i.name && i.name !== 'School');
  let out = items.filter(i => {
    if (i.name && i.name !== 'School') return true;
    return !named.some(o => mDist(o.lat, o.lon, i.lat, i.lon) < 350);   // unnamed sub-areas of a campus we already have
  });
  // Outside the home county, only keep schools with evidence they're real and current (proper name, phone, district tag...).
  out = out.filter(i => inHome(i) || (i.conf ?? 1) >= 1);
  return out.map((i, n) => ({ ...i, id: n + 1,
    name: i.name === 'School' && i.tags && i.tags.operator ? i.tags.operator.replace(/ School District$/, '') + ' school (unnamed)' : i.name,
    unverified: (i.conf ?? 1) === 0 ? true : undefined }));
}
module.exports = { finalize, inHome };

if (require.main === module) {
  const j = JSON.parse(fs.readFileSync('schools.json', 'utf8'));
  const before = j.items.length;
  j.items = finalize(j.items);
  fs.writeFileSync('schools.json', JSON.stringify(j, null, 1));
  console.log(before, '->', j.items.length, 'schools;', j.items.filter(i => i.unverified).length, 'unverified;', j.items.filter(i => !i.cam).length, 'without a camera spot');
}
