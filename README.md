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

The game starts with a simulated swing tracker. To use the real Mirage model:

```bash
pnpm mirage:assets
```

then open the game, press **Enable Mirage**, and allow camera access.

Swing analysis is deliberately not real time. A cheap skin-blob trigger freezes
the last ~0.8 s of frames when you swing, and four Mirage workers decode the
batch, so the shot usually appears a few seconds after your swing. The HUD shows
the analysis progress; the **Swing** button always works as a fallback.

## Phone camera (Android)

For PCs without a webcam, `apps/phone-cam` is a WebRTC spike that streams an
Android phone's camera to the PC over the local network. It is a separate Gradle
project, not a pnpm package.

Build it in Android Studio or with `./gradlew assembleDebug`; see
[`apps/phone-cam/README.md`](./apps/phone-cam/README.md) for setup and
troubleshooting. Then host the PC test page:

```bash
pnpm webrtc:page
```

Open `http://127.0.0.1:9444/pc` and enter the `http://<phone-ip>:8765` URL shown
by the app.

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
