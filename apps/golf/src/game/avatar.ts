/**
 * A low-poly golfer posed on a small bone skeleton.
 *
 * The skeleton and its keyframed motions are repurposed from the voxel-rigger
 * (see `rig/`), so the replay is a real side-on golf swing rather than one
 * pivot dragged through the legs. Live MediaPipe landmarks still drive the arm,
 * leg and torso bones directly, which keeps waving and dancing expressive while
 * a recorded swing takes over for its slow-motion replay.
 *
 * Limbs hang along the bones' local −Y and rotate about Z in the avatar's
 * frontal plane; that matches the useful part of a webcam pose far better than
 * full 3D IK and keeps the live mapping smooth.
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
import { applyArmIk } from "./rig/arm-ik";
import {
  idlePlacement,
  idleYaw,
  placementFor,
  swingYaw,
  type Placement,
} from "./rig/address";
import {
  CLUB_GRIP,
  CLUB_LEAN,
  CLUB_LENGTH,
  clubRotationToward,
} from "./rig/club";
import { Quaternion, Vector3D } from "./rig/math";
import { poseSkeleton, restTransform } from "./rig/pose";
import { BONES, boneParents, golferSkeleton, RIG } from "./rig/skeleton";
import {
  ballLocal,
  clubHeadTargetAt,
  golfSwingMotion,
  handTargetAt,
} from "./rig/swing-motion";
import { worldTransforms, type Transform } from "./rig/transform";
import type { BoneMotion, Skeleton } from "./rig/types";

const clamp = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, value));

/** Time constant for live-pose smoothing; ~80 ms at 60 FPS. */
const LIVE_SMOOTHING = 13;
/** How quickly the resting address posture gives way to a live player. */
const ADDRESS_BLEND_SPEED = 6;
/** How long a replay eases back into the live/idle pose afterwards. */
const SWING_TRANSITION = 0.28;
/** How much of the replay the golfer takes to turn into the side-on stance. */
const SWING_TURN = 0.14;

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

/** A copy of `local` turned `share` of the way toward `target`. */
const blendTransforms = (
  local: ReadonlyMap<string, Transform>,
  target: ReadonlyMap<string, Transform>,
  share: number,
): Map<string, Transform> => {
  const blended = new Map<string, Transform>();
  for (const [id, end] of target) {
    const start = local.get(id) ?? end;
    blended.set(id, {
      position: Vector3D.create(
        start.position.x + (end.position.x - start.position.x) * share,
        start.position.y + (end.position.y - start.position.y) * share,
        start.position.z + (end.position.z - start.position.z) * share,
      ),
      rotation: Quaternion.slerp(start.rotation, end.rotation, share),
      scale: start.scale + (end.scale - start.scale) * share,
    });
  }
  return blended;
};

export class Golfer {
  readonly root = new Group();
  private readonly body = new Group();
  private readonly skeleton: Skeleton = golferSkeleton();
  private readonly parents = boneParents(this.skeleton);
  private readonly bones = new Map<string, Group>();
  private readonly geometries: BufferGeometry[] = [];
  private readonly shirt: MeshLambertMaterial;
  private readonly clubGroup = new Group();
  private applied: GolferPose = { ...REST_POSE };
  /** The ball in the avatar's own space, for resting the club on at address. */
  private ball = ballLocal(1);
  private aim = 0;
  private side: -1 | 1 = 1;
  private ballWorld = Vector3D.create();
  /** 1 while resting in the address posture, 0 once a live player appears. */
  private addressBlend = 1;
  private swingMotion: BoneMotion | undefined;
  private swingDirection: -1 | 1 = 1;
  private swingActive = false;
  private transitionFrom: Map<string, Transform> | undefined;
  private clubTransitionFrom: Quaternion | undefined;
  private transition = 0;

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

    // One Group per bone, wired into the skeleton's parent tree. The body group
    // carries the idle bob without touching the rig.
    for (const bone of this.skeleton.bones) {
      const group = new Group();
      group.name = bone.id;
      this.bones.set(bone.id, group);
    }
    for (const bone of this.skeleton.bones) {
      const group = this.bones.get(bone.id)!;
      const parent =
        bone.parent === null ? this.body : this.bones.get(bone.parent)!;
      parent.add(group);
    }

    const at = (id: string, ...objects: (Mesh | Group)[]): Group => {
      this.bones.get(id)!.add(...objects);
      return this.bones.get(id)!;
    };

    // Pelvis and torso.
    const hips = mesh(new BoxGeometry(0.6, 0.28, 0.34), trousers);
    at(BONES.hips, hips);

