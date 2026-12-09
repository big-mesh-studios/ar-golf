# Fairway Mirage

A turn-based 3D golf game with a finite procedurally generated course, precomputed
chunk LODs, RMSL rendering, a Solid 2 HUD, and live webcam pose tracking with
Google MediaPipe Pose Landmarker.

The full design and milestone plan is in [`PLAN.md`](./PLAN.md).

## Requirements

- Node.js 24 or newer
- pnpm 11

## Run

```bash
pnpm install
pnpm dev
```

The game starts with a simulated swing tracker. Real pose tracking uses the
MediaPipe Pose Landmarker Lite model, which is not committed to the repository:

```bash
pnpm pose:assets
```

Then open the game, press **Camera**, and choose **Connect WebRTC**, **JPEG
fallback**, or **Use this PC's webcam**.

Pose tracking runs live at roughly 10–12 Hz. MediaPipe infers 33 body landmarks
in a dedicated worker using the GPU delegate (with a CPU fallback), and the
tracker maps the hands onto the same swing gate the simulated tracker uses, so a
real swing launches the ball in near real time. The 3D golfer also mirrors your
pose while you address the ball, so you can wave, practise a backswing, or move
your arms freely; only a swing with a real backswing, gate speed and hand height
launches a shot. The **Swing** button always works as a fallback.

## Phone camera

For PCs without a webcam, `apps/phone-cam` is a WebRTC camera app for Android.
It is a separate Gradle project, not a pnpm package.

Build it in Android Studio, with `./gradlew assembleDebug`, or through the
GitHub Actions APK workflow. The latest public debug APK is published at:

```text
https://github.com/clinuxrulz/ar-golf/releases/tag/phone-cam-latest
```

See [`apps/phone-cam/README.md`](./apps/phone-cam/README.md) for setup and
troubleshooting.

The phone app runs **one media mode at a time**. The game exposes both matching
buttons:

- **WebRTC** on `http://<phone-ip>:8765` — native `MediaStream`, lowest latency.
- **JPEG over WebSocket** on `ws://<phone-ip>:8766/camera` — plain TCP fallback
  for networks or PCs where the WebRTC ICE handshake stalls. The game derives
  this from the 8765 URL; you only enter the HTTP URL.

To play:

1. Open **AR Golf Phone Cam** on the phone and choose **Start WebRTC** or
   **Start JPEG fallback**. Grant camera permission if asked.
2. Note the `http://<phone-ip>:8765` game address. In JPEG mode the app also
   shows `ws://<phone-ip>:8766/camera`.
3. In the game, click **Camera**, enter that HTTP URL, and press the matching
   transport button: **Connect WebRTC** or **JPEG fallback**.
4. If WebRTC stays on _connecting_, press **Stop** on the phone, choose **Start
   JPEG fallback**, then use the game's **JPEG fallback** button.
5. Keep both devices on the same Wi-Fi or hotspot.

WebRTC feeds the tracker directly. The JPEG fallback decodes frames into a hidden
canvas and exposes a canvas capture stream, so the pose tracker behaves
identically on either transport. For WebRTC transport diagnostics only,
`pnpm webrtc:page` hosts the standalone test page at
`http://127.0.0.1:9444/pc`.

> The phone uses HTTP signalling. Browsers block an `http://` phone URL and a
> `ws://` fallback from an HTTPS game page (mixed content), so use the local
> `http://` dev server for the phone camera. The HTTPS GitHub Pages build can
> still use a local PC webcam.

## Deploy

Pushes to `main` deploy the web game to GitHub Pages through
`.github/workflows/pages.yml`. The workflow builds `apps/golf/dist` and pushes it
to the `gh-pages` branch using the same `peaceiris/actions-gh-pages` pattern as
`../3sat-sim`.

Enable it once in **Settings → Pages → Build and deployment → Deploy from a
branch → `gh-pages`**. The first successful workflow run creates the branch; if
Pages is still set to “GitHub Actions”, switch it to the `gh-pages` branch.

The workflow runs the type checks and tests, tries to download the MediaPipe pose
model, builds the game, and publishes it. If the model download fails, the game
still deploys and runs in simulated mode.

## Checks

```bash
pnpm check-types
pnpm test
pnpm build
```
