/**
 * The inside of a cup: a short dark liner that closes the opening the CSG cut
 * makes in the terrain sheet. Real cups have one too; here it also gives the
 * physics collider a floor to rest the ball on.
 */

import { heightAt, type BakedCourse, type Point2 } from "@ar-golf/course";

/** Matches the old painted cup, so the flag and hole sizes still line up. */
export const CUP_RADIUS = 0.5;
/** Deep enough for the ball to drop below the grass line. */
export const CUP_DEPTH = 0.4;
const LINER_RADIUS = CUP_RADIUS + 0.01;
const SEGMENTS = 24;

export interface CupMesh {
  /** World-space positions. */
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  /** World-space indices. */
  readonly indices: Uint32Array;
}

/** A liner mesh for the cup at `pin`, in world space. */
export const cupLiner = (course: BakedCourse, pin: Point2): CupMesh => {
  const ground = heightAt(course, pin.x, pin.z);
  const top = ground + 0.02;
  const bottom = ground - CUP_DEPTH;

  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < SEGMENTS; i++) {
    const angle = (i / SEGMENTS) * Math.PI * 2;
    const x = Math.cos(angle) * LINER_RADIUS;
    const z = Math.sin(angle) * LINER_RADIUS;
    positions.push(pin.x + x, top, pin.z + z);
    positions.push(pin.x + x, bottom, pin.z + z);
    // Facing out of the wall; the liner is drawn double-sided.
    normals.push(Math.cos(angle), 0, Math.sin(angle));
    normals.push(Math.cos(angle), 0, Math.sin(angle));
  }

  for (let i = 0; i < SEGMENTS; i++) {
    const next = (i + 1) % SEGMENTS;
    const a = i * 2;
    const b = i * 2 + 1;
    const c = next * 2;
    const d = next * 2 + 1;
    indices.push(a, b, c, c, b, d);
  }

  const floor = positions.length / 3;
  positions.push(pin.x, bottom, pin.z);
  normals.push(0, 1, 0);
  for (let i = 0; i < SEGMENTS; i++) {
    const next = (i + 1) % SEGMENTS;
    indices.push(floor, i * 2 + 1, next * 2 + 1);
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: new Uint32Array(indices),
  };
};
