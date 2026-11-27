# Road Watch

Single-file phone web app (`index.html`) that alerts the driver near speed cameras,
military areas, police stations, and cops the user marked by hand.

## Run
- `python3 -m http.server 3000` (or `npx serve -l 3000`), open http://localhost:3000
- Location needs HTTPS or localhost. Phones need an HTTPS host (e.g. GitHub Pages).
- Sim mode button: tap the map to drive there (for testing without GPS).

## How it works
- Map: Leaflet 1.9.4 from cdnjs, OSM tiles.
- Data: Overpass API query (~20 km box around the user), refetched after moving 8 km,
  cached in localStorage (`rw_cache`). Tags: highway=speed_camera, amenity=police,
  landuse=military, military=base/airfield/naval_base/barracks/training_area/danger_area/range/office.
- Alerts: `evaluate()` assigns tier 0-3 per feature; `alertUser()` plays beeps/siren
  (WebAudio), speech, vibration (Android only), red flash. Tiers re-arm after 2 km away.
- Cameras alert only if within ±45° of heading (`CFG.coneDeg`).
- Military: `polyCheck()` gives distance to boundary + inside test.
- Cop pins: localStorage `rw_reports`, expire after 2 h.
- All thresholds live in `CFG` at the top of the script.

## Known limits
- iOS Safari: no vibration. Screen must stay on (Wake Lock API used).
- Multipolygon bases split across several ways may not trigger the "inside" alert.

## iPhone app (Capacitor, sideloaded)
- Edit `index.html`, then `npm run sync` (copies to `www/`, syncs `ios/`).
- Native bits: `@capacitor-community/background-geolocation` (location while locked),
  `@capacitor/local-notifications` (alerts; iOS mutes them in silent/Focus automatically).
- `.github/workflows/ios.yml` builds an unsigned `RoadWatch.ipa` on a macOS runner (artifact `RoadWatch-ipa`).
- Install: sign + sideload the IPA with Sideloadly or AltStore (free Apple ID = re-sign every 7 days).
- On first launch choose location "Always" and allow notifications.

## Features added later
- Colors: speed traps yellow, military purple, closures orange, crashes red, police blue, likely cop spots magenta (`COLORS`, legend bottom-left).
- Cop-spot bot: `.github/workflows/hotspots.yml` runs `scripts/find-hotspots.js` every Monday, commits `hotspots.json`
  (inferred from OSM: enforcement tags, speed-limit drops, school zones; NOT live police data). Edit `REGIONS` in the script for your area.
- Auto drive detection: radar stays idle until GPS speed >= ~20 mph for 3 fixes (`CFG.drive*`); stands down after 3 min of walking/stopped.
- OK on an alert card dismisses it for good until you drive 2 km clear (`dismissed` set).
- Settings: per-alert custom phrase + sound, toggles for text cards, banner, notifications, sound, voice.
- Native notifications show in foreground via `presentationOptions` in capacitor.config.json; run `npm run sync` after edits.
- Battery: GPS has idle mode (wakes after ~250 m movement) and drive mode (every ~25 m), switched by speed (`setGpsMode`, `CFG.gps*`).
  No map/DOM work while hidden, evaluate() max 1/s, screen wake lock + audio engine only while driving, traffic refresh every 5 min.
- Zones: 1.5 mi dashed outlines around every police/fire/hospital/courthouse (`ZONES`, `CFG.zoneM`); outline thickens and one alert fires when you enter. Cache `rw_cache` is versioned (v2).
