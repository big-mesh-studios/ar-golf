import { onSettled } from "solid-js";
import {
  describeSample,
  POSE_CONNECTIONS,
  type VisionStatus,
} from "@ar-golf/vision";
import type { VisionTracker } from "../vision/tracker";
import styles from "./hud.module.css";

export interface TrackerPipProps {
  readonly tracker: VisionTracker | undefined;
  readonly status: VisionStatus;
}

const STATUS_LABEL: Record<VisionStatus, string> = {
  off: "camera off",
  loading: "loading pose model",
  ready: "pose live",
  simulated: "simulated tracker",
  error: "pose unavailable",
};

/**
 * A small, mirrored camera view with the backswing zone, impact gate, pose
 * skeleton and the smoothed hand dot. A rAF loop rather than a signal keeps
 * the 60 FPS overlay away from Solid's update path.
 */
export function TrackerPip(props: TrackerPipProps) {
  let canvas: HTMLCanvasElement | undefined;

  const sourceLabel = (): string =>
    props.status === "ready"
      ? (props.tracker?.sourceLabel ?? "pose live")
      : STATUS_LABEL[props.status];

  onSettled(() => {
    let frameHandle = 0;

    const draw = (): void => {
      const element = canvas;
      if (element !== undefined) {
        paint(element, props.tracker);
      }
      frameHandle = requestAnimationFrame(draw);
    };

    frameHandle = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frameHandle);
  });

  return (
    <div class={styles.pip}>
      <canvas ref={(element) => (canvas = element)} width={360} height={270} />
      <div class={styles.pipCaption}>
        {sourceLabel()}
        {props.tracker?.latest?.hand === undefined
          ? ""
          : ` · ${describeSample(props.tracker.latest.hand)}`}
      </div>
    </div>
  );
}

const paint = (
  canvas: HTMLCanvasElement,
  tracker: VisionTracker | undefined,
): void => {
  const context = canvas.getContext("2d");
  if (context === null) return;

  const width = canvas.width;
  const height = canvas.height;
  const frame = tracker?.latest;
  const video = tracker?.videoElement;
  const live =
    video !== undefined && video.readyState >= 2 && video.videoWidth > 0;

  context.clearRect(0, 0, width, height);

  if (live) {
    context.save();
    context.translate(width, 0);
    context.scale(-1, 1);
    context.drawImage(video, 0, 0, width, height);
    context.restore();
    context.fillStyle = "rgba(3, 10, 8, 0.18)";
    context.fillRect(0, 0, width, height);
  } else {
    paintPlaceholder(context, width, height);
  }

  // Backswing zone and the impact gate are in the same 0…1000 hand space the
  // recorder uses, so the overlay and the game always agree.
  context.fillStyle = "rgba(134, 239, 172, 0.10)";
  context.fillRect(0, 0, width * 0.43, height);
  context.strokeStyle = "rgba(134, 239, 172, 0.55)";
  context.lineWidth = 1.5;
  context.beginPath();
  context.moveTo(width * 0.5, 0);
  context.lineTo(width * 0.5, height);
  context.stroke();

  const trail = tracker?.trail ?? [];
  if (trail.length > 1) {
    context.strokeStyle = "rgba(125, 211, 252, 0.55)";
    context.lineWidth = 2.5;
    context.beginPath();
    trail.forEach((sample, index) => {
      const x = (sample.x / 1000) * width;
      const y = (sample.y / 1000) * height;
      if (index === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    });
    context.stroke();
  }

  const landmarks = frame?.detection.landmarks ?? [];
  if (landmarks.length >= 33) {
    context.lineWidth = 1.5;
    context.strokeStyle = "rgba(134, 239, 172, 0.55)";
    for (const [from, to] of POSE_CONNECTIONS) {
      const a = landmarks[from];
      const b = landmarks[to];
      if (
        a === undefined ||
        b === undefined ||
        (a.visibility ?? 1) < 0.2 ||
        (b.visibility ?? 1) < 0.2
      ) {
        continue;
      }
      // Landmarks are in raw camera space; the PiP is mirrored like the feed.
      context.beginPath();
      context.moveTo(width - a.x * width, a.y * height);
      context.lineTo(width - b.x * width, b.y * height);
      context.stroke();
    }

    for (let index = 0; index < landmarks.length; index += 1) {
      const landmark = landmarks[index]!;
      if ((landmark.visibility ?? 1) < 0.2) continue;
      const wrist = index === 15 || index === 16;
      context.fillStyle = wrist
        ? "#fef3c7"
        : "rgba(147, 197, 253, 0.85)";
      context.beginPath();
      context.arc(
        width - landmark.x * width,
        landmark.y * height,
        wrist ? 4.5 : 2.2,
        0,
        Math.PI * 2,
      );
      context.fill();
    }
  }

  if (frame?.hand !== undefined) {
    const hand = frame.hand;
    const x = (hand.x / 1000) * width;
    const y = (hand.y / 1000) * height;
    const handWidth = Math.max(2, (hand.w / 1000) * width);
    const handHeight = Math.max(2, (hand.h / 1000) * height);
    context.strokeStyle = "rgba(254, 243, 199, 0.7)";
    context.lineWidth = 1.4;
    context.strokeRect(
      x - handWidth / 2,
      y - handHeight / 2,
      handWidth,
      handHeight,
    );

    context.fillStyle = "#fef3c7";
    context.beginPath();
    context.arc(x, y, 4.5, 0, Math.PI * 2);
    context.fill();
    context.strokeStyle = "rgba(254, 243, 199, 0.55)";
    context.lineWidth = 2;
    context.beginPath();
    context.arc(x, y, 10, 0, Math.PI * 2);
    context.stroke();
  }
};

const paintPlaceholder = (
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
): void => {
  const gradient = context.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, "#0b1d16");
  gradient.addColorStop(1, "#07110d");
  context.fillStyle = gradient;
  context.fillRect(0, 0, width, height);

  context.strokeStyle = "rgba(134, 239, 172, 0.12)";
  context.lineWidth = 1;
  for (let x = 0; x < width; x += 30) {
    context.beginPath();
    context.moveTo(x, 0);
    context.lineTo(x, height);
    context.stroke();
  }
  for (let y = 0; y < height; y += 30) {
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(width, y);
    context.stroke();
  }

  context.fillStyle = "rgba(134, 239, 172, 0.55)";
  context.font = "600 13px ui-sans-serif, system-ui, sans-serif";
  context.fillText("NO CAMERA FEED", 14, 24);
};
