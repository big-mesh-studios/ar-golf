/**
 * Cuts a real cup into the terrain mesh at every pin.
 *
 * The cup used to be a dark disc laid over the grass. A ball cannot fall into
 * a decal, so each green chunk has a small cylinder subtracted from it with
 * `@random-mesh/rmsl-bvh-csg`: the result is an actual open cup with grassy
 * rim, dark walls and a floor. The flag pole still stands at its centre.
 *
 * The cut is done on the main surface only; the chunk's skirt triangles are
 * appended back afterwards, because the physics collider is built from this
 * same data and must not collide with the skirt walls under the seams.
 */

import {
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  MeshBasicMaterial,
} from "@random-mesh/rmsl/scene";
import { Brush, Evaluator, SUBTRACTION } from "@random-mesh/rmsl-bvh-csg";
import {
  heightAt,
  type BakedCourse,
  type ChunkMeshData,
  type Point2,
} from "@ar-golf/course";
import { CUP_DEPTH, CUP_RADIUS } from "./cup";

const CUT_LIP = 0.9;
const CUT_SEGMENTS = 24;
/** Freshly cut soil and shadow inside the cup. */
const CUT_COLOUR = [44, 38, 31] as const;

const chunkBounds = (
  course: BakedCourse,
  data: ChunkMeshData,
): { x0: number; x1: number; z0: number; z1: number } => {
  const size = course.spec.chunkSize;
  const x0 = course.xMin + data.chunkX * size;
  const z0 = course.zMin + data.chunkZ * size;
  return {
    x0,
    x1: Math.min(course.xMax, x0 + size),
    z0,
    z1: Math.min(course.zMax, z0 + size),
  };
};

const overlapsChunk = (
  bounds: { x0: number; x1: number; z0: number; z1: number },
  pin: Point2,
): boolean => {
  const dx = Math.max(bounds.x0 - pin.x, 0, pin.x - bounds.x1);
  const dz = Math.max(bounds.z0 - pin.z, 0, pin.z - bounds.z1);
  return Math.hypot(dx, dz) <= CUP_RADIUS;
};

const cutterFor = (course: BakedCourse, pin: Point2): Brush => {
  const ground = heightAt(course, pin.x, pin.z);
  const top = ground + CUT_LIP;
  const bottom = ground - CUP_DEPTH;
  const geometry = new CylinderGeometry(
    CUP_RADIUS,
    CUP_RADIUS,
    top - bottom,
    CUT_SEGMENTS,
  );
  const position = geometry.getAttribute("position");
  if (position === undefined) throw new Error("cup cutter has no positions");
  const count = position.count;
  const colours = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) {
    colours[i * 4] = CUT_COLOUR[0];
    colours[i * 4 + 1] = CUT_COLOUR[1];
    colours[i * 4 + 2] = CUT_COLOUR[2];
    // Alpha 0 is rough: no fairway stripes inside the cup.
    colours[i * 4 + 3] = 0;
  }
  geometry.setAttribute(
    "colour",
    new BufferAttribute(colours, 4, true, "vertex"),
  );

  const brush = new Brush(geometry, new MeshBasicMaterial());
  brush.position.set(pin.x, (top + bottom) / 2, pin.z);
  brush.updateMatrixWorld(true);
  return brush;
};

/** The main surface as an indexed geometry, without the skirt triangles. */
const surfaceGeometry = (data: ChunkMeshData): BufferGeometry => {
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new BufferAttribute(
      data.positions.slice(0, data.mainVertexCount * 3),
      3,
      false,
      "vertex",
    ),
  );
  geometry.setAttribute(
    "normal",
    new BufferAttribute(
      data.normals.slice(0, data.mainVertexCount * 3),
      3,
      false,
      "vertex",
    ),
  );
  geometry.setAttribute(
    "colour",
    new BufferAttribute(
      data.colors.slice(0, data.mainVertexCount * 4),
      4,
      true,
      "vertex",
    ),
  );
  geometry.setIndex(
    new BufferAttribute(data.indices.slice(0, data.mainIndexCount), 1),
  );
  return geometry;
};

