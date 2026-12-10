// @vitest-environment node
/**
 * The swing must travel down the target line, not across it.
 *
 * The authored motion is a side-on swing in the avatar's own space. Standing
 * the golfer beside the ball (chest across the target line) is what maps that
 * sideways arc onto the aim: the club head should cross the ball heading along
 * the shot, and the body should pivot rather than stand behind the ball.
 *
 * These checks run the real placement, rig, IK and club through impact for both
 * handedness settings and a few aim angles.
 */

import { describe, expect, it } from "vitest";
import { addressPlacement } from "./address";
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

/** The club head in world space at `fraction` of the replay. */
function headAt(side: -1 | 1, aim: number, fraction: number, ball: Vec): Vec {
  const placement = addressPlacement(ball, aim, side);
  const motion = golfSwingMotion(skeleton, side);
  const local = poseSkeleton(skeleton, motion, motion.duration * fraction);
  applyArmIk(local, parents, handTargetAt(fraction, side));
  const world = worldTransforms(parents, local);
  const hand = world.get(BONES.rightHand)!.position;
  const head = clubHeadPosition(hand, clubHeadTargetAt(fraction, side));

  const cos = Math.cos(placement.rotation);
  const sin = Math.sin(placement.rotation);
  return Vector3D.create(
    placement.position.x + head.x * cos + head.z * sin,
    placement.position.y + head.y,
    placement.position.z - head.x * sin + head.z * cos,
  );
}

/** A horizontal heading, in degrees, measured from world −Z. */
function heading(from: Vec, to: Vec): number {
  return (Math.atan2(to.x - from.x, -(to.z - from.z)) * 180) / Math.PI;
}

describe("address placement", () => {
  it("stands the golfer beside the ball, facing across the target line", () => {
    const ball = Vector3D.create(1, 0, -3);
    const placement = addressPlacement(ball, 0.3, 1);
    // The ball should sit roughly an arm's length away, not far down the line.
    const distance = Math.hypot(
      ball.x - placement.position.x,
      ball.z - placement.position.z,
    );
    expect(distance).toBeGreaterThan(0.8);
    expect(distance).toBeLessThan(1.4);

    // The authored ball spot maps exactly onto the real ball.
    const cos = Math.cos(placement.rotation);
    const sin = Math.sin(placement.rotation);
    const local = ballLocal(1);
    const worldX = placement.position.x + local.x * cos + local.z * sin;
    const worldZ = placement.position.z - local.x * sin + local.z * cos;
    expect(worldX).toBeCloseTo(ball.x, 6);
    expect(worldZ).toBeCloseTo(ball.z, 6);
  });

  it("sends the club head down the target line for every aim and hand", () => {
    const cases: Array<[-1 | 1, number]> = [
      [1, 0],
      [1, 0.5],
      [1, -0.4],
      [-1, 0],
      [-1, 0.5],
      [-1, -0.4],
    ];

    for (const [side, aim] of cases) {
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
