/**
 * The main-thread pose tracker.
 *
 * MediaPipe Pose Landmarker runs in a dedicated module worker. Every ~80 ms the
 * tracker draws the current video frame into a small offscreen canvas and hands
 * the worker one ImageBitmap. The worker returns 33 body landmarks, the tracker
 * turns the hands into the same `HandSample` the swing recorder has always
 * consumed, and a real swing can therefore be detected in near real time
 * instead of after an eight-frame batch.
 *
 * Nothing here blocks the game. Any missing model, denied camera, browser
 * without OffscreenCanvas/WebGL, or worker crash leaves the app in simulated
 * mode with the manual Swing button intact.
 */

import { type RecordedSwing } from "@ar-golf/engine";
import {
  extractHand,
  simulatedIdleSample,
  type CameraSource,
  type HandSample,
  type PoseLandmark,
  type VisionDetection,
  type VisionStatus,
  type TrackerStats,
} from "@ar-golf/vision";
import {
  connectPhoneCamera,
  PhoneCameraError,
  type PhoneCameraConnection,
  type PhoneTransport,
} from "../camera/phone-camera";
import { SwingInput } from "./swing-input";
import { PoseWorker, type PoseFrame } from "./pose-worker-client";
import { looksLikeGolfSwing, torsoRotation } from "./swing-filter";

export interface TrackerFrame {
  readonly detection: VisionDetection;
  readonly hand: HandSample | undefined;
  readonly videoReady: boolean;
}

export interface VisionTrackerHandlers {
  onStats?(stats: TrackerStats): void;
  onSample?(sample: HandSample): void;
  onFrame?(frame: TrackerFrame): void;
  onSwing?(recorded: RecordedSwing): void;
}

export type TriggerOutcome = "queued" | "busy" | "simulated";

const CAPTURE_WIDTH = 256;
const CAPTURE_HEIGHT = 192;
const SAMPLE_INTERVAL_MS = 80;
const MAX_TRAIL = 24;
const MAX_FAILURES = 4;
const MODEL_FILE = "mediapipe/pose_landmarker_lite.task";

const messageFor = (status: VisionStatus): string => {
  switch (status) {
    case "loading":
      return "Loading the pose model…";
    case "ready":
      return "Pose tracking is live. Swing whenever you are ready.";
    case "simulated":
      return "Simulated tracker — hold Space or Swing to charge a shot.";
    case "error":
      return "Pose tracking could not start. Hold Space or Swing to charge a shot.";
    default:
      return "Connect your phone camera, or hold Swing to charge a shot.";
  }
};

const readyMessageFor = (
  source: CameraSource,
  transport?: PhoneTransport,
): string => {
  if (source === "phone") {
    return transport === "jpeg"
      ? "Phone camera connected via JPEG fallback. Pose tracking is live."
      : "Phone camera connected. Pose tracking is live.";
  }
  return "This PC's webcam is connected. Pose tracking is live.";
};

export class VisionTracker {
  readonly input: SwingInput;

  private mode: VisionStatus = "off";
  private rate = 0;
  private latency = 0;
  private message = messageFor("off");

  private worker: PoseWorker | undefined;
  private phone: PhoneCameraConnection | undefined;
  private phoneTransport: PhoneTransport | undefined;
  private sourceKind: CameraSource = "none";
  private sourceToken = 0;
  private video: HTMLVideoElement | undefined;
  private stream: MediaStream | undefined;
  private capture: HTMLCanvasElement | undefined;
  private context: CanvasRenderingContext2D | null = null;
  private offscreen: OffscreenCanvas | undefined;
  private offscreenContext: OffscreenCanvasRenderingContext2D | null = null;

  private sampleTimer = 0;
  private simulateTimer = 0;
  private busy = false;
  private synthetic = false;
  private failures = 0;
  private startedAt = 0;
  private previous: HandSample | undefined;
  private latestLandmarks: readonly PoseLandmark[] | undefined;
  /** Exact power for the synthetic hold-to-charge swing. */
  private manualPower: number | undefined;
  private readonly resultTimes: number[] = [];
  private readonly latencies: number[] = [];

  latest: TrackerFrame | undefined;
  readonly trail: HandSample[] = [];

  constructor(private readonly handlers: VisionTrackerHandlers = {}) {
    this.input = new SwingInput({
      onSample: (sample) => {
        this.handlers.onSample?.(sample);
        this.trail.push(sample);
        if (this.trail.length > MAX_TRAIL) this.trail.shift();
      },
      onSwing: (recorded) => {
        const candidate =
          this.manualPower === undefined
            ? recorded
            : { ...recorded, power: this.manualPower };
        this.manualPower = undefined;
        if (
          !looksLikeGolfSwing(candidate, torsoRotation(this.latestLandmarks))
        ) {
          return;
        }
        this.handlers.onSwing?.(candidate);
      },
    });
  }

