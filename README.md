# Cycle lane parking

A web app for photographing vehicles parked in cycle lanes in Liverpool, collecting
the photos by place over weeks, and reporting a whole batch at once to the council
and to the ward councillors.

Open [pazz.github.io/council-report-app](https://pazz.github.io/council-report-app/)
on a phone and add it to the home screen.

## How it works

1. **Capture.** Take a photo (the phone's GPS position and the time are recorded),
   or import pictures such as helmet-camera stills; their time comes from the file
   name or EXIF, and their place from EXIF GPS or a tap on the map.
2. **Spots.** Photos are grouped by street. Select some and press _Make spot_ to
   mark a trouble spot; later photos within its radius join it by themselves.
3. **Report.** A spot's page drafts the report for all unreported photos: count,
   dates, times, repeat registrations and the running total. It then helps with
   - the council's [problem parking form](https://liverpool.gov.uk/contact-us/streets-and-roads/report-problem-parking/):
     copy buttons for each field and a button that saves the photos for the
     form's file picker (a web page cannot fill in another site's form);
   - a letter to the ward councillors, shared with the photos through the
     phone's share sheet (for example into Gmail).
4. **Mark reported.** The photos stay, marked with the date, so the next report
   covers only new ones but can cite the total.

Nothing is ever submitted automatically. The council form has a reCAPTCHA and
you press Submit yourself.

## Privacy

Photos, your name and your email stay in the browser on your phone; download a
backup in Settings now and then. Look-ups send only a position to OpenStreetMap
Nominatim (street) and postcodes.io (postcode and ward). Councillor names and
council email addresses come from Liverpool's public councillor directory and
are refreshed at each deployment (`npm run councillors`).

## Development

Needs Node 22 or later.

```sh
npm ci
npm run dev        # local dev server (add -- --host to try it on a phone)
npm run check      # types, lint, formatting, unit tests
npm run test:e2e   # browser tests against the production build, network stubbed
```

React, TypeScript and Vite; IndexedDB through Dexie; Leaflet with OpenStreetMap
tiles; a service worker from vite-plugin-pwa. CI runs the checks on every push and
publishes each green push to `main` to GitHub Pages.

## Android app and helmet camera

The same app wrapped with Capacitor (`android/`), plus a small native plugin that
joins a Techalogic DC-1 helmet camera's Wi-Fi
(`android/app/src/main/java/io/github/pazz/cyclelane/Dc1CameraPlugin.java`). In the
app the big button takes a photo with the helmet camera and places it at the
phone's GPS position, and photos taken with the camera's remote can be fetched.
The camera protocol is in `src/lib/dc1.ts` and [docs/dc1-protocol.md](docs/dc1-protocol.md).

Needs JDK 21 and the Android SDK (platform 37, build tools 37), with
`android/local.properties` saying `sdk.dir=…`.

```sh
export JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64
npm run android           # web build, cap sync, debug APK
npm run android:install   # onto the phone connected by USB (adb)
```

The app keeps its own data, separate from the web app's: move it with Settings,
Download backup / Restore backup.

## Licence

[MIT](LICENSE)
