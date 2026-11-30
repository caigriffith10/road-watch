// Vercel serverless proxy for Overpass (OpenStreetMap). Browsers/phones hit rate limits and CORS/overload errors on the public
// servers; this tries several mirrors server-side with a proper User-Agent and lets Vercel cache results.
// POST /api/overpass  body: data=<overpass query>
const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];
module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  const q = req.method === 'POST' ? (typeof req.body === 'string' ? new URLSearchParams(req.body).get('data') : req.body && req.body.data) : req.query.data;
  if (!q || q.length > 4000) return res.status(400).json({ error: 'bad query' });
  for (const url of MIRRORS) {
    try {
      const r = await fetch(url, {
        method: 'POST', body: 'data=' + encodeURIComponent(q),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'RoadWatch/1.0 (personal driving app)' },
        signal: AbortSignal.timeout(25000),
      });
      if (!r.ok) continue;
      const text = await r.text();
      if (/"remark"\s*:\s*"[^"]*(error|timed out|out of memory)/i.test(text)) continue;   // partial result: try the next mirror
      res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
      res.setHeader('Content-Type', 'application/json');
      return res.status(200).send(text);
    } catch {}
  }
  res.status(502).json({ error: 'all Overpass mirrors failed' });
};
