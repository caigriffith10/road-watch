const fs = require('fs');
fs.mkdirSync('www', { recursive: true });
for (const f of ['index.html', 'hotspots.json', 'schools.json', 'places.json', 'favicon.ico', 'favicon-32.png', 'apple-touch-icon.png', 'icon-512.png'])
  if (fs.existsSync(f)) fs.copyFileSync(f, 'www/' + f);
