/**
 * A low-poly golfer with a simple articulated rig.
 *
 * The right and left arms, legs and torso can follow MediaPipe pose landmarks
 * live, which lets the avatar wave, practise a backswing, or copy the player at
 * address. A recorded golf swing still takes over the shoulders for its slow
 * motion replay and launch, then live pose control resumes.
 *
 * Limbs hang along local −Y and rotate about Z in the avatar's frontal plane;
 * that matches the useful part of a webcam pose far better than a full 3D IK
 * rig, and keeps the thing that must be smooth — the arc through impact — in
 * one place.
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
import type { PoseLandmark } from "@ar-golf/vision";
import { mapPose, REST_POSE, type GolferPose } from "./pose-map";

const clamp = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, value));

const UPPER_ARM = 0.34;
const FOREARM = 0.34;
const SHOULDER_Y = 0.76;
const SHOULDER_X = 0.29;
const HIP_X = 0.17;
/** Time constant for live-pose smoothing; ~80 ms at 60 FPS. */
const LIVE_SMOOTHING = 13;

const shortestDelta = (from: number, to: number): number => {
  const turn = Math.PI * 2;
  let delta = (to - from) % turn;
  if (delta > Math.PI) delta -= turn;
  if (delta < -Math.PI) delta += turn;
  return delta;
};

const smoothAngle = (current: number, target: number, blend: number): number =>
  current + shortestDelta(current, target) * blend;

const smoothPose = (
  current: GolferPose,
  target: GolferPose,
  blend: number,
): GolferPose => ({
  leftShoulder: smoothAngle(current.leftShoulder, target.leftShoulder, blend),
  leftElbow: smoothAngle(current.leftElbow, target.leftElbow, blend),
  rightShoulder: smoothAngle(
    current.rightShoulder,
    target.rightShoulder,
    blend,
  ),
  rightElbow: smoothAngle(current.rightElbow, target.rightElbow, blend),
  leftHip: smoothAngle(current.leftHip, target.leftHip, blend),
  leftKnee: smoothAngle(current.leftKnee, target.leftKnee, blend),
  rightHip: smoothAngle(current.rightHip, target.rightHip, blend),
  rightKnee: smoothAngle(current.rightKnee, target.rightKnee, blend),
  lean: smoothAngle(current.lean, target.lean, blend),
  twist: smoothAngle(current.twist, target.twist, blend),
});

/** Where a wrist ends up in swing-pivot space after two limb rotations. */
const wristPoint = (
  shoulderX: number,
  shoulderY: number,
  shoulder: number,
  elbow: number,
): { readonly x: number; readonly y: number } => {
  const elbowX = shoulderX + Math.sin(shoulder) * UPPER_ARM;
  const elbowY = shoulderY - Math.cos(shoulder) * UPPER_ARM;
  const forearm = shoulder + elbow;
  return {
    x: elbowX + Math.sin(forearm) * FOREARM,
    y: elbowY - Math.cos(forearm) * FOREARM,
  };
};

export class Golfer {
  readonly root = new Group();
  private readonly body = new Group();
  private readonly upperBody = new Group();
  private readonly swingPivot = new Group();
  private readonly leftShoulder = new Group();
  private readonly rightShoulder = new Group();
  private readonly leftElbow = new Group();
  private readonly rightElbow = new Group();
  private readonly leftLeg = new Group();
  private readonly rightLeg = new Group();
  private readonly leftKnee = new Group();
  private readonly rightKnee = new Group();
  private readonly club = new Group();
  private readonly shirt: MeshLambertMaterial;
  private readonly geometries: BufferGeometry[] = [];
  private swingX = 500;
  private applied: GolferPose = { ...REST_POSE };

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

    // Pelvis and legs. The hip joints sit at the top of the leg groups so the
    // knees can bend without moving the whole avatar.
    const hips = mesh(new BoxGeometry(0.6, 0.28, 0.34), trousers);
    hips.position.y = 0.74;

    const buildLeg = (side: 1 | -1, hip: Group, knee: Group): void => {
      hip.position.set(HIP_X * side, 0.74, 0);
      const upper = mesh(new BoxGeometry(0.2, 0.36, 0.24), trousers);
      upper.position.y = -0.18;
      hip.add(upper);

      knee.position.set(0, -0.36, 0);
      const lower = mesh(new BoxGeometry(0.2, 0.32, 0.24), trousers);
      lower.position.y = -0.16;
      const shoe = mesh(new BoxGeometry(0.22, 0.11, 0.36), shoes);
      shoe.position.set(0, -0.32, -0.05);
      knee.add(lower, shoe);
      hip.add(knee);
    };
    buildLeg(-1, this.leftLeg, this.leftKnee);
    buildLeg(1, this.rightLeg, this.rightKnee);

    // Upper body pivots at the waist: torso, head, shoulders and club all lean
    // together, while the legs stay planted.
    this.upperBody.position.set(0, 0.74, 0);
    const torso = mesh(new BoxGeometry(0.72, 0.76, 0.38), this.shirt);
    torso.position.y = 0.42;
    const head = mesh(new SphereGeometry(0.205, 12, 10), skin);
    head.position.y = 1.02;
    const capMesh = mesh(new BoxGeometry(0.34, 0.1, 0.34), cap);
    capMesh.position.set(0, 1.2, 0.03);
    this.upperBody.add(torso, head, capMesh);

