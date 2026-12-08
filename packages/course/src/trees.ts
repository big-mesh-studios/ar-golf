/** Deterministic tree placement over the baked surface. */

import { heightAt, slopeAt, surfaceAt } from "./sample";
import { Surface, type BakedCourse, type TreeSpec } from "./types";

const hash = (seed: number, x: number, z: number): number => {
  let h = seed ^ Math.imul(x, 0x27d4eb2d) ^ Math.imul(z, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

const distanceTo = (
  x: number,
  z: number,
  point: { readonly x: number; readonly z: number },
): number => Math.hypot(x - point.x, z - point.z);

/**
 * Places trees on rough ground only: never in a fairway, green, tee, bunker or
 * pond, never on a face steeper than about 25 degrees, and never within a
 * driver's width of a tee or pin. A low-frequency grove mask clusters them so
 * the course has wooded edges rather than evenly sprinkled trunks.
 */
export const placeTrees = (course: BakedCourse): TreeSpec[] => {
  const trees: TreeSpec[] = [];
  const seed = course.spec.treeSeed;
  const step = 3.4;

  for (let z = course.zMin + 4; z <= course.zMax - 4; z += step) {
    for (let x = course.xMin + 4; x <= course.xMax - 4; x += step) {
      if (trees.length >= course.spec.maxTrees) return trees;

      const ix = Math.floor((x - course.xMin) / step);
      const iz = Math.floor((z - course.zMin) / step);
      const chance = hash(seed, ix, iz);
      if (chance > 0.16) continue;

      const jitter = 2.2;
      const px = x + (hash(seed ^ 0x9e3779b9, ix, iz) - 0.5) * jitter;
      const pz = z + (hash(seed ^ 0x7f4a7c15, ix, iz) - 0.5) * jitter;

      if (surfaceAt(course, px, pz) !== Surface.Rough) continue;
      if (slopeAt(course, px, pz) > 0.4) continue;

      let tooClose = false;
      for (const hole of course.holes) {
        if (
          distanceTo(px, pz, hole.tee) < 18 ||
          distanceTo(px, pz, hole.pin) < 18
        ) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;

      // A slow grove field makes some parts of the rough wooded and others open.
      const grove =
        Math.sin(px * 0.021 + pz * 0.006) +
        Math.sin(pz * 0.027 - px * 0.004) * 0.7;
      if (grove < -0.35) continue;

      const scale = 0.78 + hash(seed ^ 0x51ed270b, ix, iz) * 0.9;
      trees.push({
        x: px,
        z: pz,
        y: heightAt(course, px, pz),
        scale,
        rotation: hash(seed ^ 0x2545f491, ix, iz) * Math.PI * 2,
        variant: Math.floor(hash(seed ^ 0x6a09e667, ix, iz) * 3),
      });
    }
  }

  return trees;
};
