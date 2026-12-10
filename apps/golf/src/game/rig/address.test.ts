// @vitest-environment node
/**
 * Where the golfer stands, and which way they face.
 *
 * While idling the golfer mirrors a live player, so they face down the target
 * line (the old stance). A replay instead stands them beside the ball, chest
 * across the target line, because the authored motion is a side-on swing in the
 * avatar's own space: that turn is what maps the sideways arc onto the aim.
 *
 * Both stances are the same formula rotated about the ball, so the club head
 * still meets the ball at impact. These checks run the real placement, rig, IK
 * and club through impact for both hands and a few aim angles.
 */

import { describe, expect, it } from "vitest";
import {
  addressPlacement,
  idlePlacement,
  idleYaw,
  placementFor,
  swingYaw,
} from "./address";
import { applyArmIk } from "./arm-ik";
import { clubHeadPosition } from "./club";
import { Vector3D, type Vector3D as Vec } from "./math";
import { poseSkeleton } from "./pose";
import { BONES, boneParents, golferSkeleton } from "./skeleton";
import {
  ballLocal,
  clubHeadTargetAt,
  golfSwingMotion,
  handTargetAt,
  IMPACT_FRACTION,
} from "./swing-motion";
import { worldTransforms } from "./transform";

const skeleton = golferSkeleton();
const parents = boneParents(skeleton);

const CASES: Array<[-1 | 1, number]> = [
  [1, 0],
  [1, 0.5],
  [1, -0.4],
  [-1, 0],
  [-1, 0.5],
  [-1, -0.4],
];

/** Maps a point in the avatar's own space out to world space. */
function toWorld(placement: ReturnType<typeof placementFor>, point: Vec): Vec {
  const cos = Math.cos(placement.rotation);
  const sin = Math.sin(placement.rotation);
  return Vector3D.create(
    placement.position.x + point.x * cos + point.z * sin,
    placement.position.y + point.y,
    placement.position.z - point.x * sin + point.z * cos,
  );
}

/** The club head in world space at `fraction` of the replay. */
function headAt(side: -1 | 1, aim: number, fraction: number, ball: Vec): Vec {
  const placement = addressPlacement(ball, aim, side);
  const motion = golfSwingMotion(skeleton, side);
  const local = poseSkeleton(skeleton, motion, motion.duration * fraction);
  applyArmIk(local, parents, handTargetAt(fraction, side));
  const world = worldTransforms(parents, local);
  const hand = world.get(BONES.rightHand)!.position;
  const head = clubHeadPosition(hand, clubHeadTargetAt(fraction, side));
  return toWorld(placement, head);
}

/** A horizontal heading, in degrees, measured from world −Z. */
function heading(from: Vec, to: Vec): number {
  return (Math.atan2(to.x - from.x, -(to.z - from.z)) * 180) / Math.PI;
}

describe("idle placement", () => {
  it("faces down the target line, matching the old forward-facing stance", () => {
    for (const [side, aim] of CASES) {
      const ball = Vector3D.create(1, 0, -3);
      const placement = idlePlacement(ball, aim, side);

      // Facing down the shot is exactly `rotation.y = -aim`.
      expect(placement.rotation).toBeCloseTo(-aim, 10);

      // And the old hard-coded offset: ball − forward·0.95 + right·0.52·side.
      const forwardX = Math.sin(aim);
      const forwardZ = -Math.cos(aim);
      const rightX = Math.cos(aim);
      const rightZ = Math.sin(aim);
      expect(placement.position.x).toBeCloseTo(
        ball.x - forwardX * 0.95 + rightX * 0.52 * side,
        10,
      );
      expect(placement.position.z).toBeCloseTo(
        ball.z - forwardZ * 0.95 + rightZ * 0.52 * side,
        10,
      );
    }
  });
});

describe("address placement", () => {
  it("turns the idle stance 90° about the ball", () => {
    for (const [side, aim] of CASES) {
      const idle = idlePlacement(Vector3D.create(), aim, side);
      const address = addressPlacement(Vector3D.create(), aim, side);
      const turn = Math.abs(swingYaw(aim, side) - idleYaw(aim));
      expect(turn).toBeCloseTo(Math.PI / 2, 10);
      expect(Math.abs(address.rotation - idle.rotation)).toBeCloseTo(
        Math.PI / 2,
        10,
      );
    }
  });

  it("keeps the authored ball spot on the ball at both stances", () => {
    for (const [side, aim] of CASES) {
      const ball = Vector3D.create(1, 0, -3);
      for (const placement of [
        idlePlacement(ball, aim, side),
        addressPlacement(ball, aim, side),
      ]) {
        const local = ballLocal(side);
        const world = toWorld(placement, local);
        expect(world.x).toBeCloseTo(ball.x, 6);
        expect(world.z).toBeCloseTo(ball.z, 6);
      }
    }
  });

  it("keeps the ball fixed while turning from idle into address", () => {
    const ball = Vector3D.create(1, 0, -3);
    for (const [side, aim] of CASES) {
      const from = idleYaw(aim);
      const to = swingYaw(aim, side);
      for (const t of [0, 0.25, 0.5, 0.75, 1]) {
        const yaw = from + (to - from) * t;
        const placement = placementFor(ball, yaw, side);
        const world = toWorld(placement, ballLocal(side));
        expect(world.x).toBeCloseTo(ball.x, 6);
        expect(world.z).toBeCloseTo(ball.z, 6);
      }
    }
  });

  it("stands the golfer beside the ball, facing across the target line", () => {
    const ball = Vector3D.create(1, 0, -3);
    const placement = addressPlacement(ball, 0.3, 1);
    const distance = Math.hypot(
      ball.x - placement.position.x,
      ball.z - placement.position.z,
    );
    expect(distance).toBeGreaterThan(0.8);
    expect(distance).toBeLessThan(1.4);
  });

  it("sends the club head down the target line for every aim and hand", () => {
    for (const [side, aim] of CASES) {
      const ball = Vector3D.create(0, 0, 0);
      const before = headAt(side, aim, IMPACT_FRACTION - 0.02, ball);
      const impact = headAt(side, aim, IMPACT_FRACTION, ball);
      const after = headAt(side, aim, IMPACT_FRACTION + 0.02, ball);
      const target = (aim * 180) / Math.PI;
      const label = `handedness ${side}, aim ${aim}`;

      expect(Math.abs(heading(impact, after) - target), label).toBeLessThan(15);
      expect(
        Vector3D.length(Vector3D.subtract(impact, ball)),
        label,
      ).toBeLessThan(0.2);
      expect(Math.abs(heading(before, impact) - target), label).toBeLessThan(
        75,
      );
    }
  });
});
