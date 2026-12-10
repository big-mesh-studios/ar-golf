// @vitest-environment node
import { describe, expect, it } from "vitest";
import { bakeCourse } from "./bake";
import { buildChunkMesh, chunkCount } from "./mesh";
import { PerlinNoise2D, TerrainSampler } from "./noise";
import { heightAt, normalAt, surfaceAt } from "./sample";
import { DEFAULT_COURSE } from "./spec";
import { Surface, type CourseSpec } from "./types";

/** A tiny course, so the tests bake in milliseconds instead of seconds. */
const testCourse = (): CourseSpec => ({
  seed: 12345,
  name: "Test Links",
  bounds: { xMin: -60, xMax: 60, zMin: -100, zMax: 20 },
  height: {
    seed: 12345,
    base: 6,
    amplitude: 9,
    frequency: 0.02,
    octaves: 3,
    designFrequency: 0.006,
    designAmplitude: 3,
    designOctaves: 3,
    flats: {
      seed: 7411,
      cell: 40,
      threshold: -0.05,
      edge: 0.2,
      plateauFrequency: 0.004,
      plateauOctaves: 2,
    },
  },
  holes: [
    {
      number: 1,
      par: 4,
      name: "Test Hole",
      tee: { x: 0, z: 0 },
      pin: { x: 4, z: -80 },
      dogleg: 12,
      fairwayHalfWidth: 14,
      greenRadius: 10,
      teeRadius: 5,
    },
  ],
  ponds: [{ x: -30, z: -50, rx: 10, rz: 8 }],
  bunkers: [{ x: 18, z: -70, rx: 6, rz: 4, depth: 0.6 }],
  chunkSize: 40,
  lodSteps: [2, 4, 8],
  treeSeed: 99173,
  maxTrees: 80,
});

describe("PerlinNoise2D", () => {
  it("is deterministic for a seed", () => {
    const a = new PerlinNoise2D(42);
    const b = new PerlinNoise2D(42);
    for (let i = 0; i < 50; i++) {
      const x = i * 0.37 - 12;
      const z = i * 1.13 + 5;
      expect(a.noise(x, z)).toBe(b.noise(x, z));
    }
  });

  it("outputs bounded values close to [-1, 1]", () => {
    const n = new PerlinNoise2D(7);
    for (let x = -4; x <= 4; x++) {
      for (let z = -4; z <= 4; z++) {
        expect(Math.abs(n.noise(x, z))).toBeLessThanOrEqual(1.5);
      }
    }
  });

  it("differs between seeds", () => {
    const a = new PerlinNoise2D(1);
    const b = new PerlinNoise2D(2);
    let differing = 0;
    for (let x = 0; x < 20; x++) {
      for (let z = 0; z < 20; z++) {
        if (a.noise(x + 0.37, z + 0.61) !== b.noise(x + 0.37, z + 0.61)) {
          differing++;
        }
      }
    }
    expect(differing).toBeGreaterThan(0);
  });

  it("keeps fBm bounded for any octave count", () => {
    const n = new PerlinNoise2D(12345);
    for (let octaves = 1; octaves <= 6; octaves++) {
      for (let i = 0; i < 40; i++) {
        expect(Math.abs(n.fbm(i * 0.7, i * 0.31, octaves))).toBeLessThanOrEqual(
          1.5,
        );
      }
    }
  });
});

describe("flat patches", () => {
  it("is nearly level across an always-flat cell", () => {
    const sampler = new TerrainSampler({
      ...testCourse().height,
      flats: {
        seed: 24680,
        cell: 40,
        threshold: -1.5,
        edge: 0.1,
        plateauFrequency: 0.004,
        plateauOctaves: 2,
      },
    });
    const x = 2.5 * 40;
    const z = 3.5 * 40;
    const centre = sampler.heightAt(x, z);
    for (let dx = -8; dx <= 8; dx += 4) {
      for (let dz = -8; dz <= 8; dz += 4) {
        expect(
          Math.abs(sampler.heightAt(x + dx, z + dz) - centre),
        ).toBeLessThan(4);
      }
    }
  });

  it("undulates far less than the mountain field", () => {
    const sampler = new TerrainSampler({
      ...testCourse().height,
      flats: {
        seed: 24680,
        cell: 40,
        threshold: -1.5,
        edge: 0.1,
        plateauFrequency: 0.004,
        plateauOctaves: 2,
      },
    });
    const x = 2.5 * 40;
    const z = 3.5 * 40;
    let flatSpread = 0;
    let mountainSpread = 0;
    for (let i = 0; i < 40; i++) {
      flatSpread = Math.max(
        flatSpread,
        Math.abs(sampler.heightAt(x + i, z + i) - sampler.heightAt(x, z)),
      );
      mountainSpread = Math.max(
        mountainSpread,
        Math.abs(sampler.mountainAt(x + i, z + i) - sampler.mountainAt(x, z)),
      );
    }
    expect(flatSpread).toBeLessThan(mountainSpread * 0.35);
  });

  it("matches pure mountains when the threshold can never be crossed", () => {
    const sampler = new TerrainSampler({
      ...testCourse().height,
      flats: {
        seed: 24680,
        cell: 40,
        threshold: 1.5,
        edge: 0.1,
        plateauFrequency: 0.004,
        plateauOctaves: 2,
      },
    });
    for (let i = 0; i < 100; i++) {
      const x = i * 1.7;
      const z = i * 0.9 + 5;
      expect(sampler.heightAt(x, z)).toBe(sampler.mountainAt(x, z));
    }
  });
});

