# bayehngs H68A helmet camera (Wi-Fi `CAMH68-…`): what is known

Since 21 December 2026 the app supports this camera: live view, helmet photo, and fetching photos from the card (see "In the app" at the end). How it was found is in "Working by hand" and "Files on the card".

## Camera and app

- **Camera:** bayehngs Wi-Fi helmet camera, Amazon B0F1TG8S1L. Sold under several brands as model H68A.
- **Wi-Fi:** `CAMH68-e388`, WPA2, password `12345678`. The camera is **192.168.34.1**; the phone gets 192.168.34.2. It answers ping.
- **Wi-Fi chip:** Shenzhen iComm (MAC 10:65:19:…).
- **Phone app:** "Sports Camera" 1.29 by JoyHonest (`com.joyhonest.sports_camera`). All the camera code is in the native library `libJoyWifiCamera.so`, JoyHonest's "wifination" library. It serves many chip families; this camera's commands use names with `GKA`, which points to Goke.
- **Library functions to avoid:** it also has `na4225_FormatSD` and `na4225_ResetDevice`. Never send unknown commands to this camera.

## Ports

- **TCP 8080:** the live view. A raw H.264 Annex B elementary stream (SPS `67 64 40 1f …`, PPS, IDR) arrives with no framing. The phone sends nothing on this connection.
- **UDP 20000:** commands starting with `JHCMD`.
- **UDP 20001:** commands starting with `FDWN`.
- **App sockets:** while its live view runs, the app has UDP ports 20000, 20001, 10901 and 25000 open on the phone. So the camera most likely answers to fixed ports.

## What the app sends when its live view opens

Recorded with PCAPdroid. Its VPN rewrites source ports, so the camera's answers never reach the app; that is why the picture stalls while PCAPdroid runs.

| message                                                                  | to    | meaning (guess)                      |
| ------------------------------------------------------------------------ | ----- | ------------------------------------ |
| `FDWN 20 00 2c 00 08 00 01 00 00 00 00 00 00 00`                         | 20001 | open (the same ending `00`: close)   |
| `FDWN 01 00 01 00 01 00 00`                                              | 20001 | ?                                    |
| `FDWN 20 00 01 00 10 00 YY MM DD hh mm ss 00 00 52 91 YY MM DD hh mm ss` | 20001 | set the camera's clock               |
| `JHCMD 10 00`, `JHCMD 20 00`, `JHCMD d0 01`, `JHCMD 20 00 00 00 00 00`   | 20000 | ?                                    |
| (TCP connect to 8080)                                                    |       | the stream starts about 0.15 s later |
| `FDWN 20 00 50 00 00 00` (3 times)                                       | 20001 | ?                                    |
| `FDWN 00 00 01 00 00 00` every 0.25 s                                    | 20001 | heartbeat                            |

## Working by hand

Found by reading `libJoyWifiCamera.so` (arm64) with `aarch64-linux-gnu-objdump` (Debian package `binutils-aarch64-linux-gnu`).

