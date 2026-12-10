/**
 * The edge of the world: a rocky mesa apron, a boundary fence and a few
 * buildings on the shelf beyond it.
 *
 * The course is a finite plateau. Without anything at the rim the grass simply
 * stops and the sky shows through underneath, which reads as unfinished. The
 * apron keeps the ground going: a flat terrace just outside the fence, a rocky
 * face below it, then a wide lower plain that fades into the same haze as the
 * terrain. The fence and buildings give the plateau a clear edge without
 * walling the player in.
 */

import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  ConeGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  Quaternion,
  Vector3,
} from "@random-mesh/rmsl/scene";
import {
  detailAt,
  heightAt,
  normalAt,
  type BakedCourse,
} from "@ar-golf/course";
import type { TerrainMaterial } from "../render/terrain-material";

export interface BoundaryView {
  readonly group: Group;
  readonly geometries: readonly BufferGeometry[];
}

const Y_AXIS = new Vector3(0, 1, 0);
const Z_AXIS = new Vector3(0, 0, 1);

/** Deterministic value in [0, 1) from two integers. */
const hash = (a: number, b: number): number => {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x27d4eb2d);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

interface RimPoint {
  readonly x: number;
  readonly z: number;
  /** Unit horizontal direction pointing away from the course. */
  readonly outX: number;
  readonly outZ: number;
  /** Terrain height on the course boundary. */
  readonly y: number;
}

/** The course outline, sampled finely enough to match the terrain edge. */
const rimPoints = (course: BakedCourse, spacing = 2): RimPoint[] => {
  const { xMin, xMax, zMin, zMax } = course;
  const points: RimPoint[] = [];

  const run = (
    fromX: number,
    fromZ: number,
    toX: number,
    toZ: number,
    outX: number,
    outZ: number,
  ): void => {
    const length = Math.hypot(toX - fromX, toZ - fromZ);
    const steps = Math.max(1, Math.round(length / spacing));
    for (let i = 0; i < steps; i++) {
      const t = i / steps;
      const x = fromX + (toX - fromX) * t;
      const z = fromZ + (toZ - fromZ) * t;
      points.push({ x, z, outX, outZ, y: heightAt(course, x, z) });
    }
  };

  run(xMin, zMin, xMax, zMin, 0, -1);
  run(xMax, zMin, xMax, zMax, 1, 0);
  run(xMax, zMax, xMin, zMax, 0, 1);
  run(xMin, zMax, xMin, zMin, -1, 0);
  return points;
};

interface RimRing {
  /** Metres outward from the boundary. */
  readonly out: number;
  /** Metres below the boundary height at that point. */
  readonly drop: number;
  /** How much the outward distance and height may wobble. */
  readonly rough: number;
  /** RGB at the ring, before per-vertex variation. */
  readonly colour: readonly [number, number, number];
}

const RINGS: readonly RimRing[] = [
  { out: 0, drop: 0, rough: 0, colour: [62, 91, 54] },
  { out: 14, drop: 0.7, rough: 0.7, colour: [76, 90, 61] },
  { out: 22, drop: 8.5, rough: 2.2, colour: [112, 101, 84] },
  { out: 40, drop: 13.5, rough: 4, colour: [96, 87, 73] },
  { out: 90, drop: 16.5, rough: 7, colour: [72, 82, 63] },
  { out: 340, drop: 24, rough: 8, colour: [54, 72, 70] },
];

