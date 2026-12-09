/**
 * The 10 Hz hand stream becomes a swing recording.
 *
 * `SwingRecorder` owns the gate logic. This adapter adds the HUD-facing
 * backswing/power readout and a single place to feed both real pose samples
 * and the synthetic demo, so a fake swing and a webcam swing take exactly the
 * same path through the game.
 */

import {
  SwingRecorder,
  type RecordedSwing,
  type SwingSample,
} from "@ar-golf/engine";
import { simulatedSwingSamples, type HandSample } from "@ar-golf/vision";

export interface SwingInputHandlers {
  onSample?(sample: HandSample): void;
  onSwing?(recorded: RecordedSwing): void;
  onProgress?(state: {
    readonly phase: "idle" | "backswing";
    readonly backswing: number;
  }): void;
}

export class SwingInput {
  private readonly recorder = new SwingRecorder();

  constructor(private readonly handlers: SwingInputHandlers = {}) {}

  get phase(): "idle" | "backswing" {
    return this.recorder.state;
  }

  get backswing(): number {
    return this.recorder.backswing;
  }

  reset(): void {
    this.recorder.reset();
  }

  tick(now: number): void {
    this.recorder.tick(now);
  }

  /** Accepts a smoothed hand sample from pose tracking or the simulator. */
  feed(sample: HandSample): void {
    this.handlers.onSample?.(sample);

    const point: SwingSample = {
      x: sample.x,
      y: sample.y,
      t: sample.t,
    };
    const recorded = this.recorder.feed(point);
    this.handlers.onProgress?.({
      phase: this.recorder.state,
      backswing: this.recorder.backswing,
    });
    if (recorded !== undefined) {
      this.handlers.onSwing?.(recorded);
    }
  }

  /**
   * Feeds a complete synthetic swing through the same recorder. Used by the
   * Auto-demo button and as the no-camera fallback.
   */
  simulate(power = 0.82, curve = 0.05, start = performance.now()): void {
    for (const sample of simulatedSwingSamples(start, power, curve)) {
      this.feed(sample);
    }
  }
}
