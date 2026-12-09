/**
 * The main-thread Mirage tracker.
 *
 * Mirage is accurate but slow: one 256×192 frame takes roughly two seconds on
 * a phone. The tracker therefore splits the job in two. A 10 Hz skin blob is
 * cheap enough to run every frame and notices the downswing; when it crosses
 * the impact gate, the last eight captured frames are frozen and decoded on a
 * four-worker pool. Results are fed back in capture order, so the swing
 * recorder sees a delayed but complete 0.8 s window instead of a live trickle.
 *
 * Nothing here blocks the game. Any missing asset, denied camera or worker
 * crash leaves the app in simulated mode with the manual Swing button intact.
 */

import { BACKSWING_X, GATE_X, type RecordedSwing } from "@ar-golf/engine";
import {
  blobSample,
  detectSkinBlob,
  extractHand,
  readObjects,
  simulatedIdleSample,
  SwingTrigger,
  type CameraSource,
  type HandSample,
  type MirageDetection,
  type MirageObject,
  type MirageStatus,
  type SkinBlob,
  type TrackerStats,
} from "@ar-golf/mirage";
import {
  connectPhoneCamera,
  PhoneCameraError,
  type PhoneCameraConnection,
  type PhoneTransport,
} from "../camera/phone-camera";
import { SwingInput } from "./swing-input";
import { MiragePool, type PoolFrame, type PoolResult } from "./worker-pool";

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

export type TriggerOutcome = "queued" | "busy" | "simulated";

const CAPTURE_WIDTH = 256;
const CAPTURE_HEIGHT = 192;
const SAMPLE_INTERVAL_MS = 100;
const BATCH_FRAMES = 8;
const MIN_BATCH_FRAMES = 3;
const MAX_TRAIL = 24;
const MAX_FAILURES = 2;
const ANCHOR_TTL_MS = 12_000;

/**
 * Four workers chew through an eight-frame batch in about 4.3 s on an 8-core
 * phone; more workers only add model copies and thermal load. Weak devices get
 * fewer so rendering still has a core.
 */
const POOL_SIZE =
  typeof navigator === "undefined"
    ? 2
    : Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 2));

/** One captured frame, kept with its blob until the batch is dispatched. */
interface CapturedFrame {
  /** Capture time in milliseconds since the tracker started. */
  readonly t: number;
  /** Wall-clock capture time, used only to expire the backswing anchor. */
  readonly at: number;
  readonly image: ImageData;
  readonly blob: SkinBlob | undefined;
  readonly fallback: HandSample | undefined;
}

const messageFor = (status: MirageStatus): string => {
  switch (status) {
    case "loading":
      return "Loading the Mirage engine…";
    case "ready":
      return "Camera connected. Swing analysis lags a few seconds.";
    case "simulated":
      return "Simulated tracker — connect your phone camera when ready.";
    case "error":
      return "Mirage could not start. The simulated swing is ready.";
    default:
      return "Connect your phone camera, or use the auto-demo swing.";
  }
};

const readyMessageFor = (
  source: CameraSource,
  transport?: PhoneTransport,
): string => {
  if (source === "phone") {
    return transport === "jpeg"
      ? "Phone camera connected via JPEG fallback. Swing analysis lags a few seconds."
      : "Phone camera connected. Swing analysis lags a few seconds.";
  }
  return "This PC's webcam is connected. Swing analysis lags a few seconds.";
};

export class MirageTracker {
  readonly input: SwingInput;

  private mode: MirageStatus = "off";
  private rate = 0;
  private latency = 0;
  private message = messageFor("off");

  private pool: MiragePool | undefined;
  private phone: PhoneCameraConnection | undefined;
  private phoneTransport: PhoneTransport | undefined;
  private sourceKind: CameraSource = "none";
  private sourceToken = 0;
  private video: HTMLVideoElement | undefined;
  private stream: MediaStream | undefined;
  private capture: HTMLCanvasElement | undefined;
  private context: CanvasRenderingContext2D | null = null;

  private sampleTimer = 0;
  private simulateTimer = 0;
  private busy = false;
  private synthetic = false;
  private failures = 0;
  private batchId = 0;
  private swingRecorded = false;
  private startedAt = 0;
  private previous: HandSample | undefined;
  private readonly resultTimes: number[] = [];
  private readonly latencies: number[] = [];

