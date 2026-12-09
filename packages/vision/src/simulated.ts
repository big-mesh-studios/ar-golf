/** A synthetic 10 Hz hand, for demos and for the no-camera fallback. */

import type { HandSample } from "./types";

const clamp = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, value));

/**
 * Generates one swing's worth of samples in the same shape the vision model
 * produces: a slow backswing, a quick pass through the gate, and a still hand
 * before and after. The engine's `SwingRecorder` consumes it exactly as it
 * consumes real detections.
 */
export const simulatedSwingSamples = (
  startMs: number,
  power = 0.82,
  curve = 0.05,
): HandSample[] => {
  const depth = 350 * clamp(power, 0.15, 1);
  const minX = 430 - depth;
  const samples: HandSample[] = [];

  const push = (x: number, y: number, t: number): void => {
    samples.push({
      x,
      y,
      w: 120,
      h: 120,
      score: 0.94,
      t: startMs + t,
      rawNames: ["hand"],
      direct: true,
    });
  };

  push(470, 560, -120);
  for (let i = 0; i <= 7; i++) {
    const k = i / 7;
    push(470 + (minX - 470) * k * k, 560 - k * 38, 800 * k);
  }
  push(minX + (500 - minX) * 0.6, 528 + curve * 20, 850);
  push(500, 525 + curve * 42, 900);
  push(680, 470 - curve * 10, 1120);
  push(760, 440 - curve * 10, 1300);

  return samples;
};

/** A gentle idle sway, so the tracker PiP and hand dot keep moving. */
export const simulatedIdleSample = (t: number): HandSample => ({
  x: 500 + Math.sin(t / 900) * 34,
  y: 550 + Math.cos(t / 1300) * 18,
  w: 130,
  h: 120,
  score: 0.92,
  t,
  rawNames: ["hand"],
  direct: true,
});
