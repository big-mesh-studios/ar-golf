// @vitest-environment node
import { describe, expect, it } from "vitest";
import { extractHand, POSE_CONNECTIONS } from "./pose";
import { simulatedIdleSample, simulatedSwingSamples } from "./simulated";
import type { PoseLandmark, VisionDetection } from "./types";

const landmark = (
  x: number,
  y: number,
  visibility = 0.95,
): PoseLandmark => ({ x, y, z: 0, visibility, presence: visibility });

const pose = (points: Record<number, PoseLandmark>): PoseLandmark[] => {
  const landmarks: PoseLandmark[] = new Array(33);
  for (let index = 0; index < landmarks.length; index += 1) {
    // A joint we did not deliberately place is outside the frame.
    landmarks[index] = landmark(0.5, 0.5, 0);
  }
  for (const [index, point] of Object.entries(points)) {
    landmarks[Number(index)] = point;
  }
  return landmarks;
};

const detection = (landmarks: PoseLandmark[], t = 1000): VisionDetection => ({
  t,
  landmarks,
});

describe("extractHand", () => {
  it("averages both hands and mirrors them into game space", () => {
    const hand = extractHand(
      detection(
        pose({
          15: landmark(0.2, 0.5),
          17: landmark(0.18, 0.48),
          19: landmark(0.2, 0.52),
          21: landmark(0.22, 0.5),
          16: landmark(0.3, 0.5),
          18: landmark(0.28, 0.48),
          20: landmark(0.3, 0.52),
          22: landmark(0.32, 0.5),
        }),
      ),
    );

    expect(hand).toBeDefined();
    expect(hand!.direct).toBe(true);
    // Raw box spans x=0.18…0.32, so the mirrored centre is 1000 - 250 = 750.
    expect(hand!.x).toBeCloseTo(750, 5);
    expect(hand!.y).toBeCloseTo(500, 5);
    expect(hand!.w).toBeCloseTo(140, 5);
    expect(hand!.rawNames).toEqual(["left hand", "right hand"]);
  });

  it("falls back to one visible wrist and gives it a drawable box", () => {
    const hand = extractHand(
      detection(
        pose({
          15: landmark(0.25, 0.6),
          16: landmark(0.75, 0.6, 0.05),
        }),
      ),
    );

    expect(hand).toBeDefined();
    expect(hand!.x).toBeCloseTo(750, 5);
    expect(hand!.y).toBeCloseTo(600, 5);
    expect(hand!.w).toBeGreaterThan(40);
    expect(hand!.h).toBeGreaterThan(40);
    expect(hand!.rawNames).toEqual(["left hand"]);
  });

  it("prefers the much more confident hand when both wrists exist", () => {
    const hand = extractHand(
      detection(
        pose({
          15: landmark(0.1, 0.5, 0.9),
          16: landmark(0.9, 0.5, 0.1),
        }),
      ),
    );

    expect(hand).toBeDefined();
    expect(hand!.x).toBeCloseTo(900, 5);
    expect(hand!.rawNames).toEqual(["left hand"]);
  });

  it("returns undefined when there is no pose or no visible wrist", () => {
    expect(extractHand(detection([]))).toBeUndefined();
    expect(
      extractHand(
        detection(
          pose({
            15: landmark(0.2, 0.5, 0.05),
            16: landmark(0.8, 0.5, 0.05),
          }),
        ),
      ),
    ).toBeUndefined();
  });
});

describe("pose vocabulary", () => {
  it("describes a full skeleton", () => {
    expect(POSE_CONNECTIONS.length).toBeGreaterThan(20);
    for (const [from, to] of POSE_CONNECTIONS) {
      expect(from).toBeGreaterThanOrEqual(0);
      expect(from).toBeLessThan(33);
      expect(to).toBeGreaterThanOrEqual(0);
      expect(to).toBeLessThan(33);
    }
  });
});

describe("simulated swing", () => {
  it("produces a backswing and a gate crossing", () => {
    const samples = simulatedSwingSamples(0, 0.8, 0.1);
    const xs = samples.map((sample) => sample.x);
    expect(Math.min(...xs)).toBeLessThan(430);
    expect(Math.max(...xs)).toBeGreaterThanOrEqual(500);
    expect(samples[0]!.t).toBeLessThan(samples[samples.length - 1]!.t);
    expect(samples.every((sample) => sample.direct)).toBe(true);
  });

  it("keeps the idle dot inside the frame", () => {
    for (let t = 0; t < 5000; t += 100) {
      const sample = simulatedIdleSample(t);
      expect(sample.x).toBeGreaterThan(0);
      expect(sample.x).toBeLessThan(1000);
    }
  });
});
