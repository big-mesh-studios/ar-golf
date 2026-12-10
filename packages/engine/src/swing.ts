/**
 * The 10 Hz vision swing recorder and its 60 FPS playback.
 *
 * A webcam model sees a hand about ten times a second. That is far too coarse
 * to animate directly, but it is plenty to find three things: how far back the
 * hand went, how fast it crossed the impact gate, and whether the path sloped up
 * or down. Those become one recorded sample list which the avatar replays in
 * slow motion while the ball is launched at the impact keyframe.
 */

import { clamp } from "./math";
import type { SwingSample } from "./types";

export const BACKSWING_X = 430;
export const GATE_X = 500;
export const IDLE_TIMEOUT_MS = 1500;
export const PLAYBACK_MS = 2400;

/**
 * A swing can go either way. The gate is centred at {@link GATE_X}; the hand
 * must first leave the address band on one side (backswing) and then cross the
 * gate back through the middle. `BACKSWING_X` is the left departure edge and
 * {@link BACKSWING_X_MAX} the symmetric right edge, so left- and right-handed
 * players both register.
 */
export const BACKSWING_X_MAX = 570;
/**
 * The previous sample must be inside this centred band for a backswing to arm.
 * At address the hands sit near the middle; requiring that stops a hand that
 * is merely waving or dancing around from being read as a golf swing.
 */
export const ARM_X_MIN = 360;
export const ARM_X_MAX = 640;

const BACKSWING_SPAN = 350;

export interface RecordedSwing {
  readonly samples: readonly SwingSample[];
  readonly impactIndex: number;
  readonly impact: SwingSample;
  /** 0…1. */
  readonly power: number;
  /** Vertical path slope through the gate, −0.65…0.65. */
  readonly pathSlope: number;
  /** −1 draw … 0 straight … 1 fade. */
  readonly curve: number;
  /** 0…1, how much backswing the player took. */
  readonly backswing: number;
  /** Gate speed in image units per second. */
  readonly gateSpeed: number;
  /** Direction of travel through impact: +1 rightwards, −1 leftwards. */
  readonly direction: -1 | 1;
}

const interpolate = (
  a: SwingSample,
  b: SwingSample,
  t: number,
): SwingSample => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
  t: a.t + (b.t - a.t) * t,
});

/**
 * Tracks hand samples and returns a completed swing when the hand crosses the
 * impact gate. Feed it frames; it never queues them and never launches by
 * itself, so the caller decides what a swing means.
 */
export class SwingRecorder {
  private phase: "idle" | "backswing" = "idle";
  private samples: SwingSample[] = [];
  /** −1: backswing to the left, +1: to the right. */
  private side: -1 | 1 = -1;
  private extreme = GATE_X;
  private previous: SwingSample | undefined;
  private lastSeen = 0;

  get state(): "idle" | "backswing" {
    return this.phase;
  }

  get backswing(): number {
    return clamp(this.depth / BACKSWING_SPAN, 0, 1);
  }

  get recent(): readonly SwingSample[] {
    return this.samples;
  }

  private get depth(): number {
    return this.side === -1
      ? BACKSWING_X - this.extreme
      : this.extreme - BACKSWING_X_MAX;
  }

  reset(): void {
    this.phase = "idle";
    this.samples = [];
    this.side = -1;
    this.extreme = GATE_X;
    this.previous = undefined;
  }

  /** Call when no sample arrives for a while, so a stale swing goes away. */
  tick(now: number): void {
    if (this.phase === "backswing" && now - this.lastSeen > IDLE_TIMEOUT_MS) {
      this.reset();
    }
  }

