/**
 * The driveable golf buggy, recycled from melty-karts' kart.obj.
 *
 * The model is loaded as a static asset and split into material-coloured
 * parts. Its axes are baked into the geometry so the group's origin is at the
 * bottom centre with the nose down +z, which is also the physics chassis'
 * forward axis.
 */

import {
  BufferAttribute,
  BufferGeometry,
  BoxGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshLambertMaterial,
  Side,
} from "@random-mesh/rmsl/scene";
import { parseObj, type ObjPart } from "./obj";

const TARGET_LENGTH = 1.8;
const BLUE = 0x2f8f68;

const colourFor = (material: string): number => {
  if (/blue/i.test(material)) return BLUE;
  const grey = /grey_-_(\d+)/i.exec(material);
  if (grey !== null) {
    const level = Number(grey[1]) / 100;
    const value = 0.24 + 0.55 * Math.max(0, Math.min(1, level));
    return Math.round(value * 255) * 0x010101;
  }
  return 0xb8c0bc;
};

interface Bounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

/** Model space after the Y+90° turn that points the nose down +z. */
const turnedBounds = (parts: readonly ObjPart[]): Bounds => {
  const bounds: Bounds = {
    minX: Infinity,
    maxX: -Infinity,
    minY: Infinity,
    maxY: -Infinity,
    minZ: Infinity,
    maxZ: -Infinity,
  };
  for (const part of parts) {
    for (let i = 0; i < part.positions.length; i += 3) {
      // (x, y, z) -> (z, y, -x)
      const x = part.positions[i + 2]!;
      const y = part.positions[i + 1]!;
      const z = -part.positions[i]!;
      bounds.minX = Math.min(bounds.minX, x);
      bounds.maxX = Math.max(bounds.maxX, x);
      bounds.minY = Math.min(bounds.minY, y);
      bounds.maxY = Math.max(bounds.maxY, y);
      bounds.minZ = Math.min(bounds.minZ, z);
      bounds.maxZ = Math.max(bounds.maxZ, z);
    }
  }
  return bounds;
};

const geometryFor = (
  part: ObjPart,
  scale: number,
  offset: { x: number; y: number; z: number },
): BufferGeometry => {
  const count = part.positions.length / 3;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = part.positions[i * 3 + 2]! * scale + offset.x;
    positions[i * 3 + 1] = part.positions[i * 3 + 1]! * scale + offset.y;
    positions[i * 3 + 2] = -part.positions[i * 3]! * scale + offset.z;

    normals[i * 3] = part.normals[i * 3 + 2]!;
    normals[i * 3 + 1] = part.normals[i * 3 + 1]!;
    normals[i * 3 + 2] = -part.normals[i * 3]!;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new BufferAttribute(positions, 3, false, "vertex"),
  );
  geometry.setAttribute(
    "normal",
    new BufferAttribute(normals, 3, false, "vertex"),
  );
  geometry.setIndex(new BufferAttribute(part.indices, 1));
  return geometry;
};

const modelFromParts = (parts: readonly ObjPart[]): Group => {
  const bounds = turnedBounds(parts);
  const length = Math.max(0.001, bounds.maxZ - bounds.minZ);
  const scale = TARGET_LENGTH / length;
  const offset = {
    x: (-(bounds.minX + bounds.maxX) / 2) * scale,
    y: -bounds.minY * scale,
    z: (-(bounds.minZ + bounds.maxZ) / 2) * scale,
  };

  const group = new Group();
  group.name = "buggy-model";
  for (const part of parts) {
    const geometry = geometryFor(part, scale, offset);
    const material = new MeshLambertMaterial({
      color: colourFor(part.material),
    });
    material.side = Side.DoubleSide;
    const mesh = new Mesh(geometry, material);
    mesh.name = part.material;
    group.add(mesh);
  }
  return group;
};

/** A simple stand-in used when the OBJ has not loaded (or failed to). */
export const fallbackBuggyModel = (): Group => {
  const group = new Group();
  group.name = "buggy-fallback";
  const body = new Mesh(
    new BoxGeometry(1.05, 0.38, 1.65),
    new MeshLambertMaterial({ color: BLUE }),
  );
  body.position.y = 0.48;
  group.add(body);

  const seat = new Mesh(
    new BoxGeometry(0.85, 0.12, 0.72),
    new MeshLambertMaterial({ color: 0x1d3a2c }),
  );
  seat.position.set(0, 0.72, -0.2);
  group.add(seat);

  const wheelGeometry = new CylinderGeometry(0.23, 0.23, 0.16, 12);
  const wheelMaterial = new MeshLambertMaterial({ color: 0x1a1d1b });
  for (const x of [-0.54, 0.54]) {
    for (const z of [-0.54, 0.54]) {
      const wheel = new Mesh(wheelGeometry, wheelMaterial);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(x, 0.23, z);
      group.add(wheel);
    }
  }
  return group;
};

const BASE = import.meta.env.BASE_URL;

const loadParts = async (): Promise<readonly ObjPart[]> => {
  const response = await fetch(`${BASE}models/kart.obj`);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return parseObj(await response.text());
};

/**
 * Loads the model, substituting the primitive buggy on any failure. The group
 * is safe to add to the scene immediately and will not throw.
 */
export const loadBuggyModel = async (): Promise<Group> => {
  try {
    return modelFromParts(await loadParts());
  } catch (error) {
    console.warn(
      "Could not load the buggy model; using a simple stand-in.",
      error,
    );
    return fallbackBuggyModel();
  }
};