    this.swingPivot.position.set(0, SHOULDER_Y, 0);
    this.upperBody.add(this.swingPivot);

    const buildArm = (
      side: 1 | -1,
      shoulder: Group,
      elbow: Group,
    ): void => {
      shoulder.position.set(SHOULDER_X * side, 0, 0);
      const upper = mesh(new BoxGeometry(0.14, UPPER_ARM, 0.16), this.shirt);
      upper.position.y = -UPPER_ARM / 2;
      shoulder.add(upper);

      elbow.position.set(0, -UPPER_ARM, 0);
      const lower = mesh(
        new BoxGeometry(0.13, FOREARM, 0.15),
        this.shirt,
      );
      lower.position.y = -FOREARM / 2;
      const hand = mesh(new SphereGeometry(0.1, 8, 6), skin);
      hand.position.y = -(FOREARM + 0.02);
      elbow.add(lower, hand);
      shoulder.add(elbow);
      this.swingPivot.add(shoulder);
    };
    buildArm(-1, this.leftShoulder, this.leftElbow);
    buildArm(1, this.rightShoulder, this.rightElbow);

    // The club hangs from the midpoint of the hands and follows their angle.
    const shaft = mesh(new CylinderGeometry(0.026, 0.026, 0.85, 5), club);
    shaft.position.set(0, -0.45, -0.13);
    shaft.rotation.x = 0.18;
    const headMesh = mesh(new BoxGeometry(0.16, 0.09, 0.32), club);
    headMesh.position.set(0, -0.92, -0.24);
    headMesh.rotation.x = 0.18;
    this.club.add(shaft, headMesh);
    this.swingPivot.add(this.club);

    this.body.add(hips, this.upperBody, this.leftLeg, this.rightLeg);
    this.root.add(this.body);
    this.applyAngles(this.applied);
    this.setSwing(500);
  }

  setColour(colour: string): void {
    this.shirt.color.setStyle(colour);
  }

  place(ball: Vec3, aim: number): void {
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

  /**
   * The recorded hand x, 0…1000; the gate is 500. This procedural arc is used
   * for the slow-motion replay of a detected swing.
   */
  setSwing(handX: number): void {
    this.swingX = handX;
    const normalised = clamp((handX - 500) / 300, -1, 1);
    this.swingPivot.rotation.x = normalised * 2.05;
    this.upperBody.rotation.y = normalised * 0.18;
    this.applied = { ...REST_POSE };
    this.applyAngles(this.applied);
  }

  /**
   * Per-frame idle/live update. `pose` is the latest MediaPipe landmark list,
   * or `undefined` when the tracker has no live pose. Joints are blended over
   * ~80 ms so 10 Hz landmark updates look smooth at 60 FPS.
   */
  idle(time: number, dt = 1 / 60, pose?: readonly PoseLandmark[]): void {
    const bob = Math.sin(time * 1.7) * 0.012;
    this.body.position.y = bob;

    const target = mapPose(pose);
    const blend =
      1 - Math.exp(-LIVE_SMOOTHING * Math.min(0.05, Math.max(0.001, dt)));
    this.applied = smoothPose(this.applied, target, blend);
    this.applyAngles(this.applied);

    this.upperBody.rotation.y = smoothAngle(
      this.upperBody.rotation.y,
      this.applied.twist,
      blend,
    );
    this.swingPivot.rotation.x = smoothAngle(
      this.swingPivot.rotation.x,
      0,
      blend,
    );

    if (pose === undefined && Math.abs(this.swingX - 500) < 80) {
      this.swingPivot.rotation.x = Math.sin(time * 1.25) * 0.018;
    }
  }

  private applyAngles(pose: GolferPose): void {
    this.leftShoulder.rotation.z = pose.leftShoulder;
    this.leftElbow.rotation.z = pose.leftElbow;
    this.rightShoulder.rotation.z = pose.rightShoulder;
    this.rightElbow.rotation.z = pose.rightElbow;
    this.leftLeg.rotation.z = pose.leftHip;
    this.leftKnee.rotation.z = pose.leftKnee;
    this.rightLeg.rotation.z = pose.rightHip;
    this.rightKnee.rotation.z = pose.rightKnee;
    this.upperBody.rotation.z = pose.lean;

    const left = wristPoint(
      -SHOULDER_X,
      0,
      pose.leftShoulder,
      pose.leftElbow,
    );
    const right = wristPoint(
      SHOULDER_X,
      0,
      pose.rightShoulder,
      pose.rightElbow,
    );
    this.club.position.set((left.x + right.x) / 2, (left.y + right.y) / 2, 0);
    const forearm =
      (pose.leftShoulder +
        pose.leftElbow +
        pose.rightShoulder +
        pose.rightElbow) /
      2;
    this.club.rotation.z = forearm * 0.35;
  }

  dispose(): void {
    // Materials are owned by the renderer; geometries are ours.
    for (const geometry of this.geometries) geometry.dispose();
  }
}
