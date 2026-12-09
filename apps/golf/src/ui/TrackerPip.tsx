import { onSettled } from "solid-js";
import { describeSample, type MirageStatus } from "@ar-golf/mirage";
import type { MirageTracker } from "../mirage/tracker";
import styles from "./hud.module.css";

export interface TrackerPipProps {
  readonly tracker: MirageTracker | undefined;
  readonly status: MirageStatus;
}

const STATUS_LABEL: Record<MirageStatus, string> = {
  off: "camera off",
  loading: "loading model",
  ready: "mirage live",
  simulated: "simulated tracker",
  error: "vision unavailable",
};

/**
 * A small, mirrored camera view with the backswing zone, impact gate, raw
 * Mirage boxes and the smoothed hand dot. A rAF loop rather than a signal keeps
 * the 60 FPS overlay away from Solid's update path.
 */
export function TrackerPip(props: TrackerPipProps) {
  let canvas: HTMLCanvasElement | undefined;

  const sourceLabel = (): string =>
    props.status === "ready"
      ? (props.tracker?.sourceLabel ?? "mirage live")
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
  tracker: MirageTracker | undefined,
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

  if (frame !== undefined) {
    const raw = frame.detection.raw !== "simulated";
    context.lineWidth = 1.6;
    for (const object of frame.detection.objects) {
      const x1 = raw
        ? width - (object.box[2] / 1000) * width
        : (object.box[0] / 1000) * width;
      const x2 = raw
        ? width - (object.box[0] / 1000) * width
        : (object.box[2] / 1000) * width;
      const y1 = (object.box[1] / 1000) * height;
      const y2 = (object.box[3] / 1000) * height;
      const hand = object.name.toLowerCase().includes("hand");
      context.strokeStyle = hand
        ? "rgba(134, 239, 172, 0.95)"
        : "rgba(147, 197, 253, 0.65)";
      context.strokeRect(x1, y1, Math.max(1, x2 - x1), Math.max(1, y2 - y1));
    }

    if (frame.hand !== undefined) {
      const x = (frame.hand.x / 1000) * width;
      const y = (frame.hand.y / 1000) * height;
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
  }

  // The cheap skin blob updates every captured frame, unlike the delayed
  // Mirage boxes, so it is the player's live “the camera sees my hand” cue.
  const blob = tracker?.latestBlob;
  if (blob !== undefined) {
    const x = (blob.x / 1000) * width;
    const y = (blob.y / 1000) * height;
    context.strokeStyle = "rgba(251, 191, 36, 0.9)";
    context.lineWidth = 1.6;
    context.beginPath();
    context.arc(x, y, 7, 0, Math.PI * 2);
    context.moveTo(x - 11, y);
    context.lineTo(x - 4, y);
    context.moveTo(x + 4, y);
    context.lineTo(x + 11, y);
    context.moveTo(x, y - 11);
    context.lineTo(x, y - 4);
    context.moveTo(x, y + 4);
    context.lineTo(x, y + 11);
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
