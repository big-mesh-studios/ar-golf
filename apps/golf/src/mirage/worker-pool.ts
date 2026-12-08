/**
 * A small pool of Cactus Mirage workers.
 *
 * One worker decodes a 256×192 frame in roughly 1.6–2.0 s on a phone, and a
 * single `cactus_describe` call cannot be split across cores. Four workers are
 * therefore the only way to chew through an eight-frame swing window in about
 * four seconds instead of thirteen. Each worker owns its own wasm instance and
 * copy of the model; the tracker keeps the pool warm and disposes it with the
 * camera.
 *
 * Frames are distributed round-robin and every worker processes its queue in
 * order. Results can arrive interleaved, so `runBatch` hands them back in
 * capture order: the tracker's swing recorder keys entirely off capture
 * timestamps and must see a swing monotonically.
 */

import type {
  LoadRequest,
  MirageWorkerRequest,
  MirageWorkerResponse,
} from "./worker-protocol";

export interface PoolFrame {
  readonly width: number;
  readonly height: number;
  /** Packed RGB or RGBA, top-left origin. The worker drops alpha if present. */
  readonly rgb: ArrayBuffer;
}

export interface PoolResult {
  readonly ms: number;
  readonly objects: readonly unknown[];
  readonly raw: string;
}

export type FrameOutcome =
  | { readonly ok: true; readonly result: PoolResult }
  | { readonly ok: false; readonly message: string };

export type PoolUrls = Omit<LoadRequest, "type">;

export interface MiragePoolHandlers {
  /** Called while workers load. `ready` is how many have finished. */
  onProgress?(phase: string, ready: number): void;
}

const BOOT_TIMEOUT_MS = 60_000;
const RUN_TIMEOUT_MS = 20_000;

interface Run {
  readonly frames: readonly PoolFrame[];
  readonly outcomes: (FrameOutcome | undefined)[];
  next: number;
  settled: number;
  readonly onResult: (index: number, outcome: FrameOutcome) => void;
  readonly resolve: () => void;
  readonly reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout> | undefined;
}

interface Job {
  readonly id: number;
  readonly index: number;
  readonly frame: PoolFrame;
  readonly run: Run;
}

interface Entry {
  readonly worker: Worker;
  ready: boolean;
  failed: boolean;
  busy: Job | undefined;
  queue: Job[];
  bootResolve?: () => void;
  bootReject?: (error: Error) => void;
  bootTimer?: ReturnType<typeof setTimeout>;
}

export class MiragePool {
  private readonly entries: Entry[] = [];
  private readonly runs = new Set<Run>();
  private starting: Promise<void> | undefined;
  private nextId = 1;
  private ready = 0;

  constructor(
    readonly size: number,
    private readonly urls: PoolUrls,
    private readonly handlers: MiragePoolHandlers = {},
  ) {}

  /** Spawns and loads every worker. Rejects if any of them cannot start. */
  start(): Promise<void> {
    if (this.starting === undefined) this.starting = this.startWorkers();
    return this.starting;
  }