  private readonly frames: CapturedFrame[] = [];
  private readonly trigger = new SwingTrigger({
    armX: BACKSWING_X,
    gateX: GATE_X,
  });
  /** The lowest-x frame since the last dispatch, kept even after it scrolls out. */
  private anchor: CapturedFrame | undefined;

  latest: TrackerFrame | undefined;
  latestBlob: SkinBlob | undefined;
  readonly trail: HandSample[] = [];

  constructor(private readonly handlers: MirageTrackerHandlers = {}) {
    this.input = new SwingInput({
      onSample: (sample) => {
        this.handlers.onSample?.(sample);
        this.trail.push(sample);
        if (this.trail.length > MAX_TRAIL) this.trail.shift();
      },
      onSwing: (recorded) => {
        this.swingRecorded = true;
        this.handlers.onSwing?.(recorded);
      },
    });
  }

  get status(): MirageStatus {
    return this.mode;
  }

  get stats(): TrackerStats {
    return {
      status: this.mode,
      source: this.sourceKind,
      rate: Math.round(this.rate * 10) / 10,
      latencyMs: Math.round(this.latency),
      message: this.message,
    };
  }

  get sourceLabel(): string {
    switch (this.sourceKind) {
      case "phone":
        return this.phoneTransport === "jpeg"
          ? "phone cam · jpeg"
          : "phone cam";
      case "local":
        return "this PC's webcam";
      case "simulated":
        return "simulated";
      default:
        return "camera off";
    }
  }

  get videoElement(): HTMLVideoElement | undefined {
    return this.video;
  }

  /** Connects to this PC's webcam and starts the worker pool. */
  async enable(): Promise<MirageStatus> {
    this.stopSimulatedIdle();
    this.stopSource();
    const token = this.sourceToken;
    this.sourceKind = "local";
    this.setStatus("loading", "Requesting this PC's webcam…");

    if (
      typeof navigator === "undefined" ||
      navigator.mediaDevices?.getUserMedia === undefined
    ) {
      this.failToSimulated(
        "No webcam available on this PC. Connect your phone camera instead.",
      );
      return this.mode;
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
      if (token !== this.sourceToken) {
        for (const track of stream.getTracks()) track.stop();
        return this.mode;
      }
      this.stream = stream;
      this.video = this.createVideo(stream);
      await this.video.play().catch(() => undefined);
    } catch (error) {
      if (token !== this.sourceToken) return this.mode;
      this.failToSimulated(
        `Webcam unavailable: ${
          error instanceof Error ? error.message : String(error)
        }. Connect your phone camera instead.`,
      );
      return this.mode;
    }

    return this.startForVideo(token);
  }

  /**
   * Connects to the Android phone camera at `baseUrl` (for example
   * `http://192.168.1.42:8765`) and starts the same worker pool.
   */
  async enablePhone(
    baseUrl: string,
    transport: "auto" | PhoneTransport = "auto",
  ): Promise<MirageStatus> {
    this.stopSimulatedIdle();
    this.stopSource();
    const token = this.sourceToken;
    this.sourceKind = "phone";
    this.setStatus("loading", "Connecting to the phone camera…");

    let connection: PhoneCameraConnection;
    try {
      connection = await connectPhoneCamera(baseUrl, { transport });
    } catch (error) {
      if (token !== this.sourceToken) return this.mode;
      const detail =
        error instanceof PhoneCameraError
          ? error.message
          : `Could not connect to the phone camera: ${
              error instanceof Error ? error.message : String(error)
            }`;
      const hint =
        transport === "webrtc"
          ? " If WebRTC stalls, switch the phone to Start JPEG fallback and use the JPEG button."
          : "";
      this.failToSimulated(`${detail}${hint}`);
      return this.mode;
    }

    if (token !== this.sourceToken) {
      connection.close();
      return this.mode;
    }

    this.phone = connection;
    this.phoneTransport = connection.transport;
    connection.onStateChange = (state) => this.handlePhoneState(state);
    this.stream = connection.stream;
    this.video = this.createVideo(connection.stream);
    await this.video.play().catch(() => undefined);

    if (token !== this.sourceToken) {
      this.stopSource();
      return this.mode;
    }

    return this.startForVideo(token);
  }

