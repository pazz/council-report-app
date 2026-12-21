# bayehngs H68A helmet camera (Wi-Fi `CAMH68-…`): what is known

Work in progress (21 December 2026). This camera is **not** supported in the app yet, but the live view and taking a photo both work by hand (see "Working by hand").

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

- **Still to find:** which of the FDWN messages are really needed; the file list (`na4225_GetFileList` builds FDWN messages, and `na4225_SetMode` switches to playback); the download (`na4225StartDonwLoad`, over TCP).
