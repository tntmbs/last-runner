# Last Runner

A real-life GPS chase for friends. Half hunt, half run. Runners are pinged on the map every few minutes, a caught runner becomes a
hunter, and the zone keeps shrinking until one runner is left.

- **Play in a browser:** https://tntmbs.github.io/last-runner/ (keep the page open with the screen on)
- **Android app:** https://github.com/tntmbs/last-runner/releases/latest (keeps working with the phone in your pocket)

## Work on it

```
npm install
npm test               # game rules, on a real local Postgres
npm run dev:backend    # local login and database
npm run dev            # http://localhost:5199
```

- `supabase/schema.sql`: every game rule. After changing it, run the whole file in the Supabase SQL editor.
- `src/`: the website and app. Pushing to `main` tests it and publishes the website.
- `.env`: the public Supabase address and key.

## Build the Android app

Needs Android Studio's SDK (API 37) and Java 21. Create `android/keystore.properties` with `storeFile`, `storePassword`,
`keyAlias` and `keyPassword`, then:

```
npm run android
cd android && ./gradlew assembleRelease
```

Always sign with the same key, or phones will refuse the update.

No Android tools? GitHub also builds the app after each change and leaves it, unsigned, on the `android-build` branch.
Sign it with `zipalign` and `apksigner` from the Android SDK, then attach it to a new release as `last-runner.apk`.

Raise `versionCode` and `versionName` in `android/app/build.gradle` for each release. After publishing it, put its version, address and
SHA-256 in `public/app.json` and push: that is what makes the update button appear in everyone's app.

Map: [OpenFreeMap](https://openfreemap.org), © OpenMapTiles, data from OpenStreetMap.
