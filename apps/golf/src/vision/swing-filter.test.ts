// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { RecordedSwing } from "@ar-golf/engine";
import type { PoseLandmark } from "@ar-golf/vision";
import { looksLikeGolfSwing, torsoRotation } from "./swing-filter";

const landmark = (x: number, y: number, visibility = 0.95): PoseLandmark => ({
  x,
  y,
  z: 0,
  visibility,
  presence: visibility,
});

const pose = (points: Record<number, PoseLandmark>): PoseLandmark[] => {
  const landmarks: PoseLandmark[] = new Array(33).fill(landmark(0.5, 0.5));
  for (const [index, point] of Object.entries(points)) {
    landmarks[Number(index)] = point;
  }
  return landmarks;
};

const swing = (overrides: Partial<RecordedSwing> = {}): RecordedSwing => ({
  samples: [],
  impactIndex: 0,
  impact: { x: 500, y: 550, t: 0 },
  power: 0.7,
  pathSlope: 0,
  curve: 0,
  backswing: 0.6,
  gateSpeed: 900,
  direction: 1,
  ...overrides,
});

describe("torsoRotation", () => {
  it("is near zero when the shoulders are square to the camera", () => {
    // Wide shoulders, short torso: ~0.8 aspect.
    const rotation = torsoRotation(
      pose({
        11: landmark(0.35, 0.35),
        12: landmark(0.65, 0.35),
        23: landmark(0.42, 0.7),
        24: landmark(0.58, 0.7),
      }),
    );
    expect(rotation).toBeLessThan(0.2);
  });

  it("rises when the shoulder line is foreshortened", () => {
    const rotation = torsoRotation(
      pose({
        11: landmark(0.48, 0.35),
        12: landmark(0.54, 0.35),
        23: landmark(0.45, 0.7),
        24: landmark(0.55, 0.7),
      }),
    );
    expect(rotation).toBeGreaterThan(0.5);
  });

  it("ignores missing or low-confidence joints", () => {
    expect(torsoRotation(undefined)).toBe(0);
    expect(torsoRotation([])).toBe(0);
    expect(
      torsoRotation(
        pose({
          11: landmark(0.35, 0.35),
          12: landmark(0.65, 0.35),
          23: landmark(0.42, 0.7, 0.05),
          24: landmark(0.58, 0.7, 0.05),
        }),
      ),
    ).toBe(0);
  });
});

describe("looksLikeGolfSwing", () => {
  it("accepts a normal waist-height pass", () => {
    expect(looksLikeGolfSwing(swing(), 0)).toBe(true);
  });

  it("rejects a high wave", () => {
    expect(
      looksLikeGolfSwing(swing({ impact: { x: 500, y: 180, t: 0 } }), 0),
    ).toBe(false);
  });

  it("rejects a slow, shallow pass with a square torso", () => {
    expect(
      looksLikeGolfSwing(swing({ backswing: 0.04, gateSpeed: 120 }), 0),
    ).toBe(false);
  });

  it("accepts a gentle pass when the torso is clearly side-on", () => {
    expect(
      looksLikeGolfSwing(
        swing({
          backswing: 0.08,
          gateSpeed: 200,
          impact: { x: 500, y: 520, t: 0 },
        }),
        0.5,
      ),
    ).toBe(true);
  });

  it("does not let a side-on torso excuse a hand at head height", () => {
    expect(
      looksLikeGolfSwing(
        swing({
          backswing: 0.08,
          gateSpeed: 200,
          impact: { x: 500, y: 150, t: 0 },
        }),
        0.9,
      ),
    ).toBe(false);
  });
});
