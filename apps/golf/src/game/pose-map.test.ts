// @vitest-environment node
import { describe, expect, it } from "vitest";
import { mapPose, REST_POSE } from "./pose-map";
import type { PoseLandmark } from "@ar-golf/vision";

const landmark = (
  x: number,
  y: number,
  visibility = 0.95,
): PoseLandmark => ({ x, y, z: 0, visibility, presence: visibility });

const pose = (points: Record<number, PoseLandmark>): PoseLandmark[] => {
  const landmarks: PoseLandmark[] = new Array(33).fill(
    landmark(0.5, 0.5, 0),
  );
  for (const [index, point] of Object.entries(points)) {
    landmarks[Number(index)] = point;
  }
  return landmarks;
};

describe("mapPose", () => {
  it("returns the relaxed address pose when there is no pose", () => {
    expect(mapPose(undefined)).toEqual(REST_POSE);
    expect(mapPose([])).toEqual(REST_POSE);
  });

  it("maps hanging arms to straight-down joints", () => {
    const mapped = mapPose(
      pose({
        11: landmark(0.6, 0.4),
        12: landmark(0.4, 0.4),
        13: landmark(0.6, 0.55),
        14: landmark(0.4, 0.55),
        15: landmark(0.6, 0.7),
        16: landmark(0.4, 0.7),
      }),
    );

    expect(mapped.leftShoulder).toBeCloseTo(0, 5);
    expect(mapped.leftElbow).toBeCloseTo(0, 5);
    expect(mapped.rightShoulder).toBeCloseTo(0, 5);
    expect(mapped.rightElbow).toBeCloseTo(0, 5);
  });

  it("maps a raised left arm out to the avatar's left", () => {
    const mapped = mapPose(
      pose({
        11: landmark(0.6, 0.4),
        13: landmark(0.8, 0.4),
        15: landmark(0.9, 0.4),
      }),
    );

    // Mirrored: shoulder at x=0.4, elbow at x=0.2, so the upper arm points left.
    expect(mapped.leftShoulder).toBeCloseTo(-Math.PI / 2, 5);
    expect(mapped.leftElbow).toBeCloseTo(0, 5);
  });

  it("maps a raised right arm out to the avatar's right", () => {
    const mapped = mapPose(
      pose({
        12: landmark(0.4, 0.4),
        14: landmark(0.2, 0.4),
        16: landmark(0.1, 0.4),
      }),
    );

    expect(mapped.rightShoulder).toBeCloseTo(Math.PI / 2, 5);
    expect(mapped.rightElbow).toBeCloseTo(0, 5);
  });

  it("bends the elbow relative to the upper arm", () => {
    const mapped = mapPose(
      pose({
        11: landmark(0.5, 0.4),
        13: landmark(0.5, 0.55),
        15: landmark(0.7, 0.55),
      }),
    );

    expect(mapped.leftShoulder).toBeCloseTo(0, 5);
    expect(mapped.leftElbow).toBeCloseTo(-Math.PI / 2, 5);
  });

  it("leans the torso with a tilted shoulder line", () => {
    const mapped = mapPose(
      pose({
        11: landmark(0.6, 0.45),
        12: landmark(0.4, 0.3),
      }),
    );

    // Mirrored right shoulder is higher, so the avatar leans to its left.
    expect(mapped.lean).toBeGreaterThan(0);
    expect(mapped.lean).toBeLessThanOrEqual(0.35);
  });

  it("keeps a partly visible player stable", () => {
    const mapped = mapPose(
      pose({
        11: landmark(0.6, 0.4),
        12: landmark(0.4, 0.4, 0.05),
        13: landmark(0.6, 0.55),
        15: landmark(0.6, 0.7),
      }),
    );

    expect(mapped.leftShoulder).toBeCloseTo(0, 5);
    expect(mapped.rightShoulder).toBe(REST_POSE.rightShoulder);
  });
});
