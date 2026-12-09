import { createSignal, onSettled, Show } from "solid-js";
import type { BakedLevel } from "@ar-golf/course";
import type { LevelProgress } from "@ar-golf/course";
import { createWorld, type GolfWorld } from "./game/world";
import type { LevelRequest, LevelResponse } from "./game/level-protocol";
import { MirageTracker } from "./mirage/tracker";
import { hud, showToast, updateHud } from "./ui/state";
import { Hud } from "./ui/Hud";
import { LoadingScreen } from "./ui/LoadingScreen";
import appStyles from "./ui/app.module.css";

/** Maps a worker phase onto the single 0…1 loading bar. */
const progressFor = (
  progress: LevelProgress,
): { readonly value: number; readonly detail: string } => {
  const fraction =
    progress.total <= 0 ? 0 : Math.min(1, progress.done / progress.total);

  if (progress.phase === "Baking height field") {
    return {
      value: fraction * 0.7,
      detail: `${progress.done.toLocaleString()} / ${progress.total.toLocaleString()} samples`,
    };
  }
  if (progress.phase === "Planting trees") {
    return {
      value: 0.72,
      detail: "Scattering trees over the rough",
    };
  }
  if (progress.phase === "Meshing chunks") {
    return {
      value: 0.75 + fraction * 0.25,
      detail: `${progress.done} / ${progress.total} chunk LODs`,
    };
  }
  return { value: fraction, detail: `${progress.done} / ${progress.total}` };
};

export default function App() {
  let canvas: HTMLCanvasElement | undefined;
  let world: GolfWorld | undefined;
  let worker: Worker | undefined;
  let tracker: MirageTracker | undefined;
  let disposed = false;

  const [bootError, setBootError] = createSignal<string | null>(null);

  const autoSwing = (): void => {
    if (world === undefined || !world.canSwing || tracker === undefined) return;

    const outcome = tracker.triggerSwing();
    if (outcome === "queued") {
      showToast(
        "Analysing your swing on the Mirage pool — a few seconds.",
        "info",
      );
      return;
    }
    if (outcome === "busy") {
      showToast("Still analysing the last swing.", "warn");
      return;
    }
    tracker.simulateSwing();
  };

  onSettled(() => {
    tracker = new MirageTracker({
      onStats: (stats) => {
        if (disposed) return;
        updateHud({
          mirageStatus: stats.status,
          mirageSource: stats.source,
          mirageRate: stats.rate,
          mirageLatency: stats.latencyMs,
          mirageMessage:
            stats.message ??
            "Connect your phone camera, or use the auto-demo swing.",
        });
      },
      onSample: () => {
        if (disposed || tracker === undefined) return;
        updateHud({
          swingPhase:
            tracker.input.phase === "backswing" ? "backswing" : "ready",
          backswing: tracker.input.backswing,
        });
      },
      onFrame: (frame) => {
        if (disposed) return;
        if (frame.hand === undefined) {
          updateHud({ mirageMessage: "No hand in view — step back a little." });
          return;
        }
        const source = frame.hand.rawNames.includes("skin blob")
          ? "Skin fallback"
          : frame.hand.direct
            ? "Hand"
            : "Person fallback";
        updateHud({
          mirageMessage: `${source} · ${frame.hand.rawNames.join(", ")}`,
        });
      },
      onSwing: (recorded) => {
        if (disposed || world === undefined) return;
        world.playSwing(recorded);
      },
    });
    tracker.useSimulated();

    const onAutoSwing = (): void => autoSwing();
    window.addEventListener("fairway:autoswing", onAutoSwing);

    try {
      worker = new Worker(new URL("./game/level-worker.ts", import.meta.url), {
        type: "module",
      });
    } catch (error) {
      setBootError(
        `Could not start the level worker: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return () => window.removeEventListener("fairway:autoswing", onAutoSwing);
    }

    const startWorld = (level: BakedLevel): void => {
      if (disposed) return;
      if (canvas === undefined) {
        setBootError("The WebGL canvas was not mounted.");
        return;
      }
      try {
        world = createWorld(canvas, level);
        updateHud({
          loading: false,
          loadingProgress: 1,
          loadingPhase: "Ready",
          loadingDetail: "Three holes, two players, one webcam.",
        });
        showToast("Press Space or Swing for a slow-motion demo swing.", "info");
      } catch (error) {
        setBootError(
          `Could not create the WebGL world: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    };

    worker.onmessage = (event: MessageEvent<LevelResponse>) => {
      const message = event.data;
      if (message.type === "progress") {
        const { value, detail } = progressFor(message);
        updateHud({
          loading: true,
          loadingPhase: message.phase,
          loadingDetail: detail,
          loadingProgress: value,
        });
        return;
      }
      if (message.type === "done") {
        worker?.terminate();
        worker = undefined;
        startWorld(message.level);
        return;
      }
      setBootError(message.message);
      updateHud({
        loadingPhase: "Level failed",
        loadingDetail: message.message,
      });
    };

    worker.onerror = (event) => {
      setBootError(event.message || "The level worker crashed.");
    };

    worker.postMessage({ type: "bake" } satisfies LevelRequest);

    return () => {
      disposed = true;
      window.removeEventListener("fairway:autoswing", onAutoSwing);
      worker?.terminate();
      worker = undefined;
      tracker?.dispose();
      tracker = undefined;
      world?.dispose();
      world = undefined;
    };
  });

  return (
    <div class={appStyles.app}>
      <canvas class={appStyles.canvas} ref={(element) => (canvas = element)} />
      <div class={appStyles.shade} />

      <Show when={!hud().loading}>
        <Hud
          tracker={tracker}
          onClub={(club) => world?.setClub(club)}
          onAim={(direction) => world?.nudgeAim(direction)}
          onSwing={autoSwing}
          onConnectPhone={(url, transport) =>
            void tracker?.enablePhone(url, transport)
          }
          onLocalCamera={() => void tracker?.enable()}
          onSimulated={() => tracker?.useSimulated()}
        />
      </Show>

      <Show when={hud().loading}>
        <LoadingScreen />
      </Show>

      <Show when={bootError()}>
        {(error) => (
          <div class={appStyles.bootError}>
            <pre>{error()}</pre>
          </div>
        )}
      </Show>
    </div>
  );
}
