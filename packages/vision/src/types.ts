/** What the pose worker and the swing tracker exchange. */

/** A box in the 0…1000 coordinate space on each image axis. */
export type ImageBox = readonly [
  x1: number,
  y1: number,
  x2: number,
  y2: number,
];

/**
 * One MediaPipe pose landmark, normalised to `0…1` on each image axis.
 *
 * `visibility` and `presence` are the model's confidence that the joint is in
 * frame; the tracker uses them to ignore wrists that are behind the player.
 */
export interface PoseLandmark {
  readonly x: number;
  readonly y: number;
  readonly z?: number;
  readonly visibility?: number;
  readonly presence?: number;
}

export interface VisionDetection {
  /** Milliseconds since the tracker started. */
  readonly t: number;
  /** 33 landmarks for the first (and usually only) pose, or empty. */
  readonly landmarks: readonly PoseLandmark[];
  readonly worldLandmarks?: readonly PoseLandmark[];
  readonly inferenceMs?: number;
}

/** One hand position, already mirrored so right on screen is right in play. */
export interface HandSample {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly score: number;
  readonly t: number;
  readonly rawNames: readonly string[];
  /** True when this came from real wrist/hand landmarks. */
  readonly direct: boolean;
}

export type VisionStatus = "off" | "loading" | "ready" | "simulated" | "error";

/** Where the tracker's video is coming from. */
export type CameraSource = "none" | "local" | "phone" | "simulated";

export interface TrackerStats {
  readonly status: VisionStatus;
  readonly source: CameraSource;
  /** Effective detection rate, frames per second. */
  readonly rate: number;
  readonly latencyMs: number;
  readonly message?: string;
}
