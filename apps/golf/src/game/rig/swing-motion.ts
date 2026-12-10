/**
 * A keyframed golf swing, authored in the rig vocabulary the voxel-rigger uses
 * for imported glTF clips.
 *
 * The old replay rotated one pivot about X, which swept the club straight down
 * between the legs. This motion turns the torso away from the target, lifts the
 * arms over the trail shoulder, and sweeps them back down and through to a
 * finished pose over the lead shoulder — the shape of a real side-on swing.
 *
 * Every pose is a set of Euler angles per bone (x, y, z in radians), converted
 * to the quaternion keys a `BoneMotion` carries. Times are fractions of the
 * playback; impact sits at 0.78, close to where the recorder's gate lands.
 */

import { Quaternion, Vector3D } from "./math";
import { restTransform } from "./pose";
import { BONES } from "./skeleton";
import type { BoneKey, BoneMotion, BoneTrack, Ease, Skeleton } from "./types";

/** How long one replay lasts, in seconds of authored time. */
export const SWING_DURATION = 2.4;

/** The fraction of playback where the club meets the ball. */
export const IMPACT_FRACTION = 0.78;

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));

/**
 * Remaps replay progress so a recorded impact at `impactShare` of the replay
 * lands on the authored {@link IMPACT_FRACTION}. A slow backswing puts the
 * recorded impact later in the replay than a fast one; without this the club
 * would reach the ball a handful of frames early or late. The mapping keeps
 * 0 → 0 and 1 → 1 and is monotonic, so the motion still plays in order.
 */
export function alignReplayProgress(
  progress: number,
  impactShare: number,
): number {
  const p = clamp01(progress);
  const share = clamp01(impactShare);
  if (share <= 0.001 || share >= 0.999) return p;
  if (p <= share) return (p / share) * IMPACT_FRACTION;
  return IMPACT_FRACTION + ((p - share) / (1 - share)) * (1 - IMPACT_FRACTION);
}

type Euler = readonly [x: number, y: number, z: number];
type FramePose = Readonly<Record<string, Euler>>;

interface Frame {
  /** Where the frame stands, as a fraction of the whole motion. */
  readonly at: number;
  /** How the pose leaves this frame for the next one. */
  readonly ease: Ease;
  readonly pose: FramePose;
}

/**
 * Address: weight centred, knees soft, hands together in front and the club
 * resting near the ball.
 */
const ADDRESS: FramePose = {
  [BONES.hips]: [0, 0, 0],
  [BONES.torso]: [0.24, 0, 0],
  [BONES.neck]: [-0.16, 0, 0],
  [BONES.leftUpperLeg]: [0.12, 0, 0.04],
  [BONES.leftLowerLeg]: [-0.24, 0, 0],
  [BONES.rightUpperLeg]: [0.12, 0, -0.04],
  [BONES.rightLowerLeg]: [-0.24, 0, 0],
};

/** Takeaway: the club starts back and the shoulders begin to turn. */
const TAKEAWAY: FramePose = {
  ...ADDRESS,
  [BONES.hips]: [0, -0.08, 0],
  [BONES.torso]: [0.22, -0.18, 0.03],
  [BONES.neck]: [-0.14, 0.1, 0],
};

/** Top of the backswing: hands high over the trail shoulder, chest turned. */
const TOP: FramePose = {
  ...ADDRESS,
  [BONES.hips]: [0, -0.22, 0],
  [BONES.torso]: [0.18, -0.62, 0.08],
  [BONES.neck]: [-0.1, 0.34, -0.04],
  [BONES.leftUpperLeg]: [0.05, 0, 0.06],
  [BONES.leftLowerLeg]: [-0.34, 0, 0],
  [BONES.rightUpperLeg]: [0.16, 0, -0.08],
  [BONES.rightLowerLeg]: [-0.2, 0, 0],
};

/** Downswing: the club is on its way down, weight moving to the lead foot. */
const DOWNSWING: FramePose = {
  ...ADDRESS,
  [BONES.hips]: [0, -0.05, 0],
  [BONES.torso]: [0.28, -0.1, 0.02],
  [BONES.neck]: [-0.18, 0.06, 0],
  [BONES.leftUpperLeg]: [0.14, 0, 0.04],
  [BONES.leftLowerLeg]: [-0.28, 0, 0],
  [BONES.rightUpperLeg]: [0.1, 0, -0.04],
  [BONES.rightLowerLeg]: [-0.22, 0, 0],
};

