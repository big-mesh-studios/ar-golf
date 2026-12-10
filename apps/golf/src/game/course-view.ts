/** The course as RMSL meshes: terrain chunks, pond discs, trees, flags and tees. */

import {
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  Quaternion,
  SphereGeometry,
  Vector3,
  type Scene,
} from "@random-mesh/rmsl/scene";
import {
  Surface,
  type BakedLevel,
  type ChunkMeshData,
  type TreeSpec,
} from "@ar-golf/course";
import { TerrainMaterial } from "../render/terrain-material";
import { WaterMaterial } from "../render/water-material";
import { createBoundary } from "./boundary";

export interface CourseView {
  readonly group: Group;
  readonly water: WaterMaterial;
  updateLod(focus: { readonly x: number; readonly z: number }): void;
  update(time: number): void;
  dispose(): void;
}

interface ChunkEntry {
  readonly centerX: number;
  readonly centerZ: number;
  readonly meshes: readonly Mesh[];
}

const Y_AXIS = new Vector3(0, 1, 0);

const geometryFor = (data: ChunkMeshData): BufferGeometry => {
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new BufferAttribute(data.positions, 3, false, "vertex"),
  );
  geometry.setAttribute(
    "normal",
    new BufferAttribute(data.normals, 3, false, "vertex"),
  );
  geometry.setAttribute(
    "colour",
    new BufferAttribute(data.colors, 4, true, "vertex"),
  );
  geometry.setIndex(new BufferAttribute(data.indices, 1));
  return geometry;
};

const treeMatrices = (trees: readonly TreeSpec[]): Matrix4[] => {
  const matrix = new Matrix4();
  const position = new Vector3();
  const scale = new Vector3();
  const quaternion = new Quaternion();

  return trees.map((tree) => {
    quaternion.setFromAxisAngle(Y_AXIS, tree.rotation);
    position.set(tree.x, tree.y, tree.z);
    scale.set(tree.scale, tree.scale, tree.scale);
    return matrix.compose(position, quaternion, scale).clone();
  });
};

const addTrees = (
  group: Group,
  trees: readonly TreeSpec[],
): {
  readonly geometry: BufferGeometry[];
  readonly materials: MeshLambertMaterial[];
} => {
  const geometry: BufferGeometry[] = [];
  const materials: MeshLambertMaterial[] = [];
  if (trees.length === 0) return { geometry, materials };

  const trunk = new CylinderGeometry(0.15, 0.24, 1.8, 5);
  const trunkMaterial = new MeshLambertMaterial({ color: 0x5c4029 });
  const canopy = new ConeGeometry(1.35, 3.1, 7);
  const canopyMaterial = new MeshLambertMaterial({ color: 0x4b7b3c });
  const crowns = new InstancedMesh(canopy, canopyMaterial, trees.length);
  const trunks = new InstancedMesh(trunk, trunkMaterial, trees.length);
  const matrices = treeMatrices(trees);
  const offset = new Matrix4();
  const colours = [0x3f6b34, 0x527f3c, 0x628c45];

  trees.forEach((tree, index) => {
    const base = matrices[index]!;
    trunks.setMatrixAt(index, base);

    offset.makeTranslation(0, 2.35, 0);
    crowns.setMatrixAt(index, base.clone().multiply(offset));

    const colour = colours[tree.variant % colours.length]!;
    crowns.setColorAt(index, new Color().setHex(colour));
  });

  trunks.instanceMatrix.needsUpdate = true;
  crowns.instanceMatrix.needsUpdate = true;
  if (crowns.instanceColor !== null) crowns.instanceColor.needsUpdate = true;
  group.add(trunks, crowns);
  geometry.push(trunk, canopy);
  materials.push(trunkMaterial, canopyMaterial);
  return { geometry, materials };
};

const addFlags = (group: Group, level: BakedLevel): BufferGeometry[] => {
  const geometries: BufferGeometry[] = [];
  const poleGeometry = new CylinderGeometry(0.045, 0.045, 4.2, 5);
  const flagGeometry = new PlaneGeometry(1.15, 0.62);
  const cupGeometry = new CircleGeometry(0.5, 18);
  const poleMaterial = new MeshBasicMaterial({ color: 0xe8eef0 });
  const flagMaterial = new MeshBasicMaterial({ color: 0xe14b3f });
  const cupMaterial = new MeshBasicMaterial({ color: 0x101816 });
  geometries.push(poleGeometry, flagGeometry, cupGeometry);

  const cupQuaternion = new Quaternion().setFromAxisAngle(
    new Vector3(1, 0, 0),
    -Math.PI / 2,
  );

  for (const hole of level.course.holes) {
    const ground =
      level.course.heights[
        Math.round((hole.pin.z - level.course.zMin) / level.course.resolution) *
          level.course.width +
          Math.round((hole.pin.x - level.course.xMin) / level.course.resolution)
      ] ?? 0;

    const pole = new Mesh(poleGeometry, poleMaterial);
    pole.position.set(hole.pin.x, ground + 2.1, hole.pin.z);
    group.add(pole);

    const flag = new Mesh(flagGeometry, flagMaterial);
    flag.position.set(hole.pin.x + 0.6, ground + 3.55, hole.pin.z);
    group.add(flag);

    const cup = new Mesh(cupGeometry, cupMaterial);
    cup.position.set(hole.pin.x, ground + 0.03, hole.pin.z);
    cup.quaternion.copy(cupQuaternion);
    group.add(cup);
  }

  return geometries;
};

