/**
 * Cactus Mirage inference worker.
 *
 * The engine is Emscripten's `createCactus` factory. The asset script writes
 * `cactus.js`, `cactus.wasm` and `mirage.cact` into `public/mirage/` and appends
 * an ESM default export to the engine, so a module worker can import it.
 *
 * The engine is handed the compiled `wasmBinary` directly. Engine 4.2.2 ignores
 * `Module.locateFile` and resolves `cactus.wasm` against the worker's own module
 * URL; under Vite's dev server that path falls through to `index.html`, which is
 * not a WebAssembly module. Fetching the bytes here also means the dev server and
 * the production build behave identically.
 *
 * Every failure path posts `unavailable` (load) or `error` (detect). The main
 * thread treats both as a reason to stay in simulated mode; the game never
 * blocks on vision.
 */

import type {
  DetectRequest,
  LoadRequest,
  MirageWorkerRequest,
  MirageWorkerResponse,
} from "./worker-protocol";

/** The subset of the Emscripten module that we use. */
interface CactusModule {
  HEAPU8: Uint8Array;
  _malloc(bytes: number): number;
  _free(pointer: number): void;
  /** `n` is `unsigned long long`, so the JS caller must pass a BigInt. */
  _cactus_load(bytes: number, size: bigint): number;
  _cactus_models(): number;
  _cactus_describe(
    rgb: number,
    width: number,
    height: number,
    options: number,
    language: number,
    keywords: number,
    out: number,
    capacity: number,
  ): number;
  _cactus_set_threads(threads: number): void;
  _cactus_last_error(): number;
  UTF8ToString(pointer: number): string;
}

interface CactusOptions {
  wasmBinary: ArrayBuffer;
}

interface CactusFactory {
  (moduleArg?: CactusOptions): Promise<CactusModule>;
}

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<MirageWorkerRequest>) => void) | null;
  postMessage(message: MirageWorkerResponse, transfer?: Transferable[]): void;
};

const post = (message: MirageWorkerResponse): void =>
  scope.postMessage(message);

const OPTIONS = JSON.stringify({
  sections: ["objects"],
  fields: ["bbox", "score", "position"],
  conf: 0.2,
  max_objects: 16,
  max_tokens: 192,
});

const OUTPUT_CAPACITY = 1 << 20;

/** Bit set in `cactus_models()` when a vision archive (Mirage) is loaded. */
const CACTUS_VISION = 4;

let engine: CactusModule | undefined;
let loadStartedAt = 0;

const lastError = (module: CactusModule, fallback: string): string => {
  try {
    const pointer = module._cactus_last_error();
    if (pointer === 0) return fallback;
    const message = module.UTF8ToString(pointer);
    return message === "" ? fallback : message;
  } catch {
    return fallback;
  }
};

/** Allocates a NUL-terminated UTF-8 string in the WASM heap. */
const writeString = (module: CactusModule, text: string): number => {
  const bytes = new TextEncoder().encode(text);
  const pointer = module._malloc(bytes.length + 1);
  module.HEAPU8.set(bytes, pointer);
  module.HEAPU8[pointer + bytes.length] = 0;
  return pointer;
};