/** Builds the plateau apron as one mesh sharing the terrain material. */
const buildApron = (course: BakedCourse): BufferGeometry => {
  const rim = rimPoints(course);
  const positions: number[] = [];
  const colours: number[] = [];
  const indices: number[] = [];

  const vertex = (ring: RimRing, index: number, point: RimPoint): number => {
    const wobbleOut = (hash(index, ring.out + 7) - 0.5) * ring.rough;
    const wobbleDown =
      ring.out === 0 ? 0 : (hash(index, ring.out + 19) - 0.5) * ring.rough;
    const out = Math.max(0, ring.out + wobbleOut);
    // Every ring follows the boundary height down, so the outer plain rolls
    // gently with the terrain instead of having to meet one fixed elevation.
    const y = point.y - ring.drop + wobbleDown;

    positions.push(point.x + point.outX * out, y, point.z + point.outZ * out);

    const shade =
      ring.out === 0
        ? 0.9 + detailAt(course, point.x, point.z) * 0.18
        : 0.86 + hash(index, ring.out + 31) * 0.28;
    colours.push(
      Math.round(ring.colour[0] * shade),
      Math.round(ring.colour[1] * shade),
      Math.round(ring.colour[2] * shade),
      // Alpha 0 is surface id 0 (rough), so no fairway stripes on rock.
      0,
    );
    return positions.length / 3 - 1;
  };

  const grid: number[][] = RINGS.map((ring) =>
    rim.map((point, index) => vertex(ring, index, point)),
  );

  const count = rim.length;
  for (let r = 0; r < RINGS.length - 1; r++) {
    for (let i = 0; i < count; i++) {
      const next = (i + 1) % count;
      const a = grid[r]![i]!;
      const b = grid[r]![next]!;
      const c = grid[r + 1]![i]!;
      const d = grid[r + 1]![next]!;
      indices.push(a, b, c, b, d, c);
    }
  }

  // Smooth normals across the apron, then replace the rim row with the terrain
  // normal so the grass and rock meet without a lighting seam.
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]! * 3;
    const b = indices[i + 1]! * 3;
    const c = indices[i + 2]! * 3;
    const ux = positions[b]! - positions[a]!;
    const uy = positions[b + 1]! - positions[a + 1]!;
    const uz = positions[b + 2]! - positions[a + 2]!;
    const vx = positions[c]! - positions[a]!;
    const vy = positions[c + 1]! - positions[a + 1]!;
    const vz = positions[c + 2]! - positions[a + 2]!;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    normals[a] += nx;
    normals[a + 1] += ny;
    normals[a + 2] += nz;
    normals[b] += nx;
    normals[b + 1] += ny;
    normals[b + 2] += nz;
    normals[c] += nx;
    normals[c + 1] += ny;
    normals[c + 2] += nz;
  }
  for (let i = 0; i < normals.length; i += 3) {
    const length =
      Math.hypot(normals[i]!, normals[i + 1]!, normals[i + 2]!) || 1;
    normals[i] = normals[i]! / length;
    normals[i + 1] = normals[i + 1]! / length;
    normals[i + 2] = normals[i + 2]! / length;
  }
  for (let i = 0; i < count; i++) {
    const normal = normalAt(course, rim[i]!.x, rim[i]!.z);
    const index = grid[0]![i]! * 3;
    normals[index] = normal.x;
    normals[index + 1] = normal.y;
    normals[index + 2] = normal.z;
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new BufferAttribute(new Float32Array(positions), 3, false, "vertex"),
  );
  geometry.setAttribute(
    "normal",
    new BufferAttribute(normals, 3, false, "vertex"),
  );
  geometry.setAttribute(
    "colour",
    new BufferAttribute(new Uint8Array(colours), 4, true, "vertex"),
  );
  geometry.setIndex(new BufferAttribute(new Uint32Array(indices), 1));
  return geometry;
};

