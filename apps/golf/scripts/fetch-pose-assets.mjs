#!/usr/bin/env node
/**
 * Downloads the MediaPipe Pose Landmarker model into
 * apps/golf/public/mediapipe/.
 *
 *   pnpm pose:assets
 *
 * The wasm runtime ships inside `@mediapipe/tasks-vision` and is bundled by
 * Vite, so only the ~6 MB `.task` model needs downloading. Without it the game
 * runs the simulated tracker, so this script is optional for development.
 */

import { mkdir, rename, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MODEL_URL =
  "https://huggingface.co/litert-community/MediaPipe-PoseLandmarker-Lite/resolve/main/pose_landmarker_lite.task";

const here = dirname(fileURLToPath(import.meta.url));
const output = resolve(here, "../public/mediapipe");
const target = resolve(output, "pose_landmarker_lite.task");
const force = process.argv.includes("--force");

const formatBytes = (bytes) => {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} kB`;
  return `${bytes} B`;
};

const existing = async () => {
  try {
    const info = await stat(target);
    return info.size > 1_000_000 ? info.size : 0;
  } catch {
    return 0;
  }
};

const download = async () => {
  if (!force) {
    const size = await existing();
    if (size > 0) {
      console.log(`✓ pose_landmarker_lite.task already present (${formatBytes(size)})`);
      return;
    }
  }

  console.log("↓ pose_landmarker_lite.task");
  const response = await fetch(MODEL_URL);
  if (!response.ok) {
    throw new Error(
      `pose_landmarker_lite.task: HTTP ${response.status} ${response.statusText}`,
    );
  }

  const total = Number(response.headers.get("content-length") ?? "0");
  const reader = response.body?.getReader();
  const chunks = [];
  let loaded = 0;

  if (reader !== undefined) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.byteLength;
      if (total > 0) {
        process.stdout.write(
          `\r  ${formatBytes(loaded)} / ${formatBytes(total)} (${Math.round(
            (loaded / total) * 100,
          )}%)`,
        );
      }
    }
    process.stdout.write("\n");
  }

  const bytes = Buffer.concat(chunks);
  if (bytes.byteLength < 1_000_000) {
    throw new Error(
      `Downloaded model is only ${bytes.byteLength} bytes; refusing to save it.`,
    );
  }

  const temporary = `${target}.partial`;
  await writeFile(temporary, bytes);
  await rename(temporary, target);
  console.log(`✓ pose_landmarker_lite.task (${formatBytes(bytes.byteLength)})`);
};

await mkdir(output, { recursive: true });
await download();

console.log(`\nPose assets are ready in ${output}`);
console.log("Open the game and press “Camera”.");
