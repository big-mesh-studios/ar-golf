/**
 * Where the golfer stands to address the ball.
 *
 * A golfer does not stand behind the ball looking down the fairway — they
 * stand beside it, chest across the target line, with the ball in front of the
 * lead foot. The authored swing is a side-on motion in the avatar's own space,
 * so this placement is what turns that sideways swing into a strike down the
 * target line: the club comes through the ball towards the aim while the body
 * pivots on the spot.
 *
 * The offset is derived from the authored ball spot rather than hard-coded, so
 * moving the ball in the swing keeps the address and impact contact exact.
 */

import { Vector3D } from "./math";
import { ballLocal } from "./swing-motion";

export interface AddressPlacement {
  /** The avatar root, in world space. */
  readonly position: Vector3D;
  /** The avatar's turn about +Y, in radians. */
  readonly rotation: number;
  /** The authored ball spot in the avatar's own space. */
  readonly ball: Vector3D;
}

/** Where to stand, and how to face, to address `ball` when aiming along `aim`. */
export function addressPlacement(
  ball: { x: number; y: number; z: number },
  aim: number,
  side: -1 | 1 = 1,
): AddressPlacement {
  const rightX = Math.cos(aim);
  const rightZ = Math.sin(aim);

  // Face across the target line, towards the ball's side of it.
  const facingX = rightX * side;
  const facingZ = rightZ * side;
  const rotation = Math.atan2(-facingX, -facingZ);

  // Put the authored ball spot on the real ball: root = ball - R(rotation)·ball.
  const local = ballLocal(side);
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const offsetX = local.x * cos + local.z * sin;
  const offsetZ = -local.x * sin + local.z * cos;

  return {
    position: Vector3D.create(
      ball.x - offsetX,
      ball.y - local.y,
      ball.z - offsetZ,
    ),
    rotation,
    ball: local,
  };
}