export const createCourseView = (
  scene: Scene,
  level: BakedLevel,
): CourseView => {
  const group = new Group();
  scene.add(group);

  const terrain = new TerrainMaterial();
  const water = new WaterMaterial();
  const disposables: BufferGeometry[] = [];

  // One entry per chunk, each carrying its three LOD meshes. Every LOD was
  // built in the worker; the view only decides which one is visible.
  const chunkMap = new Map<string, { x: number; z: number; meshes: Mesh[] }>();
  for (const data of level.chunkMeshes) {
    const key = `${data.chunkX},${data.chunkZ}`;
    let entry = chunkMap.get(key);
    if (entry === undefined) {
      entry = { x: data.chunkX, z: data.chunkZ, meshes: [] };
      chunkMap.set(key, entry);
    }
    const geometry = geometryFor(data);
    disposables.push(geometry);
    const mesh = new Mesh(geometry, terrain);
    mesh.name = `chunk-${data.chunkX}-${data.chunkZ}-lod${data.lod}`;
    group.add(mesh);
    entry.meshes.push(mesh);
  }

  const chunkSize = level.course.spec.chunkSize;
  const chunks: ChunkEntry[] = [...chunkMap.values()].map((entry) => ({
    centerX: level.course.xMin + (entry.x + 0.5) * chunkSize,
    centerZ: level.course.zMin + (entry.z + 0.5) * chunkSize,
    meshes: entry.meshes,
  }));

  // Pond discs sit at their baked water level, scaled to the ellipse.
  for (const pond of level.course.ponds) {
    const geometry = new CircleGeometry(1, 40);
    disposables.push(geometry);
    const mesh = new Mesh(geometry, water);
    mesh.position.set(pond.x, pond.waterY, pond.z);
    mesh.scale.set(pond.rx, pond.rz, 1);
    mesh.quaternion.setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);
    mesh.name = "pond";
    group.add(mesh);
  }

  const trees = addTrees(group, level.course.trees);
  disposables.push(...trees.geometry);
  const boundary = createBoundary(group, level.course, terrain);
  disposables.push(...boundary.geometries);
  const flagGeometries = addFlags(group, level);
  disposables.push(...flagGeometries);

  // Tee markers: two small pale discs on either side of each tee.
  const markerGeometry = new SphereGeometry(0.28, 8, 6);
  const markerMaterial = new MeshBasicMaterial({ color: 0xe7d9a8 });
  disposables.push(markerGeometry);
  for (const hole of level.course.holes) {
    const index =
      Math.round((hole.tee.z - level.course.zMin) / level.course.resolution) *
        level.course.width +
      Math.round((hole.tee.x - level.course.xMin) / level.course.resolution);
    const ground = level.course.heights[index] ?? 0;
    for (const side of [-1, 1]) {
      const marker = new Mesh(markerGeometry, markerMaterial);
      marker.position.set(hole.tee.x + side * 2.4, ground + 0.2, hole.tee.z);
      group.add(marker);
    }
  }

  const updateLod = (focus: {
    readonly x: number;
    readonly z: number;
  }): void => {
    for (const chunk of chunks) {
      const distance = Math.hypot(
        focus.x - chunk.centerX,
        focus.z - chunk.centerZ,
      );
      const wanted = distance < 135 ? 0 : distance < 280 ? 1 : 2;
      for (let lod = 0; lod < chunk.meshes.length; lod++) {
        chunk.meshes[lod]!.visible = lod === wanted;
      }
    }
  };

  return {
    group,
    water,
    updateLod,
    update(time) {
      water.time = time;
    },
    dispose() {
      // rmsl materials have no dispose; the renderer owns their programs.
      for (const geometry of disposables) geometry.dispose();
      void trees.materials;
      scene.remove(group);
    },
  };
};

/** The surface at a baked grid point, for callers that only have the raw level. */
export const surfaceName = (value: number): string => {
  switch (value) {
    case Surface.Rough:
      return "rough";
    case Surface.Fairway:
      return "fairway";
    case Surface.Green:
      return "green";
    case Surface.Tee:
      return "tee";
    case Surface.Sand:
      return "sand";
    case Surface.Water:
      return "water";
    default:
      return "unknown";
  }
};
