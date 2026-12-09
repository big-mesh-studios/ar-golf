# Fairway Mirage

A turn-based 3D golf game with a finite procedurally generated course, precomputed
chunk LODs, RMSL rendering, a Solid 2 HUD, and webcam swing input from the Cactus
Compute Mirage vision model.

The full design and milestone plan is in [`PLAN.md`](./PLAN.md).

## Requirements

- Node.js 24 or newer
- pnpm 11

## Run

```bash
pnpm install
pnpm dev
```

The game starts with a simulated swing tracker. Real swing tracking uses the
Cactus Mirage model:

```bash
pnpm mirage:assets
```

Then open the game, press **Camera**, and choose **Connect WebRTC**, **JPEG
fallback**, or **Use this PC's webcam**.

Swing analysis is deliberately not real time. A cheap skin-blob trigger freezes
the last ~0.8 s of frames when you swing, and four Mirage workers decode the
batch, so the shot usually appears a few seconds after your swing. The HUD shows
the analysis progress; the **Swing** button always works as a fallback.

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
canvas and exposes a canvas capture stream, so the tracker, blob trigger and
Mirage pool behave identically. For WebRTC transport diagnostics only,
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

The workflow runs the type checks and tests, tries to fetch the large Mirage
assets, builds the game, and publishes it. If the Mirage download fails, the game
still deploys and runs in simulated mode.

## Checks

```bash
pnpm check-types
pnpm test
pnpm build
```
