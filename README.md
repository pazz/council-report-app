# Cycle lane parking

An Android app for reporting what makes cycling in Liverpool unsafe: vehicles parked
in cycle lanes, speeding, damaged lanes and unsafe road layouts. Photos come from a
helmet camera (a Techalogic DC-1 or a bayehngs H68A; the app uses whichever one's
Wi-Fi is on, or the one chosen in Settings) or the phone, are collected by place over weeks, and
are reported in one go to the council, the ward councillors or the police.

The browser version that used to run on GitHub Pages is kept on the
[`old-poc`](../../tree/old-poc) branch and no longer maintained.

## How it works

1. **Capture.** The app opens in a full-screen live view of the helmet camera, with
   big pads for a helmet photo, a phone photo and the music player. Each photo gets
   the phone's GPS position and the time; photos taken with the camera's own button
   or remote come in by themselves. With the DC-1, a helmet photo brings both lenses'
   pictures (front and rear); holding Helmet takes a sharper one (2048×1536) at the
   cost of a few seconds' gap in the recording. A sideways swipe on the top half
   switches between the DC-1's front and rear lens.
2. **Spots.** Photos are grouped by street. Select some and press _Make spot_.
   A spot is just a place: later photos within its radius join it by themselves. Its
   page shows what the photos add up to: plates seen again and the time of day.
3. **Report.** On a spot's page, choose photos and press _Report_. Three steps follow.
   First, what happened: parking in the cycle lane, speeding, one driver, damage to the
   cycle lane, or an unsafe layout. Then who is put at risk (people cycling or walking,
   wheelchair and pushchair users, children, bus passengers, other drivers). Last, check
   and send: the app has drafted the text, for one occasion or a pattern, and opens the
   right places, inside the app:
   - the council's problem parking form, filled in with the photos attached;
   - the council's pothole map or road markings form;
   - Merseyside Police's report pages;
   - a letter to the ward councillors, handed whole (addresses, text, photos) to
     the email app, with your own councillors copied in when the spot is elsewhere.
4. **Kept.** Each report is kept with its kind and where it went; the form and the letter
   of one report count once. The photos stay, marked with the date, so the next report
   covers new ones and can cite the total and the earlier reports.

Nothing is ever submitted automatically: you check each form and press Submit
yourself.

## Privacy

Photos, your name, email and postcode stay on the phone; download a backup in
Settings now and then (uninstalling the app deletes its photos). Look-ups send only
a position to OpenStreetMap Nominatim (street) and postcodes.io (postcode and ward),
and your postcode to postcodes.io (your ward). The councillor list comes from
Liverpool's public councillor directory, refreshed weekly by the app.

## Development

The app is the React/TypeScript/Vite code in `src/`, wrapped with Capacitor
(`android/`), plus native Java for the helmet camera, the live view and the report
windows (`android/app/src/main/java/io/github/pazz/councilreport/`). The camera
protocols are in [docs/dc1-protocol.md](docs/dc1-protocol.md) (with `src/lib/dc1.ts`)
and [docs/h68-protocol.md](docs/h68-protocol.md); the state of things in
[HANDOVER.md](HANDOVER.md).

Needs Node 22 or later, JDK 21 and the Android SDK (platform 37), with
`android/local.properties` saying `sdk.dir=…`.

```sh
npm ci
npm run check             # types, lint, formatting, unit tests
npm run test:e2e          # the screens in a browser, network stubbed
export JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64
npm run android           # web build, cap sync, debug APK
npm run android:install   # onto the phone connected by USB (adb)
```

CI runs the checks and the browser tests, and builds the debug APK, on every push.

## Licence

[MIT](LICENSE)
