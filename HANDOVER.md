# Handover: council-report-app

State on 19 December 2026. Web app live at https://pazz.github.io/council-report-app/ (repo `pazz/council-report-app`, public, MIT).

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
- `npm run dev`; `npm run android` and `npm run android:install` (JDK 21, Android SDK in `~/Android/Sdk`, see README); `npm run check` (types, lint, Prettier, unit tests); `npm run test:e2e` (Playwright, Pixel 7 profile, network stubbed). On this machine run e2e with `WAYLAND_DISPLAY` and `XDG_SESSION_TYPE` unset.
- CI (`.github/workflows/ci.yml`) runs check and e2e, then deploys `main` to GitHub Pages. A push to `main` goes live in about two minutes.
- The installed PWA updates in the background: open it, wait a few seconds, close it from recent apps and reopen.

## Android app (branch `android-app`): the product now

The user now wants only the Android app; the web build (GitHub Pages from `main`) need not be kept up. The app is the web app wrapped with Capacitor 9 (`android/`, app id `io.github.pazz.councilreport`, "Cycle lane parking") plus native code for the Techalogic DC-1 helmet camera. On 19 December the two earlier Android apps (`main`'s `io.github.pazz.cyclelane` and this branch's live view) were merged into this one and tested on the Pixel 9 Pro (Android 17) with the camera.

- **Capture screen** (in the app): helmet camera status with "Connect" and "Fetch N new photos" (photos taken with the camera's or remote's button), "Helmet live view", and "Take photo" (the phone's camera app). Photos from the live view are imported when the app comes back to the front, and recorded with their camera file name (`source: dc1:<name>`) so that "Fetch" skips them.
- **Native side** (`android/app/src/main/java/io/github/pazz/councilreport/`):
  - `Dc1Link.java`: the app's one link to the camera's Wi-Fi, held by the web app and by the live view. First time by SSID prefix `DC-` (Android's "Connect to device" dialog), then by exact SSID and BSSID (from the MAC, cmd 9091), which Android joins without asking. Rejoins at once when the link drops (30-second DHCP leases) and keeps looking while the camera's Wi-Fi is off; after a first-time "not found" it waits for the next connect.
  - `Dc1CameraPlugin.java`: the web app's access (`connect`, `remember`, `disconnect`, `get`; protocol in `src/lib/dc1.ts`, app side in `src/lib/helmet.ts`). The web app lets go of the link in the background.
  - `LiveActivity.java`: full-screen live view. Upright, the picture at full width on top and big buttons below; sideways, the picture fills the screen with the buttons in a column. Lens button (cmd 3028: front + rear, rear + front, front, rear). Helmet photo, Phone photo (CameraX, instant), Done. RTSP quirks, decoder and restarts: see `docs/dc1-protocol.md`.
  - `Dc1.java`: HTTP commands and the RTSP address quirk; `Dc1Plugin.java`: `openLive`, `inbox`, `remove`.
  - The manifest asks to see camera apps (`<queries>` for IMAGE_CAPTURE): without it "Take photo" opened the file picker.
- **In the app, not the browser:** photos open full screen inside the app (a new window left the app on a blank page); the service worker is web only, and the app removes one left by an earlier build.
- **Debugging:** the debug build's WebView can be driven from the PC: `adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>`, then Chrome DevTools Protocol `Runtime.evaluate`, for example `Capacitor.Plugins.Dc1Camera.get({path:'/?custom=1&cmd=3014'})`. Only while the web app is in front.
- **Live view, later on 19 December:** full screen; previous / play-pause / next for the music player, with the track and play state if the user grants notification access (`MediaListener`); photos taken with the camera's remote come in by themselves (the app reads the photo folder every 5 s and when the stream stalls); helmet photo in about 2 s; the phone vibrates when a photo is taken and saved (once, or twice with a position), because the camera doesn't vibrate for a photo taken over Wi-Fi; on a stream stall the last picture stays on screen. Experimental hotspot code (`Dc1Hotspot`): see the protocol notes, "Station mode".
- **Live view redesign (19 December, with the mobile-app-ui-design skill plus road-use rules):** the app opens in the live view (Settings: "Open the live view when the app starts"; `MainActivity`). The picture carries two round buttons: ☰ (reports: back to the rest of the app) and 🔄 (lens; a sideways swipe on the picture does the same). The status pill shows only when something needs attention (amber) or briefly after a photo. A photo flashes the picture white and shows a thumbnail for 4 s. Buttons at least 64 dp (the user rides without gloves, phone on the handlebars, sideways). Music below the photo buttons, or on a second page of the buttons (swipe them), chosen in Settings (`Dc1Plugin.get/setLiveOptions`, SharedPreferences `live`).
- **To do: Viidure.** Check with the camera's own app whether its photo button makes the camera vibrate and which command it sends, and what else it can do (capture its traffic with PCAPdroid; both apps need reinstalling). Don't try the camera's unnamed commands blind: on this chip family they include formatting the card and factory reset.
- **Not yet done:** the stream freezes about every 40 s, cause unknown (the app restarts it in 2–3 s); whether a lens change also changes the recording; not tried on the road; release build and signing; the old `io.github.pazz.cyclelane` app is still installed on the phone.
- **Build:** JDK 21 (`JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64` here; Java 25 is too new), Android SDK in `~/Android/Sdk` (platform 37, build tools 36), `android/local.properties` with `sdk.dir` (git-ignored). `npm run android` builds; `npm run android:install` installs over adb.

## Open items

1. **Accent colour is a temporary red** (`src/tokens.css`), added to confirm the phone had updated. The user is happy with it; tidy the "temporary" comment.
2. **Untested on the phone**: sharing photos into Gmail, Android's own limit on shared files, attaching saved photos in the council form, the form's limits on file size and count.
3. **Helmet camera (Techalogic DC-1): see "Android app" above; the paragraph below is from before the merge.** Capacitor wrapper in `android/` with a native plugin, `Dc1CameraPlugin.java`, that joins the camera's Wi-Fi and makes HTTP requests over it while mobile data serves everything else. The protocol is in `src/lib/dc1.ts` and `docs/dc1-protocol.md`, the app side in `src/lib/helmet.ts` and `CaptureView`. Tested on the Pixel 9 Pro: connects at start without a dialog after the first time, sets the camera clock, the big "Helmet photo" button takes, downloads and places a photo by GPS, and the link survives the camera's 30-second DHCP leases by rejoining. **Not yet tested:** fetching the remote-button photos ("Fetch N new photos"; it uses the same download), sharing and saving files in the app (Filesystem and Share plugins replace the browser's share sheet and downloads), the councillor letter and council form from the app, and use on the road. **Not done:** a GPS track to place remote-button photos by time (they arrive without a location), a release build (only a debug APK, installed with `adb`), CI for the APK. The phone has PCAPdroid installed from the protocol capture.
4. **Later**: the native wrapper could also fill the council form; a blur tool for bystanders; police route; other councils.