- **The camera is a GeneralPlus chip** (the library's "GP" and "4225" code, GPCV4225). Its type is 11 in the library: `naInit_Re` calls `F_GP_InitA`, and then `Connect_GPH264` opens TCP 8080.
- **Messages:** sent by `send_cmd_udp`, each from a new socket with a random source port, to the camera's port. The app also listens on its own UDP ports 20000, 20001 and 25000 for the camera's messages, which go only to the app's screens; the camera needs no answer.
- **JHCMD messages are 7 bytes:** `"JHCMD"` plus two bytes.
  - `10 00`, then `20 00`: start, sent by `F_GP_InitA` with 25 ms between them.
  - `d0 01`: keep the video coming (`F_SentRTPHeartBeep`); `F_GP_InitA` sends it twice.
  - `d0 02`: stop the video (`F_SentRTPStop`).
  - **`00 01`: take a photo on the camera's card.** Tested on 21 December: a new full-size photo appeared on the card, and I deleted it with the app. The app's own photo button does **not** send this to this camera type; it only saves the stream's current frame (1088×624) on the phone.
- **Live view, as tested** (`nc` from `adb shell`, mobile data off):
  1. `FDWN 20 00 2c 00 08 00 01 00 00 00 00 00 00 00` and `FDWN 01 00 01 00 01 00 00` to 20001;
  2. `JHCMD 10 00`, `JHCMD 20 00`, `JHCMD d0 01` to 20000;
  3. connect TCP 8080 and **keep the connection fully open**. A client that half-closes it (`nc` with its input at end-of-file) gets nothing; that was why the first replays failed;
  4. keep sending `FDWN 00 00 01 00 00 00` to 20001 and `JHCMD d0 01` to 20000.

  It gave 1.2 MB in 6 s: H.264 High profile, 1088×624, about 18 frames a second, with the camera's date stamp burnt in. The stream can start between key frames, so the decoder has to wait for the next SPS and PPS.

- **Which FDWN messages the live view really needs** is still to find out; `FDWN 00 00 01 00 00 00` turned out to be "read status" (below), not a heartbeat.

## Files on the card

Read from `GP4225_PressData` (Java, `com.joyhonest.wifination.GP4225_Device`) and the library's `na4225_*` functions, then tested on 21 December with `nc` from `adb shell` (mobile data off).

- **Answers:** the camera sends them to the phone's **UDP port 20001** (a fixed port; listen there). Each starts with `FDWN`, then the command (2 bytes), a sub-code (2 bytes) and the length (2 bytes, little-endian), then the data from byte 10.
- **Mode:** `FDWN 01 00 01 00 01 00 <m>`, where m = 1 is playback (needed for the list and downloads) and m = 0 is camera mode again. Switch back when done.
- **Status:** `FDWN 00 00 01 00 00 00`. The answer (command 0) has, from byte 10: the mode (1 byte), flags (1 byte), then as 4-byte little-endian numbers the videos (bytes 12–15), locked files (16–19) and photos (20–23), then the card's size and free space. Tested: 5 photos, 216 videos.
- **Device info:** an answer `FDWN 20 00 2a 00 10 00 …` comes with the text `WF3308D`, the firmware.
- **File list:** `FDWN 02 00 <type> 00 04 00 <first, 2 bytes LE> <last, 2 bytes LE>`, where type 3 is photos and type 1 is videos; numbering starts at 1 (the oldest). The second number is the **last** entry, not a count: asking 2..10 gave 9 entries, and any request whose last is below its first gets an empty answer (`02 00 ff ff 00 00`). The app asks for 10 at a time.
  - **Answer (command 2):** bytes 10–11 hold the first number and 12–13 the last, then one 68-byte entry per file from byte 14.
  - **Each entry:** folder (24 bytes, for example `C:\PHOTO\`), date and time (year as 2 bytes LE, month, day, hour, minute, second), a byte, the size (4 bytes LE at offset 32 in the entry), then the file name (32 bytes, for example `PICT0004.jpg`).
- **Download:**
  1. connect TCP to the camera's **port 30000** and keep the connection open;
  2. send `FDWN 0a 00 01 00 40 00`, then the folder and the file name (32 bytes each, zero-padded), to UDP 20001;
  3. the file arrives over the TCP connection, with no framing, exactly as large as the list says.

  Tested: `PICT0004.jpg`, 923,591 bytes, a 4032×3024 JPEG.

- **Not used:** `na4225_DeleteFile`, `na4225_DeleteAll`, `na4225_FormatSD` and `na4225_ResetDevice`. The app must never send them.

## In the app

- **Code:** `H68.java` (the commands above, one client per process: the phone's ports 20000 and 20001 are fixed) and `H68Live.java` (TCP 8080, Annex B split into access units, MediaCodec onto the live view's surface). `CameraLink` joins the camera's Wi-Fi (prefix `CAMH68`) as a local-only network, as for the DC-1.
- **Live view:** the start messages (`FDWN 20 00 2c …`, camera mode, the clock, `JHCMD 10 00` and `20 00`, `JHCMD d0 01`), then TCP 8080. Every second the app reads the status, and every 2 s it sends `JHCMD d0 01`. The stream does not always start on the first connection: when no picture comes for 3 s the app sends the start messages again and reconnects.
- **Photos:** the Helmet button sends `JHCMD 00 01`. The camera announces nothing, so the app watches the photo count in the status; when it grows (the Helmet button, or the camera's own button), it switches to playback mode once, reads the newest page of the list (10 at a time, from the end), downloads the new photos and switches back to camera mode. Playback mode is needed: in camera mode the list comes back empty (10 bytes) and a download sends nothing (tested by hand).
- **After a mode switch** a stream connection opened at once gets nothing, so the app waits 1.5 s, and a connection that brings no data within 1.5 s is opened again. By hand the stream was back 2.4 s after camera mode. In the app the picture pauses about 5.5 s per photo (21 December: tap, camera saving about 2.5 s, fetch 1.9 s, picture 3.5 s later). The stream has a key frame every second (25 frames, about 24 a second).
- **Switching the camera off while recording keeps the clip** (tested 21 December: switched off at 13:23:02, MOVI1646.mp4 has that time and 158 MB). The times in the list are when a clip ended. The video count in the status includes the clip being recorded.
- **The camera's own buttons** (tested 21 December): the camera/photo button switches between video mode (the main button starts and stops recording; status flags 0x18 → 0x1a while recording) and photo mode, where the camera/photo button takes a photo. The live view fetches such photos by itself, like Helmet-button photos (tested: fetched in 2.1 s).
- **Starting up** (tested 21 December): the camera powers up without recording, even if it was in video mode; one press of the camera/photo button starts recording (green LED blinking; steady green is photo mode). Its Wi-Fi needs a long press on its own button after power-on (orange LED). The library offers only these settings for this camera: date stamp (OSD), clip length (record time), picture flip (reversal) and clock; nothing for recording at power-on or Wi-Fi at start, and no start-recording command.
- **Names:** the camera numbers photos `PICT0000.jpg` onwards and reuses the numbers, so the app keeps a photo as `h68:<camera time>_<name>` (for example `h68:20261221123502_PICT0006.jpg`).
