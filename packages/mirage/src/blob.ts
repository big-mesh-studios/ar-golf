/**
 * A cheap skin-colour blob detector and the downswing trigger.
 *
 * Mirage takes a couple of seconds per frame on a phone, so it cannot be the
 * thing that notices a swing. This module is the fast path: a 0…1000 blob
 * centroid computed from the same webcam frames at 10 Hz, plus the small state
 * machine that says “the hand just swept through the impact gate”. The tracker
 * uses that signal only to freeze a batch of frames for Mirage; the model still
 * supplies the swing geometry.
 *
 * The skin test and the gate thresholds mirror the prototype that shipped
 * alongside this repo (`../golf-prototype.html`), so the feel of the two
 * trackers agrees.
 */

import type { HandSample, ImageBox } from "./types";

export interface SkinBlob {
  /** Mirrored centroid in the 0…1000 game space. */
  readonly x: number;
  readonly y: number;
  /** Box size in 0…1000 game space. */
  readonly w: number;
  readonly h: number;
  /** The blob box in the same 0…1000 game space. */
  readonly box: ImageBox;
  /** Fraction of sampled pixels that passed the skin test. */
  readonly coverage: number;
}

export interface SwingTriggerOptions {
  /** A sample left of this x arms the trigger. Defaults to the game gate. */
  readonly armX?: number;
  /** A rightward crossing of this x fires. Defaults to the game gate. */
  readonly gateX?: number;
  /** Ignore further crossings for this long after a trigger. */
  readonly cooldownMs?: number;
}

const MIN_SKIN_PIXELS = 40;
const DEFAULT_ARM_X = 430;
const DEFAULT_GATE_X = 500;
const DEFAULT_COOLDOWN_MS = 2500;

const clamp = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, value));

/**
 * Finds the centroid and extent of skin-toned pixels in one RGBA frame.
 *
 * `step` samples every Nth pixel on both axes, which is only useful for very
 * large frames; the 256×192 capture the tracker uses scans every pixel. The
 * returned coordinates are mirrored by default, matching `extractHand` and the
 * PiP, so a hand on the player's right is on the right in game space.
 */
export const detectSkinBlob = (
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  step = 1,
  mirror = true,
): SkinBlob | undefined => {
  if (width <= 0 || height <= 0) return undefined;

  const stride = Math.max(1, Math.floor(step));
  const scaleX = 1000 / width;
  const scaleY = 1000 / height;
  let sumX = 0;
  let sumY = 0;
  let count = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  let samples = 0;

  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      samples += 1;
      const index = (y * width + x) * 4;
      const r = rgba[index] ?? 0;
      const g = rgba[index + 1] ?? 0;
      const b = rgba[index + 2] ?? 0;
      if (
        r > 95 &&
        g > 40 &&
        b > 20 &&
        Math.max(r, g, b) - Math.min(r, g, b) > 15 &&
        Math.abs(r - g) > 15 &&
        r > g &&
        r > b
      ) {
        sumX += x;
        sumY += y;
        count += 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  // Sampling with a stride inspects fewer pixels, so scale the floor down too.
  const minimum = Math.max(12, Math.round(MIN_SKIN_PIXELS / (stride * stride)));
  if (count < minimum || samples === 0) return undefined;

  const centreX = (sumX / count) * scaleX;
  const centreY = (sumY / count) * scaleY;
  const blobWidth = (maxX - minX + stride) * scaleX;
  const blobHeight = (maxY - minY + stride) * scaleY;
  const coverage = count / samples;

  if (!mirror) {
    return {
      x: clamp(centreX, 0, 1000),
      y: clamp(centreY, 0, 1000),
      w: blobWidth,
      h: blobHeight,
      box: [
        clamp(minX * scaleX, 0, 1000),
        clamp(minY * scaleY, 0, 1000),
        clamp((maxX + stride) * scaleX, 0, 1000),
        clamp((maxY + stride) * scaleY, 0, 1000),
      ],
      coverage,
    };
  }

  return {
    x: clamp(1000 - centreX, 0, 1000),
    y: clamp(centreY, 0, 1000),
    w: blobWidth,
    h: blobHeight,
    box: [
      clamp(1000 - (maxX + stride) * scaleX, 0, 1000),
      clamp(minY * scaleY, 0, 1000),
      clamp(1000 - minX * scaleX, 0, 1000),
      clamp((maxY + stride) * scaleY, 0, 1000),
    ],
    coverage,
  };
};

/** Turns a blob into the hand sample the recorder understands. */
export const blobSample = (blob: SkinBlob, t: number): HandSample => ({
  x: blob.x,
  y: blob.y,
  w: blob.w,
  h: blob.h,
  score: 0.62,
  t,
  rawNames: ["skin blob"],
  direct: true,
});

/**
 * Watches the blob centroid and fires once when it sweeps right through the
 * impact gate after a backswing. It deliberately has no speed threshold: the
 * arm/cross pair is already a large movement, and any false positive only costs
 * one analysed batch on a turn-based shot.
 */
export class SwingTrigger {
  private readonly armX: number;
  private readonly gateX: number;
  private readonly cooldownMs: number;
  private armed = false;
  private previous: { readonly x: number; readonly y: number } | undefined;
  private lastFiredAt = Number.NEGATIVE_INFINITY;

  constructor(options: SwingTriggerOptions = {}) {
    this.armX = options.armX ?? DEFAULT_ARM_X;
    this.gateX = options.gateX ?? DEFAULT_GATE_X;
    this.cooldownMs = options.cooldownMs ?? DEFAULT_COOLDOWN_MS;
  }

  get isArmed(): boolean {
    return this.armed;
  }

  reset(): void {
    this.armed = false;
    this.previous = undefined;
  }

  /**
   * Feeds one blob position (or `undefined` when no hand is visible) and
   * returns true exactly once per downswing.
   */
  push(
    point: { readonly x: number; readonly y: number } | undefined,
    now: number,
  ): boolean {
    if (point === undefined) {
      this.previous = undefined;
      return false;
    }

    const previous = this.previous;
    this.previous = { x: point.x, y: point.y };

    if (now - this.lastFiredAt < this.cooldownMs) return false;
    if (point.x < this.armX) this.armed = true;
    if (!this.armed || previous === undefined) return false;
    if (!(previous.x < this.gateX && point.x >= this.gateX)) return false;

    this.armed = false;
    this.lastFiredAt = now;
    return true;
  }
}
