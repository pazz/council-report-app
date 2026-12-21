# bayehngs H68A helmet camera (Wi-Fi `CAMH68-…`): what is known

Work in progress (21 December 2026). This camera is **not** supported yet.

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

## Replaying it by hand fails

`nc` from `adb shell`, with mobile data off, replaying the same sequence, sent from the fixed ports 20000 and 20001, with the time message included:

- the TCP connection opens, but no data arrives;
- no UDP answer arrives on 20000, 20001, 10901 or 25000.

Something is still missing. The camera may need an answer from the phone, or a step that PCAPdroid could not see. **Next step:** read the library's send code (`MySocket_GKA`, `F_StartReadUdp20001`, `doReceiveUdp20001_cmd`) with a disassembler, or record without the port rewriting (that needs root or a capture outside the phone).

**Not recorded yet:** taking a photo, recording, and the file list and downloads.
