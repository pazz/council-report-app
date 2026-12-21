# Techalogic DC-1 Wi-Fi protocol

Found on 19 December 2026 by recording Viidure 3.11.1 (`com.vidure.app`) with PCAPdroid on a Pixel 9 Pro, then repeating the key commands by hand with `nc` over `adb shell`. Firmware `DC-1 V4.0`. It is the common Novatek dashcam protocol (HTTP server `hfs/1.00.000`, RTSP by LIVE555).

## Network

- Wi-Fi `DC-1_a84fa4c512fa`, WPA2, password `12345678`. No internet.
- The camera is **192.168.1.254** (DHCP server and gateway); the phone got 192.168.1.33. It does not answer ping.
- Ports: 80 (HTTP commands and files), 554 (RTSP live view), 3333 (open, unused in the capture).
- Android keeps sending traffic over mobile data because the camera's Wi-Fi has no internet, so apps that do not bind to the Wi-Fi network cannot reach the camera. Viidure itself failed through PCAPdroid until mobile data was switched off. A native app must request the network (`WifiNetworkSpecifier`) and open its sockets on it (`Network.openConnection` or `bindProcessToNetwork`).

## Commands

Plain `GET http://192.168.1.254/?custom=1&cmd=NNNN[&par=N][&str=S]`. Replies are XML: `<Function><Cmd>NNNN</Cmd><Status>0</Status>[<Value>…</Value>|<String>…</String>]</Function>`; status 0 is success, negative is an error.

| cmd         | parameters        | what it does                                                                       | checked |
| ----------- | ----------------- | ---------------------------------------------------------------------------------- | ------- |
| 2017        |                   | **take a photo** while recording; saves an `A` and a `B` JPEG                      | by hand |
| 3015        |                   | **list all files** (XML below); works while recording                              | by hand |
| 3016        |                   | heartbeat; Viidure sends it every 4 s                                              | by hand |
| 3014        |                   | current value of every setting (`<Cmd>` / `<Status>` pairs; 2001 is recording 0/1) | by hand |
| 2001        | `par=0` / `par=1` | stop / start recording                                                             | capture |
| 3001        | `par=1` / `par=2` | movie mode / playback mode                                                         | capture |
| 2015        | `par=1` / `par=0` | live view on / off                                                                 | capture |
| 2019        |                   | live view links: `rtsp://192.168.1.254/xxx.mov` (H.265)                            | capture |
| 3005        | `str=2026-12-19`  | set the date                                                                       | capture |
| 3006        | `str=11:02:42`    | set the time (local time)                                                          | capture |
| 3017        |                   | free space on the card, in bytes                                                   | capture |
| 3024        |                   | card status (1 = present)                                                          | capture |
| 3012        |                   | firmware version (`DC-1 V4.0`)                                                     | capture |
| 9090 / 9091 |                   | model string / MAC address                                                         | capture |
| 3029        |                   | Wi-Fi SSID and password                                                            | capture |
| 3002        |                   | list of supported commands                                                         | capture |
| 3031        | `str=all`         | every menu and its options                                                         | capture |
| 3030        |                   | video sizes                                                                        | capture |
| 3026        |                   | firmware update URL                                                                | capture |
| 3023, 8006  |                   | called on connect, meaning unknown                                                 | capture |

Viidure's connect sequence: 3029, 9090, 3002, 3023, 3005 (date), 3006 (time), 9091, 3012, 3001&par=1, 3024, 3017, 8006, 3031&str=all, 2016, 3030, 2019, 3014, 3026, 2015&par=1, then the RTSP stream and 3016 every 4 s. **Viidure sets the camera's clock from the phone on every connect**, so photos are stamped with phone time after the app has connected once. Opening its file browser stops recording (2001&par=0, 2015&par=0, 3001&par=2) and the app starts it again later (2001&par=1).

## Files

`3015` returns one entry per file:

```xml
<ALLFile><File>
<NAME>20261219110552_005617A.JPG</NAME>
<FPATH>A:\MotorDV\Photo\20261219110552_005617A.JPG</FPATH>
<SIZE>216695</SIZE>
<TIMECODE>…</TIMECODE>
<TIME>2026/12/19 11:05:52</TIME>
<ATTR>33</ATTR></File>
</ALLFile>
```

