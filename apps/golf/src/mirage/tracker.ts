/**
 * The main-thread Mirage tracker.
 *
 * Responsibilities are deliberately narrow: own the camera, ask the WASM
 * worker for detections about ten times a second, turn the object list into
 * one hand sample, and publish frames and stats. It does not know what a golf
 * swing is — `SwingInput` does — and it never throws into the game loop. Any
 * missing asset, denied camera or worker crash leaves the app in simulated
 * mode.
 */

import {
  extractHand,
  readObjects,
  simulatedIdleSample,
  type HandSample,
  type MirageDetection,
  type MirageObject,
  type MirageStatus,
  type TrackerStats,
} from "@ar-golf/mirage";
import type { RecordedSwing } from "@ar-golf/engine";
import { SwingInput } from "./swing-input";
import type {
  MirageWorkerRequest,
  MirageWorkerResponse,
} from "./worker-protocol";

export interface TrackerFrame {
  readonly detection: MirageDetection;
  readonly hand: HandSample | undefined;
  readonly videoReady: boolean;
}

export interface MirageTrackerHandlers {
  onStats?(stats: TrackerStats): void;
  onSample?(sample: HandSample): void;
  onFrame?(frame: TrackerFrame): void;
  onSwing?(recorded: RecordedSwing): void;
}

const CAPTURE_WIDTH = 256;
const CAPTURE_HEIGHT = 192;
const DETECT_INTERVAL_MS = 100;
const MAX_TRAIL = 24;
const MAX_FAILURES = 3;

const messageFor = (status: MirageStatus): string => {
  switch (status) {
    case "loading":
      return "Loading the Cactus Mirage engine…";
    case "ready":
      return "Mirage is watching your hand.";
    case "simulated":
      return "Simulated tracker — Auto-demo still works.";
    case "error":
      return "Mirage could not start. The simulated swing is ready.";
    default:
      return "Enable the camera, or use the auto-demo swing.";
  }
};

export class MirageTracker {
  readonly input: SwingInput;

  private status: MirageStatus = "off";
  private rate = 0;
  private latency = 0;
  private message = messageFor("off");

  private worker: Worker | undefined;
  private video: HTMLVideoElement | undefined;
  private stream: MediaStream | undefined;
  private capture: HTMLCanvasElement | undefined;
  private context: CanvasRenderingContext2D | null = null;

  private detectTimer = 0;
  private simulateTimer = 0;
  private busy = false;
  private synthetic = false;
  private requestId = 0;
  private failures = 0;
  private startedAt = 0;
  private previous: HandSample | undefined;
  private readonly resultTimes: number[] = [];
  private readonly latencies: number[] = [];

  latest: TrackerFrame | undefined;
  readonly trail: HandSample[] = [];

  constructor(private readonly handlers: MirageTrackerHandlers = {}) {
    this.input = new SwingInput({
      onSample: (sample) => {
        this.handlers.onSample?.(sample);
        this.trail.push(sample);
        if (this.trail.length > MAX_TRAIL) this.trail.shift();
      },
      onSwing: (recorded) => this.handlers.onSwing?.(recorded),
    });
  }

  get stats(): TrackerStats {
    return {
      status: this.status,
      rate: Math.round(this.rate * 10) / 10,
      latencyMs: Math.round(this.latency),
      message: this.message,
    };
  }

  get videoElement(): HTMLVideoElement | undefined {
    return this.video;
  }

