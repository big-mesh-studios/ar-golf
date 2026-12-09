/**
 * Turns MediaPipe pose landmarks into the one hand a golf swing should follow.
 *
 * MediaPipe Pose Landmarker reports 33 body joints. We only need the hands:
 * both wrists plus the index, pinky and thumb points. Averaging both hands
 * tracks the middle of the grip, which is smoother through a two-handed swing
 * than following one wrist; if only one hand is visible, that hand is used.
 *
 * Landmark coordinates are normalised to the raw (unmirrored) camera frame.
 * The returned sample is mirrored into the same 0…1000 game space the swing
 * recorder has always used, so a hand moving right on screen moves right in the
 * game.
 *
 * Landmark indices are fixed by the MediaPipe Pose Landmarker model:
 * 15/16 wrists, 17/18 pinkies, 19/20 indexes, 21/22 thumbs.
 */

import type { HandSample, PoseLandmark, VisionDetection } from "./types";

export const LEFT_WRIST = 15;
export const RIGHT_WRIST = 16;

/** MediaPipe's 33-landmark skeleton, used by the picture-in-picture overlay. */
export const POSE_CONNECTIONS: readonly (readonly [number, number])[] = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 7],
  [0, 4],
  [4, 5],
  [5, 6],
  [6, 8],
  [9, 10],
  [11, 12],
  [11, 13],
  [13, 15],
  [15, 17],
  [15, 19],
  [15, 21],
  [17, 19],
  [12, 14],
  [14, 16],
  [16, 18],
  [16, 20],
  [16, 22],
  [18, 20],
  [11, 23],
  [12, 24],
  [23, 24],
  [23, 25],
  [24, 26],
  [25, 27],
  [26, 28],
  [27, 29],
  [28, 30],
  [29, 31],
  [30, 32],
  [27, 31],
  [28, 32],
];

const LEFT_HAND = [LEFT_WRIST, 17, 19, 21] as const;
const RIGHT_HAND = [RIGHT_WRIST, 18, 20, 22] as const;

/** Wrists need a little more confidence than fingertips to be useful. */
const MIN_WRIST_VISIBILITY = 0.35;
const MIN_HAND_VISIBILITY = 0.2;
/** A lone wrist still gets a small box so the PiP has something to draw. */
const MIN_HALF_EXTENT = 0.025;

const clamp = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, value));

const confidence = (landmark: PoseLandmark): number =>
  clamp(
    Math.min(landmark.visibility ?? 1, landmark.presence ?? 1),
    0,
    1,
  );

const usable = (
  landmark: PoseLandmark | undefined,
  minVisibility: number,
): landmark is PoseLandmark =>
  landmark !== undefined &&
  Number.isFinite(landmark.x) &&
  Number.isFinite(landmark.y) &&
  confidence(landmark) >= minVisibility;

interface HandPoints {
  readonly points: readonly PoseLandmark[];
  readonly score: number;
  readonly names: readonly string[];
}

const collectHand = (
  landmarks: readonly PoseLandmark[],
  indices: readonly number[],
  name: string,
): HandPoints | undefined => {
  const wrist = landmarks[indices[0]!];
  if (!usable(wrist, MIN_WRIST_VISIBILITY)) return undefined;

  const points: PoseLandmark[] = [wrist];
  for (const index of indices.slice(1)) {
    const landmark = landmarks[index];
    if (usable(landmark, MIN_HAND_VISIBILITY)) points.push(landmark);
  }

  const score =
    points.reduce((sum, landmark) => sum + confidence(landmark), 0) /
    points.length;

  return { points, score, names: [name] };
};

/**
 * Extracts the hand a swing should follow. Returns `undefined` when no pose or
 * no visible wrist was found, which the tracker treats as “step back a little”.
 */
export const extractHand = (
  detection: VisionDetection,
  previous?: HandSample,
): HandSample | undefined => {
  const landmarks = detection.landmarks;
  if (landmarks.length < 33) return undefined;

  const hands = [
    collectHand(landmarks, LEFT_HAND, "left hand"),
    collectHand(landmarks, RIGHT_HAND, "right hand"),
  ].filter((hand): hand is HandPoints => hand !== undefined);

  if (hands.length === 0) return undefined;

  // With both hands in view use the middle of the grip. When one hand is
  // visible but clearly much less confident, prefer the other one so a hand
  // briefly hidden behind the body does not drag the sample sideways.
  let used = hands;
  if (hands.length === 2 && hands[0]!.score - hands[1]!.score > 0.35) {
    used = [hands[0]!];
  } else if (
    hands.length === 2 &&
    hands[1]!.score - hands[0]!.score > 0.35
  ) {
    used = [hands[1]!];
  }

  const points = used.flatMap((hand) => hand.points);
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }

  if (maxX - minX < MIN_HALF_EXTENT * 2) {
    const centre = (minX + maxX) / 2;
    minX = centre - MIN_HALF_EXTENT;
    maxX = centre + MIN_HALF_EXTENT;
  }
  if (maxY - minY < MIN_HALF_EXTENT * 2) {
    const centre = (minY + maxY) / 2;
    minY = centre - MIN_HALF_EXTENT;
    maxY = centre + MIN_HALF_EXTENT;
  }

  const score =
    used.reduce((sum, hand) => sum + hand.score, 0) / used.length;
  const names = [...new Set(used.flatMap((hand) => hand.names))];

  // Mirror x into game space. The camera frame is a mirror image of what the
  // player sees, and the recorder's gate assumes the on-screen direction.
  const x1 = clamp(1000 - maxX * 1000, 0, 1000);
  const x2 = clamp(1000 - minX * 1000, 0, 1000);
  const y1 = clamp(minY * 1000, 0, 1000);
  const y2 = clamp(maxY * 1000, 0, 1000);

  // `previous` is accepted for API symmetry with the old object-box parser and
  // future hysteresis; the grip centre is already stable enough without it.
  void previous;

  return {
    x: (x1 + x2) / 2,
    y: (y1 + y2) / 2,
    w: Math.max(1, x2 - x1),
    h: Math.max(1, y2 - y1),
    score,
    t: detection.t,
    rawNames: names,
    direct: true,
  };
};

/** A short label for the HUD's PiP, describing where the sample came from. */
export const describeSample = (sample: HandSample): string =>
  `pose: ${sample.rawNames.join(" + ")}`;