  /** Releases the current source and shows a synthetic hand. */
  useSimulated(): void {
    this.stopSource();
    this.stopSimulatedIdle();
    this.sourceKind = "simulated";
    this.setStatus("simulated", messageFor("simulated"));
    this.startSimulatedIdle();
  }

  /**
   * Queues the buffered frames for analysis. Returns `simulated` when there is
   * nothing to analyse, so the caller can run the demo swing instead.
   */
  triggerSwing(): TriggerOutcome {
    if (this.mode !== "ready") return "simulated";
    if (this.busy) return "busy";
    if (this.frames.length < MIN_BATCH_FRAMES) return "simulated";
    return this.dispatch("manual") ? "queued" : "simulated";
  }

  /** Runs one synthetic swing through the same recorder as a real one. */
  simulateSwing(power = 0.82, curve = 0.05): void {
    this.stopSimulatedIdle();
    this.synthetic = true;
    this.frames.length = 0;
    this.anchor = undefined;
    this.trigger.reset();
    this.input.reset();
    this.input.simulate(power, curve, performance.now());
    window.setTimeout(() => {
      this.synthetic = false;
      if (this.mode === "simulated") this.startSimulatedIdle();
    }, 1500);
  }

  dispose(): void {
    this.stopSource();
    this.stopSimulatedIdle();
  }

