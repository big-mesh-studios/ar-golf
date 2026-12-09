import { createSignal, For, Show } from "solid-js";
import { CLUBS, type ClubId } from "@ar-golf/engine";
import type { CameraSource, MirageStatus } from "@ar-golf/mirage";
import { hud } from "./state";
import { CameraDialog } from "./CameraDialog";
import { Scorecard } from "./Scorecard";
import { TrackerPip } from "./TrackerPip";
import { Toast } from "./Toast";
import type { MirageTracker } from "../mirage/tracker";
import type { PhoneTransport } from "../camera/phone-camera";
import styles from "./hud.module.css";

export interface HudProps {
  readonly tracker?: MirageTracker;
  readonly onClub: (club: ClubId) => void;
  readonly onAim: (direction: number) => void;
  readonly onSwing: () => void;
  readonly onConnectPhone: (url: string, transport: PhoneTransport) => void;
  readonly onLocalCamera: () => void;
  readonly onSimulated: () => void;
}

const STATUS_LABEL: Record<MirageStatus, string> = {
  off: "off",
  loading: "loading",
  ready: "mirage",
  simulated: "simulated",
  error: "error",
};

const statusLabel = (status: MirageStatus, source: CameraSource): string => {
  if (status !== "ready") return STATUS_LABEL[status];
  if (source === "phone") return "phone cam";
  if (source === "local") return "webcam";
  return "mirage";
};

const statusClass = (status: MirageStatus): string => {
  switch (status) {
    case "loading":
      return styles.statusLoading;
    case "ready":
      return styles.statusReady;
    case "simulated":
      return styles.statusSimulated;
    case "error":
      return styles.statusError;
    default:
      return styles.statusOff;
  }
};

const percent = (value: number): string => `${Math.round(value * 100)}%`;

/** The whole in-game overlay: top bar, launch monitor, scorecard, controls. */
export function Hud(props: HudProps) {
  const [cameraOpen, setCameraOpen] = createSignal(false);

  return (
    <>
      <header class={styles.topbar}>
        <div class={styles.holeCard}>
          <div>
            <span class={styles.kicker}>Hole</span>
            <span class={styles.bigNumber}>
              {hud().holeNumber}
              <small>/{hud().holeCount}</small>
            </span>
          </div>
          <span class={styles.par}>Par {hud().par}</span>
        </div>

        <div class={styles.playerCard}>
          <span
            class={styles.dot}
            style={{ "background-color": hud().playerColour }}
          />
          <div class={styles.playerText}>
            <span class={styles.kicker}>{hud().playerName}</span>
            <span class={styles.strokes}>
              {hud().strokes} strokes
              <span class={styles.max}>max {hud().maxStrokes}</span>
            </span>
          </div>
        </div>

        <div class={styles.metaCard}>
          <span class={styles.kicker}>Wind</span>
          <span>{hud().windLabel}</span>
        </div>
        <div class={styles.metaCard}>
          <span class={styles.kicker}>Club</span>
          <span>{hud().clubName}</span>
        </div>

        <span class={styles.fpsPill}>{hud().fps} fps</span>
      </header>

      <aside class={styles.monitor}>
        <div class={styles.monitorHead}>
          <span class={styles.monitorTitle}>Launch monitor</span>
          <span class={[styles.statusChip, statusClass(hud().mirageStatus)]}>
            {statusLabel(hud().mirageStatus, hud().mirageSource)}
          </span>
        </div>

        <div class={styles.mirageRow}>
          <span class={styles.chip}>{hud().mirageRate.toFixed(1)}/s</span>
          <span class={styles.chip}>{hud().mirageLatency} ms</span>
          <span class={styles.chip}>{swingLabel(hud().swingPhase)}</span>
        </div>
        <p class={styles.mirageMessage}>{hud().mirageMessage}</p>

        <div class={styles.telemetry}>
          <div class={styles.telemetryItem}>
            <span>Ball speed</span>
            <strong class={styles.telemetryValue}>
              {hud().ballSpeed} <span class={styles.unit}>km/h</span>
            </strong>
          </div>
          <div class={styles.telemetryItem}>
            <span>Backswing</span>
            <strong class={styles.telemetryValue}>
              {percent(hud().backswing)}
            </strong>
          </div>
          <div class={styles.telemetryItem}>
            <span>Carry</span>
            <strong class={styles.telemetryValue}>
              {hud().carry} <span class={styles.unit}>m</span>
            </strong>
          </div>
          <div class={styles.telemetryItem}>
            <span>Last carry</span>
            <strong class={styles.telemetryValue}>
              {hud().lastCarry} <span class={styles.unit}>m</span>
            </strong>
          </div>
          <div class={styles.telemetryItem}>
            <span>Curve</span>
            <strong class={styles.telemetryValue}>{hud().curveLabel}</strong>
          </div>
          <div class={styles.telemetryItem}>
            <span>Aim</span>
            <strong class={styles.telemetryValue}>
              {hud().aimDegrees > 0 ? "+" : ""}
              {hud().aimDegrees}°
            </strong>
          </div>
        </div>

        <TrackerPip tracker={props.tracker} status={hud().mirageStatus} />
      </aside>

      <div class={styles.scorecardWrap}>
        <Scorecard snapshot={hud().scorecard} />
      </div>

      <footer class={styles.controls}>
        <div class={styles.clubRow}>
          <For each={CLUBS}>
            {(club) => (
              <button
                class={[
                  styles.club,
                  { [styles.clubActive]: hud().clubId === club.id },
                ]}
                onClick={() => props.onClub(club.id)}
                title={`${club.name} · ${club.maxCarry} m full carry`}
              >
                <span class={styles.clubShort}>{club.shortName}</span>
                <span class={styles.clubName}>{club.name}</span>
              </button>
            )}
          </For>
        </div>

        <div class={styles.actionRow}>
          <button class={styles.action} onClick={() => props.onAim(-1)}>
            ◀ Aim
          </button>
          <button
            class={[styles.action, styles.swing]}
            onClick={props.onSwing}
            disabled={hud().final}
          >
            Swing
            <span class={styles.key}>Space</span>
          </button>
          <button class={styles.action} onClick={() => props.onAim(1)}>
            Aim ▶
          </button>
          <span class={styles.divider} />
          <button class={styles.action} onClick={() => setCameraOpen(true)}>
            Camera
          </button>
          <button class={styles.action} onClick={props.onSimulated}>
            Simulated
          </button>
        </div>
      </footer>

      <Toast />

      <Show when={cameraOpen()}>
        <CameraDialog
          onClose={() => setCameraOpen(false)}
          onConnectPhone={props.onConnectPhone}
          onLocalCamera={props.onLocalCamera}
          onSimulated={props.onSimulated}
        />
      </Show>

      <Show when={hud().final}>
        <div class={styles.finalBackdrop}>
          <div class={styles.finalCard}>
            <span class={styles.kicker}>Round complete</span>
            <h2>Mirage Links</h2>
            <Scorecard snapshot={hud().scorecard} title="Final scorecard" />
            <p class={styles.finalHint}>
              Reload to play another round. The course bakes from the same seed.
            </p>
          </div>
        </div>
      </Show>
    </>
  );
}

const swingLabel = (phase: "ready" | "backswing" | "playback"): string => {
  switch (phase) {
    case "backswing":
      return "backswing";
    case "playback":
      return "slow-mo replay";
    default:
      return "ready";
  }
};
