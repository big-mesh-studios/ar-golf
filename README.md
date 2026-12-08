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

## Checks

```bash
pnpm check-types
pnpm test
pnpm build
```