/** Impact: arms extended through the ball, hips opening toward the target. */
const IMPACT: FramePose = {
  ...ADDRESS,
  [BONES.hips]: [0, 0.1, 0],
  [BONES.torso]: [0.3, 0.16, -0.02],
  [BONES.neck]: [-0.2, -0.08, 0],
  [BONES.leftUpperLeg]: [0.16, 0, 0.02],
  [BONES.leftLowerLeg]: [-0.18, 0, 0],
  [BONES.rightUpperLeg]: [0.08, 0, -0.02],
  [BONES.rightLowerLeg]: [-0.28, 0, 0],
};

/** Follow-through: hands climbing over the lead shoulder as the chest turns. */
const FOLLOW: FramePose = {
  ...ADDRESS,
  [BONES.hips]: [0, 0.32, 0],
  [BONES.torso]: [0.16, 0.55, -0.08],
  [BONES.neck]: [-0.1, -0.28, 0.03],
  [BONES.leftUpperLeg]: [0.08, 0, 0.02],
  [BONES.leftLowerLeg]: [-0.14, 0, 0],
  [BONES.rightUpperLeg]: [0.02, 0, -0.02],
  [BONES.rightLowerLeg]: [-0.12, 0, 0],
};

/** Finish: chest facing the target, club high over the lead shoulder. */
const FINISH: FramePose = {
  ...ADDRESS,
  [BONES.hips]: [0, 0.42, 0],
  [BONES.torso]: [0.02, 0.82, -0.12],
  [BONES.neck]: [0, -0.4, 0.05],
  [BONES.leftUpperLeg]: [0.04, 0, 0.01],
  [BONES.leftLowerLeg]: [-0.08, 0, 0],
  [BONES.rightUpperLeg]: [0, 0, -0.01],
  [BONES.rightLowerLeg]: [-0.06, 0, 0],
};

const FRAMES: Frame[] = [
  { at: 0, ease: "in-out", pose: ADDRESS },
  { at: 0.14, ease: "in-out", pose: TAKEAWAY },
  { at: 0.54, ease: "in", pose: TOP },
  { at: 0.7, ease: "in", pose: DOWNSWING },
  { at: IMPACT_FRACTION, ease: "out", pose: IMPACT },
  { at: 0.9, ease: "in-out", pose: FOLLOW },
  { at: 1, ease: "linear", pose: FINISH },
];

/** Where the ball sits in a right-handed address, in the avatar's own space. */
export const BALL_LOCAL = Vector3D.create(-0.52, 0.16, -0.95);

/** The ball in the stance of a player who swings from `direction`. */
export function ballLocal(direction: -1 | 1): Vector3D {
  return Vector3D.create(BALL_LOCAL.x * direction, BALL_LOCAL.y, BALL_LOCAL.z);
}

interface TargetKey {
  readonly at: number;
  readonly p: Vector3D;
}

/**
 * The right hand's grip throughout the swing: address and impact down in front
 * of the ball, a takeaway that stays in front of the hips, hands high over the
 * trail shoulder, then down in front of the chest and up over the lead
 * shoulder.
 */
const HAND_TARGETS: readonly TargetKey[] = [
  { at: 0, p: Vector3D.create(0, 1.02, -0.34) },
  { at: 0.14, p: Vector3D.create(0.03, 1.08, -0.42) },
  { at: 0.3, p: Vector3D.create(0.22, 1.34, -0.36) },
  { at: 0.4, p: Vector3D.create(0.3, 1.6, -0.18) },
  { at: 0.54, p: Vector3D.create(0.3, 1.78, 0.1) },
  { at: 0.63, p: Vector3D.create(0.2, 1.42, -0.42) },
  { at: 0.7, p: Vector3D.create(0.05, 1.12, -0.42) },
  { at: IMPACT_FRACTION, p: Vector3D.create(0, 1.02, -0.34) },
  { at: 0.9, p: Vector3D.create(-0.3, 1.45, -0.25) },
  { at: 1, p: Vector3D.create(-0.25, 1.68, -0.3) },
];

/**
 * Where the club head travels: on the ball at address, back and up over the
 * trail shoulder, down outside the shoulder, through the ball, and up over the
 * lead shoulder. Keeping the head path outside the torso is what stops the
 * shaft cutting through the body.
 */