const fetchWithProgress = async (
  url: string,
  phase: string,
): Promise<ArrayBuffer> => {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${phase}: HTTP ${response.status} for ${url}`);
  }

  const total = Number(response.headers.get("content-length") ?? "0");
  if (response.body === null) return response.arrayBuffer();

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  let lastPosted = 0;

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    // Four workers each load the model. Throttle so the HUD is not flooded
    // with thousands of progress messages on the main thread.
    if (loaded - lastPosted >= 1_048_576) {
      lastPosted = loaded;
      post({ type: "progress", phase, loaded, total });
    }
  }
  post({ type: "progress", phase, loaded, total });

  const bytes = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes.buffer;
};

const load = async (request: LoadRequest): Promise<void> => {
  loadStartedAt = performance.now();
  post({
    type: "progress",
    phase: "Loading Cactus engine",
    loaded: 0,
    total: 1,
  });

  const wasmBinary = await fetchWithProgress(
    request.wasmUrl,
    "Loading Cactus engine",
  );
  post({
    type: "progress",
    phase: "Loading Cactus engine",
    loaded: 1,
    total: 1,
  });

  const imported = (await import(/* @vite-ignore */ request.moduleUrl)) as {
    default?: CactusFactory;
    createCactus?: CactusFactory;
  };
  const createCactus =
    imported.default ??
    imported.createCactus ??
    (scope as unknown as { createCactus?: CactusFactory }).createCactus;
  if (typeof createCactus !== "function") {
    throw new Error("cactus.js did not export createCactus");
  }

  const module = await createCactus({ wasmBinary });

  const model = await fetchWithProgress(request.modelUrl, "Loading Mirage");
  const pointer = module._malloc(model.byteLength);
  module.HEAPU8.set(new Uint8Array(model), pointer);
  const status = module._cactus_load(pointer, BigInt(model.byteLength));
  module._free(pointer);
  if (status !== 0) {
    throw new Error(lastError(module, "cactus_load failed"));
  }

  if ((module._cactus_models() & CACTUS_VISION) === 0) {
    throw new Error("The archive does not contain a Mirage vision model");
  }

  const threads = Math.max(
    1,
    Math.min(4, Math.floor(navigator.hardwareConcurrency || 2)),
  );
  module._cactus_set_threads(threads);
  engine = module;

  post({
    type: "ready",
    loadMs: Math.round(performance.now() - loadStartedAt),
  });
};

/**
 * Mirage wants packed RGB, but the tracker captures RGBA from a canvas. The
 * alpha byte is dropped here, in the worker, so the main thread only pays for
 * the `getImageData` call. A pre-packed RGB buffer is accepted too, which keeps
 * the protocol usable from tests and other callers.
 */
const packRgb = (
  bytes: ArrayBuffer,
  width: number,
  height: number,
): Uint8Array => {
  const pixels = new Uint8Array(bytes);
  const count = width * height;

  if (pixels.byteLength === count * 3) return pixels;
  if (pixels.byteLength !== count * 4) {
    throw new Error(
      `Expected ${count * 3} RGB or ${count * 4} RGBA bytes, got ${pixels.byteLength}`,
    );
  }

  const rgb = new Uint8Array(count * 3);
  for (let pixel = 0, source = 0; pixel < count; pixel += 1, source += 4) {
    const target = pixel * 3;
    rgb[target] = pixels[source]!;
    rgb[target + 1] = pixels[source + 1]!;
    rgb[target + 2] = pixels[source + 2]!;
  }
  return rgb;
};

const describe = (module: CactusModule, request: DetectRequest): string => {
  const rgb = packRgb(request.rgb, request.width, request.height);
  const rgbPointer = module._malloc(rgb.byteLength);
  const optionsPointer = writeString(module, OPTIONS);
  const languagePointer = writeString(module, "");
  const keywordsPointer = writeString(module, "");
  const outPointer = module._malloc(OUTPUT_CAPACITY);
  module.HEAPU8.set(rgb, rgbPointer);

  try {
    const written = module._cactus_describe(
      rgbPointer,
      request.width,
      request.height,
      optionsPointer,
      languagePointer,
      keywordsPointer,
      outPointer,
      OUTPUT_CAPACITY,
    );
    if (written < 0) {
      throw new Error(lastError(module, "cactus_describe failed"));
    }
    return module.UTF8ToString(outPointer);
  } finally {
    module._free(rgbPointer);
    module._free(optionsPointer);
    module._free(languagePointer);
    module._free(keywordsPointer);
    module._free(outPointer);
  }
};

/** Normalises both `{objects: [...]}` and a bare array into one list. */
const readResult = (raw: string): readonly unknown[] => {
  if (raw.trim() === "") return [];
  const parsed: unknown = JSON.parse(raw);
  if (Array.isArray(parsed)) return parsed;
  if (parsed !== null && typeof parsed === "object") {
    const record = parsed as Record<string, unknown>;
    for (const key of ["objects", "detections", "results", "data"]) {
      if (Array.isArray(record[key])) return record[key] as unknown[];
    }
  }
  return [];
};

scope.onmessage = (event: MessageEvent<MirageWorkerRequest>): void => {
  const request = event.data;

  if (request.type === "load") {
    void load(request).catch((error: unknown) => {
      post({
        type: "unavailable",
        reason: error instanceof Error ? error.message : String(error),
      });
    });
    return;
  }

  if (request.type !== "detect") return;
  if (engine === undefined) {
    post({
      type: "error",
      id: request.id,
      message: "Mirage is not loaded",
    });
    return;
  }

  const startedAt = performance.now();
  try {
    const raw = describe(engine, request);
    post({
      type: "result",
      id: request.id,
      ms: Math.round(performance.now() - startedAt),
      objects: readResult(raw),
      raw,
    });
  } catch (error) {
    post({
      type: "error",
      id: request.id,
      message: error instanceof Error ? error.message : String(error),
    });
  }
};