    const torso = mesh(new BoxGeometry(0.72, 0.76, 0.38), this.shirt);
    torso.position.y = 0.42;
    at(BONES.torso, torso);

    const head = mesh(new SphereGeometry(0.205, 12, 10), skin);
    const capMesh = mesh(new BoxGeometry(0.34, 0.1, 0.34), cap);
    capMesh.position.set(0, 0.18, 0.03);
    at(BONES.neck, head, capMesh);

    // Arms.
    const buildArm = (
      upperArm: string,
      lowerArm: string,
      hand: string,
    ): void => {
      const upper = mesh(new BoxGeometry(0.14, RIG.upperArm, 0.16), this.shirt);
      upper.position.y = -RIG.upperArm / 2;
      at(upperArm, upper);

      const lower = mesh(new BoxGeometry(0.13, RIG.lowerArm, 0.15), this.shirt);
      lower.position.y = -RIG.lowerArm / 2;
      at(lowerArm, lower);

      const wrist = mesh(new SphereGeometry(0.1, 8, 6), skin);
      at(hand, wrist);
    };
    buildArm(BONES.leftUpperArm, BONES.leftLowerArm, BONES.leftHand);
    buildArm(BONES.rightUpperArm, BONES.rightLowerArm, BONES.rightHand);

    // Legs.
    const buildLeg = (
      upperLeg: string,
      lowerLeg: string,
      foot: string,
    ): void => {
      const upper = mesh(new BoxGeometry(0.2, RIG.upperLeg, 0.24), trousers);
      upper.position.y = -RIG.upperLeg / 2;
      at(upperLeg, upper);

      const lower = mesh(new BoxGeometry(0.2, RIG.lowerLeg, 0.24), trousers);
      lower.position.y = -RIG.lowerLeg / 2;
      at(lowerLeg, lower);

      const shoe = mesh(new BoxGeometry(0.22, 0.11, 0.36), shoes);
      shoe.position.set(0, 0, -0.05);
      at(foot, shoe);
    };
    buildLeg(BONES.leftUpperLeg, BONES.leftLowerLeg, BONES.leftFoot);
    buildLeg(BONES.rightUpperLeg, BONES.rightLowerLeg, BONES.rightFoot);

    // The club hangs from the right hand and follows it through the whole arc.
    // Its local turn is rewritten on each replay frame so the head can follow
    // the authored path; a fixed grip keeps a live player's waving natural.
    this.clubGroup.quaternion.set(
      CLUB_GRIP.x,
      CLUB_GRIP.y,
      CLUB_GRIP.z,
      CLUB_GRIP.w,
    );
    const shaft = mesh(
      new CylinderGeometry(0.032, 0.032, CLUB_LENGTH - 0.08, 5),
      club,
    );
    shaft.position.set(
      0,
      -(CLUB_LENGTH - 0.08) / 2,
      -Math.sin(CLUB_LEAN) * (CLUB_LENGTH - 0.08) * 0.5,
    );
    shaft.rotation.x = CLUB_LEAN;
    const headMesh = mesh(new BoxGeometry(0.16, 0.09, 0.32), club);
    headMesh.position.set(0, -CLUB_LENGTH, -Math.sin(CLUB_LEAN) * CLUB_LENGTH);
    headMesh.rotation.x = CLUB_LEAN;
    this.clubGroup.add(shaft, headMesh);
    at(BONES.rightHand, this.clubGroup);

