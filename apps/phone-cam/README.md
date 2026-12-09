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
**Android phone camera spike** workflow from the Actions tab. It builds the
debug APK and uploads it as the `phone-cam-debug-apk` artifact. The workflow is
gated to `main`; pushes or manual runs on a `wip` branch are skipped.

> This project was written inside the repo's Termux environment, which has no
> Java or Android SDK. It has **not** been compiled here. The Actions workflow
> is the first real compile; if Gradle reports an error, send the log over and
> we'll fix it before the next build.

## Run

1. Put the phone and PC on the same network.
2. Open **AR Golf Phone Cam**.
3. Tap **Start camera** and grant the camera permission.
4. Note the URL, for example `http://192.168.1.42:8765`. The app also shows the
   JPEG fallback URL (`ws://192.168.1.42:8766/camera`) and has copy buttons.
5. In the game on the PC, click **Camera**, enter the HTTP URL, and press
   **Connect WebRTC**. If it stays on _connecting_, reopen **Camera** and press
   **JPEG fallback**. The game derives the WebSocket URL from the HTTP URL.

For transport diagnostics without the game, run `pnpm webrtc:page`, open
`http://127.0.0.1:9444/pc`, enter the phone URL, and press **Connect** (WebRTC
only).

The app status changes to **PC connected** when either the game or the test page
connects. The automated headless harness is separate:

```bash
pnpm webrtc:spike
```

## What to check

- **Connect WebRTC** displays the camera on a PC where ICE succeeds.
- **JPEG fallback** displays the camera on a PC where WebRTC stalls.
- The app stays connected for several minutes.
- **Flip camera** switches the feed.
- The app survives normal foreground use.
- The PC page logs the candidate types and whether ICE used mDNS `.local`
  candidates. That last detail is the main Android WebRTC risk.

The barcode-latency fields on the PC page will be empty for a real camera; only
the synthetic phone page draws the timestamp barcode. Connection state,
resolution, FPS, candidate types, and skin-detector hits are still measured.

## Known limits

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

The app now also serves JPEG frames over WebSocket on port 8766. The game
exposes **Connect WebRTC** and **JPEG fallback** buttons; the JPEG path is
intended for PCs/networks where the WebRTC ICE handshake stalls. Both transports
use the same camera track, so the phone only opens the camera once.

Remaining hardening:

1. Add the foreground service and screen-off behavior.
2. Add a pairing token and configurable HTTP/WebSocket ports.
3. Add automatic reconnection and a discoverable URL/QR code.
4. Add HTTPS/`wss` support if the phone camera should work from the hosted
   HTTPS game; browsers block `http://` signalling from an HTTPS page.
