# AR Golf Phone Cam — WebRTC spike

A minimal Android app that turns a phone into a WebRTC camera for the PC game.
This is deliberately a spike: it validates the Android WebRTC stack, camera
capture, and LAN connectivity before the full app and game integration.

## What it does

- Camera2 capturer through the WebRTC Android SDK.
- 640×480 at 30 fps.
- A tiny HTTP signalling server on port **8765**.
- Non-trickle SDP offer/answer; no STUN or TURN on the LAN.
- Compose UI with a live preview, front/back camera toggle, status, and the URL
  the PC should connect to.
- Foreground-only: keep the app open and the screen on while testing.

## Build

Requirements:

- Android Studio (or JDK 17 + Android SDK 35)
- A physical Android 8+ phone
- Phone and PC on the same Wi-Fi or phone hotspot

Open `apps/phone-cam` in Android Studio and let Gradle sync. Or from a shell:

```bash
cd apps/phone-cam
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

The WebRTC AAR bundles native libraries, so the APK is large (tens of MB).

### Build the APK in GitHub Actions

If you do not have Android Studio locally, push the repo and run the
**Android phone camera spike** workflow from the Actions tab. The workflow is
gated to `main`; pushes or manual runs on a `wip` branch are skipped.

Each successful build:

- uploads the APK as the `phone-cam-debug-apk` artifact, and
- publishes/updates the public **`phone-cam-latest`** GitHub release.

Download the latest APK here:

```text
https://github.com/clinuxrulz/ar-golf/releases/tag/phone-cam-latest
https://github.com/clinuxrulz/ar-golf/releases/download/phone-cam-latest/ar-golf-phone-cam-debug.apk
```

The release is public because the repository is public; no GitHub login is
needed to download the APK.

## Run

1. Put the phone and PC on the same network.
2. Open **AR Golf Phone Cam**.
3. Choose **Start WebRTC** or **Start JPEG fallback** and grant camera
   permission.
4. Note the game address, for example `http://192.168.1.42:8765`. In JPEG mode
   the app also shows the JPEG stream URL (`ws://192.168.1.42:8766/camera`).
5. In the game on the PC, click **Camera**, enter the HTTP URL, and press the
   matching button: **Connect WebRTC** or **JPEG fallback**. The game derives the
   WebSocket URL from the HTTP URL.
6. To switch transports, press **Stop** first, then start the other mode.

For WebRTC transport diagnostics without the game, run `pnpm webrtc:page`, open
`http://127.0.0.1:9444/pc`, enter the phone URL, and press **Connect**.

The app status changes to **PC connected** when the matching game/test page
connects. The automated headless harness is separate:

```bash
pnpm webrtc:spike
```

## What to check

- **Start WebRTC + Connect WebRTC** displays the camera on a PC where ICE
  succeeds.
- **Start JPEG fallback + JPEG fallback** displays the camera on a PC where
  WebRTC stalls.
- The app stays connected for several minutes.
- **Flip camera** switches the feed.
- The app survives normal foreground use.
- The PC page logs the candidate types and whether ICE used mDNS `.local`
  candidates. That last detail is the main Android WebRTC risk.

The barcode-latency fields on the PC page will be empty for a real camera; only
the synthetic phone page draws the timestamp barcode. Connection state,
resolution, FPS, candidate types, and skin-detector hits are still measured.

## Known limits

- The app runs one media transport at a time. Stop it before switching between
  WebRTC and JPEG fallback.
- No foreground service yet: backgrounding the app or turning the screen off may
  stop the camera.
- No pairing token: anyone on the LAN who knows the URL can connect.
- WebRTC supports one PC peer at a time; a new offer replaces the previous peer.
  The JPEG fallback can serve multiple WebSocket clients.
- No automatic reconnection; stop/start the app or reload the PC page.
- Landscape-locked, fixed 640×480, ports **8765** (HTTP/WebRTC) and **8766**
  (JPEG fallback).
- The app uses the front camera by default.

## Troubleshooting

- Make sure the phone and PC are on the same subnet and the router is not using
  client/AP isolation.
- Refresh the IP in the app if the phone changed Wi-Fi networks.
- If WebRTC stays on _connecting_, use the game's **JPEG fallback** button. If
  that also fails, check that port 8766 is reachable.
- If the PC page cannot reach the phone, check that ports 8765/8766 are not
  blocked by the phone's network and that the URL is exactly what the app shows.
- Useful logs:

  ```bash
  adb logcat -s PhoneCam PhoneCamSignal PhoneCamJpeg
  ```

- The PC page shows the SDP candidate lines. If it only sees `.local` candidates
  and cannot connect, the JPEG fallback is the workaround.

## Next after the spike

The WebRTC source is integrated into the game as
`apps/golf/src/camera/phone-camera.ts` and the HUD **Camera** dialog. The phone
stream feeds the same tracker, blob trigger and Mirage pool as a local webcam.

The app also has a **JPEG over WebSocket** mode on port 8766. The game exposes
**Connect WebRTC** and **JPEG fallback** buttons; the JPEG path is intended for
PCs/networks where the WebRTC ICE handshake stalls.

The phone app now runs **one media mode at a time**:

- **Start WebRTC** — camera track + WebRTC signalling only.
- **Start JPEG fallback** — camera track + JPEG sink + WebSocket server only.

This keeps the JPEG encoder out of the normal WebRTC path and avoids a native
`VideoFrame` ownership bug: the JPEG sink only retains frames it asynchronously
encodes; it never releases the caller-owned incoming frame.

Remaining hardening:

1. Add the foreground service and screen-off behavior.
2. Add a pairing token and configurable HTTP/WebSocket ports.
3. Add automatic reconnection and a discoverable URL/QR code.
4. Add HTTPS/`wss` support if the phone camera should work from the hosted
   HTTPS game; browsers block `http://` signalling from an HTTPS page.
