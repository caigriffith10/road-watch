const fs = require('fs');
fs.mkdirSync('www', { recursive: true });
fs.copyFileSync('index.html', 'www/index.html');
if (fs.existsSync('hotspots.json')) fs.copyFileSync('hotspots.json', 'www/hotspots.json');
