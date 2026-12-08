/** Queries over a baked course: heights, normals, surfaces and water. */

import type { BakedCourse, BakedPond, SurfaceId } from "./types";
import { Surface } from "./types";

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

const clamp = (v: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, v));

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

export const inBounds = (course: BakedCourse, x: number, z: number): boolean =>
  x >= course.xMin && x <= course.xMax && z >= course.zMin && z <= course.zMax;

/** Bilinear height at a world point, clamped at the course edges. */
export const heightAt = (course: BakedCourse, x: number, z: number): number => {
  const fx = clamp((x - course.xMin) / course.resolution, 0, course.width - 1);
  const fz = clamp((z - course.zMin) / course.resolution, 0, course.depth - 1);
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const ix1 = Math.min(ix + 1, course.width - 1);
  const iz1 = Math.min(iz + 1, course.depth - 1);
  const tx = fx - ix;
  const tz = fz - iz;

  const h00 = course.heights[iz * course.width + ix]!;
  const h10 = course.heights[iz * course.width + ix1]!;
  const h01 = course.heights[iz1 * course.width + ix]!;
  const h11 = course.heights[iz1 * course.width + ix1]!;
  const top = h00 + (h10 - h00) * tx;
  const bottom = h01 + (h11 - h01) * tx;
  return top + (bottom - top) * tz;
};

/** Nearest grid cell's surface. Surfaces are not continuous, so nearest is right. */
export const surfaceAt = (
  course: BakedCourse,
  x: number,
  z: number,
): SurfaceId => {
  const ix = clamp(
    Math.round((x - course.xMin) / course.resolution),
    0,
    course.width - 1,
  );
  const iz = clamp(
    Math.round((z - course.zMin) / course.resolution),
    0,
    course.depth - 1,
  );
  return (course.surfaces[iz * course.width + ix] ??
    Surface.Rough) as SurfaceId;
};

/** Terrain normal from central differences of the height field. */
export const normalAt = (course: BakedCourse, x: number, z: number): Vec3 => {
  const e = Math.max(0.5, course.resolution);
  const dx = heightAt(course, x + e, z) - heightAt(course, x - e, z);
  const dz = heightAt(course, x, z + e) - heightAt(course, x, z - e);
  const nx = -dx / (2 * e);
  const nz = -dz / (2 * e);
  const length = Math.hypot(nx, 1, nz);
  return { x: nx / length, y: 1 / length, z: nz / length };
};

/** 0 for level ground, rising toward 1 for a vertical face. */
export const slopeAt = (course: BakedCourse, x: number, z: number): number => {
  const normal = normalAt(course, x, z);
  return 1 - normal.y;
};

/** The pond containing a point, if any. */
export const pondAt = (
  course: BakedCourse,
  x: number,
  z: number,
): BakedPond | undefined => {
  for (const pond of course.ponds) {
    const dx = (x - pond.x) / pond.rx;
    const dz = (z - pond.z) / pond.rz;
    if (dx * dx + dz * dz <= 1) return pond;
  }
  return undefined;
};

/** Whether a point is inside a pond at or below the water line. */
export const isWaterAt = (
  course: BakedCourse,
  x: number,
  z: number,
  y = -Infinity,
): boolean => {
  const pond = pondAt(course, x, z);
  return pond !== undefined && y <= pond.waterY;
};

/** A point just outside a pond, for a penalty drop. */
export const nearestDryPoint = (
  course: BakedCourse,
  x: number,
  z: number,
): Vec3 => {
  const pond = pondAt(course, x, z);
  if (pond === undefined) {
    return { x, y: heightAt(course, x, z), z };
  }

  let dx = x - pond.x;
  let dz = z - pond.z;
  if (Math.hypot(dx, dz) < 1e-3) {
    dx = 1;
    dz = 0;
  }
  const angle = Math.atan2(dz, dx);

  // Walk outward along the ray until the surface is dry ground. A handful of
  // steps is enough because the pond is an ellipse and the drop starts on it.
  for (let step = 1; step <= 8; step++) {
    const scale = 1.02 + step * 0.06;
    const px = pond.x + Math.cos(angle) * pond.rx * scale;
    const pz = pond.z + Math.sin(angle) * pond.rz * scale;
    if (surfaceAt(course, px, pz) !== Surface.Water) {
      return { x: px, y: heightAt(course, px, pz), z: pz };
    }
  }

  return {
    x: pond.x + pond.rx * 1.5,
    y: heightAt(course, pond.x + pond.rx * 1.5, pond.z),
    z: pond.z,
  };
};

/** The water level of the pond nearest a point, if the point is in one. */
export const waterLevelAt = (
  course: BakedCourse,
  x: number,
  z: number,
): number | undefined => pondAt(course, x, z)?.waterY;

/** The pin of a hole by its 1-based number. */
export const pinOf = (course: BakedCourse, holeNumber: number) =>
  course.holes.find((hole) => hole.number === holeNumber)?.pin;

/** The tee of a hole by its 1-based number. */
export const teeOf = (course: BakedCourse, holeNumber: number) =>
  course.holes.find((hole) => hole.number === holeNumber)?.tee;

/** A smooth value useful for colour variation, in `[0, 1]`. */
export const detailAt = (course: BakedCourse, x: number, z: number): number => {
  const a = Math.sin(x * 0.37 + z * 0.19) * 0.5 + 0.5;
  const b = Math.sin(x * 1.13 - z * 0.71) * 0.5 + 0.5;
  return smoothstep(0.15, 0.85, a * 0.65 + b * 0.35);
};
