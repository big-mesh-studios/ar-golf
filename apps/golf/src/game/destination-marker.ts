/**
 * The drive-to marker: a glowing ring on the ground and a transparent column
 * of light rising from it. It marks the ball while the buggy is being driven,
 * so the destination is visible from across the fairway.
 */

import {
  Blending,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  Side,
  type Scene,
} from "@random-mesh/rmsl/scene";

const SEGMENTS = 48;
const RING_INNER = 1.0;
const RING_OUTER = 1.42;
const COLUMN_HEIGHT = 14;
const COLOUR = 0x9be7ff;

const ringGeometry = (): BufferGeometry => {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < SEGMENTS; i++) {
    const angle = (i / SEGMENTS) * Math.PI * 2;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    positions.push(cos * RING_INNER, 0, sin * RING_INNER);
    positions.push(cos * RING_OUTER, 0, sin * RING_OUTER);
  }
  for (let i = 0; i < SEGMENTS; i++) {
    const next = (i + 1) % SEGMENTS;
    const a = i * 2;
    const b = i * 2 + 1;
    const c = next * 2;
    const d = next * 2 + 1;
    indices.push(a, c, b, b, c, d);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new BufferAttribute(new Float32Array(positions), 3, false, "vertex"),
  );
  geometry.setIndex(new BufferAttribute(new Uint32Array(indices), 1));
  return geometry;
};

export class DestinationMarker {
  readonly group = new Group();
  private readonly ring: Mesh;
  private readonly column: Mesh;
  private readonly geometries: BufferGeometry[];

  constructor(scene: Scene) {
    this.group.name = "drive-marker";
    this.group.visible = false;

    const ring = ringGeometry();
    const column = new CylinderGeometry(0.9, 1.15, COLUMN_HEIGHT, 24, 1, true);
    this.geometries = [ring, column];

    const ringMaterial = new MeshBasicMaterial({
      color: COLOUR,
      transparent: true,
      opacity: 0.8,
      side: Side.DoubleSide,
    });
    ringMaterial.depthWrite = false;
    ringMaterial.blending = Blending.AdditiveBlending;
    this.ring = new Mesh(ring, ringMaterial);
    this.ring.position.y = 0.04;
    this.group.add(this.ring);

    const columnMaterial = new MeshBasicMaterial({
      color: COLOUR,
      transparent: true,
      opacity: 0.16,
      side: Side.DoubleSide,
    });
    columnMaterial.depthWrite = false;
    columnMaterial.blending = Blending.AdditiveBlending;
    this.column = new Mesh(column, columnMaterial);
    this.column.position.y = COLUMN_HEIGHT / 2;
    this.group.add(this.column);

    scene.add(this.group);
  }

  setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  /** Places the ring on the ground and keeps the light column above it. */
  update(x: number, groundY: number, z: number, time: number): void {
    const pulse = 1 + Math.sin(time * 2.4) * 0.045;
    this.group.position.set(x, groundY, z);
    this.ring.scale.set(pulse, 1, pulse);
    this.column.scale.set(1, 1, 1);
  }

  dispose(): void {
    for (const geometry of this.geometries) geometry.dispose();
  }
}