  private setStatus(status: MirageStatus, message: string): void {
    this.mode = status;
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

  private startForVideo(token: number): Promise<MirageStatus> {
    this.createCaptureCanvas();
    const size = POOL_SIZE;
    const base = document.baseURI;

    const pool = new MiragePool(
      size,
      {
        moduleUrl: new URL("mirage/cactus.js", base).href,
        wasmUrl: new URL("mirage/cactus.wasm", base).href,
        modelUrl: new URL("mirage/mirage.cact", base).href,
      },
      {
        onProgress: (phase, ready) => {
          if (this.pool !== pool) return;
          this.setStatus("loading", `${phase} · ${ready}/${size} workers`);
        },
      },
    );
    this.pool = pool;
    this.setStatus("loading", messageFor("loading"));

    return pool
      .start()
      .then(() => {
        if (this.pool !== pool || token !== this.sourceToken) {
          return this.mode;
        }
        this.failures = 0;
        this.startedAt = performance.now();
        this.setStatus(
          "ready",
          readyMessageFor(this.sourceKind, this.phoneTransport),
        );
        this.startSamplingLoop();
        return this.mode;
      })
      .catch((error: unknown) => {
        if (this.pool === pool && token === this.sourceToken) {
          this.failToSimulated(
            `Mirage unavailable: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
        return this.mode;
      });
  }

  private createCaptureCanvas(): void {
    this.capture = document.createElement("canvas");
    this.capture.width = CAPTURE_WIDTH;
    this.capture.height = CAPTURE_HEIGHT;
    this.context = this.capture.getContext("2d", {
      willReadFrequently: true,
    });
  }

  private startSamplingLoop(): void {
    this.stopSamplingLoop();
    this.sampleTimer = window.setInterval(
      () => this.sampleOnce(),
      SAMPLE_INTERVAL_MS,
    );
    this.sampleOnce();
  }

  private stopSamplingLoop(): void {
    if (this.sampleTimer !== 0) {
      window.clearInterval(this.sampleTimer);
      this.sampleTimer = 0;
    }
  }

  private sampleOnce(): void {
    if (
      this.mode !== "ready" ||
      this.synthetic ||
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
    const at = performance.now();
    const t = at - this.startedAt;

    // Let a quiet tracker fall back to 0/s instead of showing the rate of the
    // batch that just finished.
    const lastResult = this.resultTimes[this.resultTimes.length - 1];
    if (lastResult !== undefined && at - lastResult > 2000) {
      this.resultTimes.length = 0;
      this.rate = 0;
      this.emitStats();
    }

    const blob = detectSkinBlob(image.data, CAPTURE_WIDTH, CAPTURE_HEIGHT);
    const frame: CapturedFrame = {
      t,
      at,
      image,
      blob,
      fallback: blob === undefined ? undefined : blobSample(blob, t),
    };

    this.latestBlob = blob;
    this.frames.push(frame);
    if (this.frames.length > BATCH_FRAMES) this.frames.shift();

    // Remember the deepest point of the backswing even if the player pauses at
    // the top long enough for that frame to scroll out of the ring.
    if (blob !== undefined && blob.x < BACKSWING_X) {
      if (
        this.anchor === undefined ||
        (this.anchor.blob?.x ?? Number.POSITIVE_INFINITY) > blob.x
      ) {
        this.anchor = frame;
      }
    }

    const fired = this.trigger.push(
      blob === undefined ? undefined : { x: blob.x, y: blob.y },
      at,
    );
    if (!fired) return;

    if (this.busy) {
      // The previous batch is still decoding; re-arm for the next swing.
      this.trigger.reset();
      return;
    }
    this.dispatch("trigger");
  }

  /**
   * Freezes the last eight frames and decodes them across the pool. The
   * backswing anchor is prepended when the ring no longer includes it, so a
   * pause at the top of the swing still produces a complete recording.
   */
  private dispatch(reason: "trigger" | "manual"): boolean {
    if (
      this.pool === undefined ||
      this.mode !== "ready" ||
      this.busy ||
      this.frames.length === 0
    ) {
      return false;
    }

    const frames = this.selectBatch();
    if (frames.length === 0) return false;

    const batchId = ++this.batchId;
    this.busy = true;
    this.swingRecorded = false;
    this.trigger.reset();
    this.anchor = undefined;
    this.frames.length = 0;

    const poolFrames: PoolFrame[] = frames.map((frame) => ({
      width: frame.image.width,
      height: frame.image.height,
      rgb: frame.image.data.buffer as ArrayBuffer,
    }));

    let delivered = 0;
    let failed = 0;
    this.setStatus("ready", `Analysing swing · 0/${frames.length} frames`);

    void this.pool
      .runBatch(poolFrames, (index, outcome) => {
        if (this.batchId !== batchId) return;
        delivered += 1;
        const frame = frames[index]!;
        if (outcome.ok) {
          this.acceptResult(frame, outcome.result);
        } else {
          failed += 1;
          this.acceptFallback(frame);
        }
        this.setStatus(
          "ready",
          `Analysing swing · ${delivered}/${frames.length} frames`,
        );
      })
      .then(() => {
        if (this.batchId !== batchId) return;
        this.busy = false;

        if (this.swingRecorded) {
          this.failures = 0;
          this.setStatus("ready", "Swing analysed. Ready for the next one.");
          return;
        }

        if (reason === "manual") {
          // The player asked for a swing; never leave the button doing nothing.
          this.setStatus("ready", "Mirage saw no swing — demo swing ready.");
          this.simulateSwing();
          return;
        }

        if (failed === frames.length) {
          this.failures += 1;
          if (this.failures >= MAX_FAILURES) {
            this.failToSimulated("Mirage analysis failed repeatedly.");
            return;
          }
        }
        this.setStatus(
          "ready",
          "Mirage missed that swing — try again or press Swing.",
        );
      })
      .catch((error: unknown) => {
        if (this.batchId !== batchId) return;
        this.busy = false;
        this.failToSimulated(
          `Mirage analysis failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      });

    return true;
  }

  private selectBatch(): CapturedFrame[] {
    const recent = this.frames.slice();
    const anchor = this.anchor;
    if (anchor === undefined || recent.includes(anchor)) return recent;
    if (performance.now() - anchor.at > ANCHOR_TTL_MS) return recent;
    return [anchor, ...recent.slice(-(BATCH_FRAMES - 1))].sort(
      (a, b) => a.t - b.t,
    );
  }

  private acceptResult(frame: CapturedFrame, result: PoolResult): void {
    const detection: MirageDetection = {
      t: frame.t,
      objects: readObjects(result.objects),
      raw: result.raw,
      inferenceMs: result.ms,
    };
    const extracted = extractHand(detection, this.previous);
    // A direct hand box is the best geometry Mirage can give us. When it only
    // sees a person, the skin blob is a closer proxy for the hand than the
    // lower corner of the person box.
    const hand =
      extracted?.direct === true ? extracted : (frame.fallback ?? extracted);

    if (hand !== undefined) {
      this.previous = hand;
      this.input.feed(hand);
    }

    this.noteResult(result.ms);
    const trackerFrame: TrackerFrame = {
      detection,
      hand,
      videoReady: this.videoReady(),
    };
    this.latest = trackerFrame;
    this.handlers.onFrame?.(trackerFrame);
    this.emitStats();
  }

  /** Uses the captured blob when a worker failed to decode that frame. */
  private acceptFallback(frame: CapturedFrame): void {
    const hand = frame.fallback;
    if (hand !== undefined) {
      this.previous = hand;
      this.input.feed(hand);
    }

    const detection: MirageDetection = {
      t: frame.t,
      objects: [],
      raw: "blob-fallback",
    };
    const trackerFrame: TrackerFrame = {
      detection,
      hand,
      videoReady: this.videoReady(),
    };
    this.latest = trackerFrame;
    this.handlers.onFrame?.(trackerFrame);
    this.emitStats();
  }

  private noteResult(ms: number): void {
    const now = performance.now();
    this.resultTimes.push(now);
    while (this.resultTimes.length > 0 && now - this.resultTimes[0]! > 2000) {
      this.resultTimes.shift();
    }
    this.rate =
      this.resultTimes.length <= 1
        ? 0
        : (this.resultTimes.length - 1) /
          Math.max(1, (now - this.resultTimes[0]!) / 1000);

    this.latencies.push(ms);
    if (this.latencies.length > 8) this.latencies.shift();
    this.latency =
      this.latencies.reduce((sum, value) => sum + value, 0) /
      this.latencies.length;
  }

  private videoReady(): boolean {
    return (
      this.video !== undefined &&
      this.video.readyState >= 2 &&
      this.video.videoWidth > 0
    );
  }

  private startSimulatedIdle(): void {
    this.stopSimulatedIdle();
    if (this.mode !== "simulated") return;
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
    }, SAMPLE_INTERVAL_MS);
  }

  private stopSimulatedIdle(): void {
    if (this.simulateTimer !== 0) {
      window.clearInterval(this.simulateTimer);
      this.simulateTimer = 0;
    }
  }

  private handlePhoneState(state: RTCPeerConnectionState): void {
    if (this.sourceKind !== "phone") return;

    if (state === "connected") {
      if (this.mode === "ready") {
        this.setStatus("ready", readyMessageFor("phone", this.phoneTransport));
      }
      return;
    }
    if (state === "disconnected") {
      if (this.mode === "ready") {
        this.setStatus("ready", "Phone camera signal lost — reconnecting…");
      }
      return;
    }
    if (state === "failed" || state === "closed") {
      this.failToSimulated(
        "Phone camera disconnected. Use Camera to reconnect.",
      );
    }
  }

  private failToSimulated(message: string): void {
    this.stopSource();
    this.stopSimulatedIdle();
    this.sourceKind = "simulated";
    this.setStatus("simulated", message);
    this.startSimulatedIdle();
  }

  private emitStats(): void {
    this.handlers.onStats?.(this.stats);
  }

  private stopSource(): void {
    this.sourceToken += 1;
    this.stopSamplingLoop();
    this.batchId += 1;
    this.pool?.dispose();
    this.pool = undefined;
    this.busy = false;
    this.swingRecorded = false;
    this.frames.length = 0;
    this.anchor = undefined;
    this.trigger.reset();
    this.input.reset();
    this.resultTimes.length = 0;
    this.latencies.length = 0;
    this.latency = 0;
    this.rate = 0;
    this.latestBlob = undefined;
    this.stopPhone();
    this.stopCamera();
    this.sourceKind = "none";
    this.phoneTransport = undefined;
  }

  private stopPhone(): void {
    const phone = this.phone;
    this.phone = undefined;
    phone?.close();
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
    this.capture = undefined;
    this.context = null;
    this.previous = undefined;
    this.trail.length = 0;
  }
}
