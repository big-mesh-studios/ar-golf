// @vitest-environment node
import { describe, expect, it } from "vitest";
import { Golfer } from "./avatar";
import { idleYaw, swingYaw } from "./rig/address";
import { Vector3D } from "./rig/math";

const TWO_PI = Math.PI * 2;
/** Signed difference between two headings, wrapped to (−π, π]. */
const delta = (a: number, b: number): number => {
  let d = (a - b) % TWO_PI;
  if (d > Math.PI) d -= TWO_PI;
  if (d < -Math.PI) d += TWO_PI;
  return d;
};

describe("golfer facing", () => {
  it("faces down the target line while idling, then turns side-on for a replay", () => {
    const golfer = new Golfer("#ffffff");
    const ball = Vector3D.create(0, 0, 0);
    const aim = 0.4;
    const side = 1 as const;

    golfer.place(ball, aim, side);
    golfer.idle(0, 1 / 60);
    expect(delta(golfer.root.rotation.y, idleYaw(aim))).toBeCloseTo(0, 6);

    golfer.setSwing(0, side);
    expect(delta(golfer.root.rotation.y, idleYaw(aim))).toBeCloseTo(0, 6);

    golfer.setSwing(0.07, side);
    const mid = delta(golfer.root.rotation.y, idleYaw(aim));
    const total = delta(swingYaw(aim, side), idleYaw(aim));
    expect(Math.sign(mid)).toBe(Math.sign(total));
    expect(Math.abs(mid)).toBeGreaterThan(0);
    expect(Math.abs(mid)).toBeLessThan(Math.abs(total));

    golfer.setSwing(0.5, side);
    expect(delta(golfer.root.rotation.y, swingYaw(aim, side))).toBeCloseTo(
      0,
      6,
    );
  });

  it("pivots back to face forward once the replay clears", () => {
    const golfer = new Golfer("#ffffff");
    const aim = -0.3;
    const side = -1 as const;
    golfer.place(Vector3D.create(), aim, side);
    golfer.setSwing(1, side);

    golfer.clearSwing();
    // Run the blend out.
    for (let i = 0; i < 120; i++) golfer.idle(i / 60, 1 / 60);
    expect(delta(golfer.root.rotation.y, idleYaw(aim))).toBeCloseTo(0, 3);
  });

  it("stands facing forward while a live pose comes in", () => {
    const golfer = new Golfer("#ffffff");
    const aim = 0.2;
    golfer.place(Vector3D.create(), aim, 1);
    // A wave-like pose is irrelevant to the heading; the root must stay forward.
    const landmarks = Array.from({ length: 33 }, () => ({
      x: 0.5,
      y: 0.5,
      z: 0,
      visibility: 1,
    }));
    for (let i = 0; i < 30; i++) golfer.idle(i / 60, 1 / 60, landmarks);
    expect(delta(golfer.root.rotation.y, idleYaw(aim))).toBeCloseTo(0, 6);
  });
});