/** A post-and-rail fence just inside the boundary, following the terrain. */
const addFence = (
  group: Group,
  course: BakedCourse,
  geometries: BufferGeometry[],
): void => {
  const inset = 2.4;
  const spacing = 5;
  const { xMin, xMax, zMin, zMax } = course;
  const runs: Array<readonly [number, number, number, number]> = [
    [xMin + inset, zMin + inset, xMax - inset, zMin + inset],
    [xMax - inset, zMin + inset, xMax - inset, zMax - inset],
    [xMax - inset, zMax - inset, xMin + inset, zMax - inset],
    [xMin + inset, zMax - inset, xMin + inset, zMin + inset],
  ];

  const posts: Array<{ x: number; y: number; z: number }> = [];
  const rails: Array<{ a: Vector3; b: Vector3 }> = [];

  const postGeometry = new BoxGeometry(0.15, 1.4, 0.15);
  const railGeometry = new BoxGeometry(1, 0.07, 0.05);
  const postMaterial = new MeshLambertMaterial({ color: 0x6d5a44 });
  const railMaterial = new MeshLambertMaterial({ color: 0x7d6950 });
  geometries.push(postGeometry, railGeometry);

  for (const [fromX, fromZ, toX, toZ] of runs) {
    const length = Math.hypot(toX - fromX, toZ - fromZ);
    const steps = Math.max(1, Math.round(length / spacing));
    const points: Array<{ x: number; y: number; z: number }> = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const x = fromX + (toX - fromX) * t;
      const z = fromZ + (toZ - fromZ) * t;
      points.push({ x, y: heightAt(course, x, z), z });
    }
    // The next run starts at the corner, so the shared corner gets one post.
    for (const point of points.slice(0, -1)) posts.push(point);
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!;
      const b = points[i]!;
      for (const height of [0.55, 1.08]) {
        rails.push({
          a: new Vector3(a.x, a.y + height, a.z),
          b: new Vector3(b.x, b.y + height, b.z),
        });
      }
    }
  }

  const postMesh = new InstancedMesh(postGeometry, postMaterial, posts.length);
  const railMesh = new InstancedMesh(railGeometry, railMaterial, rails.length);
  const matrix = new Matrix4();
  const position = new Vector3();
  const scale = new Vector3();
  const quaternion = new Quaternion();
  const yawQuaternion = new Quaternion();

  posts.forEach((post, index) => {
    position.set(post.x, post.y + 0.7, post.z);
    scale.set(1, 1, 1);
    quaternion.set(0, 0, 0, 1);
    postMesh.setMatrixAt(index, matrix.compose(position, quaternion, scale));
  });

  rails.forEach((rail, index) => {
    const dx = rail.b.x - rail.a.x;
    const dy = rail.b.y - rail.a.y;
    const dz = rail.b.z - rail.a.z;
    const length = Math.hypot(dx, dy, dz) || 1;
    const yaw = Math.atan2(-dz, dx);
    const pitch = Math.asin(Math.max(-1, Math.min(1, dy / length)));
    position.set(
      (rail.a.x + rail.b.x) / 2,
      (rail.a.y + rail.b.y) / 2,
      (rail.a.z + rail.b.z) / 2,
    );
    scale.set(length, 1, 1);
    yawQuaternion.setFromAxisAngle(Y_AXIS, yaw);
    quaternion
      .multiplyQuaternions(
        yawQuaternion,
        new Quaternion().setFromAxisAngle(Z_AXIS, pitch),
      )
      .normalize();
    railMesh.setMatrixAt(index, matrix.compose(position, quaternion, scale));
  });

  postMesh.instanceMatrix.needsUpdate = true;
  railMesh.instanceMatrix.needsUpdate = true;
  group.add(postMesh, railMesh);
};

