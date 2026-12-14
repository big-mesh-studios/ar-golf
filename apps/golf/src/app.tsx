import { createSignal, onSettled, Show } from "solid-js";
import type { RoundPlayer } from "@ar-golf/engine";
import type { BakedLevel } from "@ar-golf/course";
import type { LevelProgress } from "@ar-golf/course";
import { createWorld, type GolfWorld } from "./game/world";
import {
  manualAimErrorFor,
  manualOverchargeFor,
  manualPowerFor,
} from "./game/manual-power";
import type { LevelRequest, LevelResponse } from "./game/level-protocol";
import { VisionTracker } from "./vision/tracker";
import { hud, showToast, updateHud } from "./ui/state";
import { Hud } from "./ui/Hud";
import { LoadingScreen } from "./ui/LoadingScreen";
import { SetupScreen } from "./ui/SetupScreen";
import { Console } from "./ui/Console";
import {
  createGolfCommands,
  type ResolutionControl,
} from "./ui/console-commands";
import { fullscreen } from "./ui/fullscreen";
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
  let tracker: VisionTracker | undefined;
  let pendingLevel: BakedLevel | undefined;
  let disposed = false;

  const [bootError, setBootError] = createSignal<string | null>(null);
  const [setupComplete, setSetupComplete] = createSignal(false);
  let sessionPlayers: readonly RoundPlayer[] = [];

  // The world, and with it the resolution controller, is created after the
  // level bakes. The console exists before that, so it reaches through this
  // little proxy rather than taking a controller that is not there yet.
  const resolutionControl: ResolutionControl = {
    get scale() {
      return world?.resolutionControl.scale ?? 1;
    },
    describe: () =>
      world?.resolutionControl.describe() ?? "resolution: still loading",
    setAuto: () => world?.resolutionControl.setAuto() ?? "still loading",
    setFixed: (scale) =>
      world?.resolutionControl.setFixed(scale) ?? "still loading",
  };
  const commands = createGolfCommands(resolutionControl, fullscreen);

  let charging = false;
  let chargeStartedAt = 0;
  let chargeFrame = 0;
  /** Set only for the synchronous synthetic swing, so real camera swings stay straight. */
  let pendingAimError = 0;

  const cancelCharge = (): void => {
    if (!charging) return;
    charging = false;
    if (chargeFrame !== 0) {
      cancelAnimationFrame(chargeFrame);
      chargeFrame = 0;
    }
    updateHud({ charging: false, power: 0, overcharge: 0 });
  };

  const startCharge = (): void => {
    if (
      charging ||
      world === undefined ||
      !world.canSwing ||
      tracker === undefined
    ) {
      return;
    }
    charging = true;
    chargeStartedAt = performance.now();
    updateHud({ charging: true, power: manualPowerFor(0), overcharge: 0 });

    const tick = (): void => {
      if (!charging) {
        chargeFrame = 0;
        return;
      }
      const held = performance.now() - chargeStartedAt;
      updateHud({
        power: manualPowerFor(held),
        overcharge: manualOverchargeFor(held),
      });
      chargeFrame = requestAnimationFrame(tick);
    };
    chargeFrame = requestAnimationFrame(tick);
  };

  const releaseCharge = (): void => {
    if (!charging) return;
    const held = performance.now() - chargeStartedAt;
    const power = manualPowerFor(held);
    const overcharge = manualOverchargeFor(held);
    const aimError = manualAimErrorFor(held);
    charging = false;
    if (chargeFrame !== 0) {
      cancelAnimationFrame(chargeFrame);
      chargeFrame = 0;
    }
    updateHud({ charging: false, power, overcharge: 0 });

    if (world === undefined || !world.canSwing || tracker === undefined) {
      updateHud({ power: 0 });
      return;
    }

    pendingAimError = aimError;
    tracker.simulateSwing(power);
    pendingAimError = 0;

    if (overcharge > 0.02) {
      const degrees = Math.round(Math.abs(aimError) * (180 / Math.PI));
      showToast(
        `Overcharged — ${degrees}° ${aimError < 0 ? "left" : "right"} of target.`,
        "warn",
      );
    }
  };

  const enterSetup = (players: readonly RoundPlayer[]): void => {
    sessionPlayers = players;
    setSetupComplete(true);
  };

  const startWorld = (): void => {
    if (disposed || pendingLevel === undefined || world !== undefined) return;
    if (canvas === undefined) {
      setBootError("The WebGL canvas was not mounted.");
      return;
    }
    if (sessionPlayers.length === 0) {
      setBootError("No players were entered for the round.");
      return;
    }
    try {
      world = createWorld(canvas, pendingLevel, sessionPlayers);
      // Still inside the Start button's gesture, so this is the moment the
      // browser lets us resume the audio context and prime speech.
      world.startAudio();
      updateHud({
        loading: false,
        ready: false,
        loadingProgress: 1,
        loadingPhase: "Ready",
        loadingDetail:
          sessionPlayers.length === 1
            ? "One player, three holes, one webcam."
            : `${sessionPlayers.length} players, three holes, one webcam.`,
      });
      showToast(
        "Hold Space or Swing to charge your shot, then release to hit.",
        "info",
      );
    } catch (error) {
      setBootError(
        `Could not create the WebGL world: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  };

  onSettled(() => {
    tracker = new VisionTracker({
      onStats: (stats) => {
        if (disposed) return;
        updateHud({
          visionStatus: stats.status,
          visionSource: stats.source,
          visionRate: stats.rate,
          visionLatency: stats.latencyMs,
          visionMessage:
            stats.message ??
            "Connect your phone camera, or hold Swing to charge a shot.",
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
        world?.setPlayerPose(frame.detection.landmarks);
        if (frame.hand === undefined) {
          updateHud({ visionMessage: "No pose in view — step back a little." });
          return;
        }
        updateHud({
          visionMessage: `Pose · ${frame.hand.rawNames.join(" + ")}`,
        });
      },
      onSwing: (recorded) => {
        if (disposed || world === undefined) return;
        world.playSwing(recorded, pendingAimError);
        pendingAimError = 0;
      },
    });
    tracker.useSimulated();

    const onSwingStart = (): void => startCharge();
    const onSwingRelease = (): void => releaseCharge();
    const onSwingCancel = (): void => cancelCharge();
    window.addEventListener("fairway:swingstart", onSwingStart);
    window.addEventListener("fairway:swingrelease", onSwingRelease);
    window.addEventListener("fairway:swingcancel", onSwingCancel);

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
      return () => {
        window.removeEventListener("fairway:swingstart", onSwingStart);
        window.removeEventListener("fairway:swingrelease", onSwingRelease);
        window.removeEventListener("fairway:swingcancel", onSwingCancel);
      };
    }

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
        pendingLevel = message.level;
        updateHud({
          loading: true,
          ready: true,
          loadingPhase: "Course baked",
          loadingDetail: "Mirage Links is ready to play.",
          loadingProgress: 1,
        });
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
      charging = false;
      if (chargeFrame !== 0) {
        cancelAnimationFrame(chargeFrame);
        chargeFrame = 0;
      }
      window.removeEventListener("fairway:swingstart", onSwingStart);
      window.removeEventListener("fairway:swingrelease", onSwingRelease);
      window.removeEventListener("fairway:swingcancel", onSwingCancel);
      worker?.terminate();
      worker = undefined;
      tracker?.dispose();
      tracker = undefined;
      pendingLevel = undefined;
      world?.dispose();
      world = undefined;
    };
  });

  return (
    <div class={appStyles.app}>
      <canvas class={appStyles.canvas} ref={(element) => (canvas = element)} />
      <div class={appStyles.shade} />

      <Show when={!setupComplete()}>
        <SetupScreen onStart={enterSetup} />
      </Show>

      <Show when={setupComplete() && !hud().loading}>
        <Hud
          tracker={tracker}
          onClub={(club) => world?.setClub(club)}
          onAim={(direction) => world?.nudgeAim(direction)}
          onSwingStart={startCharge}
          onSwingRelease={releaseCharge}
          onSwingCancel={cancelCharge}
          onToggleBuggy={() => {
            cancelCharge();
            world?.toggleBuggy();
          }}
          onToggleAudio={() => world?.toggleAudio()}
          onDrive={(control, pressed) =>
            world?.setDriveButton(control, pressed)
          }
          onConnectPhone={(url, transport) =>
            void tracker?.enablePhone(url, transport)
          }
          onLocalCamera={() => void tracker?.enable()}
          onSimulated={() => tracker?.useSimulated()}
          onReplay={() => window.location.reload()}
        />
      </Show>

      <Show when={setupComplete() && hud().loading}>
        <LoadingScreen onStart={startWorld} />
      </Show>

      <Console commander={commands} />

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