const CLUB_HEAD_TARGETS: readonly TargetKey[] = [
  { at: 0, p: BALL_LOCAL },
  { at: 0.14, p: Vector3D.create(0.8, 0.15, -0.5) },
  { at: 0.3, p: Vector3D.create(1.0, 1.1, 0.2) },
  { at: 0.54, p: Vector3D.create(0.85, 2.55, 1.05) },
  { at: 0.62, p: Vector3D.create(1.1, 0.8, -0.2) },
  { at: 0.7, p: Vector3D.create(-0.25, 0.5, -1.05) },
  { at: IMPACT_FRACTION, p: BALL_LOCAL },
  { at: 0.9, p: Vector3D.create(-0.95, 2.2, 0.45) },
  { at: 1, p: Vector3D.create(-0.9, 2.4, 0.65) },
];

/** The pose's share of the way from one target to the next, eased like the bones. */
const sampleTarget = (
  keys: readonly TargetKey[],
  fraction: number,
  direction: -1 | 1,
): Vector3D => {
  const f = clamp01(fraction);
  let before = keys[0]!;
  for (const key of keys) {
    if (key.at <= f) {
      before = key;
      continue;
    }
    const share = (f - before.at) / (key.at - before.at);
    const eased = share * share * (3 - 2 * share);
    return Vector3D.create(
      (before.p.x + (key.p.x - before.p.x) * eased) * direction,
      before.p.y + (key.p.y - before.p.y) * eased,
      before.p.z + (key.p.z - before.p.z) * eased,
    );
  }
  return Vector3D.create(before.p.x * direction, before.p.y, before.p.z);
};

/** Where the hands should be at `fraction` of the swing. */
export function handTargetAt(
  fraction: number,
  direction: -1 | 1 = 1,
): Vector3D {
  return sampleTarget(HAND_TARGETS, fraction, direction);
}

/** Where the club head should be aimed at `fraction` of the swing. */
export function clubHeadTargetAt(
  fraction: number,
  direction: -1 | 1 = 1,
): Vector3D {
  return sampleTarget(CLUB_HEAD_TARGETS, fraction, direction);
}

/** `id` with its left/right side swapped. */
function mirrorBone(id: string): string {
  if (id.endsWith(".left")) return `${id.slice(0, -5)}.right`;
  if (id.endsWith(".right")) return `${id.slice(0, -6)}.left`;
  return id;
}

/** The same pose viewed in a mirror hung down the golfer's centre line. */
function mirrorMotion(motion: BoneMotion): BoneMotion {
  return {
    ...motion,
    tracks: motion.tracks.map((track) => ({
      bone: mirrorBone(track.bone),
      keys: track.keys.map((key) => ({
        ...key,
        position: Vector3D.create(
          -key.position.x,
          key.position.y,
          key.position.z,
        ),
        // Reflecting across the x = 0 plane keeps a turn about x and reverses
        // the turns about y and z.
        rotation: {
          x: key.rotation.x,
          y: -key.rotation.y,
          z: -key.rotation.z,
          w: key.rotation.w,
        },
      })),
    })),
  };
}

/** Every bone any frame moves, so each gets a full track. */
function animatedBones(frames: readonly Frame[]): string[] {
  const ids = new Set<string>();
  for (const frame of frames) {
    for (const id of Object.keys(frame.pose)) ids.add(id);
  }
  return [...ids];
}

/**
 * The golf swing as a motion the rig can sample. `direction` picks which side
 * the player swings from; the authored clip is right-handed and mirrored for
 * the other side.
 */
export function golfSwingMotion(
  skeleton: Skeleton,
  direction: -1 | 1 = 1,
): BoneMotion {
  const rest = new Map(
    skeleton.bones.map((bone) => [bone.id, restTransform(bone)]),
  );
  const tracks: BoneTrack[] = [];

  for (const id of animatedBones(FRAMES)) {
    const boneRest = rest.get(id);
    if (boneRest === undefined) continue;

    let current: Euler = [0, 0, 0];
    const keys: BoneKey[] = FRAMES.map((frame) => {
      current = frame.pose[id] ?? current;
      return {
        at: frame.at * SWING_DURATION,
        ease: frame.ease,
        position: Vector3D.create(
          boneRest.position.x,
          boneRest.position.y,
          boneRest.position.z,
        ),
        rotation: Quaternion.fromEuler(
          Vector3D.create(current[0], current[1], current[2]),
        ),
        scale: boneRest.scale,
      };
    });

    tracks.push({ bone: id, keys });
  }

  const motion: BoneMotion = {
    name: "golf-swing",
    framesPerSecond: 30,
    loop: false,
    duration: SWING_DURATION,
    tracks,
  };

  return direction === 1 ? motion : mirrorMotion(motion);
}
