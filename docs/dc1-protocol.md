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

## Live view (RTSP), from the live view in the Android app

- `2019` lists a `MovieLiveViewLink` and a `PhotoLiveViewLink`, both `rtsp://192.168.1.254/xxx.mov`: **one** stream, not one per lens. The camera puts both lenses into it, the second as an inset at the top left. 848×480 H.265, about 2 Mbit/s, with the date and time burnt in.
- The server is LIVE555 (2013.07.03). Every DESCRIBE names a new stream and returns it as Content-Base (`rtsp://192.168.1.254/00000086/`, then `…/00000087/`, counting in hex). PLAY must go to that Content-Base; PLAY on any other address gets `404 Stream Not Found`. Viidure (ffmpeg) does this. Media3 sends PLAY to the address it was given, so the app does one DESCRIBE itself and gives Media3 the next name (`Dc1.playable`).
- Viidure takes RTP over UDP. Over TCP (interleaved) PLAY failed as well.
- `2015&par=1` (live view on) answers -13 while the camera records; the stream plays anyway.
- The Pixel 9 Pro's hardware H.265 decoder (`c2.exynos.hevc.decoder`) fails on the stream (CodecException 0x80000000); the software decoder plays it.
- Taking a photo (2017) stops the stream without an error; it has to be started again (a new DESCRIBE).
- The 30-second lease drop costs about 9 s of picture each time (rejoin, then a new stream).
