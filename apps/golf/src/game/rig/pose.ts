/**
 * Reading a pose off a skeleton: where every bone rests, where a motion carries
 * it at a moment. Repurposed from the voxel-rigger's `skeleton/pose.ts`, with
 * the editing helpers a rig editor needs left out.
 */

import { Quaternion, Vector3D } from "./math";
import {
  composeTransforms,
  identityTransform,
  type Transform,
} from "./transform";
import type {
  Bone,
  BoneKey,
  BoneMotion,
  BoneTrack,
  Ease,
  Skeleton,
} from "./types";

/** The bone called `id`, or undefined for a skeleton that has none. */
export function findBone(skeleton: Skeleton, id: string): Bone | undefined {
  return skeleton.bones.find((bone) => bone.id === id);
}

/** How a bone stands at rest, in its parent's space. */
export function restTransform(bone: Bone): Transform {
  return {
    position: Vector3D.create(
      bone.position.x,
      bone.position.y,
      bone.position.z,
    ),
    rotation: { ...bone.rotation },
    scale: bone.scale,
  };
}

/**
 * Where `bone` rests in the skeleton, its own rest carried by every bone above
 * it. A parent naming a bone the skeleton does not hold, and a cycle of
 * parents, both end the walk, so a tree that is not one still places a bone.
 */
export function restWorld(skeleton: Skeleton, bone: Bone): Transform {
  const chain: Bone[] = [];
  const seen = new Set<string>();
  let current: Bone | undefined = bone;

  while (current !== undefined && !seen.has(current.id)) {
    seen.add(current.id);
    chain.push(current);
    const parent: string | null = current.parent;
    current = parent === null ? undefined : findBone(skeleton, parent);
  }

  let world = identityTransform();

  for (const node of chain.reverse()) {
    world = composeTransforms(world, restTransform(node));
  }

  return world;
}

/** How far along the run from one key to the next a pose stands. */
function eased(ease: Ease, share: number): number {
  switch (ease) {
    case "hold":
      return 0;
    case "in":
      return share * share;
    case "out":
      return share * (2 - share);
    case "in-out":
      return share * share * (3 - 2 * share);
    default:
      return share;
  }
}

/** The transform the key before `time` carries, and the one after it. */
function surrounding(
  track: BoneTrack,
  time: number,
): { before: BoneKey; after?: BoneKey } | undefined {
  const keys = track.keys;
  if (keys.length === 0) {
    return undefined;
  }

  let before = keys[0]!;
  for (const key of keys) {
    if (key.at <= time) {
      before = key;
    } else {
      return { before, after: key };
    }
  }

  return { before };
}

/** Where `track` carries its bone at `time`, or undefined for an empty track. */
export function sampleTrack(
  track: BoneTrack,
  time: number,
  out: Transform = identityTransform(),
): Transform | undefined {
  const pair = surrounding(track, time);
  if (pair === undefined) {
    return undefined;
  }

  const { before, after } = pair;

  if (after === undefined || after.at === before.at) {
    out.position = Vector3D.create(
      before.position.x,
      before.position.y,
      before.position.z,
    );
    out.rotation = { ...before.rotation };
    out.scale = before.scale;
    return out;
  }

  const share = eased(before.ease, (time - before.at) / (after.at - before.at));

  out.position.x =
    before.position.x + (after.position.x - before.position.x) * share;
  out.position.y =
    before.position.y + (after.position.y - before.position.y) * share;
  out.position.z =
    before.position.z + (after.position.z - before.position.z) * share;
  out.scale = before.scale + (after.scale - before.scale) * share;
  Quaternion.slerp(before.rotation, after.rotation, share, out.rotation);
  return out;
}

/**
 * The transform every bone of `skeleton` stands at, in its parent's space, at
 * `time` seconds into `motion`. A bone the motion does not name rests as it was
 * drawn.
 */
export function poseSkeleton(
  skeleton: Skeleton,
  motion: BoneMotion | undefined,
  time: number,
): Map<string, Transform> {
  const posed = new Map<string, Transform>();

  for (const bone of skeleton.bones) {
    posed.set(bone.id, restTransform(bone));
  }

  if (motion === undefined) {
    return posed;
  }

  for (const track of motion.tracks) {
    const transform = sampleTrack(track, time);
    if (transform !== undefined && posed.has(track.bone)) {
      posed.set(track.bone, transform);
    }
  }

  return posed;
}

/** The moment the last key of `motion` stands at. */
export function motionDuration(motion: BoneMotion): number {
  let last = 0;
  for (const track of motion.tracks) {
    for (const key of track.keys) {
      last = Math.max(last, key.at);
    }
  }
  return last;
}
