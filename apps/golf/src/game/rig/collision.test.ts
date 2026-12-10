// @vitest-environment node
/**
 * The replay swing must not put the club or a forearm through the golfer.
 *
 * These are deliberately simple line-in-box checks: every body part is the box
 * its mesh actually is, and the club shaft is the line from the right hand to
 * the head. If a future keyframe bends the swing through the chest, one of
 * these fails with the frame and the part it hit.
 *
 * The upper arm is not checked. Its shoulder joint sits inside the broad torso
 * box by design, so a proximal upper-arm segment always reports a hit; the
 * elbow, forearm and hand are the parts that would visibly cut through the
 * body.
 */

import { describe, expect, it } from "vitest";
import { applyArmIk } from "./arm-ik";
import { CLUB_REACH, clubHeadPosition } from "./club";
import { Quaternion, Vector3D } from "./math";
import { poseSkeleton } from "./pose";
import { BONES, boneParents, golferSkeleton } from "./skeleton";
import {
  ballLocal,
  clubHeadTargetAt,
  golfSwingMotion,
  handTargetAt,
  IMPACT_FRACTION,
} from "./swing-motion";
import { worldTransforms, type Transform } from "./transform";

interface BodyBox {
  readonly label: string;
  readonly centre: Vector3D;
  readonly half: Vector3D;
  readonly rotation: Quaternion;
}

const pointAt = (transform: Transform, local: Vector3D): Vector3D =>
  Vector3D.add(
    transform.position,
    Vector3D.rotateQuaternion(local, transform.rotation),
  );

/** The boxes the visible golfer is made of, in the avatar's own space. */
function bodyBoxes(world: ReadonlyMap<string, Transform>): BodyBox[] {
  const boxes: BodyBox[] = [];
  const put = (
    bone: string,
    offset: Vector3D,
    half: Vector3D,
    label: string,
  ): void => {
    const transform = world.get(bone);
    if (transform === undefined) return;
    boxes.push({
      label,
      centre: pointAt(transform, offset),
      half,
      rotation: transform.rotation,
    });
  };

  put(
    BONES.hips,
    Vector3D.create(0, 0, 0),
    Vector3D.create(0.3, 0.14, 0.17),
    "hips",
  );
  put(
    BONES.torso,
    Vector3D.create(0, 0.42, 0),
    Vector3D.create(0.36, 0.38, 0.19),
    "torso",
  );
  put(
    BONES.neck,
    Vector3D.create(0, 0, 0),
    Vector3D.create(0.205, 0.205, 0.205),
    "head",
  );
  put(
    BONES.leftUpperLeg,
    Vector3D.create(0, -0.18, 0),
    Vector3D.create(0.1, 0.18, 0.12),
    "leg.left",
  );
  put(
    BONES.leftLowerLeg,
    Vector3D.create(0, -0.16, 0),
    Vector3D.create(0.1, 0.16, 0.12),
    "leg.left",
  );
  put(
    BONES.leftFoot,
    Vector3D.create(0, 0, -0.05),
    Vector3D.create(0.11, 0.055, 0.18),
    "foot.left",
  );
  put(
    BONES.rightUpperLeg,
    Vector3D.create(0, -0.18, 0),
    Vector3D.create(0.1, 0.18, 0.12),
    "leg.right",
  );
  put(
    BONES.rightLowerLeg,
    Vector3D.create(0, -0.16, 0),
    Vector3D.create(0.1, 0.16, 0.12),
    "leg.right",
  );
  put(
    BONES.rightFoot,
    Vector3D.create(0, 0, -0.05),
    Vector3D.create(0.11, 0.055, 0.18),
    "foot.right",
  );
  return boxes;
}

const localPoint = (box: BodyBox, point: Vector3D): Vector3D =>
  Vector3D.rotateQuaternion(
    Vector3D.subtract(point, box.centre),
    Quaternion.conjugate(box.rotation),
  );

const inside = (box: BodyBox, point: Vector3D, margin = 0): boolean => {
  const local = localPoint(box, point);
  return (
    Math.abs(local.x) <= box.half.x + margin &&
    Math.abs(local.y) <= box.half.y + margin &&
    Math.abs(local.z) <= box.half.z + margin
  );
};