- Folders: `MotorDV/Photo` (JPEG), `MotorDV/Movie` (MP4 loop recordings), `MotorDV/RO` (locked videos).
- Names are `YYYYMMDDhhmmss_NNNNNN` + `A` or `B` (the two lenses), in the camera's local time.
- Download: `GET /MotorDV/Photo/<NAME>` (the `FPATH` without `A:` and with `/`). `Accept-Ranges: bytes`.
- Thumbnail of a video: `GET /MotorDV/Movie/<NAME>?custom=1&cmd=4001` (JPEG).
- Photos are 1920×1080 frames with EXIF `DateTime`, make `LZX CAMERA`, software `DC-1 V4.0`, and an empty GPS block.

## Other traffic

Viidure also contacted servers in China (Baidu address ranges 180.76.x.x, 115.175.147.124:9091, 111.45.11.108) and Google. Our app needs none of that.

## Android notes (from building the app)

- **Local network permission.** Android 17 silently drops an app's packets to local-network addresses unless it holds `ACCESS_LOCAL_NETWORK` (shown as "Nearby devices"). Apps targeting older Android, such as Viidure, are not affected.
- **Dialog once.** The first connection uses an SSID prefix (`DC-1`), and Android shows "Connect to device" for the user to pick the camera. After that the app asks by exact SSID and BSSID (both derived from the MAC, `cmd=9091`), which Android approves without a dialog.
- **30-second leases.** The camera's DHCP server hands out 30-second leases. On the secondary, local-only Wi-Fi link that the app's request creates, Android lets the address expire instead of renewing it, so the link drops every 30 to 60 seconds. The app rejoins at once (about 7 s), and requests wait for it.
- **Wi-Fi switches itself off** about a minute after the last phone leaves. The app looks for a known camera every 10 s while it is open, so switching the camera's Wi-Fi on is enough.
- **No saved network.** Do not save the camera's network in Android's Wi-Fi settings: the phone then joins it as its main Wi-Fi (no internet) and it gets in the way of the app's request.

## Live view (RTSP), from the live view in the Android app

- `2019` lists a `MovieLiveViewLink` and a `PhotoLiveViewLink`, both `rtsp://192.168.1.254/xxx.mov`: **one** stream, not one per lens. The camera puts both lenses into it, the second as an inset at the top left. 848×480 H.265, about 2 Mbit/s, with the date and time burnt in.
- The server is LIVE555 (2013.07.03). Every DESCRIBE names a new stream and returns it as Content-Base (`rtsp://192.168.1.254/00000086/`, then `…/00000087/`, counting in hex). PLAY must go to that Content-Base; PLAY on any other address gets `404 Stream Not Found`. Viidure (ffmpeg) does this. Media3 sends PLAY to the address it was given, so the app does one DESCRIBE itself and gives Media3 the next name (`Dc1.playable`).
- Viidure takes RTP over UDP. Over TCP (interleaved) PLAY failed as well.
- `2015&par=1` (live view on) answers -13 while the camera records; the stream plays anyway.
- The Pixel 9 Pro's hardware H.265 decoder (`c2.exynos.hevc.decoder`) fails on the stream (CodecException 0x80000000); the software decoder plays it.
- Taking a photo (2017) stops the stream without an error; it has to be started again (a new DESCRIBE).
- The 30-second lease drop costs about 9 s of picture each time (rejoin, then a new stream).

## Lenses and settings (checked on the camera, 19 December)