/**
 * Returns `data` unchanged unless this is an LOD-0 chunk with a cup in (or
 * touching) it. The caller sends the result to both the renderer and the
 * physics collider.
 */
export const cutCupHoles = (
  data: ChunkMeshData,
  course: BakedCourse,
): ChunkMeshData => {
  if (data.lod !== 0) return data;
  const bounds = chunkBounds(course, data);
  const pins = course.holes.filter((hole) => overlapsChunk(bounds, hole.pin));
  if (pins.length === 0) return data;

  const evaluator = new Evaluator();
  evaluator.attributes = ["position", "normal", "colour"];
  let mesh: Brush = new Brush(surfaceGeometry(data), new MeshBasicMaterial());
  for (const hole of pins) {
    mesh = evaluator.evaluate(
      mesh,
      cutterFor(course, hole.pin),
      SUBTRACTION,
    ) as Brush;
  }

  const position = mesh.geometry.getAttribute("position");
  const normal = mesh.geometry.getAttribute("normal");
  const colour = mesh.geometry.getAttribute("colour");
  const index = mesh.geometry.index;
  if (
    position === undefined ||
    normal === undefined ||
    colour === undefined ||
    index === null
  ) {
    throw new Error("cup cut lost an attribute");
  }

  const mainVertexCount = position.count;
  const mainIndexCount = index.count;

  // Put the original skirts back after the cut. Their *positions* are outside
  // the cut, but the CSG pass renumbers vertices, so match each original
  // boundary vertex to its copy in the result by position and remap.
  const skirtPositions = data.positions.subarray(data.mainVertexCount * 3);
  const skirtNormals = data.normals.subarray(data.mainVertexCount * 3);
  const skirtColours = data.colors.subarray(data.mainVertexCount * 4);
  const skirtIndices = data.indices.subarray(data.mainIndexCount);

  const resultPositions = position.array as Float32Array;
  const keyOf = (x: number, y: number, z: number): string =>
    `${Math.round(x * 1e3)},${Math.round(y * 1e3)},${Math.round(z * 1e3)}`;
  const resultVertexAt = new Map<string, number>();
  for (let i = 0; i < mainVertexCount; i++) {
    const key = keyOf(
      resultPositions[i * 3]!,
      resultPositions[i * 3 + 1]!,
      resultPositions[i * 3 + 2]!,
    );
    if (!resultVertexAt.has(key)) resultVertexAt.set(key, i);
  }
  const remap = (sourceIndex: number): number => {
    if (sourceIndex >= data.mainVertexCount) {
      return mainVertexCount + (sourceIndex - data.mainVertexCount);
    }
    const key = keyOf(
      data.positions[sourceIndex * 3]!,
      data.positions[sourceIndex * 3 + 1]!,
      data.positions[sourceIndex * 3 + 2]!,
    );
    return resultVertexAt.get(key) ?? sourceIndex;
  };

  const positions = new Float32Array(
    mainVertexCount * 3 + skirtPositions.length,
  );
  positions.set(position.array as Float32Array, 0);
  positions.set(skirtPositions, mainVertexCount * 3);

  const normals = new Float32Array(mainVertexCount * 3 + skirtNormals.length);
  normals.set(normal.array as Float32Array, 0);
  normals.set(skirtNormals, mainVertexCount * 3);

  const colors = new Uint8Array(mainVertexCount * 4 + skirtColours.length);
  colors.set(colour.array as Uint8Array, 0);
  colors.set(skirtColours, mainVertexCount * 4);

  const indices = new Uint32Array(mainIndexCount + skirtIndices.length);
  indices.set(index.array as Uint32Array, 0);
  for (let i = 0; i < skirtIndices.length; i++) {
    indices[mainIndexCount + i] = remap(skirtIndices[i]!);
  }

  return {
    chunkX: data.chunkX,
    chunkZ: data.chunkZ,
    lod: data.lod,
    positions,
    normals,
    colors,
    indices,
    mainVertexCount,
    mainIndexCount,
  };
};
