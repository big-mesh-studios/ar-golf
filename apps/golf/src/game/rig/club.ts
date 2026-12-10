/**
 * The club's dimensions and the little bit of geometry the swing needs to aim
 * it.
 *
 * The shaft is one rigid length from the right hand. During the replay the
 * authored club-head path chooses its direction; during a live pose the club
 * keeps the fixed grip it has always had.
 */

import { Quaternion, Vector3D } from "./math";

/** Full length from grip to head, in avatar units. */
export const CLUB_LENGTH = 1.2;

/** How far the shaft leans forward out of the hand's own plane. */
export const CLUB_LEAN = 0.18;

/** The grip-to-head offset in the club group's local space. */
export const CLUB_OFFSET = Vector3D.create(
  0,
  -CLUB_LENGTH,
  -Math.sin(CLUB_LEAN) * CLUB_LENGTH,
);

/** {@link CLUB_OFFSET} as a unit vector. */
export const CLUB_AXIS = Vector3D.normalize(
  Vector3D.create(CLUB_OFFSET.x, CLUB_OFFSET.y, CLUB_OFFSET.z),
);

/** How far the head actually sits from the grip. */
export const CLUB_REACH = Vector3D.length(CLUB_OFFSET);

/**
 * How the club sits in the right hand when a live player is driving the rig.
 * The fixed grip keeps waving and dancing expressive instead of forcing the
 * club toward a ball that is not part of the pose.
 */
export const CLUB_GRIP = Quaternion.fromEuler(Vector3D.create(0.3, 0, -0.7));

/** The turn that points the club's local axis toward `target`. */
export function clubRotationToward(
  hand: Vector3D,
  target: Vector3D,
): Quaternion {
  const direction = Vector3D.normalize(Vector3D.subtract(target, hand));
  return Quaternion.fromUnitVectors(CLUB_AXIS, direction);
}

/** Where the club head lands when the club is aimed at `target`. */
export function clubHeadPosition(hand: Vector3D, target: Vector3D): Vector3D {
  const direction = Vector3D.normalize(Vector3D.subtract(target, hand));
  return Vector3D.add(hand, Vector3D.multiplyScalar(direction, CLUB_REACH));
}