  feed(sample: SwingSample): RecordedSwing | undefined {
    this.lastSeen = sample.t;

    if (this.phase === "idle") {
      const previous = this.previous;
      this.previous = sample;
      if (previous === undefined) return undefined;

      // Arm only from a deliberate, centred address. A hand that is already far
      // to one side (dancing, a wave in progress) does not start a swing.
      const armed = previous.x >= ARM_X_MIN && previous.x <= ARM_X_MAX;
      const side: -1 | 0 | 1 =
        sample.x < BACKSWING_X ? -1 : sample.x > BACKSWING_X_MAX ? 1 : 0;
      if (!armed || side === 0) return undefined;

      this.phase = "backswing";
      this.side = side;
      this.extreme = sample.x;
      // Keep the address frame that preceded the backswing so the replay
      // starts from the golfer's stance rather than mid-arc.
      this.samples = [{ ...previous }, { ...sample }];
      return undefined;
    }

    if (this.side === -1) this.extreme = Math.min(this.extreme, sample.x);
    else this.extreme = Math.max(this.extreme, sample.x);

    this.samples.push({ ...sample });
    if (this.samples.length > 40)
      this.samples.splice(0, this.samples.length - 40);

    const previous = this.previous;
    this.previous = sample;
    if (previous === undefined) return undefined;

    // Cross back through the gate on either side of the ball.
    const crossed =
      this.side === -1
        ? previous.x < GATE_X && sample.x >= GATE_X
        : previous.x > GATE_X && sample.x <= GATE_X;
    if (!crossed) return undefined;

    const dxSigned = sample.x - previous.x;
    const dx = Math.max(1, Math.abs(dxSigned));
    const dy = sample.y - previous.y;
    const dt = Math.max(0.02, (sample.t - previous.t) / 1000);
    const fraction = clamp((GATE_X - previous.x) / dxSigned, 0, 1);
    const impact: SwingSample = {
      x: GATE_X,
      y: previous.y + dy * fraction,
      t: previous.t + (sample.t - previous.t) * fraction,
    };
    this.samples[this.samples.length - 1] = impact;

    const backswing = clamp(this.depth / BACKSWING_SPAN, 0.15, 1);
    const gateSpeed = dx / dt;
    const tempo = clamp(gateSpeed / 1400, 0.35, 1.15);
    const power = clamp(backswing * 0.72 + tempo * 0.28, 0.18, 1);
    const pathSlope = clamp(dy / dx, -0.65, 0.65);

    // A little follow-through, synthesized because the gate frame is the last
    // thing the vision model told us about. It continues the hand in the
    // direction it was already travelling and is what makes the replay read as
    // a golf swing rather than a hand stopping at the ball.
    const direction: -1 | 1 = this.side === -1 ? 1 : -1;
    const follow = [
      {
        x: GATE_X + direction * 115,
        y: impact.y - 45,
        t: impact.t + 110,
      },
      {
        x: GATE_X + direction * 205,
        y: impact.y - 82,
        t: impact.t + 250,
      },
    ];

    const recorded: RecordedSwing = {
      samples: [...this.samples, ...follow],
      impactIndex: this.samples.length - 1,
      impact,
      power,
      pathSlope,
      curve: pathSlope,
      backswing,
      gateSpeed,
      direction,
    };

    this.reset();
    return recorded;
  }
}

export interface PlaybackFrame {
  readonly sample: SwingSample;
  readonly impact: boolean;
  readonly done: boolean;
  /** 0…1 through the whole replay. */
  readonly progress: number;
}

/**
 * Replays a recorded swing over a fixed wall-clock duration, mapping the
 * irregular 10 Hz sample times onto one smooth 60 FPS arc.
 */
export class SwingPlayback {
  private readonly first: number;
  private readonly span: number;
  readonly impactMs: number;

  constructor(
    readonly recorded: RecordedSwing,
    readonly durationMs = PLAYBACK_MS,
  ) {
    this.first = recorded.samples[0]?.t ?? 0;
    const last = recorded.samples[recorded.samples.length - 1]?.t ?? this.first;
    this.span = Math.max(1, last - this.first);
    this.impactMs =
      ((recorded.impact.t - this.first) / this.span) * this.durationMs;
  }

  sampleAt(elapsedMs: number): PlaybackFrame {
    const progress = clamp(elapsedMs / this.durationMs, 0, 1);
    const recordedTime = this.first + progress * this.span;
    const samples = this.recorded.samples;

    let index = samples.length - 1;
    for (let i = 1; i < samples.length; i++) {
      if (samples[i]!.t >= recordedTime) {
        index = i;
        break;
      }
    }

    const a = samples[Math.max(0, index - 1)]!;
    const b = samples[index]!;
    const span = b.t - a.t;
    const t = span === 0 ? 0 : clamp((recordedTime - a.t) / span, 0, 1);

    return {
      sample: interpolate(a, b, t),
      impact: elapsedMs >= this.impactMs,
      done: elapsedMs >= this.durationMs,
      progress,
    };
  }
}

/**
 * A synthetic swing, for the “Auto-demo” button and for tests. It is shaped
 * like the vision samples: a slow backswing, a fast sweep through the gate,
 * and a handful of frames. Feed it through `SwingRecorder` to get a recording
 * with exactly the same meaning as a real one.
 */
export const demoSwingSamples = (
  power = 0.82,
  curve = 0.06,
  start = 0,
): SwingSample[] => {
  const depth = 350 * clamp(power, 0.15, 1);
  const minX = BACKSWING_X - depth;
  const samples: SwingSample[] = [];
  const push = (x: number, y: number, t: number): void => {
    samples.push({ x, y, t: start + t });
  };

  // Address → backswing, about 800 ms.
  for (let i = 0; i <= 8; i++) {
    const t = (i / 8) * 800;
    const ease = i / 8;
    push(470 + (minX - 470) * ease * ease, 560 - ease * 35, t);
  }
  // Downswing through the gate, about 90 ms.
  const gateX = GATE_X;
  const gateAt = 890;
  push(minX + (gateX - minX) * 0.55, 525 + curve * 18, gateAt - 45);
  push(gateX, 525 + curve * 42, gateAt);
  return samples;
};
