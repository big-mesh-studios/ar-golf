// @vitest-environment node
import { describe, expect, it } from "vitest";
import { blobSample, detectSkinBlob, SwingTrigger } from "./blob";

const WIDTH = 100;
const HEIGHT = 80;

/** A blue frame with one skin-toned rectangle at the given pixel bounds. */
const frameWithSkin = (
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): Uint8ClampedArray => {
  const pixels = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      const index = (y * WIDTH + x) * 4;
      const skin = x >= x1 && x < x2 && y >= y1 && y < y2;
      pixels[index] = skin ? 205 : 30;
      pixels[index + 1] = skin ? 150 : 70;
      pixels[index + 2] = skin ? 120 : 130;
      pixels[index + 3] = 255;
    }
  }
  return pixels;
};

describe("detectSkinBlob", () => {
  it("finds the centroid and box, mirrored into game space", () => {
    // Raw pixels x=10…39 and y=20…49, so the raw centre is 24.5 / 34.5.
    const blob = detectSkinBlob(frameWithSkin(10, 20, 40, 50), WIDTH, HEIGHT);
    expect(blob).toBeDefined();
    expect(blob!.x).toBeCloseTo(755, 0);
    expect(blob!.y).toBeCloseTo((34.5 / HEIGHT) * 1000, 0);
    expect(blob!.w).toBeCloseTo(300, 0);
    expect(blob!.h).toBeCloseTo((30 / HEIGHT) * 1000, 0);
    expect(blob!.box[0]).toBeCloseTo(600, 0);
    expect(blob!.box[2]).toBeCloseTo(900, 0);
  });

  it("keeps raw image coordinates when mirroring is disabled", () => {
    const blob = detectSkinBlob(
      frameWithSkin(10, 20, 40, 50),
      WIDTH,
      HEIGHT,
      1,
      false,
    );
    expect(blob).toBeDefined();
    expect(blob!.x).toBeCloseTo(245, 0);
    expect(blob!.box[0]).toBeCloseTo(100, 0);
    expect(blob!.box[2]).toBeCloseTo(400, 0);
  });

  it("ignores frames without enough skin", () => {
    expect(
      detectSkinBlob(new Uint8ClampedArray(WIDTH * HEIGHT * 4), WIDTH, HEIGHT),
    ).toBeUndefined();
    expect(detectSkinBlob(frameWithSkin(10, 20, 40, 50), 0, 0)).toBeUndefined();
  });

  it("still finds a blob when sampling with a stride", () => {
    const blob = detectSkinBlob(
      frameWithSkin(30, 25, 70, 55),
      WIDTH,
      HEIGHT,
      2,
    );
    expect(blob).toBeDefined();
    // Stride 2 visits raw x=30…68, whose centre 49 maps to 510 when mirrored.
    expect(blob!.x).toBeCloseTo(510, 0);
  });

  it("builds a hand sample the recorder accepts", () => {
    const blob = detectSkinBlob(frameWithSkin(10, 20, 40, 50), WIDTH, HEIGHT)!;
    const sample = blobSample(blob, 1234);
    expect(sample.t).toBe(1234);
    expect(sample.x).toBeCloseTo(blob.x, 5);
    expect(sample.direct).toBe(true);
    expect(sample.rawNames).toEqual(["skin blob"]);
  });
});

describe("SwingTrigger", () => {
  it("fires on a rightward crossing after arming on the backswing", () => {
    const trigger = new SwingTrigger();
    expect(trigger.push({ x: 470, y: 550 }, 0)).toBe(false);
    expect(trigger.push({ x: 420, y: 540 }, 100)).toBe(false);
    expect(trigger.isArmed).toBe(true);
    expect(trigger.push({ x: 470, y: 535 }, 200)).toBe(false);
    expect(trigger.push({ x: 510, y: 530 }, 300)).toBe(true);
    expect(trigger.isArmed).toBe(false);
  });

  it("does not fire before the hand has been in the backswing zone", () => {
    const trigger = new SwingTrigger();
    expect(trigger.push({ x: 480, y: 500 }, 0)).toBe(false);
    expect(trigger.push({ x: 520, y: 500 }, 100)).toBe(false);
    expect(trigger.push({ x: 600, y: 500 }, 200)).toBe(false);
  });

  it("does not fire on a leftward or stationary hand", () => {
    const trigger = new SwingTrigger({ armX: 430, gateX: 500 });
    trigger.push({ x: 400, y: 500 }, 0);
    expect(trigger.push({ x: 380, y: 500 }, 100)).toBe(false);
    expect(trigger.push({ x: 400, y: 500 }, 200)).toBe(false);
  });

  it("cools down between swings", () => {
    const trigger = new SwingTrigger({ cooldownMs: 2000 });
    trigger.push({ x: 400, y: 500 }, 0);
    expect(trigger.push({ x: 520, y: 500 }, 100)).toBe(true);
    // Re-arm and cross immediately: still inside the cooldown.
    trigger.push({ x: 400, y: 500 }, 200);
    expect(trigger.push({ x: 520, y: 500 }, 300)).toBe(false);
    // Once the cooldown has passed, the next crossing fires.
    trigger.push({ x: 400, y: 500 }, 2200);
    expect(trigger.push({ x: 520, y: 500 }, 2300)).toBe(true);
  });

  it("forgets the previous point when the hand disappears", () => {
    const trigger = new SwingTrigger();
    trigger.push({ x: 400, y: 500 }, 0);
    expect(trigger.push(undefined, 100)).toBe(false);
    expect(trigger.push({ x: 520, y: 500 }, 200)).toBe(false);
  });
});
