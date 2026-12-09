/** What the Mirage worker and the swing tracker exchange. */

/** A box in the 0…1000 coordinate space on each image axis. */
export type ImageBox = readonly [
  x1: number,
  y1: number,
  x2: number,
  y2: number,
];

export interface MirageObject {
  readonly name: string;
  readonly score: number;
  readonly box: ImageBox;
  readonly position?: string;
}

export interface MirageDetection {
  /** Milliseconds since the tracker started. */
  readonly t: number;
  readonly objects: readonly MirageObject[];
  /** Raw model text, kept so the HUD can reveal the vocabulary. */
  readonly raw?: string;
  readonly inferenceMs?: number;
}

/** One smoothed hand position, already mirrored so right on screen is right in play. */
export interface HandSample {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly score: number;
  readonly t: number;
  readonly rawNames: readonly string[];
  /** True when this came from a hand/palm box, false when person-box guessed. */
  readonly direct: boolean;
}

export type MirageStatus = "off" | "loading" | "ready" | "simulated" | "error";

/** Where the tracker's video is coming from. */
export type CameraSource = "none" | "local" | "phone" | "simulated";

export interface TrackerStats {
  readonly status: MirageStatus;
  readonly source: CameraSource;
  /** Effective detection rate, frames per second. */
  readonly rate: number;
  readonly latencyMs: number;
  readonly message?: string;
}
