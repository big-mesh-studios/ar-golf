# WebRTC spike

A standalone spike for the phone-as-webcam transport. It answers the questions
we needed before committing to WebRTC:

- Can the PC create an offer and get an SDP answer from a phone-style HTTP
  signalling endpoint?
- Does media flow with **no STUN/TURN**, using host candidates on the LAN?
- Do Chrome's mDNS `.local` candidates work, or do we need raw host IPs?
- What is the end-to-end latency, and can the existing skin-blob detector see
  the received video?

The phone is simulated by a headless Chromium page that draws a synthetic camera
(a moving skin-toned hand plus a timestamp barcode) into a canvas and answers
the offer with that canvas stream. The PC page is the other peer: it receives
the video, samples the barcode, and runs the skin test.

## Run

```bash
node tools/webrtc-spike/run.mjs
```

Or a single variant:

```bash
node tools/webrtc-spike/run.mjs default
node tools/webrtc-spike/run.mjs no-mdns
node tools/webrtc-spike/run.mjs loopback
```

`CHROME` can override the Chromium binary path.

The runner starts the signaling server, launches two independent headless
Chromium instances, connects them, measures for six seconds, then prints a JSON
result for each variant.

## Test the Android spike

Build and install `apps/phone-cam` (see its README), start its camera, and note
the `http://<phone-ip>:8765` URL it displays. The game connects directly through
**Camera → Connect phone**. For transport diagnostics, run:

```bash
pnpm webrtc:page
```

Open `http://127.0.0.1:9444/pc`, enter the phone URL, and press **Connect**. The
page shows the phone camera, connection state, received resolution/FPS and how
many frames the skin detector matched. The barcode latency fields will be empty
for a real camera (only the synthetic phone page draws the barcode); the
connection and media stats are the useful part.

The APK can be built in Android Studio or with the GitHub Actions APK workflow.
See [`../../apps/phone-cam/README.md`](../../apps/phone-cam/README.md).

## On-device result

The Android APK was installed on a phone and connected successfully to the PC
test page over the LAN (December 2026). This validated the Android camera
capturer, HTTP signalling/CORS, mDNS/ICE resolution, and media flow. The game
now uses the same `connectPhoneCamera` source behind its Camera dialog.

A second PC stalled in the WebRTC ICE handshake on the same phone. The app now
has a separate **Start JPEG fallback** mode that serves JPEG over WebSocket on
port 8766; it runs one media mode at a time, not both. The game exposes **Connect
WebRTC** and **JPEG fallback** buttons. The JPEG path was validated end to end
against a synthetic WebSocket JPEG server: automatic WebRTC→JPEG fallback,
640×480 frames, and a recorded swing through the normal pose-tracking pipeline.

## Variants

| Variant    | Extra Chromium flags                              | What it tests                                            |
| ---------- | ------------------------------------------------- | -------------------------------------------------------- |
| `default`  | none                                              | Chrome's default mDNS `.local` host candidates           |
| `no-mdns`  | `--disable-features=WebRtcHideLocalIpsWithMdns`   | Raw LAN host candidates                                  |
| `loopback` | `no-mdns` + `--allow-loopback-in-peer-connection` | Fallback for environments without a usable LAN candidate |

## Representative result

Two headless Chromium instances, same machine, 640×480 canvas camera, VP8.
Latency varies a little between runs, so treat these as representative values:

| Variant    | Setup  | Connected | Latency avg / p50 / p90 | FPS  | Blob hits | mDNS |
| ---------- | ------ | --------- | ----------------------- | ---- | --------- | ---- |
| `default`  | 261 ms | 103 ms    | 65 / 60 / 80 ms         | 29.5 | 49/49     | yes  |
| `no-mdns`  | 321 ms | 101 ms    | 80 / 80 / 100 ms        | 26.7 | 47/47     | no   |
| `loopback` | 330 ms | 101 ms    | 108 / 80 / 140 ms       | 25.2 | 45/45     | no   |

All variants connected with zero packet loss, received 640×480 VP8, and the
skin-blob detector found the hand in every sampled frame. The measured latency
includes the PC sampler's 30 Hz wait and the barcode's 20 ms quantisation, so
the true WebRTC pipeline is below these numbers.

The synthetic scene is very easy to encode, so its ~35 KB/s is not a real
camera bandwidth estimate. Real 640×480 camera video will be higher, but VP8/
H.264 hardware encoding and congestion control are exactly what WebRTC is for.

## What this proves

- The non-trickle ICE exchange over a small HTTP endpoint works and is fast.
- The PC can consume the remote track as a native `MediaStream`; no JPEG
  decoding or canvas-to-stream adapter is needed.
- Cross-origin signalling with CORS works (the PC page is served from
  `localhost` and signals to `127.0.0.1`).
- Chrome's mDNS `.local` candidates worked between the two browser instances.
- The received frames are good enough for the existing 10 Hz blob detector.

## What this does not prove

- Long real-camera sessions: bandwidth and thermal behaviour. The synthetic
  scene is very easy to encode; the on-device test proved connectivity, not
  sustained camera load.
- Wi-Fi routers with client isolation or blocked UDP.

On the tested LAN, Android resolved the PC's mDNS candidates. The raw-IP
variant remains a fallback for networks where mDNS is blocked; a TURN relay or a
candidate policy change would be the workaround, not a different signalling
design.
