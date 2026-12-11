import { createSignal, For, Show } from "solid-js";
import { CLUBS, type ClubId } from "@ar-golf/engine";
import type { CameraSource, VisionStatus } from "@ar-golf/vision";
import { hud } from "./state";
import { CameraDialog } from "./CameraDialog";
import { Scorecard } from "./Scorecard";
import { TrackerPip } from "./TrackerPip";
import { Toast } from "./Toast";
import { FullscreenButton } from "./FullscreenButton";
import { ConsoleButton } from "./ConsoleButton";
import type { VisionTracker } from "../vision/tracker";
import type { PhoneTransport } from "../camera/phone-camera";
import type { DriveControl } from "../game/input";
import styles from "./hud.module.css";

export interface HudProps {
  readonly tracker?: VisionTracker;
  readonly onClub: (club: ClubId) => void;
  readonly onAim: (direction: number) => void;
  readonly onSwingStart: () => void;
  readonly onSwingRelease: () => void;
  readonly onSwingCancel: () => void;
  readonly onToggleBuggy: () => void;
  readonly onDrive: (control: DriveControl, pressed: boolean) => void;
  readonly onToggleAudio: () => void;
  readonly onConnectPhone: (url: string, transport: PhoneTransport) => void;
  readonly onLocalCamera: () => void;
  readonly onSimulated: () => void;
  readonly onReplay: () => void;
}

const STATUS_LABEL: Record<VisionStatus, string> = {
  off: "off",
  loading: "loading",
  ready: "pose",
  simulated: "simulated",
  error: "error",
};

const statusLabel = (status: VisionStatus, source: CameraSource): string => {
  if (status !== "ready") return STATUS_LABEL[status];
  if (source === "phone") return "phone cam";
  if (source === "local") return "webcam";
  return "pose";
};

