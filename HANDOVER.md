# Handover: council-report-app

State on 19 December 2026. Live at https://pazz.github.io/council-report-app/ (repo `pazz/council-report-app`, public, MIT).

## Purpose

A phone web app (PWA) for keeping watch on a few trouble spots where vehicles park in Liverpool cycle lanes. You photograph offences over weeks; the app groups the photos into spots and, for each spot, drafts one batch report for Liverpool City Council's online form and a letter to the ward councillors. The aim is to show persistent parking at a place so that the council sends enforcement. It replaces, for this use, the desktop tools in `~/tmp.cam/` (`report-parking`, `dashcam-stills`), whose handover is `~/tmp.cam/HANDOVER.md`.

## How it works

- **Capture** (`src/views/CaptureView.tsx`): a large shutter for one-handed use on the road, a compact last-photo card with plate field, and vibration on save and on position. Take a photo, or import stills. The photo is shrunk to 2048 px and saved straight away; the GPS position is added when it arrives (30 s limit, then "set the location on the map"). Imported stills take their time from the file name (dashcam-stills and DC-1 patterns), then EXIF, then the file date, flagged as guessed.
- **Look-ups** (`src/lib/geo.ts`): Nominatim reverse geocoding for the street (queued, about one request per second) and postcodes.io for postcode, ward and district. A warning shows outside Liverpool.
- **Spots** (`src/data/store.ts`): select photos and "Make spot" (centre is their mean position, radius 50 m); new photos within a spot's radius join it automatically.
- **Report** (`src/views/SpotView.tsx`, text in `src/lib/report.ts`): unreported photos of a spot become one report with counts, date range, repeated plates and the running total. Two hand-overs:
  - Council form: copy button per field, "Save the photos", and a link to the form. A page on github.io cannot fill another site's form, and the form has a reCAPTCHA, so the user always fills and submits it.
  - Councillors: the council has no parking email address, so the letter goes to the ward councillors via Android's share menu with photos attached (more than 10 photos are saved to Downloads instead, as Chrome refuses larger shares). Recipients are copied with a button, as the share menu cannot fill them in.
  - "Mark reported" stamps the photos with the date and keeps them.
- **Councillors** (`scripts/fetch-councillors.mjs`, `src/data/councillors.json`): Liverpool's councillor web service sends no CORS header, so the build fetches all wards' councillors and CI refreshes the file before each deploy.
- **Storage**: everything lives in the phone's browser (IndexedDB via Dexie). Clearing site data deletes the photos. Settings has backup (NDJSON `.jsonl`, streamed) and restore.
- **Privacy**: the reporter's name and email are stored locally and only copied into the form or letter, never sent to look-up services.

## Development

- Stack: React 19, TypeScript, Vite, Dexie, vite-plugin-pwa, Leaflet, Vitest, Playwright, as in `readwiththem`.
- `npm run dev`; `npm run check` (types, lint, Prettier, unit tests); `npm run test:e2e` (Playwright, Pixel 7 profile, network stubbed). On this machine run e2e with `WAYLAND_DISPLAY` and `XDG_SESSION_TYPE` unset.
- CI (`.github/workflows/ci.yml`) runs check and e2e, then deploys `main` to GitHub Pages. A push to `main` goes live in about two minutes.
- The installed PWA updates in the background: open it, wait a few seconds, close it from recent apps and reopen.

## Android app (branch `android-app`, not yet run on a phone)

The web app wrapped with Capacitor 9 (`android/`, app id `io.github.pazz.councilreport`), plus a native live view for the DC-1. It builds a debug APK; it has not been installed or tested on the Pixel yet.

- **Web side:** `src/lib/native.ts` (plugin bridge, inbox import). In the app only, Capture shows a "Helmet live view" button; photos taken there are imported as sightings when the app returns to the front (`visibilitychange`). The GitHub Pages build is unchanged.
- **Native side** (`android/app/src/main/java/io/github/pazz/councilreport/`):
  - `Dc1.java`: the camera's HTTP commands, sent on the camera network (`Network.openConnection`).
  - `LiveActivity.java`: joins the camera Wi-Fi with `WifiNetworkSpecifier` (SSID prefix `DC-`), sets the clock (3005/3006), movie mode (3001), live view on (2015), reads the links (2019) and sends the heartbeat (3016) every 4 s. Plays each RTSP link with Media3 ExoPlayer over TCP on the camera network: rear big, front in a tile of about 1/8 of the screen, tap to swap. Buttons: Helmet photo (2017, then downloads the new `A` JPEG), Phone photo (CameraX, no preview, instant), Done. Photos go to `files/inbox` with a JSON note (time, phone GPS fix if under 15 s old, source).
  - `Dc1Plugin.java`: `openLive`, `inbox`, `remove` for the web side.
- **To check on the phone first:** whether 2019 returns one link or two and which lens each is (the code assumes front first, rear second); whether the stream plays (H.265 over RTSP/TCP); whether a larger photo than 1920×1080 is possible (look at `3031&str=all` for a photo size, and photo mode via 3001); whether Android asks to confirm the camera network on every connect.
- **Build setup on a new machine:** JDK 21 (Gradle here uses `org.gradle.java.home` in `~/.gradle/gradle.properties`; Java 25 is too new for the Android build tools), Android command-line tools with platform 37, build tools 36 and platform-tools (`sdkmanager`), and `android/local.properties` with `sdk.dir=...` (git-ignored). Then `npm ci && npm run android` builds, syncs and installs over adb.

## Open items

1. **Accent colour is a temporary red** (`src/tokens.css`), added to confirm the phone had updated. The user is happy with it; tidy the "temporary" comment.
2. **Untested on the phone**: sharing photos into Gmail, Android's own limit on shared files, attaching saved photos in the council form, the form's limits on file size and count.
3. **Helmet camera over Wi-Fi** (first version on branch `android-app`, see above) (Techalogic DC-1, see `~/tmp.cam/HANDOVER.md`). Wanted: fetch photos from the camera, or trigger one, from the app. A web page cannot join a Wi-Fi network or call the camera's plain-HTTP address from an https page, so this needs a native Android app. Suggested route: wrap this app with Capacitor and add a small native part using `WifiNetworkSpecifier` (SSID `DC-…`, password `12345678`), bound to that network so mobile data stays available for look-ups. Suggested workflow: blue remote button takes photos on the road, the app records a GPS track, and later downloads the photos and places them by time. **The protocol is now known** (`docs/dc1-protocol.md`): the common Novatek dashcam HTTP API at 192.168.1.254, where `cmd=2017` takes a photo, `cmd=3015` lists files and a plain GET downloads one. All three were checked from the phone without Viidure. The camera clock was correct (Viidure sets it on every connect; our app should do the same with `cmd=3005`/`3006`). The phone (Pixel 9 Pro, Android 17, not rooted) is reachable with `adb` over USB from the development PC, and PCAPdroid is installed on it. The PC has no Wi-Fi adapter and no Android SDK.
4. **Later**: the native wrapper could also fill the council form; a blur tool for bystanders; police route; other councils.