describe("bakeCourse", () => {
  const course = bakeCourse(testCourse());

  it("bakes a full-resolution height and surface grid", () => {
    expect(course.width).toBe(121);
    expect(course.depth).toBe(121);
    expect(course.heights).toHaveLength(course.width * course.depth);
    expect(course.surfaces).toHaveLength(course.width * course.depth);
    for (const height of course.heights) {
      expect(Number.isFinite(height)).toBe(true);
    }
  });

  it("is deterministic for a seed", () => {
    const again = bakeCourse(testCourse());
    expect(Array.from(again.heights)).toEqual(Array.from(course.heights));
    expect(Array.from(again.surfaces)).toEqual(Array.from(course.surfaces));
    expect(again.trees).toEqual(course.trees);
  });

  it("marks the tee, green and fairway", () => {
    expect(surfaceAt(course, 0, 0)).toBe(Surface.Tee);
    expect(surfaceAt(course, 4, -80)).toBe(Surface.Green);
    const hole = course.holes[0]!;
    const halfway = hole.centerline[hole.centerline.length >> 1]!;
    expect(surfaceAt(course, halfway.x, halfway.z)).toBe(Surface.Fairway);
  });

  it("carves ponds below their water line", () => {
    const pond = course.ponds[0]!;
    expect(heightAt(course, pond.x, pond.z)).toBeLessThan(pond.waterY);
    expect(surfaceAt(course, pond.x, pond.z)).toBe(Surface.Water);
  });

  it("places sand in bunkers", () => {
    expect(surfaceAt(course, 18, -70)).toBe(Surface.Sand);
  });

  it("plants only plausible trees", () => {
    expect(course.trees.length).toBeGreaterThan(0);
    expect(course.trees.length).toBeLessThanOrEqual(testCourse().maxTrees);
    for (const tree of course.trees) {
      expect(tree.x).toBeGreaterThanOrEqual(course.xMin);
      expect(tree.x).toBeLessThanOrEqual(course.xMax);
      expect(tree.z).toBeGreaterThanOrEqual(course.zMin);
      expect(tree.z).toBeLessThanOrEqual(course.zMax);
      expect(surfaceAt(course, tree.x, tree.z)).toBe(Surface.Rough);
      expect(tree.y).toBeCloseTo(heightAt(course, tree.x, tree.z), 5);
    }
  });
});

describe("sampling", () => {
  const course = bakeCourse(testCourse());

  it("returns a unit normal that faces up", () => {
    for (let i = 0; i < 40; i++) {
      const n = normalAt(course, i * 2 - 30, -i * 2);
      expect(Math.hypot(n.x, n.y, n.z)).toBeCloseTo(1, 5);
      expect(n.y).toBeGreaterThan(0);
    }
  });

  it("clamps outside the course instead of throwing", () => {
    expect(heightAt(course, -9999, -9999)).toBe(heightAt(course, -60, -100));
    expect(heightAt(course, 9999, 9999)).toBe(heightAt(course, 60, 20));
  });
});

describe("chunk meshing", () => {
  const course = bakeCourse(testCourse());

  it("counts chunks over the finite level", () => {
    expect(chunkCount(course)).toEqual({ x: 3, z: 3 });
  });

  it("builds a denser LOD 0 than LOD 2", () => {
    const fine = buildChunkMesh(course, 0, 0, 0);
    const coarse = buildChunkMesh(course, 0, 0, 2);
    expect(fine.positions.length).toBeGreaterThan(coarse.positions.length);
    expect(fine.indices.length % 3).toBe(0);
    expect(coarse.indices.length % 3).toBe(0);
  });

  it("matches the height field at its vertices", () => {
    const mesh = buildChunkMesh(course, 1, 1, 0);
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const x = mesh.positions[i]!;
      const y = mesh.positions[i + 1]!;
      const z = mesh.positions[i + 2]!;
      const ground = heightAt(course, x, z);
      // Skirt vertices hang below the surface; the main grid is on it.
      if (y >= ground - 0.001) {
        expect(Math.abs(y - ground)).toBeLessThan(0.001);
      }
    }
  });

  it("encodes the surface id in vertex colour alpha", () => {
    const mesh = buildChunkMesh(course, 1, 1, 0);
    const alphas = new Set<number>();
    for (let i = 3; i < mesh.colors.length; i += 4) alphas.add(mesh.colors[i]!);
    expect(alphas.size).toBeGreaterThan(0);
    for (const alpha of alphas) {
      expect(alpha).toBeGreaterThanOrEqual(0);
      expect(alpha).toBeLessThanOrEqual(255);
    }
  });
});

describe("default course", () => {
  it("defines the three-hole layout", () => {
    expect(DEFAULT_COURSE.holes.map((hole) => hole.par)).toEqual([4, 4, 3]);
    expect(DEFAULT_COURSE.holes.map((hole) => hole.number)).toEqual([1, 2, 3]);
    expect(DEFAULT_COURSE.height.flats).toBeDefined();
  });

  it("keeps generous rough around the playable holes", () => {
    const { bounds, holes } = DEFAULT_COURSE;
    const padding = 75;
    for (const hole of holes) {
      for (const point of [hole.tee, hole.pin]) {
        expect(point.x - bounds.xMin).toBeGreaterThan(padding);
        expect(bounds.xMax - point.x).toBeGreaterThan(padding);
        expect(point.z - bounds.zMin).toBeGreaterThan(padding);
        expect(bounds.zMax - point.z).toBeGreaterThan(padding);
      }
    }
  });
});
