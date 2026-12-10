/**
 * Turns a recorded hand crossing into a yes/no answer: was that a golf swing,
 * or just a wave?
 *
 * MediaPipe's skeleton is good; the hard part is interpreting it. The recorder
 * already refuses to arm unless the hand was at address and then crosses the
 * gate, which removes most casual motion. This filter adds the last checks and
 * uses the torso to relax them when the player is clearly in a golf stance.
 *
 * All coordinates are normalised pose landmarks (`0…1`, y down).
 */

import type { RecordedSwing } from "@ar-golf/engine";
import type { PoseLandmark } from "@ar-golf/vision";

/** A swing must have travelled this far from the address line. */
const MIN_SWING_BACKSWING = 0.1;
/** Image units per second through the gate. */
const MIN_GATE_SPEED = 300;
/**
 * Hands must be in this vertical band at impact. Above it is a wave; below it
 * is a hand brushing the floor.
 */
const MIN_IMPACT_Y = 300;
const MAX_IMPACT_Y = 940;

/** How turned a torso must be to unlock the gentler swing path. */
const SIDE_ON_ROTATION = 0.3;
const SIDE_ON_MIN_BACKSWING = 0.05;
const SIDE_ON_MIN_SPEED = 160;
const SIDE_ON_MIN_Y = 280;
const SIDE_ON_MAX_Y = 960;

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));

const visible = (
  landmark: PoseLandmark | undefined,
): landmark is PoseLandmark =>
  landmark !== undefined &&
  Number.isFinite(landmark.x) &&
  Number.isFinite(landmark.y) &&
  (landmark.visibility ?? 1) >= 0.3;

/**
 * How side-on the shoulders are to the camera: 0 is square-on (shoulders wide)
 * and 1 is fully turned (the shoulder line is foreshortened). Comparing the
 * shoulder span with the torso's length makes it independent of how close the
 * player stands.
 */
export const torsoRotation = (
  landmarks: readonly PoseLandmark[] | undefined,
): number => {
  if (landmarks === undefined || landmarks.length < 33) return 0;
  const leftShoulder = landmarks[11];
  const rightShoulder = landmarks[12];
  const leftHip = landmarks[23];
  const rightHip = landmarks[24];
  if (
    !visible(leftShoulder) ||
    !visible(rightShoulder) ||
    !visible(leftHip) ||
    !visible(rightHip)
  ) {
    return 0;
  }

  const shoulderSpan = Math.abs(leftShoulder.x - rightShoulder.x);
  const shoulderMidX = (leftShoulder.x + rightShoulder.x) / 2;
  const shoulderMidY = (leftShoulder.y + rightShoulder.y) / 2;
  const hipMidX = (leftHip.x + rightHip.x) / 2;
  const hipMidY = (leftHip.y + rightHip.y) / 2;
  const torsoHeight = Math.hypot(
    shoulderMidX - hipMidX,
    shoulderMidY - hipMidY,
  );
  if (torsoHeight < 1e-3) return 0;

  // ~0.9 is square-on; ~0.4 is a strong side-on stance.
  const aspect = shoulderSpan / torsoHeight;
  return clamp01((0.9 - aspect) / 0.5);
};

/**
 * The gate the recorder already applied, plus the stance/height checks. A
 * clearly side-on torso is a strong golf signal, so it may trigger with a
 * shallower and slower pass than a front-on wave.
 */
export const looksLikeGolfSwing = (
  recorded: RecordedSwing,
  rotation: number,
): boolean => {
  const waistHeight =
    recorded.impact.y >= MIN_IMPACT_Y && recorded.impact.y <= MAX_IMPACT_Y;
  if (
    recorded.backswing >= MIN_SWING_BACKSWING &&
    recorded.gateSpeed >= MIN_GATE_SPEED &&
    waistHeight
  ) {
    return true;
  }

  return (
    rotation >= SIDE_ON_ROTATION &&
    recorded.backswing >= SIDE_ON_MIN_BACKSWING &&
    recorded.gateSpeed >= SIDE_ON_MIN_SPEED &&
    recorded.impact.y >= SIDE_ON_MIN_Y &&
    recorded.impact.y <= SIDE_ON_MAX_Y
  );
};
