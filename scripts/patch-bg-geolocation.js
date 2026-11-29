// Battery: the background-geolocation plugin always asks iOS for "Best" GPS accuracy, even for our idle (not driving) watcher,
// so the GPS chip never rests. This lets JS pass accuracy:'low' (100 m, uses cell/Wi-Fi) while idle; drive mode is untouched.
// Runs in CI right after `npm ci` (node_modules is not committed). Fails loudly if the plugin source changes.
const fs = require('fs');
const f = 'node_modules/@capacitor-community/background-geolocation/ios/Plugin/Swift/Plugin.swift';
let s = fs.readFileSync(f, 'utf8');
if (s.includes('RW_LOW_ACCURACY')) { console.log('already patched'); process.exit(0); }
const old = `manager.desiredAccuracy = (
                externalPower
                ? kCLLocationAccuracyBestForNavigation
                : kCLLocationAccuracyBest
            )`;
if (!s.includes(old)) { console.error('patch target not found in Plugin.swift'); process.exit(1); }
s = s.replace(old, `// RW_LOW_ACCURACY
            if call.getString("accuracy") == "low" {
                manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
            } else {
                manager.desiredAccuracy = (
                    externalPower
                    ? kCLLocationAccuracyBestForNavigation
                    : kCLLocationAccuracyBest
                )
            }`);
fs.writeFileSync(f, s);
console.log('patched');
