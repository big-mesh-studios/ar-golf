/**
 * A low-poly golfer with one animated joint.
 *
 * The whole swing is a rotation of the shoulder pivot plus a small torso turn.
 * That is enough at the scale this game is viewed at, and it keeps the thing
 * that must be smooth — the arc through impact — in one place.
 */

import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshLambertMaterial,
  SphereGeometry,
  type BufferGeometry,
} from "@random-mesh/rmsl/scene";
import type { Vec3 } from "@ar-golf/engine";

const clamp = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, value));

export class Golfer {
  readonly root = new Group();
  private readonly body = new Group();
  private readonly pivot = new Group();
  private readonly shirt: MeshLambertMaterial;
  private readonly geometries: BufferGeometry[] = [];
  private swingX = 500;
  private placedAt: Vec3 = { x: 0, y: 0, z: 0 };
  private aim = 0;

  constructor(colour: string) {
    const skin = new MeshLambertMaterial({ color: 0xd6a27c });
    const trousers = new MeshLambertMaterial({ color: 0x25313b });
    const shoes = new MeshLambertMaterial({ color: 0x141a1e });
    const club = new MeshLambertMaterial({ color: 0xcbd5df });
    const cap = new MeshLambertMaterial({ color: 0x1d2a32 });
    this.shirt = new MeshLambertMaterial({ color: 0xffffff });
    this.shirt.color.setStyle(colour);

    const mesh = (
      geometry: BufferGeometry,
      material: MeshLambertMaterial,
    ): Mesh => {
      this.geometries.push(geometry);
      return new Mesh(geometry, material);
    };

    const hips = mesh(new BoxGeometry(0.6, 0.28, 0.34), trousers);
    hips.position.y = 0.74;
    const torso = mesh(new BoxGeometry(0.72, 0.76, 0.38), this.shirt);
    torso.position.y = 1.16;
    const head = mesh(new SphereGeometry(0.205, 12, 10), skin);
    head.position.y = 1.76;
    const capMesh = mesh(new BoxGeometry(0.34, 0.1, 0.34), cap);
    capMesh.position.set(0, 1.94, 0.03);

    const leftLeg = mesh(new BoxGeometry(0.2, 0.72, 0.24), trousers);
    leftLeg.position.set(-0.17, 0.38, 0);
    const rightLeg = mesh(new BoxGeometry(0.2, 0.72, 0.24), trousers);
    rightLeg.position.set(0.17, 0.38, 0);
    const leftShoe = mesh(new BoxGeometry(0.22, 0.11, 0.36), shoes);
    leftShoe.position.set(-0.17, 0.06, -0.05);
    const rightShoe = mesh(new BoxGeometry(0.22, 0.11, 0.36), shoes);
    rightShoe.position.set(0.17, 0.06, -0.05);

    this.body.add(
      hips,
      torso,
      head,
      capMesh,
      leftLeg,
      rightLeg,
      leftShoe,
      rightShoe,
    );

    this.pivot.position.set(0, 1.5, 0);
    const leftArm = mesh(new BoxGeometry(0.14, 0.72, 0.16), this.shirt);
    leftArm.position.set(-0.29, -0.32, 0);
    leftArm.rotation.z = 0.16;
    const rightArm = mesh(new BoxGeometry(0.14, 0.72, 0.16), this.shirt);
    rightArm.position.set(0.29, -0.32, 0);
    rightArm.rotation.z = -0.16;
    const handLeft = mesh(new SphereGeometry(0.1, 8, 6), skin);
    handLeft.position.set(-0.24, -0.68, 0);
    const handRight = mesh(new SphereGeometry(0.1, 8, 6), skin);
    handRight.position.set(0.24, -0.68, 0);
    const shaft = mesh(new CylinderGeometry(0.026, 0.026, 1.32, 5), club);
    shaft.position.set(0, -0.95, -0.13);
    shaft.rotation.x = 0.18;
    const headMesh = mesh(new BoxGeometry(0.16, 0.09, 0.32), club);
    headMesh.position.set(0, -1.61, -0.24);
    headMesh.rotation.x = 0.18;
    this.pivot.add(leftArm, rightArm, handLeft, handRight, shaft, headMesh);
    this.body.add(this.pivot);

    this.root.add(this.body);
    this.setSwing(500);
  }

  setColour(colour: string): void {
    this.shirt.color.setStyle(colour);
  }

  place(ball: Vec3, aim: number): void {
    this.placedAt = ball;
    this.aim = aim;
    const forwardX = Math.sin(aim);
    const forwardZ = -Math.cos(aim);
    const rightX = Math.cos(aim);
    const rightZ = Math.sin(aim);
    this.root.position.set(
      ball.x - forwardX * 0.95 + rightX * 0.52,
      ball.y - 0.16,
      ball.z - forwardZ * 0.95 + rightZ * 0.52,
    );
    this.root.rotation.y = -aim;
  }

  /** The recorded hand x, 0…1000; the gate is 500. */
  setSwing(handX: number): void {
    this.swingX = handX;
    const normalised = clamp((handX - 500) / 300, -1, 1);
    this.pivot.rotation.x = normalised * 2.05;
    this.body.rotation.y = normalised * 0.18;
  }

  idle(time: number): void {
    const bob = Math.sin(time * 1.7) * 0.012;
    this.body.position.y = bob;
    if (Math.abs(this.swingX - 500) < 80) {
      this.pivot.rotation.x = Math.sin(time * 1.25) * 0.018;
    }
  }

  dispose(): void {
    // Materials are owned by the renderer; geometries are ours.
    for (const geometry of this.geometries) geometry.dispose();
  }
}