    this.root.add(this.body);
    const idle = this.idleLocal(0);
    this.applyLocal(idle);
    this.setClub(this.idleClubLocal(idle));
  }

  setColour(colour: string): void {
    this.shirt.color.setStyle(colour);
  }

  place(ball: Vec3, aim: number, side: -1 | 1 = 1): void {
    this.aim = aim;
    this.side = side;
    this.ballWorld = Vector3D.create(ball.x, ball.y, ball.z);
    // A new address supersedes any lingering replay blend.
    this.swingActive = false;
    this.transitionFrom = undefined;
    this.clubTransitionFrom = undefined;
    this.transition = 0;
    // Idling faces down the target line so the live pose mirrors the player
    // head-on; a replay turns into the side-on stance from here.
    this.applyPlacement(idlePlacement(this.ballWorld, aim, side));
  }

  /** Puts the root at `placement`, keeping the authored ball spot on the ball. */
  private applyPlacement(placement: Placement): void {
    this.ball = placement.ball;
    this.root.position.set(
      placement.position.x,
      placement.position.y,
      placement.position.z,
    );
    this.root.rotation.y = placement.rotation;
  }

  /**
   * Drives the slow-motion replay. `progress` runs 0…1 across the recorded
   * swing; `direction` picks the handedness so a left-handed player's replay is
   * mirrored rather than swung the wrong way.
   */
  setSwing(progress: number, direction: -1 | 1): void {
    if (this.swingMotion === undefined || this.swingDirection !== direction) {
      this.swingDirection = direction;
      this.swingMotion = golfSwingMotion(this.skeleton, direction);
    }

    this.swingActive = true;
    this.transitionFrom = undefined;
    this.clubTransitionFrom = undefined;
    const fraction = clamp(progress, 0, 1);
    const time = fraction * this.swingMotion.duration;
    const local = poseSkeleton(this.skeleton, this.swingMotion, time);
    applyArmIk(local, this.parents, handTargetAt(fraction, direction));
    this.applyLocal(local);

    // Turn from the forward-facing idle stance into the side-on address over
    // the opening of the replay. Both stances are turns about the ball, so the
    // club stays locked to the ball through the pivot.
    const turn = clamp(fraction / SWING_TURN, 0, 1);
    const eased = turn * turn * (3 - 2 * turn);
    const from = idleYaw(this.aim);
    const yaw = from + (swingYaw(this.aim, direction) - from) * eased;
    this.side = direction;
    this.applyPlacement(placementFor(this.ballWorld, yaw, direction));

    const hand = this.rightHandTransform(local);
    if (hand !== undefined) {
      this.setClub(
        this.localClubRotation(hand, clubHeadTargetAt(fraction, direction)),
      );
    }
  }

  /** Hands the rig back to the live/idle pose, easing out of the last replay. */
  clearSwing(): void {
    if (!this.swingActive) return;
    this.swingActive = false;
    this.transitionFrom = this.currentLocal();
    this.clubTransitionFrom = this.currentClub();
    this.transition = 0;
  }

  /**
   * Per-frame idle/live update. `pose` is the latest MediaPipe landmark list,
   * or `undefined` when the tracker has no live pose. Joints are blended over
   * ~80 ms so 10 Hz landmark updates look smooth at 60 FPS.
   */
  idle(time: number, dt = 1 / 60, pose?: readonly PoseLandmark[]): void {
    if (this.swingActive) return;

    const step = Math.min(0.05, Math.max(0.001, dt));
    this.body.position.y = Math.sin(time * 1.7) * 0.012;

    const target = mapPose(pose);
    const blend = 1 - Math.exp(-LIVE_SMOOTHING * step);
    this.applied = smoothPose(this.applied, target, blend);

    // The address posture fades out as soon as a real player is visible, so a
    // wave or dance is mirrored without the resting forward lean.
    const wanted = pose === undefined ? 1 : 0;
    this.addressBlend +=
      (wanted - this.addressBlend) *
      (1 - Math.exp(-ADDRESS_BLEND_SPEED * step));

    const local = this.idleLocal(time);
    if (this.transitionFrom === undefined) {
      this.applyPlacement(idlePlacement(this.ballWorld, this.aim, this.side));
      this.applyLocal(local);
      this.applyIdleClub(local);
      return;
    }

    this.transition += step;
    const share = clamp(this.transition / SWING_TRANSITION, 0, 1);
    const eased = share * share * (3 - 2 * share);

    // Pivot back out of the side-on stance as the replay eases into idle.
    const sideOn = swingYaw(this.aim, this.side);
    const yaw = sideOn + (idleYaw(this.aim) - sideOn) * eased;
    this.applyPlacement(placementFor(this.ballWorld, yaw, this.side));

    const blended = blendTransforms(this.transitionFrom, local, eased);
    this.applyLocal(blended);
    this.applyIdleClub(blended, eased);
    if (share >= 1) {
      this.transitionFrom = undefined;
      this.clubTransitionFrom = undefined;
    }
  }

  /** Aims the club at the ball while resting, and blends back after a replay. */
  private applyIdleClub(
    local: ReadonlyMap<string, Transform>,
    share = 1,
  ): void {
    const target = this.idleClubLocal(local);
    const club =
      this.clubTransitionFrom === undefined
        ? target
        : Quaternion.slerp(this.clubTransitionFrom, target, share);
    this.setClub(club);
  }

  /**
   * The club's local turn in the idle pose. A live player keeps the fixed grip,
   * while the resting address turns the club toward the ball so its head sits
   * beside the tee rather than floating in the air.
   */
  private idleClubLocal(local: ReadonlyMap<string, Transform>): Quaternion {
    const hand = this.rightHandTransform(local);
    if (hand === undefined) return CLUB_GRIP;
    return Quaternion.slerp(
      CLUB_GRIP,
      this.localClubRotation(hand, this.ball),
      this.addressBlend,
    );
  }

  /** The right hand's transform in the avatar's own space. */
  private rightHandTransform(
    local: ReadonlyMap<string, Transform>,
  ): Transform | undefined {
    return worldTransforms(this.parents, local).get(BONES.rightHand);
  }

  /** The club-group turn that aims the shaft from `hand` at `target`. */
  private localClubRotation(hand: Transform, target: Vector3D): Quaternion {
    return Quaternion.multiply(
      Quaternion.conjugate(hand.rotation),
      clubRotationToward(hand.position, target),
    );
  }

  private setClub(rotation: Quaternion): void {
    this.clubGroup.quaternion.set(
      rotation.x,
      rotation.y,
      rotation.z,
      rotation.w,
    );
  }

  private currentClub(): Quaternion {
    return {
      x: this.clubGroup.quaternion.x,
      y: this.clubGroup.quaternion.y,
      z: this.clubGroup.quaternion.z,
      w: this.clubGroup.quaternion.w,
    };
  }

  /** The rest pose with live angles (and a fading address posture) applied. */
  private idleLocal(time: number): Map<string, Transform> {
    const local = this.restLocal();
    const pose = this.applied;
    const a = this.addressBlend;
    const sway = Math.sin(time * 1.25) * 0.02 * a;

    this.rotate(local, BONES.torso, 0.24 * a, pose.twist, pose.lean + sway);
    this.rotate(
      local,
      BONES.neck,
      -0.16 * a,
      -pose.twist * 0.35,
      -pose.lean * 0.4,
    );

    this.rotate(
      local,
      BONES.leftUpperArm,
      0.4 * a,
      0,
      pose.leftShoulder + 0.44 * a,
    );
    this.rotate(
      local,
      BONES.leftLowerArm,
      -0.22 * a,
      0,
      pose.leftElbow + 0.1 * a,
    );
    this.rotate(
      local,
      BONES.rightUpperArm,
      0.4 * a,
      0,
      pose.rightShoulder - 0.44 * a,
    );
    this.rotate(
      local,
      BONES.rightLowerArm,
      -0.22 * a,
      0,
      pose.rightElbow - 0.1 * a,
    );

    this.rotate(
      local,
      BONES.leftUpperLeg,
      0.12 * a,
      0,
      pose.leftHip + 0.04 * a,
    );
    this.rotate(local, BONES.leftLowerLeg, -0.24 * a, 0, pose.leftKnee);
    this.rotate(
      local,
      BONES.rightUpperLeg,
      0.12 * a,
      0,
      pose.rightHip - 0.04 * a,
    );
    this.rotate(local, BONES.rightLowerLeg, -0.24 * a, 0, pose.rightKnee);

    return local;
  }

  /** Every bone's parent-space rest transform, fresh so it can be mutated. */
  private restLocal(): Map<string, Transform> {
    const local = new Map<string, Transform>();
    for (const bone of this.skeleton.bones) {
      local.set(bone.id, restTransform(bone));
    }
    return local;
  }

  private rotate(
    local: Map<string, Transform>,
    id: string,
    x: number,
    y: number,
    z: number,
  ): void {
    const transform = local.get(id);
    if (transform === undefined) return;
    transform.rotation = Quaternion.fromEuler(Vector3D.create(x, y, z));
  }

  private applyLocal(local: ReadonlyMap<string, Transform>): void {
    for (const [id, group] of this.bones) {
      const transform = local.get(id);
      if (transform === undefined) continue;
      group.position.set(
        transform.position.x,
        transform.position.y,
        transform.position.z,
      );
      group.quaternion.set(
        transform.rotation.x,
        transform.rotation.y,
        transform.rotation.z,
        transform.rotation.w,
      );
      group.scale.set(transform.scale, transform.scale, transform.scale);
    }
  }

  /** The pose currently on screen, read back off the bone groups. */
  private currentLocal(): Map<string, Transform> {
    const local = new Map<string, Transform>();
    for (const [id, group] of this.bones) {
      local.set(id, {
        position: Vector3D.create(
          group.position.x,
          group.position.y,
          group.position.z,
        ),
        rotation: {
          x: group.quaternion.x,
          y: group.quaternion.y,
          z: group.quaternion.z,
          w: group.quaternion.w,
        },
        scale: group.scale.x,
      });
    }
    return local;
  }

  dispose(): void {
    // Materials are owned by the renderer; geometries are ours.
    for (const geometry of this.geometries) geometry.dispose();
  }
}