const statusClass = (status: VisionStatus): string => {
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
        <button
          type="button"
          class={styles.fullscreenButton}
          aria-label={hud().audioMuted ? "Unmute sound" : "Mute sound"}
          aria-pressed={hud().audioMuted ? "true" : "false"}
          title={hud().audioMuted ? "Sound off" : "Sound on"}
          onClick={props.onToggleAudio}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M11 5 6 9H3v6h3l5 4V5Z" />
            {hud().audioMuted ? (
              <>
                <path d="m16 9 5 6" />
                <path d="m21 9-5 6" />
              </>
            ) : (
              <>
                <path d="M15.5 8.5a5 5 0 0 1 0 7" />
                <path d="M18.5 5.5a9 9 0 0 1 0 13" />
              </>
            )}
          </svg>
        </button>
        <ConsoleButton />
        <FullscreenButton />
      </header>

      <aside class={styles.monitor}>
        <div class={styles.monitorHead}>
          <span class={styles.monitorTitle}>Launch monitor</span>
          <span class={[styles.statusChip, statusClass(hud().visionStatus)]}>
            {statusLabel(hud().visionStatus, hud().visionSource)}
          </span>
        </div>

        <div class={styles.trackerRow}>
          <span class={styles.chip}>{hud().visionRate.toFixed(1)}/s</span>
          <span class={styles.chip}>{hud().visionLatency} ms</span>
          <span class={styles.chip}>{swingLabel(hud().swingPhase)}</span>
        </div>
        <p class={styles.trackerMessage}>{hud().visionMessage}</p>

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

        <TrackerPip tracker={props.tracker} status={hud().visionStatus} />
      </aside>

      <div class={styles.scorecardWrap}>
        <Scorecard snapshot={hud().scorecard} />
      </div>

      <Show when={hud().charging}>
        <div
          class={[
            styles.powerGauge,
            { [styles.powerGaugeOver]: hud().overcharge > 0.02 },
          ]}
          role="progressbar"
          aria-label="Shot power"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(hud().power * 100)}
        >
          <span class={styles.powerGaugeTitle}>
            {hud().overcharge > 0.02 ? "Overcharge" : "Power"}
          </span>
          <div class={styles.powerGaugeTrack}>
            <div
              class={styles.powerGaugeFill}
              style={{
                height: percent(hud().power),
                "background-color": `hsl(${Math.round(
                  120 * (1 - hud().power),
                )} 85% 55%)`,
              }}
            />
          </div>
          <span class={styles.powerGaugeValue}>{percent(hud().power)}</span>
          <span class={styles.powerGaugeHint}>
            {hud().overcharge > 0.02 ? "Aim error!" : "Release"}
          </span>
        </div>
      </Show>

      <footer class={styles.controls}>
        <Show
          when={!hud().driving}
          fallback={
            <div class={styles.drivePad}>
              <span class={styles.driveHint}>Drive to the ball</span>
              <div class={styles.driveGrid}>
                <DriveButton
                  control="forward"
                  label="▲"
                  className={styles.driveUp}
                  onDrive={props.onDrive}
                />
                <DriveButton
                  control="left"
                  label="◀"
                  className={styles.driveLeft}
                  onDrive={props.onDrive}
                />
                <DriveButton
                  control="brake"
                  label="●"
                  className={styles.driveBrake}
                  onDrive={props.onDrive}
                />
                <DriveButton
                  control="right"
                  label="▶"
                  className={styles.driveRight}
                  onDrive={props.onDrive}
                />
                <DriveButton
                  control="back"
                  label="▼"
                  className={styles.driveDown}
                  onDrive={props.onDrive}
                />
              </div>
            </div>
          }
        >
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
        </Show>

        <div class={styles.actionRow}>
          <button
            class={styles.action}
            onClick={() => props.onAim(-1)}
            disabled={hud().driving}
          >
            ◀ Aim
          </button>
          <button
            class={[
              styles.action,
              styles.swing,
              { [styles.swingCharging]: hud().charging },
            ]}
            disabled={hud().final || hud().driving}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.preventDefault();
              event.currentTarget.setPointerCapture(event.pointerId);
              props.onSwingStart();
            }}
            onPointerUp={(event) => {
              props.onSwingRelease();
              if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                event.currentTarget.releasePointerCapture(event.pointerId);
              }
            }}
            onPointerCancel={() => props.onSwingCancel()}
            onLostPointerCapture={() => props.onSwingCancel()}
            onContextMenu={(event) => event.preventDefault()}
          >
            {hud().charging ? "Release" : "Swing"}
            <span class={styles.key}>{hud().charging ? "Power" : "Space"}</span>
          </button>
          <button
            class={styles.action}
            onClick={() => props.onAim(1)}
            disabled={hud().driving}
          >
            Aim ▶
          </button>
          <span class={styles.divider} />
          <button
            class={[styles.action, { [styles.buggyActive]: hud().driving }]}
            onClick={props.onToggleBuggy}
            title="Hop in or out of the buggy (B)"
          >
            Buggy
          </button>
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
            <button
              type="button"
              class={styles.replayButton}
              onClick={props.onReplay}
            >
              Play again
            </button>
            <p class={styles.finalHint}>Same course seed, fresh scorecard.</p>
          </div>
        </div>
      </Show>
    </>
  );
}

interface DriveButtonProps {
  readonly control: DriveControl;
  readonly label: string;
  readonly className: string;
  readonly onDrive: (control: DriveControl, pressed: boolean) => void;
}

/**
 * One hold-to-drive pad button. Pointer capture means a thumb can slide off the
 * button mid-turn without leaving the buggy stuck at full throttle.
 */
function DriveButton(props: DriveButtonProps) {
  return (
    <button
      class={[styles.driveButton, props.className]}
      onPointerDown={(event) => {
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        props.onDrive(props.control, true);
      }}
      onPointerUp={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
        props.onDrive(props.control, false);
      }}
      onPointerCancel={() => props.onDrive(props.control, false)}
      onLostPointerCapture={() => props.onDrive(props.control, false)}
      onContextMenu={(event) => event.preventDefault()}
    >
      {props.label}
    </button>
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