  get status(): VisionStatus {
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

  /** Connects to this PC's webcam and starts the pose worker. */
  async enable(): Promise<VisionStatus> {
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
   * `http://192.168.1.42:8765`) and starts the same pose worker.
   */
  async enablePhone(
    baseUrl: string,
    transport: "auto" | PhoneTransport = "auto",
  ): Promise<VisionStatus> {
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
   * Runs the synthetic demo swing. Pose tracking is live, so there is no
   * captured batch to decode; the manual button is the guaranteed fallback.
   */
  triggerSwing(): TriggerOutcome {
    return "simulated";
  }

  /** Runs one synthetic swing through the same recorder as a real one. */
  simulateSwing(power = 0.82, curve = 0.05): void {
    this.stopSimulatedIdle();
    this.synthetic = true;
    this.previous = undefined;
    this.input.reset();
    // The recorder's derived power also includes gate tempo, so pin the exact
    // hold-to-charge value for this one synthetic shot.
    this.manualPower = power;
    this.input.simulate(power, curve, performance.now());
    this.manualPower = undefined;
    window.setTimeout(() => {
      this.synthetic = false;
      if (this.mode === "simulated") this.startSimulatedIdle();
    }, 1500);
  }

  dispose(): void {
    this.stopSource();
    this.stopSimulatedIdle();
  }

  private setStatus(status: VisionStatus, message: string): void {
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

  private startForVideo(token: number): Promise<VisionStatus> {
    this.createCaptureCanvas();
    const modelUrl = new URL(MODEL_FILE, document.baseURI).href;
    const worker = new PoseWorker({
      onProgress: (phase, loaded, total) => {
        if (this.worker !== worker) return;
        const percent =
          total > 0 ? ` · ${Math.round((loaded / total) * 100)}%` : "";
        this.setStatus("loading", `${phase}${percent}`);
      },
    });
    this.worker = worker;
    this.setStatus("loading", messageFor("loading"));

    return worker
      .start(modelUrl)
      .then((ready) => {
        if (this.worker !== worker || token !== this.sourceToken) {
          return this.mode;
        }
        this.failures = 0;
        this.startedAt = performance.now();
        this.setStatus(
          "ready",
          `${readyMessageFor(this.sourceKind, this.phoneTransport)} (${ready.delegate})`,
        );
        this.startSamplingLoop();
        return this.mode;
      })
      .catch((error: unknown) => {
        if (this.worker === worker && token === this.sourceToken) {
          this.failToSimulated(
            `Pose tracking unavailable: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
        return this.mode;
      });
  }

  private createCaptureCanvas(): void {
    if (typeof OffscreenCanvas !== "undefined") {
      this.offscreen = new OffscreenCanvas(CAPTURE_WIDTH, CAPTURE_HEIGHT);
      this.offscreenContext = this.offscreen.getContext("2d");
      return;
    }

    this.capture = document.createElement("canvas");
    this.capture.width = CAPTURE_WIDTH;
    this.capture.height = CAPTURE_HEIGHT;
    this.context = this.capture.getContext("2d", {
      willReadFrequently: false,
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
      this.busy ||
      this.worker === undefined ||
      !this.videoReady() ||
      this.video === undefined
    ) {
      return;
    }

    const now = performance.now();
    const t = now - this.startedAt;
    this.input.tick(t);

    // Let a quiet tracker fall back to 0/s instead of showing the rate of the
    // frames that just finished.
    const lastResult = this.resultTimes[this.resultTimes.length - 1];
    if (lastResult !== undefined && now - lastResult > 2000) {
      this.resultTimes.length = 0;
      this.rate = 0;
      this.emitStats();
    }

    const bitmap = this.captureBitmap();
    if (bitmap === undefined) return;

    const worker = this.worker;
    const token = this.sourceToken;
    this.busy = true;
    bitmap
      .then((image) => worker.detect(image, t))
      .then((frame) => {
        if (token !== this.sourceToken) return;
        this.acceptResult(frame);
      })
      .catch((error: unknown) => {
        if (token !== this.sourceToken) return;
        this.handleFailure(error);
      })
      .finally(() => {
        if (token === this.sourceToken) this.busy = false;
      });
  }

  private captureBitmap(): Promise<ImageBitmap> | undefined {
    const video = this.video;
    if (video === undefined) return undefined;

    if (this.offscreen !== undefined && this.offscreenContext !== null) {
      this.offscreenContext.drawImage(
        video,
        0,
        0,
        CAPTURE_WIDTH,
        CAPTURE_HEIGHT,
      );
      return Promise.resolve(this.offscreen.transferToImageBitmap());
    }

    if (this.capture === undefined || this.context === null) return undefined;
    this.context.drawImage(video, 0, 0, CAPTURE_WIDTH, CAPTURE_HEIGHT);
    return createImageBitmap(this.capture);
  }

  private acceptResult(frame: PoseFrame): void {
    const detection: VisionDetection = {
      t: frame.t,
      landmarks: frame.landmarks,
      inferenceMs: frame.ms,
    };
    // Publish the pose before feeding the recorder: a completed swing reads
    // these landmarks to decide whether the torso was turned.
    this.latestLandmarks = frame.landmarks;
    const hand = extractHand(detection, this.previous);
    if (hand !== undefined) {
      this.previous = hand;
      this.input.feed(hand);
    } else {
      this.previous = undefined;
    }

    this.failures = 0;
    this.noteResult(frame.ms);
    const trackerFrame: TrackerFrame = {
      detection,
      hand,
      videoReady: this.videoReady(),
    };
    this.latest = trackerFrame;
    this.handlers.onFrame?.(trackerFrame);
    this.emitStats();
  }

  private handleFailure(error: unknown): void {
    this.failures += 1;
    if (this.failures >= MAX_FAILURES) {
      this.failToSimulated(
        `Pose tracking failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return;
    }
    this.setStatus(
      "ready",
      `Pose tracking hiccup — retrying (${this.failures}/${MAX_FAILURES}).`,
    );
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
      const detection: VisionDetection = {
        t: now - this.startedAt,
        landmarks: [],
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
    this.worker?.dispose();
    this.worker = undefined;
    this.busy = false;
    this.previous = undefined;
    this.latestLandmarks = undefined;
    this.manualPower = undefined;
    this.input.reset();
    this.resultTimes.length = 0;
    this.latencies.length = 0;
    this.latency = 0;
    this.rate = 0;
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
    this.offscreen = undefined;
    this.offscreenContext = null;
    this.previous = undefined;
    this.trail.length = 0;
  }
}
