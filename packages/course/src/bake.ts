/** Bakes the course specification into the height/surface grid the game reads. */

import { TerrainSampler } from "./noise";
import { holeCenterline, nearestOnPolyline, polylineLength } from "./routing";
import { placeTrees } from "./trees";
import {
  Surface,
  type BakedCourse,
  type BakedHole,
  type BakedPond,
  type CourseSpec,
  type LevelProgress,
  type SurfaceId,
} from "./types";

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/** Normalised distance from a point to the rim of an ellipse: 1 is the rim. */
const ellipseDistance = (
  x: number,
  z: number,
  cx: number,
  cz: number,
  rx: number,
  rz: number,
): number => Math.hypot((x - cx) / rx, (z - cz) / rz);

const bakeHoles = (spec: CourseSpec, sampler: TerrainSampler): BakedHole[] =>
  spec.holes.map((hole) => {
    const centerline = holeCenterline(hole);
    return {
      ...hole,
      centerline,
      profile: centerline.map((p) => sampler.designAt(p.x, p.z)),
      length: polylineLength(centerline),
    };
  });

/**
 * Bakes a course.
 *
 * The grid resolution is one metre. That is fine enough for a 2-metre LOD-0
 * mesh and cheap enough to sample for ball physics every frame.
 */
export const bakeCourse = (
  spec: CourseSpec,
  onProgress?: (progress: LevelProgress) => void,
): BakedCourse => {
  const resolution = 1;
  const xMin = spec.bounds.xMin;
  const zMin = spec.bounds.zMin;
  const xMax = spec.bounds.xMax;
  const zMax = spec.bounds.zMax;
  const width = Math.round((xMax - xMin) / resolution) + 1;
  const depth = Math.round((zMax - zMin) / resolution) + 1;

  const sampler = new TerrainSampler(spec.height);
  const holes = bakeHoles(spec, sampler);
  const ponds: BakedPond[] = spec.ponds.map((pond) => ({
    ...pond,
    waterY: sampler.designAt(pond.x, pond.z) - 0.45,
  }));

  const heights = new Float32Array(width * depth);
  const surfaces = new Uint8Array(width * depth);
  const total = width * depth;

  for (let iz = 0; iz < depth; iz++) {
    const z = zMin + iz * resolution;
    for (let ix = 0; ix < width; ix++) {
      const x = xMin + ix * resolution;
      let height = sampler.heightAt(x, z);
      let surface: SurfaceId = Surface.Rough;

      // Fairway, green and tee flattening. The nearest hole decides the target,
      // which is what makes a dogleg share one continuous corridor.
      let nearestHole: BakedHole | undefined;
      let nearestDistance = Infinity;
      let nearestX = x;
      let nearestZ = z;
      for (const hole of holes) {
        const near = nearestOnPolyline(hole.centerline, x, z);
        if (near.distance < nearestDistance) {
          nearestDistance = near.distance;
          nearestHole = hole;
          nearestX = near.x;
          nearestZ = near.z;
        }
      }

      if (nearestHole !== undefined) {
        const fairMask =
          1 -
          smoothstep(
            nearestHole.fairwayHalfWidth - 3,
            nearestHole.fairwayHalfWidth + 7,
            nearestDistance,
          );
        if (fairMask > 0.001) {
          const target = lerp(
            height,
            sampler.designAt(nearestX, nearestZ),
            0.86,
          );
          height = lerp(height, target, fairMask * 0.92);
          if (fairMask > 0.42) surface = Surface.Fairway;
        }

        const greenDistance = Math.hypot(
          x - nearestHole.pin.x,
          z - nearestHole.pin.z,
        );
        const greenMask =
          1 -
          smoothstep(
            nearestHole.greenRadius - 2,
            nearestHole.greenRadius + 5,
            greenDistance,
          );
        if (greenMask > 0.001) {
          const greenHeight =
            nearestHole.profile[nearestHole.profile.length - 1] ??
            sampler.designAt(nearestHole.pin.x, nearestHole.pin.z);
          // Keep the green readable but calm near the cup so a good shot can
          // settle instead of wandering off the slope.
          const cupFlat = 1 - smoothstep(0, 4.5, greenDistance);
          const slopeScale = lerp(0.006, 0, cupFlat);
          const target =
            greenHeight +
            (x - nearestHole.pin.x) * slopeScale +
            (z - nearestHole.pin.z) * slopeScale * 0.65;
          height = lerp(height, target, greenMask * (0.97 + cupFlat * 0.03));
          if (greenMask > 0.55) surface = Surface.Green;
        }

        const teeDistance = Math.hypot(
          x - nearestHole.tee.x,
          z - nearestHole.tee.z,
        );
        const teeMask =
          1 -
          smoothstep(
            nearestHole.teeRadius - 1,
            nearestHole.teeRadius + 4,
            teeDistance,
          );
        if (teeMask > 0.001) {
          const target = sampler.designAt(nearestHole.tee.x, nearestHole.tee.z);
          height = lerp(height, target, teeMask * 0.96);
          if (teeMask > 0.6) surface = Surface.Tee;
        }
      }

      // Bunkers are shallow bowls cut out of whatever lies underneath.
      for (const bunker of spec.bunkers) {
        const d = ellipseDistance(
          x,
          z,
          bunker.x,
          bunker.z,
          bunker.rx,
          bunker.rz,
        );
        if (d > 1.25) continue;
        const mask = 1 - smoothstep(0.8, 1.2, d);
        height = lerp(height, height - bunker.depth, mask * 0.85);
        if (d < 1.0 && mask > 0.45) surface = Surface.Sand;
      }

      // Ponds last, so water wins over any feature it overlaps.
      for (const pond of ponds) {
        const d = ellipseDistance(x, z, pond.x, pond.z, pond.rx, pond.rz);
        if (d > 1.2) continue;
        const mask = 1 - smoothstep(0.85, 1.2, d);
        const target = pond.waterY - 2.4;
        height = lerp(height, target, mask);
        if (d < 1.02) surface = Surface.Water;
      }

      const index = iz * width + ix;
      heights[index] = height;
      surfaces[index] = surface;
    }

    if (onProgress !== undefined && (iz % 4 === 0 || iz === depth - 1)) {
      onProgress({
        phase: "Baking height field",
        done: (iz + 1) * width,
        total,
      });
    }
  }

  const course: BakedCourse = {
    spec,
    resolution,
    xMin,
    zMin,
    xMax,
    zMax,
    width,
    depth,
    heights,
    surfaces,
    holes,
    ponds,
    trees: [],
  };

  onProgress?.({ phase: "Planting trees", done: 0, total: 1 });
  const trees = placeTrees(course);
  onProgress?.({ phase: "Planting trees", done: 1, total: 1 });

  return { ...course, trees };
};
