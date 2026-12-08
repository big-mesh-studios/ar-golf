/**
 * Seeded Perlin noise and the layered height field the course is built on.
 *
 * The flat-patch blend is adapted from `big-mesh-studios/apps/voxelscape`'s
 * `src/world/noise.ts`: a coarse flatness mask, a much lower-frequency plateau
 * elevation, and a smoothstep band that blends the mountain height toward the
 * plateau. Sampling both coarse fields bilinearly in cell space is what gives a
 * flat meadow a soft coastline instead of a stepped one.
 */

import type { FlatsConfig, HeightConfig } from "./types";

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/** Classic seeded 2D Perlin noise. */
export class PerlinNoise2D {
  private readonly perm: number[] = [];

  constructor(seed = 0) {
    const p: number[] = [];
    for (let i = 0; i < 256; i++) p[i] = i;

    let n = seed >>> 0;
    for (let i = 255; i > 0; i--) {
      n = (n * 1103515245 + 12345) & 0x7fffffff;
      const j = n % (i + 1);
      const swap = p[i]!;
      p[i] = p[j]!;
      p[j] = swap;
    }

    for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255]!;
  }

  private fade(t: number): number {
    return t * t * t * (t * (t * 6 - 15) + 10);
  }

  private grad(hash: number, x: number, z: number): number {
    const h = hash & 3;
    const u = h < 2 ? x : z;
    const v = h < 2 ? z : x;
    return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
  }

  /** Noise in roughly `[-1, 1]`. */
  noise(x: number, z: number): number {
    const xi = Math.floor(x);
    const zi = Math.floor(z);
    const X = xi & 255;
    const Z = zi & 255;
    const xf = x - xi;
    const zf = z - zi;
    const u = this.fade(xf);
    const v = this.fade(zf);

    const A = this.perm[X]! + Z;
    const B = this.perm[X + 1]! + Z;

    return lerp(
      lerp(
        this.grad(this.perm[A]!, xf, zf),
        this.grad(this.perm[B]!, xf - 1, zf),
        u,
      ),
      lerp(
        this.grad(this.perm[A + 1]!, xf, zf - 1),
        this.grad(this.perm[B + 1]!, xf - 1, zf - 1),
        u,
      ),
      v,
    );
  }

  /** Fractal Brownian motion in roughly `[-1, 1]`. */
  fbm(x: number, z: number, octaves = 4): number {
    let value = 0;
    let amplitude = 1;
    let frequency = 1;
    let maxValue = 0;

    for (let i = 0; i < octaves; i++) {
      if (amplitude < 0.001) break;
      value += amplitude * this.noise(x * frequency, z * frequency);
      maxValue += amplitude;
      amplitude *= 0.5;
      frequency *= 2;
    }

    return maxValue === 0 ? 0 : value / maxValue;
  }
}

/**
 * Bilinear interpolation of four neighbouring cell values.
 *
 * The flatness and plateau fields are defined per coarse cell, but a point
 * almost never lands exactly on a cell centre. Bilinear sampling is what keeps
 * a plateau's edge smooth across the cell boundary.
 */
export const bilinearCellField = (
  fx: number,
  fz: number,
  atCell: (cx: number, cz: number) => number,
): number => {
  const cx0 = Math.floor(fx);
  const cz0 = Math.floor(fz);
  const tx = fx - cx0;
  const tz = fz - cz0;
  const c00 = atCell(cx0, cz0);
  const c10 = atCell(cx0 + 1, cz0);
  const c01 = atCell(cx0, cz0 + 1);
  const c11 = atCell(cx0 + 1, cz0 + 1);
  return lerp(lerp(c00, c10, tx), lerp(c01, c11, tx), tz);
};

/** The three noise layers, sampled without the per-call construction cost. */
export class TerrainSampler {
  private readonly mountain: PerlinNoise2D;
  private readonly design: PerlinNoise2D;
  private readonly flatness: PerlinNoise2D | undefined;
  private readonly flatnessCells = new Map<string, number>();
  private readonly plateauCells = new Map<string, number>();

  constructor(readonly config: HeightConfig) {
    this.mountain = new PerlinNoise2D(config.seed);
    this.design = new PerlinNoise2D(config.seed ^ 0x5f3759df);
    if (config.flats !== undefined) {
      this.flatness = new PerlinNoise2D(config.flats.seed);
    }
  }

  /** The rolling mountain field, before any plateau blending. */
  mountainAt(x: number, z: number): number {
    return (
      this.config.base +
      this.mountain.fbm(
        x * this.config.frequency,
        z * this.config.frequency,
        this.config.octaves,
      ) *
        this.config.amplitude
    );
  }

  /** The soft low-frequency surface fairways and greens flatten toward. */
  designAt(x: number, z: number): number {
    return (
      this.config.base +
      this.design.fbm(
        x * this.config.designFrequency,
        z * this.config.designFrequency,
        this.config.designOctaves,
      ) *
        this.config.designAmplitude
    );
  }

  /** The coarse flatness mask, in roughly `[-1, 1]`. */
  flatnessAt(x: number, z: number): number {
    const flats = this.config.flats;
    if (flats === undefined) return -1;
    return bilinearCellField(x / flats.cell, z / flats.cell, (cx, cz) =>
      this.flatnessCell(flats, cx, cz),
    );
  }

  /** The low-frequency plateau elevation for a cell. */
  private plateauAtCell(flats: FlatsConfig, cx: number, cz: number): number {
    return (
      this.config.base +
      this.mountain.fbm(
        (cx + 0.5) * flats.cell * flats.plateauFrequency,
        (cz + 0.5) * flats.cell * flats.plateauFrequency,
        flats.plateauOctaves,
      ) *
        this.config.amplitude
    );
  }

  private flatnessCell(flats: FlatsConfig, cx: number, cz: number): number {
    const key = `${cx},${cz}`;
    let value = this.flatnessCells.get(key);
    if (value === undefined) {
      // Sample at the cell centre: this Perlin implementation is zero at exact
      // integer lattice points, which would erase the whole mask.
      value = this.flatness!.noise(cx + 0.5, cz + 0.5);
      this.flatnessCells.set(key, value);
    }
    return value;
  }

  private plateauCell(flats: FlatsConfig, cx: number, cz: number): number {
    const key = `${cx},${cz}`;
    let value = this.plateauCells.get(key);
    if (value === undefined) {
      value = this.plateauAtCell(flats, cx, cz);
      this.plateauCells.set(key, value);
    }
    return value;
  }

  /** The final mountain/plateau height, before golf features alter it. */
  heightAt(x: number, z: number): number {
    const mountain = this.mountainAt(x, z);
    const flats = this.config.flats;
    if (flats === undefined) return mountain;

    const fx = x / flats.cell;
    const fz = z / flats.cell;
    const flatness = bilinearCellField(fx, fz, (cx, cz) =>
      this.flatnessCell(flats, cx, cz),
    );
    const plateau = bilinearCellField(fx, fz, (cx, cz) =>
      this.plateauCell(flats, cx, cz),
    );
    const blend = smoothstep(
      flats.threshold - flats.edge,
      flats.threshold + flats.edge,
      flatness,
    );
    return lerp(mountain, plateau, blend);
  }
}
