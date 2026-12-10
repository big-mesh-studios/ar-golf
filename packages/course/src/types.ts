/**
 * Shared vocabulary for the golf course: the shapes a level is made of, the baked
 * result the renderer and physics consume, and the chunk mesh payload.
 *
 * Everything here is plain data. The course package is deliberately free of Solid,
 * RMSL and the DOM so a future level tool can import it directly.
 */

/** The surface a point on the course is made of. */
export const Surface = {
  Rough: 0,
  Fairway: 1,
  Green: 2,
  Tee: 3,
  Sand: 4,
  Water: 5,
} as const;

export type SurfaceId = (typeof Surface)[keyof typeof Surface];

/** A point on the horizontal course plane. */
export interface Point2 {
  readonly x: number;
  readonly z: number;
}

/** The rectangular extent of the finite course, in metres. */
export interface Bounds {
  readonly xMin: number;
  readonly xMax: number;
  readonly zMin: number;
  readonly zMax: number;
}

/** Coarse flatness-mask settings, modelled on voxelscape's `PlainsConfig`. */
export interface FlatsConfig {
  /** Seed for the flatness and plateau fields. */
  readonly seed: number;
  /** World units per flatness cell; flat patches are roughly one cell across. */
  readonly cell: number;
  /** Flatness values above this become flat land. */
  readonly threshold: number;
  /** Width of the smoothstep band around the threshold. */
  readonly edge: number;
  /** Frequency of the low-frequency plateau elevation field. */
  readonly plateauFrequency: number;
  /** Octaves of the plateau elevation field. */
  readonly plateauOctaves: number;
}

/** The layered noise that makes the landscape before golf features flatten it. */
export interface HeightConfig {
  readonly seed: number;
  readonly base: number;
  readonly amplitude: number;
  readonly frequency: number;
  readonly octaves: number;
  /** A softer, lower-frequency field used as the target for fairways and greens. */
  readonly designFrequency: number;
  readonly designAmplitude: number;
  readonly designOctaves: number;
  /** The flat-patch blend. Omit for pure rolling hills. */
  readonly flats?: FlatsConfig;
}

/** One hole: a tee, a pin, a dogleg and the widths of its features. */
export interface HoleSpec {
  readonly number: number;
  readonly par: number;
  readonly name: string;
  readonly tee: Point2;
  readonly pin: Point2;
  /** Horizontal offset of the first control point, in metres. */
  readonly dogleg: number;
  readonly fairwayHalfWidth: number;
  readonly greenRadius: number;
  readonly teeRadius: number;
}

/** A pond. The water level is derived from the baked design height. */
export interface PondSpec {
  readonly x: number;
  readonly z: number;
  readonly rx: number;
  readonly rz: number;
}

/** A shallow sand bowl. */
export interface BunkerSpec {
  readonly x: number;
  readonly z: number;
  readonly rx: number;
  readonly rz: number;
  readonly depth: number;
}

/** A placed tree, already checked against the course features. */
export interface TreeSpec {
  readonly x: number;
  readonly z: number;
  readonly y: number;
  readonly scale: number;
  readonly rotation: number;
  readonly variant: number;
}

/** The whole course definition. */
export interface CourseSpec {
  readonly seed: number;
  readonly name: string;
  readonly bounds: Bounds;
  readonly height: HeightConfig;
  readonly holes: readonly HoleSpec[];
  readonly ponds: readonly PondSpec[];
  readonly bunkers: readonly BunkerSpec[];
  readonly chunkSize: number;
  /** Vertex spacing in metres for each level of detail, coarsest last. */
  readonly lodSteps: readonly number[];
  readonly treeSeed: number;
  readonly maxTrees: number;
}

/** A hole after baking: it now carries its sampled centreline and length. */
export interface BakedHole extends HoleSpec {
  readonly centerline: readonly Point2[];
  /** Design-height profile along the centreline, in metres. */
  readonly profile: readonly number[];
  readonly length: number;
}

/** A pond after baking: it now carries its water level. */
export interface BakedPond extends PondSpec {
  readonly waterY: number;
}

/** The baked course the game reads. Heights live on a regular grid. */
export interface BakedCourse {
  readonly spec: CourseSpec;
  readonly resolution: number;
  readonly xMin: number;
  readonly zMin: number;
  readonly xMax: number;
  readonly zMax: number;
  readonly width: number;
  readonly depth: number;
  readonly heights: Float32Array;
  readonly surfaces: Uint8Array;
  readonly holes: readonly BakedHole[];
  readonly ponds: readonly BakedPond[];
  readonly trees: readonly TreeSpec[];
}

/** One chunk at one level of detail, ready to upload to a GPU. */
export interface ChunkMeshData {
  readonly chunkX: number;
  readonly chunkZ: number;
  readonly lod: number;
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  /** RGBA; alpha carries the surface id so the material can mask fairway stripes. */
  readonly colors: Uint8Array;
  readonly indices: Uint32Array;
  /** Vertices in `positions` that belong to the visible surface, before the skirts. */
  readonly mainVertexCount: number;
  /** Triangles in `indices` that belong to the visible surface, before the skirts. */
  readonly mainIndexCount: number;
}

/** Progress from the level worker. */
export interface LevelProgress {
  readonly phase: string;
  readonly done: number;
  readonly total: number;
}

/** The final payload the level worker sends to the renderer. */
export interface BakedLevel {
  readonly course: BakedCourse;
  readonly chunkMeshes: readonly ChunkMeshData[];
  readonly chunkCountX: number;
  readonly chunkCountZ: number;
}
