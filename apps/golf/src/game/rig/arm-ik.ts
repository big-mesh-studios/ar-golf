/**
 * Two-bone arm IK for the replay swing.
 *
 * The authored hand path is the authority while the club is swinging: the
 * hands have to stay together on the grip and outside the torso. Solving each
 * arm to a hand target, rather than rotating the upper and lower arm
 * independently, keeps the elbow bending the right way and the hand on the
 * path the club needs.
 *
 * The pole vector picks which way the elbow bends — outward, down and slightly
 * forward for both arms. A pole pointing backwards folds the elbow into the
 * chest, which is exactly the collision this exists to avoid.
 */

import { Quaternion, Vector3D, type Vector3D as Vec } from "./math";
import { BONES, RIG } from "./skeleton";
import { worldTransforms, type Transform } from "./transform";

const DOWN = Vector3D.create(0, -1, 0);

/** Where each elbow should bend toward, in the avatar's own space. */
const LEFT_POLE = Vector3D.create(-1, -0.35, -0.25);
const RIGHT_POLE = Vector3D.create(1, -0.35, -0.25);

const clamp = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, value));

/**
 * Turns both arms toward `target`, a point in the avatar's own space, by
 * rewriting the local rotations of the four arm bones in `local`.
 *
 * The target is clamped to the reach of each arm, so a path that briefly asks
 * for more than an arm can give still produces a plausible, straight arm
 * instead of stretching. Both hands use the same target: they are gripping the
 * same club.
 */
export function applyArmIk(
  local: ReadonlyMap<string, Transform> | Map<string, Transform>,
  parents: ReadonlyMap<string, string | null>,
  target: Vec,
): void {
  const world = worldTransforms(parents, local);
  const torso = world.get(BONES.torso);
  const torsoRotation = torso?.rotation ?? Quaternion.create();
  const upperLength = RIG.upperArm;
  const lowerLength = RIG.lowerArm;

  for (const [upper, lower, pole] of [
    [BONES.leftUpperArm, BONES.leftLowerArm, LEFT_POLE],
    [BONES.rightUpperArm, BONES.rightLowerArm, RIGHT_POLE],
  ] as const) {
    const upperTransform = world.get(upper);
    if (upperTransform === undefined) continue;
    if (!local.has(upper) || !local.has(lower)) continue;

    const shoulder = upperTransform.position;
    const reach = Vector3D.subtract(target, shoulder);
    const distance = Math.max(0.02, Vector3D.length(reach));
    const direction = Vector3D.normalize(reach);
    const clamped = clamp(distance, 0.01, upperLength + lowerLength - 0.002);
    const hand = Vector3D.add(
      shoulder,
      Vector3D.multiplyScalar(direction, clamped),
    );

    // Where the elbow sits along the shoulder-to-hand line, and how far off it.
    const along =
      (upperLength * upperLength -
        lowerLength * lowerLength +
        clamped * clamped) /
      (2 * clamped);
    const out = Math.sqrt(
      Math.max(0, upperLength * upperLength - along * along),
    );
    const projected = Vector3D.multiplyScalar(
      direction,
      Vector3D.dot(pole, direction),
    );
    const perpendicular = Vector3D.normalize(
      Vector3D.subtract(pole, projected),
    );
    const elbow = Vector3D.add(
      Vector3D.add(shoulder, Vector3D.multiplyScalar(direction, along)),
      Vector3D.multiplyScalar(perpendicular, out),
    );

    const upperLocalDirection = Vector3D.rotateQuaternion(
      Vector3D.normalize(Vector3D.subtract(elbow, shoulder)),
      Quaternion.conjugate(torsoRotation),
    );
    const upperRotation = Quaternion.fromUnitVectors(DOWN, upperLocalDirection);
    local.get(upper)!.rotation = upperRotation;

    const upperWorldRotation = Quaternion.multiply(
      torsoRotation,
      upperRotation,
    );
    const lowerLocalDirection = Vector3D.rotateQuaternion(
      Vector3D.normalize(Vector3D.subtract(hand, elbow)),
      Quaternion.conjugate(upperWorldRotation),
    );
    local.get(lower)!.rotation = Quaternion.fromUnitVectors(
      DOWN,
      lowerLocalDirection,
    );
  }
}
