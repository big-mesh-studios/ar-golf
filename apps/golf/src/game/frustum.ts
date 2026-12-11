/**
 * View-frustum tests for the course chunks.
 *
 * The terrain is one draw call per chunk per level of detail, and most of the
 * course is behind the camera at any moment. The renderer does not know the
 * chunks share a material and could batch them, so the cull is manual: each
 * chunk carries its world-space box and the view only keeps the boxes the
 * camera can see.
 *
 * This is deliberately just the frustum pass. Occlusion (testing whether a
 * nearer hill hides a box that is technically in view) needs a GPU readback
 * and is not worth its cost on the hardware this game targets.
 */

import type { Matrix4 } from "@random-mesh/rmsl/scene";

/** One frustum plane as `[a, b, c, d]` of `a*x + b*y + c*z + d`. */
export type FrustumPlane = [number, number, number, number];

/** An axis-aligned box, as its minimum and maximum corners. */
export type FrustumBox = readonly [number, number, number];

const PLANE_COUNT = 6;

const makePlanes = (): FrustumPlane[] => [
  [0, 0, 0, 0],
  [0, 0, 0, 0],
  [0, 0, 0, 0],
  [0, 0, 0, 0],
  [0, 0, 0, 0],
  [0, 0, 0, 0],
];

/**
 * The six planes of a view-projection matrix, extracted the Gribb–Hartmann
 * way. They are not normalized: the sign tests in `boxInFrustum` only need to
 * know which side of a plane a point is on.
 */
export const frustumPlanes = (
  viewProjection: Matrix4,
  out: FrustumPlane[] = makePlanes(),
): FrustumPlane[] => {
  const e = viewProjection.elements;
  const set = (i: number, a: number, b: number, c: number, d: number): void => {
    const plane = out[i]!;
    plane[0] = a;
    plane[1] = b;
    plane[2] = c;
    plane[3] = d;
  };

  set(0, e[3]! - e[0]!, e[7]! - e[4]!, e[11]! - e[8]!, e[15]! - e[12]!); // right
  set(1, e[3]! + e[0]!, e[7]! + e[4]!, e[11]! + e[8]!, e[15]! + e[12]!); // left
  set(2, e[3]! + e[1]!, e[7]! + e[5]!, e[11]! + e[9]!, e[15]! + e[13]!); // bottom
  set(3, e[3]! - e[1]!, e[7]! - e[5]!, e[11]! - e[9]!, e[15]! - e[13]!); // top
  set(4, e[3]! + e[2]!, e[7]! + e[6]!, e[11]! + e[10]!, e[15]! + e[14]!); // far
  set(5, e[3]! - e[2]!, e[7]! - e[6]!, e[11]! - e[10]!, e[15]! - e[14]!); // near

  return out;
};

/**
 * Whether the box between `min` and `max` is at least partly inside the
 * frustum. The positive-vertex test (the corner furthest along each plane's
 * normal) can only call a box outside when the whole box is behind a plane, so
 * a false negative never leaves a hole in the terrain.
 */
export const boxInFrustum = (
  min: FrustumBox,
  max: FrustumBox,
  planes: readonly FrustumPlane[],
): boolean => {
  for (let i = 0; i < PLANE_COUNT; i++) {
    const plane = planes[i];
    if (plane === undefined) continue;
    const [a, b, c, d] = plane;
    const x = a >= 0 ? max[0] : min[0];
    const y = b >= 0 ? max[1] : min[1];
    const z = c >= 0 ? max[2] : min[2];
    if (a * x + b * y + c * z + d < 0) return false;
  }
  return true;
};