  private async startWorkers(): Promise<void> {
    try {
      const boots: Promise<void>[] = [];
      for (let index = 0; index < Math.max(1, this.size); index += 1) {
        const worker = new Worker(
          new URL("./mirage-worker.ts", import.meta.url),
          { type: "module" },
        );
        const entry: Entry = {
          worker,
          ready: false,
          failed: false,
          busy: undefined,
          queue: [],
        };
        this.entries.push(entry);
        boots.push(this.boot(entry));
      }
      await Promise.all(boots);
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  private boot(entry: Entry): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let settled = false;

      const fail = (error: Error): void => {
        if (settled) return;
        settled = true;
        if (entry.bootTimer !== undefined) clearTimeout(entry.bootTimer);
        entry.failed = true;
        reject(error);
      };

      entry.bootReject = fail;
      entry.bootResolve = () => {
        if (settled) return;
        settled = true;
        if (entry.bootTimer !== undefined) clearTimeout(entry.bootTimer);
        entry.ready = true;
        this.ready += 1;
        this.handlers.onProgress?.("Loading Mirage", this.ready);
        resolve();
      };

      entry.bootTimer = setTimeout(() => {
        fail(new Error("Mirage workers timed out while loading."));
      }, BOOT_TIMEOUT_MS);

      entry.worker.onmessage = (event: MessageEvent<MirageWorkerResponse>) => {
        this.handle(entry, event.data);
      };
      entry.worker.onerror = (event) => {
        const message = event.message || "Mirage worker crashed.";
        fail(new Error(message));
        this.failEntry(entry, message);
      };

      entry.worker.postMessage({
        type: "load",
        ...this.urls,
      } satisfies MirageWorkerRequest);
    });
  }

  private handle(entry: Entry, response: MirageWorkerResponse): void {
    switch (response.type) {
      case "progress":
        this.handlers.onProgress?.(response.phase, this.ready);
        return;
      case "ready":
        entry.bootResolve?.();
        entry.bootResolve = undefined;
        entry.bootReject = undefined;
        return;
      case "unavailable": {
        const error = new Error(`Mirage unavailable: ${response.reason}`);
        if (entry.bootReject !== undefined) entry.bootReject(error);
        else this.failEntry(entry, error.message);
        return;
      }
      case "result": {
        const job = this.takeJob(entry, response.id);
        if (job === undefined) return;
        this.deliver(job, {
          ok: true,
          result: {
            ms: response.ms,
            objects: response.objects,
            raw: response.raw,
          },
        });
        this.pump(entry);
        return;
      }
      case "error": {
        const job = this.takeJob(entry, response.id);
        if (job === undefined) return;
        this.deliver(job, { ok: false, message: response.message });
        this.pump(entry);
        return;
      }
    }
  }

  private takeJob(entry: Entry, id: number): Job | undefined {
    const job = entry.busy;
    if (job === undefined || job.id !== id) return undefined;
    entry.busy = undefined;
    return job;
  }

  private deliver(job: Job, outcome: FrameOutcome): void {
    const run = job.run;
    if (run.outcomes[job.index] !== undefined) return;
    run.outcomes[job.index] = outcome;
    run.settled += 1;
    this.flush(run);
  }

  /** Hands contiguous, capture-ordered outcomes to the caller. */
  private flush(run: Run): void {
    while (run.next < run.frames.length) {
      const outcome = run.outcomes[run.next];
      if (outcome === undefined) break;
      try {
        run.onResult(run.next, outcome);
      } catch {
        // A tracker callback must never wedge the pool.
      }
      run.next += 1;
    }
    if (run.settled >= run.frames.length) this.finish(run);
  }

  private finish(run: Run): void {
    if (run.timer !== undefined) clearTimeout(run.timer);
    this.runs.delete(run);
    run.resolve();
  }

  /**
   * Runs every frame, calling `onResult` in capture order as soon as the
   * outcomes before it are known. Resolves when the batch is complete.
   */
  runBatch(
    frames: readonly PoolFrame[],
    onResult: (index: number, outcome: FrameOutcome) => void,
  ): Promise<void> {
    if (frames.length === 0) return Promise.resolve();

    const entries = this.entries.filter(
      (entry) => entry.ready && !entry.failed,
    );
    if (entries.length === 0) {
      return Promise.reject(new Error("No Mirage workers are available."));
    }

    return new Promise<void>((resolve, reject) => {
      const run: Run = {
        frames,
        outcomes: new Array<FrameOutcome | undefined>(frames.length),
        next: 0,
        settled: 0,
        onResult,
        resolve,
        reject,
        timer: undefined,
      };
      this.runs.add(run);

      run.timer = setTimeout(() => {
        if (!this.runs.has(run)) return;
        for (let index = 0; index < run.frames.length; index += 1) {
          if (run.outcomes[index] === undefined) {
            run.outcomes[index] = {
              ok: false,
              message: "Mirage analysis timed out.",
            };
          }
        }
        run.settled = run.frames.length;

        // Forget the stuck jobs so the next batch can use the pool again.
        for (const entry of this.entries) {
          if (entry.busy?.run === run) entry.busy = undefined;
          entry.queue = entry.queue.filter((job) => job.run !== run);
        }

        this.flush(run);
        for (const entry of this.entries) this.pump(entry);
      }, RUN_TIMEOUT_MS);

      frames.forEach((frame, index) => {
        const entry = entries[index % entries.length]!;
        entry.queue.push({ id: this.nextId++, index, frame, run });
      });
      for (const entry of entries) this.pump(entry);
    });
  }

  private pump(entry: Entry): void {
    if (entry.busy !== undefined || entry.failed || entry.queue.length === 0) {
      return;
    }

    const job = entry.queue.shift()!;
    entry.busy = job;
    entry.worker.postMessage(
      {
        type: "detect",
        id: job.id,
        width: job.frame.width,
        height: job.frame.height,
        rgb: job.frame.rgb,
      } satisfies MirageWorkerRequest,
      [job.frame.rgb],
    );
  }

  private failEntry(entry: Entry, message: string): void {
    entry.failed = true;
    entry.ready = false;

    const busy = entry.busy;
    entry.busy = undefined;
    if (busy !== undefined) this.deliver(busy, { ok: false, message });
    for (const job of entry.queue.splice(0, entry.queue.length)) {
      this.deliver(job, { ok: false, message });
    }
    entry.worker.terminate();
  }

  dispose(): void {
    for (const entry of this.entries) {
      if (entry.bootTimer !== undefined) clearTimeout(entry.bootTimer);
      entry.worker.terminate();
    }
    this.entries.length = 0;
    this.ready = 0;

    for (const run of this.runs) {
      if (run.timer !== undefined) clearTimeout(run.timer);
      run.reject(new Error("Mirage pool disposed."));
    }
    this.runs.clear();
  }
}