  /** Enables the camera and starts the worker. Resolves to the final status. */
  async enable(): Promise<MirageStatus> {
    if (this.status === "ready" || this.status === "loading") {
      return this.status;
    }

    this.stopSimulatedIdle();
    this.setStatus("loading", messageFor("loading"));

    if (
      typeof navigator === "undefined" ||
      navigator.mediaDevices?.getUserMedia === undefined
    ) {
      this.setStatus("simulated", "No camera available — simulated tracker.");
      this.startSimulatedIdle();
      return this.status;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: "user",
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
      });
      this.stream = stream;
      this.video = this.createVideo(stream);
      await this.video.play().catch(() => undefined);
    } catch (error) {
      this.setStatus(
        "simulated",
        `Camera unavailable: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      this.startSimulatedIdle();
      return this.status;
    }

    this.startWorker();
    return this.status;
  }

  /** Releases the camera and worker and shows a synthetic hand. */
  useSimulated(): void {
    this.stopWorker();
    this.stopCamera();
    this.setStatus("simulated", messageFor("simulated"));
    this.startSimulatedIdle();
  }

  /** Runs one synthetic swing through the same recorder as a real one. */
  simulateSwing(power = 0.82, curve = 0.05): void {
    this.stopSimulatedIdle();
    this.synthetic = true;
    this.input.simulate(power, curve, performance.now());
    window.setTimeout(() => {
      this.synthetic = false;
      if (this.status === "simulated") this.startSimulatedIdle();
    }, 1500);
  }

  dispose(): void {
    this.stopWorker();
    this.stopCamera();
    this.stopSimulatedIdle();
  }

  private setStatus(status: MirageStatus, message: string): void {
    this.status = status;
    this.message = message;
    if (status !== "ready" && status !== "loading") {
      this.rate = 0;
    }
    this.handlers.onStats?.(this.stats);
  }

  private createVideo(stream: MediaStream): HTMLVideoElement {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.srcObject = stream;
    video.style.position = "fixed";
    video.style.left = "-10px";
    video.style.top = "-10px";
    video.style.width = "2px";
    video.style.height = "2px";
    video.style.opacity = "0";
    video.style.pointerEvents = "none";
    document.body.appendChild(video);
    return video;
  }

  private startWorker(): void {
    this.stopWorker();
    this.startedAt = performance.now();
    this.failures = 0;

    try {
      this.worker = new Worker(new URL("./mirage-worker.ts", import.meta.url), {
        type: "module",
      });
    } catch (error) {
      this.failToSimulated(
        `Worker unavailable: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return;
    }

    this.worker.onmessage = (event: MessageEvent<MirageWorkerResponse>) => {
      this.handleWorkerMessage(event.data);
    };
    this.worker.onerror = (event) => {
      this.failToSimulated(event.message || "Worker crashed.");
    };

    const base = document.baseURI;
    this.worker.postMessage({
      type: "load",
      moduleUrl: new URL("mirage/cactus.js", base).href,
      wasmUrl: new URL("mirage/cactus.wasm", base).href,
      modelUrl: new URL("mirage/mirage.cact", base).href,
    } satisfies MirageWorkerRequest);

    this.capture = document.createElement("canvas");
    this.capture.width = CAPTURE_WIDTH;
    this.capture.height = CAPTURE_HEIGHT;
    this.context = this.capture.getContext("2d", { willReadFrequently: true });
  }

  private handleWorkerMessage(response: MirageWorkerResponse): void {
    switch (response.type) {
      case "progress":
        this.setStatus("loading", `${response.phase}…`);
        break;
      case "ready":
        this.failures = 0;
        this.setStatus("ready", messageFor("ready"));
        this.startDetectionLoop();
        break;
      case "unavailable":
        this.failToSimulated(`Mirage unavailable: ${response.reason}`);
        break;
      case "result":
        this.busy = false;
        this.acceptResult(response);
        break;
      case "error":
        this.busy = false;
        this.failures += 1;
        if (this.failures >= MAX_FAILURES) {
          this.failToSimulated(`Mirage inference failed: ${response.message}`);
        }
        break;
    }
  }

  private acceptResult(
    response: Extract<MirageWorkerResponse, { type: "result" }>,
  ): void {
    const now = performance.now();
    this.resultTimes.push(now);
    while (this.resultTimes.length > 0 && now - this.resultTimes[0]! > 2000) {
      this.resultTimes.shift();
    }
    this.rate =
      this.resultTimes.length <= 1
        ? 0
        : (this.resultTimes.length - 1) / ((now - this.resultTimes[0]!) / 1000);

    this.latencies.push(response.ms);
    if (this.latencies.length > 8) this.latencies.shift();
    this.latency =
      this.latencies.reduce((sum, value) => sum + value, 0) /
      this.latencies.length;

    const detection: MirageDetection = {
      t: now - this.startedAt,
      objects: readObjects(response.objects),
      raw: response.raw,
      inferenceMs: response.ms,
    };
    const hand = extractHand(detection, this.previous);
    if (hand !== undefined) {
      this.previous = hand;
      this.input.feed(hand);
    }

    const frame: TrackerFrame = {
      detection,
      hand,
      videoReady: this.videoReady(),
    };
    this.latest = frame;
    this.handlers.onFrame?.(frame);
    this.emitStats();
  }

  private videoReady(): boolean {
    return (
      this.video !== undefined &&
      this.video.readyState >= 2 &&
      this.video.videoWidth > 0
    );
  }

  private startDetectionLoop(): void {
    this.stopDetectionLoop();
    this.detectTimer = window.setInterval(() => {
      this.detectOnce();
    }, DETECT_INTERVAL_MS);
  }

  private stopDetectionLoop(): void {
    if (this.detectTimer !== 0) {
      window.clearInterval(this.detectTimer);
      this.detectTimer = 0;
    }
  }

  private detectOnce(): void {
    if (
      this.worker === undefined ||
      this.busy ||
      this.synthetic ||
      this.status !== "ready" ||
      !this.videoReady() ||
      this.capture === undefined ||
      this.context === null ||
      this.video === undefined
    ) {
      return;
    }

    const context = this.context;
    context.drawImage(this.video, 0, 0, CAPTURE_WIDTH, CAPTURE_HEIGHT);
    const image = context.getImageData(0, 0, CAPTURE_WIDTH, CAPTURE_HEIGHT);
    this.busy = true;
    this.requestId += 1;
    const request: MirageWorkerRequest = {
      type: "detect",
      id: this.requestId,
      width: CAPTURE_WIDTH,
      height: CAPTURE_HEIGHT,
      rgb: image.data.buffer,
    };
    this.worker.postMessage(request, [image.data.buffer]);
  }

  private startSimulatedIdle(): void {
    this.stopSimulatedIdle();
    if (this.status !== "simulated") return;
    this.simulateTimer = window.setInterval(() => {
      if (this.synthetic) return;
      const now = performance.now();
      const sample = simulatedIdleSample(now);
      // Mirage boxes are in the unmirrored camera frame; the PiP mirrors the
      // feed, so build the synthetic box in the same raw space.
      const rawX = 1000 - sample.x;
      const box: MirageObject = {
        name: "hand",
        score: sample.score,
        box: [rawX - 60, sample.y - 60, rawX + 60, sample.y + 60],
      };
      const detection: MirageDetection = {
        t: now - this.startedAt,
        objects: [box],
        raw: "simulated",
      };
      this.input.feed(sample);
      const frame: TrackerFrame = {
        detection,
        hand: sample,
        videoReady: this.videoReady(),
      };
      this.latest = frame;
      this.handlers.onFrame?.(frame);
      this.rate = 10;
      this.latency = 0;
      this.emitStats();
    }, DETECT_INTERVAL_MS);
  }

  private stopSimulatedIdle(): void {
    if (this.simulateTimer !== 0) {
      window.clearInterval(this.simulateTimer);
      this.simulateTimer = 0;
    }
  }

  private failToSimulated(message: string): void {
    this.stopWorker();
    this.setStatus("simulated", message);
    this.startSimulatedIdle();
  }

  private emitStats(): void {
    this.handlers.onStats?.(this.stats);
  }

  private stopWorker(): void {
    this.stopDetectionLoop();
    if (this.worker !== undefined) {
      this.worker.terminate();
      this.worker = undefined;
    }
    this.busy = false;
    this.requestId = 0;
    this.capture = undefined;
    this.context = null;
    this.resultTimes.length = 0;
    this.latencies.length = 0;
    this.latency = 0;
    this.rate = 0;
  }

  private stopCamera(): void {
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.stream = undefined;
    if (this.video !== undefined) {
      this.video.pause();
      this.video.srcObject = null;
      this.video.remove();
      this.video = undefined;
    }
    this.previous = undefined;
    this.trail.length = 0;
  }
}
