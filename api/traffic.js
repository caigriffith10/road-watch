// Vercel serverless proxy for TomTom Traffic Incidents, so the API key lives in the TOMTOM_KEY
// environment variable instead of the public page. GET /api/traffic?bbox=west,south,east,north
module.exports = async (req, res) => {
  // The iPhone app loads the page from capacitor://localhost, so this cross-origin call needs CORS headers (their absence = "Traffic load failed").
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  const key = process.env.TOMTOM_KEY;
  if (!key) return res.status(500).json({ error: 'TOMTOM_KEY not configured' });
  const m = String(req.query.bbox || '').match(/^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/);
  if (!m) return res.status(400).json({ error: 'bad bbox' });
  const [w, s, e, n] = m.slice(1).map(Number);
  if (e - w > 1 || n - s > 1 || e <= w || n <= s) return res.status(400).json({ error: 'bbox too large' });   // keep it a local query
  const fields = '{incidents{type,geometry{type,coordinates},properties{id,iconCategory,events{description},from,to,roadNumbers}}}';
  const url = 'https://api.tomtom.com/traffic/services/5/incidentDetails?key=' + encodeURIComponent(key) +
    '&bbox=' + [w, s, e, n].join(',') + '&fields=' + encodeURIComponent(fields) + '&language=en-US&timeValidityFilter=present';
  try {
    const r = await fetch(url);
    res.setHeader('Cache-Control', 's-maxage=120, stale-while-revalidate=300');
    res.setHeader('Content-Type', 'application/json');
    res.status(r.status).send(await r.text());
  } catch (err) {
    res.status(502).json({ error: 'upstream failed' });
  }
};
