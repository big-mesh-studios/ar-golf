/** The messages exchanged with the Cactus WASM worker. */

export interface LoadRequest {
  readonly type: "load";
  readonly moduleUrl: string;
  readonly wasmUrl: string;
  readonly modelUrl: string;
}

export interface DetectRequest {
  readonly type: "detect";
  readonly id: number;
  readonly width: number;
  readonly height: number;
  /** Packed RGB, three bytes per pixel, top-left origin. */
  readonly rgb: ArrayBuffer;
}

export type MirageWorkerRequest = LoadRequest | DetectRequest;

export interface LoadProgress {
  readonly type: "progress";
  readonly phase: string;
  readonly loaded: number;
  readonly total: number;
}

export type MirageWorkerResponse =
  | LoadProgress
  | { readonly type: "ready"; readonly loadMs: number }
  | { readonly type: "unavailable"; readonly reason: string }
  | {
      readonly type: "result";
      readonly id: number;
      readonly ms: number;
      readonly objects: readonly unknown[];
      readonly raw: string;
    }
  | { readonly type: "error"; readonly id: number; readonly message: string };