const insideCore = (box: BodyBox, point: Vector3D): boolean => {
  const local = localPoint(box, point);
  return (
    Math.abs(local.x) <= box.half.x - 0.06 &&
    Math.abs(local.y) <= box.half.y - 0.02 &&
    Math.abs(local.z) <= box.half.z - 0.05
  );
};

const mix = (a: Vector3D, b: Vector3D, share: number): Vector3D =>
  Vector3D.add(a, Vector3D.multiplyScalar(Vector3D.subtract(b, a), share));

const clubPenetration = (
  grip: Vector3D,
  head: Vector3D,
  boxes: readonly BodyBox[],
): string[] => {
  const hits = new Set<string>();
  for (let i = 1; i <= 24; i++) {
    const point = mix(grip, head, i / 24);
    for (const box of boxes) {
      if (inside(box, point, 0.01)) hits.add(box.label);
    }
  }
  for (const box of boxes) {
    if (inside(box, head, 0.05)) hits.add(`${box.label}+head`);
  }
  return [...hits];
};

const armPenetration = (
  world: ReadonlyMap<string, Transform>,
  core: readonly BodyBox[],
): string[] => {
  const hits = new Set<string>();
  for (const [lower, hand, side] of [
    [BONES.leftLowerArm, BONES.leftHand, "arm.left"],
    [BONES.rightLowerArm, BONES.rightHand, "arm.right"],
  ] as const) {
    const elbow = world.get(lower)!.position;
    const wrist = world.get(hand)!.position;
    for (const box of core) {
      if (insideCore(box, elbow)) hits.add(`${side}.elbow->${box.label}`);
      if (insideCore(box, wrist)) hits.add(`${side}.hand->${box.label}`);
    }
    for (let i = 1; i <= 12; i++) {
      const point = mix(elbow, wrist, i / 12);
      for (const box of core) {
        if (insideCore(box, point)) hits.add(`${side}.forearm->${box.label}`);
      }
    }
  }
  return [...hits];
};

const FRAME_COUNT = 200;

describe.each([1, -1] as const)(
  "replay swing collision, direction %i",
  (direction) => {
    const skeleton = golferSkeleton();
    const motion = golfSwingMotion(skeleton, direction);
    const parents = boneParents(skeleton);
    const ball = ballLocal(direction);
    const core = (boxes: readonly BodyBox[]): BodyBox[] =>
      boxes.filter((box) => box.label === "torso" || box.label === "hips");

    const poseAt = (fraction: number) => {
      const local = poseSkeleton(skeleton, motion, motion.duration * fraction);
      applyArmIk(local, parents, handTargetAt(fraction, direction));
      return worldTransforms(parents, local);
    };

    it("keeps the club shaft and head out of the body", () => {
      const failures: string[] = [];
      for (let i = 0; i <= FRAME_COUNT; i++) {
        const fraction = i / FRAME_COUNT;
        const world = poseAt(fraction);
        const grip = world.get(BONES.rightHand)!.position;
        const head = clubHeadPosition(
          grip,
          clubHeadTargetAt(fraction, direction),
        );
        const boxes = bodyBoxes(world);
        for (const hit of clubPenetration(grip, head, boxes)) {
          failures.push(`${fraction.toFixed(3)}: ${hit}`);
        }
      }
      expect(failures.slice(0, 12)).toEqual([]);
    });

    it("keeps the hands and forearms out of the torso and hips", () => {
      const failures: string[] = [];
      for (let i = 0; i <= FRAME_COUNT; i++) {
        const fraction = i / FRAME_COUNT;
        const world = poseAt(fraction);
        const boxes = core(bodyBoxes(world));
        for (const hit of armPenetration(world, boxes)) {
          failures.push(`${fraction.toFixed(3)}: ${hit}`);
        }
      }
      expect(failures.slice(0, 12)).toEqual([]);
    });

    it("puts the club head on the ball at impact", () => {
      const world = poseAt(IMPACT_FRACTION);
      const grip = world.get(BONES.rightHand)!.position;
      const head = clubHeadPosition(
        grip,
        clubHeadTargetAt(IMPACT_FRACTION, direction),
      );
      const distance = Vector3D.length(Vector3D.subtract(head, ball));
      expect(distance).toBeLessThan(0.2);
      expect(CLUB_REACH).toBeGreaterThan(1);
    });
  },
);