- `3002` lists the commands the camera supports; `3031&str=all` lists the settings with their choices; `3014` gives the current value of each as `<Cmd>n</Cmd><Status>value</Status>` pairs.
- **`3028` (DUAL_CAM) chooses what the camera shows and streams:** 0 front lens only, 1 rear only, 2 front big with the rear as an inset, 3 rear big with the front as an inset. The camera's list (`3031`) names only 0 to 2, but its own button also cycles through 3, and `3014` reports it. The camera's "front" is the lens the camera itself calls front; check which way it faces on the helmet.
- **`3028` steps to the next view, whatever value is sent** (0 → 1 → 2 → 3 → 0, like the camera's button; seen 21 December: from 2, `3028&par=0` gave 3; from 3, `&par=1` gave 0). Several `3028`s inside one recording stop all count, so the app sends as many as it needs in one stop (`2001&par=0`, n × `3028`, `2001&par=1`), then reads `3014` and steps again if needed. Right after a recording starts, `2001&par=0` is refused with -13 for a second or two.
- **Movie mode (`3001&par=1`) on connecting can put `3028` back to an inset view** (seen 21 December: set 0, then movie mode, then the camera reported 3). The app therefore sets the lens after movie mode, and only shows single lenses (0 and 1): the insets, cropped to portrait, showed too little.
- A change of `3028` takes effect when the camera starts a new recording, which can take a minute. Stopping and starting the recording around it (`2001&par=0`, `3028&par=n`, `2001&par=1`) applies it at once, with a gap of a second or two in the recording. Whether `3028` also changes what is recorded (both lenses are recorded as `1080FHD+1080FHD`, setting `2002` = 22) is not checked yet.
- **Photo mode gives sharper photos** (tested 21 December): `2001&par=0` (stop recording), `3001&par=0` (photo mode), `1001` (answers with the file once it is on the card; both lenses, A and B), `3001&par=1`, `2001&par=1`. 2048×1536 at about 900 KB, against 1920×1080 at 150–250 KB from `2017` while recording; visibly more detail, a narrower (4:3) view, no date stamp. Recording stops for a few seconds. Photos from the camera's own button are 1920×1080, like `2017`.
- **Single-lens view still records both lenses** (checked 21 December with `3015`: each clip has an `…A.MP4` and a `…B.MP4` while `3028` = 1).
- **The camera allows one Wi-Fi client at a time:** while the app holds it, `adb shell` can't join it.
- Other settings seen: `1002` photo size (0 = 12M, the current value; helmet photos still come out at 1920×1080), `2002` movie size, `2003` loop length, `2005` exposure, `2007` sound, `2028` motorbike or car mode, `2032` H.264 or H.265 (now H.265).
- Novatek cameras commonly also have a "station mode" (`3032` set the network and password, `3033` turn it on, `3018` restart Wi-Fi), in which the camera joins another Wi-Fi, such as the phone's hotspot, instead of making its own. Not tried; it might avoid the 30-second lease drops.

## New photos, the stream and station mode (checked 19 December)

- **The camera announces nothing when a photo is taken.** It keeps a connection on port 3333 open, but sends only status (`8003`, `8004`, a falling number) and nothing for a photo, whether taken by `2017` or by the remote. The `MotorDV` folder page doesn't change either, and `1003` (free photo count) falls with video recording too. What works: the photo folder page `/MotorDV/Photo/` (about 1 s, against 2.5 s for `3015`, which lists every video as well). The live stream also stalls whenever a photo is taken. The app reads the folder every 5 s and at once when the stream stalls. Each photo is a pair, `…A.JPG` and `…B.JPG`, one per lens, named by the camera's clock.
- `2017` answers in 0.15 s; the photo is on the card a second or two later.
- **The live stream freezes about every 40 s** without any error, while the Wi-Fi link stays up (the 30-second DHCP leases renew without trouble). The app notices after 2.5 s, keeps the last picture on screen, and starts a new stream (about 2–3 s in all). The cause is not known.
- **`2027` POWEROFF_WITHOUT_ACC** (now 1, on): the camera switches itself off when it doesn't move for a few minutes. `2028` is motorbike mode (0).
- **Station mode:** `3032&str=SSID:PASSWORD` is accepted, and `3029` still reports the camera's own network (`DC-1_`, `12345678`). After `3033&par=1` and `3018` the camera's own Wi-Fi goes away; **a restart of the camera brings it back** (station mode is not kept). Not yet seen joining a network: Android 17 lets an app open its own hotspot (`startLocalOnlyHotspotWithConfiguration`) and choose its band, but **not its name or password** (always `AndroidShare_` and a number, a new password each time), and the Pixel can't run that hotspot while connected both to a Wi-Fi network and to the camera.
