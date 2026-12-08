#!/usr/bin/env node
/**
 * Downloads the browser Mirage assets into apps/golf/public/mirage/.
 *
 *   pnpm mirage:assets
 *
 * The files are large and git-ignored. Without them the game runs the
 * simulated tracker, so this script is optional for development.
 */

import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ENGINE_VERSION = "4.2.2";
const ENGINE_BASE = `https://huggingface.co/Cactus-Compute/cactus/resolve/main/releases/${ENGINE_VERSION}/wasm`;
const MODEL_URL =
  "https://huggingface.co/Cactus-Compute/mirage/resolve/main/mirage.cact";

const here = dirname(fileURLToPath(import.meta.url));
const output = resolve(here, "../public/mirage");
const force = process.argv.includes("--force");

const files = [
  {
    name: "cactus.js",
    url: `${ENGINE_BASE}/cactus.js`,
    esm: true,
  },
  {
    name: "cactus.wasm",
    url: `${ENGINE_BASE}/cactus.wasm`,
    esm: false,
  },
  {
    name: "mirage.cact",
    url: MODEL_URL,
    esm: false,
  },
];

const existing = async (path) => {
  try {
    const info = await stat(path);
    return info.size > 0 ? info.size : 0;
  } catch {
    return 0;
  }
};

const download = async (file) => {
  const target = resolve(output, file.name);
  if (!force) {
    const size = await existing(target);
    if (size > 0) {
      console.log(`✓ ${file.name} already present (${formatBytes(size)})`);
      return;
    }
  }

  console.log(`↓ ${file.name}`);
  const response = await fetch(file.url);
  if (!response.ok) {
    throw new Error(
      `${file.name}: HTTP ${response.status} ${response.statusText}`,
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

  let bytes = Buffer.concat(chunks);
  if (reader === undefined) {
    bytes = Buffer.from(await response.arrayBuffer());
  }

  if (file.esm) {
    const text = bytes.toString("utf8");
    if (!/export\s+default\s+createCactus/.test(text)) {
      bytes = Buffer.from(`${text}\n\nexport default createCactus;\n`, "utf8");
    }
  }

  const temporary = `${target}.partial`;
  await writeFile(temporary, bytes);
  await rename(temporary, target);
  console.log(`✓ ${file.name} (${formatBytes(bytes.byteLength)})`);
};

const formatBytes = (bytes) => {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} kB`;
  return `${bytes} B`;
};

await mkdir(output, { recursive: true });

for (const file of files) {
  await download(file);
}

// A quick sanity check: cactus.js must have an ESM default export for the
// module worker's dynamic import.
const engine = await readFile(resolve(output, "cactus.js"), "utf8");
if (!/export\s+default\s+createCactus/.test(engine)) {
  throw new Error("cactus.js is missing its ESM default export");
}

console.log(`\nMirage assets are ready in ${output}`);
console.log("Open the game and press “Enable Mirage”.");
