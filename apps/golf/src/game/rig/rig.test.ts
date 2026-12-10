// @vitest-environment node
import { describe, expect, it } from "vitest";
import { Quaternion, Vector3D } from "./math";
import { poseSkeleton, restTransform, sampleTrack } from "./pose";
import { BONES, golferSkeleton } from "./skeleton";
import {
  alignReplayProgress,
  golfSwingMotion,
  IMPACT_FRACTION,
  SWING_DURATION,
} from "./swing-motion";

describe("rig math", () => {
  it("turns a forward vector toward the golfer's right about +Y", () => {
    const turn = Quaternion.fromEuler(Vector3D.create(0, Math.PI / 2, 0));
    const moved = Vector3D.rotateQuaternion(Vector3D.create(0, 0, 1), turn);
    expect(moved.x).toBeCloseTo(1, 6);
    expect(moved.z).toBeCloseTo(0, 6);
  });
});

describe("golfer skeleton", () => {
  it("is one tree with every parent present", () => {
    const skeleton = golferSkeleton();
    const ids = new Set(skeleton.bones.map((bone) => bone.id));
    expect(ids.size).toBe(skeleton.bones.length);
    for (const bone of skeleton.bones) {
      if (bone.parent !== null) expect(ids.has(bone.parent)).toBe(true);
    }
  });
});

describe("golfSwingMotion", () => {
  it("keeps every bone's rest offset in its keys", () => {
    const skeleton = golferSkeleton();
    const motion = golfSwingMotion(skeleton, 1);
    const rest = new Map(
      skeleton.bones.map((bone) => [bone.id, restTransform(bone)]),
    );
    expect(motion.tracks.length).toBeGreaterThan(0);
    for (const track of motion.tracks) {
      const boneRest = rest.get(track.bone);
      expect(boneRest).toBeDefined();
      for (const key of track.keys) {
        expect(key.position.x).toBeCloseTo(boneRest!.position.x, 6);
        expect(key.position.y).toBeCloseTo(boneRest!.position.y, 6);
        expect(key.position.z).toBeCloseTo(boneRest!.position.z, 6);
      }
    }
  });

  it("samples a different pose at the top and at impact", () => {
    const skeleton = golferSkeleton();
    const motion = golfSwingMotion(skeleton, 1);
    const address = poseSkeleton(skeleton, motion, 0);
    const top = poseSkeleton(skeleton, motion, SWING_DURATION * 0.54);
    const impact = poseSkeleton(
      skeleton,
      motion,
      SWING_DURATION * IMPACT_FRACTION,
    );

    expect(address.get(BONES.rightUpperLeg)!.rotation).not.toEqual(
      top.get(BONES.rightUpperLeg)!.rotation,
    );
    expect(top.get(BONES.torso)!.rotation).not.toEqual(
      impact.get(BONES.torso)!.rotation,
    );
  });

  it("mirrors the swing for the opposite handedness", () => {
    const skeleton = golferSkeleton();
    const right = golfSwingMotion(skeleton, 1);
    const left = golfSwingMotion(skeleton, -1);

    const rightIds = new Set(right.tracks.map((track) => track.bone));
    for (const id of rightIds) {
      const mirrored = id.endsWith(".left")
        ? `${id.slice(0, -5)}.right`
        : id.endsWith(".right")
          ? `${id.slice(0, -6)}.left`
          : id;
      expect(left.tracks.some((track) => track.bone === mirrored)).toBe(true);
    }

    const torso = left.tracks.find((track) => track.bone === BONES.torso)!;
    const rightTorso = right.tracks.find(
      (track) => track.bone === BONES.torso,
    )!;
    // A mirror reverses a turn about Y while keeping it a unit quaternion.
    expect(torso.keys[1]!.rotation.y).toBeCloseTo(
      -rightTorso.keys[1]!.rotation.y,
      6,
    );
  });
});

describe("alignReplayProgress", () => {
  it("puts the recorded impact on the authored impact frame", () => {
    const share = 0.66;
    expect(alignReplayProgress(0, share)).toBe(0);
    expect(alignReplayProgress(share, share)).toBeCloseTo(IMPACT_FRACTION, 6);
    expect(alignReplayProgress(1, share)).toBe(1);
  });

  it("stays monotonic across the impact", () => {
    const share = 0.66;
    const before = alignReplayProgress(share - 0.1, share);
    const at = alignReplayProgress(share, share);
    const after = alignReplayProgress(share + 0.1, share);
    expect(before).toBeLessThan(at);
    expect(at).toBeLessThan(after);
  });
});

describe("sampleTrack", () => {
  it("interpolates positions between keys", () => {
    const skeleton = golferSkeleton();
    const bone = skeleton.bones.find((held) => held.id === BONES.torso)!;
    const rest = restTransform(bone);
    const start = {
      ...rest,
      at: 0,
      ease: "linear" as const,
      position: Vector3D.create(0, 0, 0),
    };
    const end = {
      ...rest,
      at: 2,
      ease: "linear" as const,
      position: Vector3D.create(0, 4, 0),
    };
    const middle = sampleTrack({ bone: BONES.torso, keys: [start, end] }, 1)!;
    expect(middle.position.y).toBeCloseTo(2, 6);
  });
});
