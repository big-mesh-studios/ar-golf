/**
 * Where the golfer stands relative to the ball.
 *
 * Both the idle stance and the side-on address are the same formula:
 *
 *   root = ball − R(yaw) · ballLocal
 *
 * so the authored ball spot always lands on the real ball. `idleYaw` faces
 * down the target line — the old stance, used while the avatar mirrors a live
 * player waving or dancing. `swingYaw` turns 90° about the ball to put the
 * golfer beside it, chest across the target line, which is what maps the
 * authored side-on sweep onto the shot.
 *
 * Because the two differ only by a turn about the ball, the golfer can rotate
 * between them during the start of a replay and the club stays on the ball.
 */

import { Vector3D } from "./math";
import { ballLocal } from "./swing-motion";

export interface Placement {
  /** The avatar root, in world space. */
  readonly position: Vector3D;
  /** The avatar's turn about +Y, in radians. */
  readonly rotation: number;
  /** The authored ball spot in the avatar's own space. */
  readonly ball: Vector3D;
}

/** Facing down the target line, as the golfer idles and mirrors the player. */
export function idleYaw(aim: number): number {
  return -aim;
}

/** Facing across the target line, beside the ball, ready to swing. */
export function swingYaw(aim: number, side: -1 | 1 = 1): number {
  return -aim - (side * Math.PI) / 2;
}

/** The root that puts the authored ball spot on `ball` when turned by `yaw`. */
export function placementFor(
  ball: { x: number; y: number; z: number },
  yaw: number,
  side: -1 | 1 = 1,
): Placement {
  const local = ballLocal(side);
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const offsetX = local.x * cos + local.z * sin;
  const offsetZ = -local.x * sin + local.z * cos;

  return {
    position: Vector3D.create(
      ball.x - offsetX,
      ball.y - local.y,
      ball.z - offsetZ,
    ),
    rotation: yaw,
    ball: local,
  };
}

/** Where to stand while idling, facing down the target line. */
export function idlePlacement(
  ball: { x: number; y: number; z: number },
  aim: number,
  side: -1 | 1 = 1,
): Placement {
  return placementFor(ball, idleYaw(aim), side);
}

/** Where to stand at address, beside the ball and across the target line. */
export function addressPlacement(
  ball: { x: number; y: number; z: number },
  aim: number,
  side: -1 | 1 = 1,
): Placement {
  return placementFor(ball, swingYaw(aim, side), side);
}
