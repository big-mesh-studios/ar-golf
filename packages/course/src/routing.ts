/** Hole routing: the Bézier centreline and the distance queries built on it. */

import type { HoleSpec, Point2 } from "./types";

export interface NearestOnPolyline {
  readonly distance: number;
  readonly x: number;
  readonly z: number;
  readonly index: number;
  /** Fraction along the segment that was nearest, 0…1. */
  readonly t: number;
}

const cubic = (
  a: number,
  b: number,
  c: number,
  d: number,
  t: number,
): number => {
  const u = 1 - t;
  return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
};

/**
 * The sampled centreline of a hole: a cubic Bézier from the tee to the pin, with
 * two control points that make the dogleg and arrive at the green at an angle.
 */
export const holeCenterline = (
  hole: HoleSpec,
  samples = 72,
): readonly Point2[] => {
  const dx = hole.pin.x - hole.tee.x;
  const dz = hole.pin.z - hole.tee.z;
  const length = Math.hypot(dx, dz);
  const forwardX = length === 0 ? 0 : dx / length;
  const forwardZ = length === 0 ? -1 : dz / length;

  const p1 = {
    x: hole.tee.x + forwardX * length * 0.34 + hole.dogleg,
    z: hole.tee.z + forwardZ * length * 0.34,
  };
  const p2 = {
    x: hole.pin.x - forwardX * length * 0.3 - hole.dogleg * 0.38,
    z: hole.pin.z - forwardZ * length * 0.3,
  };

  const points: Point2[] = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    points.push({
      x: cubic(hole.tee.x, p1.x, p2.x, hole.pin.x, t),
      z: cubic(hole.tee.z, p1.z, p2.z, hole.pin.z, t),
    });
  }
  return points;
};

/** The length of a polyline through the given points. */
export const polylineLength = (points: readonly Point2[]): number => {
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    length += Math.hypot(
      points[i]!.x - points[i - 1]!.x,
      points[i]!.z - points[i - 1]!.z,
    );
  }
  return length;
};

/** The nearest point on a polyline, and how far away it is. */
export const nearestOnPolyline = (
  points: readonly Point2[],
  x: number,
  z: number,
): NearestOnPolyline => {
  let best: NearestOnPolyline = {
    distance: Infinity,
    x: points[0]?.x ?? x,
    z: points[0]?.z ?? z,
    index: 0,
    t: 0,
  };

  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const ax = b.x - a.x;
    const az = b.z - a.z;
    const lengthSq = ax * ax + az * az;
    const t =
      lengthSq === 0
        ? 0
        : Math.max(
            0,
            Math.min(1, ((x - a.x) * ax + (z - a.z) * az) / lengthSq),
          );
    const px = a.x + ax * t;
    const pz = a.z + az * t;
    const distance = Math.hypot(x - px, z - pz);
    if (distance < best.distance) {
      best = { distance, x: px, z: pz, index: i - 1, t };
    }
  }

  return best;
};

/** The distance from a point to a hole's centreline. */
export const distanceToHole = (
  hole: HoleSpec & { readonly centerline: readonly Point2[] },
  x: number,
  z: number,
): number => nearestOnPolyline(hole.centerline, x, z).distance;