/** A simple building: stone pad, rendered walls, a hipped roof and a door. */
const addBuilding = (
  group: Group,
  box: BoxGeometry,
  roof: ConeGeometry,
  materials: {
    readonly cream: MeshLambertMaterial;
    readonly barn: MeshLambertMaterial;
    readonly slate: MeshLambertMaterial;
    readonly dark: MeshLambertMaterial;
    readonly window: MeshLambertMaterial;
  },
  spec: {
    readonly x: number;
    readonly z: number;
    readonly baseY: number;
    readonly rotation: number;
    readonly width: number;
    readonly depth: number;
    readonly wallHeight: number;
    readonly roofHeight: number;
    readonly barn?: boolean;
  },
): void => {
  const building = new Group();
  building.position.set(spec.x, spec.baseY, spec.z);
  building.rotation.y = spec.rotation;

  const wallMaterial = spec.barn ? materials.barn : materials.cream;
  const roofMaterial = spec.barn ? materials.dark : materials.slate;
  const padHeight = 0.45;

  const pad = new Mesh(box, materials.dark);
  pad.scale.set(spec.width + 1.6, padHeight, spec.depth + 1.6);
  pad.position.y = padHeight / 2;
  building.add(pad);

  const walls = new Mesh(box, wallMaterial);
  walls.scale.set(spec.width, spec.wallHeight, spec.depth);
  walls.position.y = padHeight + spec.wallHeight / 2;
  building.add(walls);

  // A four-sided cone is a pyramid roof; rotate it so its base matches the
  // rectangular walls, then stretch the base to the wall footprint.
  const roofMesh = new Mesh(roof, roofMaterial);
  roofMesh.scale.set(
    spec.width / Math.SQRT2,
    spec.roofHeight,
    spec.depth / Math.SQRT2,
  );
  roofMesh.position.y = padHeight + spec.wallHeight + spec.roofHeight / 2;
  roofMesh.rotation.y = Math.PI / 4;
  building.add(roofMesh);

  const door = new Mesh(box, materials.dark);
  door.scale.set(1.35, 2.05, 0.16);
  door.position.set(0, padHeight + 1.02, spec.depth / 2 + 0.08);
  building.add(door);

  for (const side of [-1, 1]) {
    const window = new Mesh(box, materials.window);
    window.scale.set(1.05, 0.9, 0.14);
    window.position.set(
      side * spec.width * 0.28,
      padHeight + spec.wallHeight * 0.62,
      spec.depth / 2 + 0.08,
    );
    building.add(window);
  }

  group.add(building);
};

export const createBoundary = (
  group: Group,
  course: BakedCourse,
  terrain: TerrainMaterial,
): BoundaryView => {
  const geometries: BufferGeometry[] = [];

  const apronGeometry = buildApron(course);
  geometries.push(apronGeometry);
  const apron = new Mesh(apronGeometry, terrain);
  apron.name = "boundary-apron";
  group.add(apron);

  addFence(group, course, geometries);

  const box = new BoxGeometry(1, 1, 1);
  const roof = new ConeGeometry(1, 1, 4);
  geometries.push(box, roof);
  const materials = {
    cream: new MeshLambertMaterial({ color: 0xe7ddc4 }),
    barn: new MeshLambertMaterial({ color: 0x8a4c3c }),
    slate: new MeshLambertMaterial({ color: 0x4b5358 }),
    dark: new MeshLambertMaterial({ color: 0x3b3530 }),
    window: new MeshLambertMaterial({ color: 0xb9d2d6 }),
  };

  const terrace = (x: number, z: number): number =>
    heightAt(course, x, z) - 0.5;

  // The clubhouse and outbuildings sit on the flat shelf just outside the
  // fence, so they read as the far edge of the property rather than props on
  // the course. Trees are only planted inside the boundary, so nothing grows
  // through them.
  const farBuilding = (x: number) => terrace(x, course.zMin);

  addBuilding(group, box, roof, materials, {
    x: -55,
    z: course.zMin - 9,
    baseY: farBuilding(-55),
    rotation: 0,
    width: 12,
    depth: 7,
    wallHeight: 3.6,
    roofHeight: 2.6,
  });
  addBuilding(group, box, roof, materials, {
    x: 105,
    z: course.zMin - 9,
    baseY: farBuilding(105),
    rotation: 0,
    width: 7,
    depth: 5,
    wallHeight: 2.9,
    roofHeight: 2.1,
    barn: true,
  });
  addBuilding(group, box, roof, materials, {
    x: course.xMin - 9,
    z: -130,
    baseY: terrace(course.xMin, -130),
    rotation: Math.PI / 2,
    width: 8,
    depth: 6,
    wallHeight: 3.1,
    roofHeight: 2.2,
    barn: true,
  });
  addBuilding(group, box, roof, materials, {
    x: course.xMax + 9,
    z: -90,
    baseY: terrace(course.xMax, -90),
    rotation: -Math.PI / 2,
    width: 6,
    depth: 5,
    wallHeight: 2.6,
    roofHeight: 1.9,
    barn: true,
  });

  return { group, geometries };
};
