/** Builds chunk geometry for every LOD. Pure CPU work, callable from a worker. */

import { detailAt, heightAt, normalAt, surfaceAt } from "./sample";
import {
  Surface,
  type BakedCourse,
  type ChunkMeshData,
  type SurfaceId,
} from "./types";

/** Base turf/sand/water colours, before per-vertex variation. */
const PALETTE: Record<SurfaceId, readonly [number, number, number]> = {
  [Surface.Rough]: [62, 91, 54],
  [Surface.Fairway]: [83, 139, 70],
  [Surface.Green]: [119, 178, 91],
  [Surface.Tee]: [96, 152, 80],
  [Surface.Sand]: [214, 195, 143],
  [Surface.Water]: [48, 76, 68],
};

const SKIRT_DEPTH = 2.2;

const surfaceColor = (
  surface: SurfaceId,
  detail: number,
  stripe: number,
): readonly [number, number, number] => {
  const base = PALETTE[surface];
  const variation = 0.9 + detail * 0.18;
  const fairwayStripe = surface === Surface.Fairway ? 1 + stripe * 0.055 : 1;
  const factor = variation * fairwayStripe;
  return [
    Math.max(0, Math.min(255, Math.round(base[0] * factor))),
    Math.max(0, Math.min(255, Math.round(base[1] * factor))),
    Math.max(0, Math.min(255, Math.round(base[2] * factor))),
  ];
};

const writeColor = (
  colors: number[],
  color: readonly [number, number, number],
  surface: SurfaceId,
  shade = 1,
): void => {
  colors.push(
    Math.round(color[0] * shade),
    Math.round(color[1] * shade),
    Math.round(color[2] * shade),
    // Alpha carries the surface id for the shader's fairway-stripe mask.
    Math.round((surface / 10) * 255),
  );
};

export const chunkCount = (
  course: BakedCourse,
): { readonly x: number; readonly z: number } => ({
  x: Math.ceil((course.xMax - course.xMin) / course.spec.chunkSize),
  z: Math.ceil((course.zMax - course.zMin) / course.spec.chunkSize),
});

/**
 * Builds one chunk at one level of detail.
 *
 * Vertices are sampled from the baked height field, so the mesh is always the
 * same surface the physics samples. A one-ring skirt hangs below the chunk
 * boundary; it hides the T-junction cracks where two LODs meet.
 */
export const buildChunkMesh = (
  course: BakedCourse,
  chunkX: number,
  chunkZ: number,
  lod: number,
): ChunkMeshData => {
  const step =
    course.spec.lodSteps[
      Math.max(0, Math.min(lod, course.spec.lodSteps.length - 1))
    ]!;
  const x0 = course.xMin + chunkX * course.spec.chunkSize;
  const z0 = course.zMin + chunkZ * course.spec.chunkSize;
  const x1 = Math.min(course.xMax, x0 + course.spec.chunkSize);
  const z1 = Math.min(course.zMax, z0 + course.spec.chunkSize);

  const nu = Math.max(2, Math.ceil((x1 - x0) / step) + 1);
  const nv = Math.max(2, Math.ceil((z1 - z0) / step) + 1);
  const dx = nu <= 1 ? 0 : (x1 - x0) / (nu - 1);
  const dz = nv <= 1 ? 0 : (z1 - z0) / (nv - 1);

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const gridIndex = (ix: number, iz: number): number => iz * nu + ix;

  for (let iz = 0; iz < nv; iz++) {
    const z = z0 + iz * dz;
    for (let ix = 0; ix < nu; ix++) {
      const x = x0 + ix * dx;
      const h = heightAt(course, x, z);
      const n = normalAt(course, x, z);
      const surface = surfaceAt(course, x, z);
      const detail = detailAt(course, x, z);
      const stripe = Math.sin(z * 0.42) >= 0 ? 1 : -1;
      const color = surfaceColor(surface, detail, stripe);

      positions.push(x, h, z);
      normals.push(n.x, n.y, n.z);
      writeColor(colors, color, surface);
    }
  }

  for (let iz = 0; iz < nv - 1; iz++) {
    for (let ix = 0; ix < nu - 1; ix++) {
      const a = gridIndex(ix, iz);
      const b = gridIndex(ix + 1, iz);
      const c = gridIndex(ix, iz + 1);
      const d = gridIndex(ix + 1, iz + 1);
      // Double-sided material, so winding only has to be consistent for our
      // own eyes; this pair is the counter-clockwise-up one anyway.
      indices.push(a, c, b, b, c, d);
    }
  }

  const edges: (readonly [number, number])[][] = [
    Array.from({ length: nu }, (_, ix): [number, number] => [ix, 0]),
    Array.from({ length: nv }, (_, iz): [number, number] => [nu - 1, iz]),
    Array.from({ length: nu }, (_, ix): [number, number] => [
      ix,
      nv - 1,
    ]).reverse(),
    Array.from({ length: nv }, (_, iz): [number, number] => [0, iz]).reverse(),
  ];

  const mainVertexCount = positions.length / 3;
  const mainIndexCount = indices.length;

  for (const edge of edges) {
    const main: number[] = [];
    const skirt: number[] = [];
    for (const [ix, iz] of edge) {
      const index = gridIndex(ix, iz);
      main.push(index);

      const px = positions[index * 3]!;
      const py = positions[index * 3 + 1]!;
      const pz = positions[index * 3 + 2]!;
      const alpha = colors[index * 4 + 3]!;
      const skirtIndex = positions.length / 3;
      positions.push(px, py - SKIRT_DEPTH, pz);
      normals.push(0, 1, 0);
      colors.push(
        Math.round(colors[index * 4]! * 0.62),
        Math.round(colors[index * 4 + 1]! * 0.62),
        Math.round(colors[index * 4 + 2]! * 0.62),
        alpha,
      );
      skirt.push(skirtIndex);
    }

    for (let i = 1; i < main.length; i++) {
      const a = main[i - 1]!;
      const b = main[i]!;
      const sa = skirt[i - 1]!;
      const sb = skirt[i]!;
      indices.push(a, sa, b, b, sa, sb);
    }
  }

  return {
    chunkX,
    chunkZ,
    lod,
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    colors: new Uint8Array(colors),
    indices: new Uint32Array(indices),
    mainVertexCount,
    mainIndexCount,
  };
};
