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

## Checks

```bash
pnpm check-types
pnpm test
pnpm build
```
