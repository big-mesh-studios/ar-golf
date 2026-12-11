/**
 * The HUD's one window into the game.
 *
 * The world is not a Solid component — it is an animation loop with a WebGL
 * renderer — so it publishes here at HUD cadence (about 10 Hz) rather than once
 * per frame. The HUD reads a single signal; that is the seam between the two
 * worlds and the only shared state.
 *
 * Solid 2 rules observed: setters are called from event handlers, worker
 * callbacks and the animation loop, never from a component body or a memo.
 */

import { createSignal } from "solid-js";
import type { RoundSnapshot } from "@ar-golf/engine";
import type { CameraSource, TrackerStats } from "@ar-golf/vision";

export type ToastTone = "info" | "warn" | "good";

export interface ToastMessage {
  readonly id: number;
  readonly text: string;
  readonly tone: ToastTone;
}

export interface HudState {
  readonly loading: boolean;
  /** The course is baked and waiting for the player to start the round. */
  readonly ready: boolean;
  readonly loadingPhase: string;
  readonly loadingDetail: string;
  /** 0…1. */
  readonly loadingProgress: number;

  readonly holeNumber: number;
  readonly holeCount: number;
  readonly par: number;
  readonly playerName: string;
  readonly playerColour: string;
  readonly strokes: number;
  readonly maxStrokes: number;

  readonly clubId: string;
  readonly clubName: string;
  readonly aimDegrees: number;
  /** Wind speed for display, already converted to km/h. */
  readonly windLabel: string;

  readonly swingPhase: "ready" | "backswing" | "playback";
  readonly backswing: number;
  readonly power: number;
  /** True while the manual Swing control is held and charging power. */
  readonly charging: boolean;
  /** 0…1 past full power; the shot picks up directional error as it rises. */
  readonly overcharge: number;
  /** Displayed ball speed in km/h; the simulation works in m/s. */
  readonly ballSpeed: number;
  readonly curveLabel: string;
  readonly carry: number;
  readonly lastCarry: number;

  readonly visionStatus: TrackerStats["status"];
  readonly visionSource: CameraSource;
  readonly visionRate: number;
  readonly visionLatency: number;
  readonly visionMessage: string;

  /** True while the player is driving the buggy. */
  readonly driving: boolean;
  /** True when sound effects and commentary are muted. */
  readonly audioMuted: boolean;
  readonly scorecard: RoundSnapshot | null;
  readonly toast: ToastMessage | null;
  readonly final: boolean;
  readonly fps: number;
}

const initialHud = (): HudState => ({
  loading: true,
  ready: false,
  loadingPhase: "Rolling out the fairways",
  loadingDetail: "Preparing the level worker",
  loadingProgress: 0,

  holeNumber: 1,
  holeCount: 3,
  par: 4,
  playerName: "Player 1",
  playerColour: "#7dd3fc",
  strokes: 0,
  maxStrokes: 9,

  clubId: "driver",
  clubName: "Driver",
  aimDegrees: 0,
  windLabel: "0 km/h",

  swingPhase: "ready",
  backswing: 0,
  power: 0,
  charging: false,
  overcharge: 0,
  ballSpeed: 0,
  curveLabel: "Straight",
  carry: 0,
  lastCarry: 0,

  visionStatus: "off",
  visionSource: "none",
  visionRate: 0,
  visionLatency: 0,
  visionMessage: "Connect your phone camera, or hold Swing to charge a shot.",

  driving: false,
  audioMuted: false,
  scorecard: null,
  toast: null,
  final: false,
  fps: 0,
});

const [hudSignal, setHudSignal] = createSignal<HudState>(initialHud());

/** Read the HUD snapshot. Call it inside JSX so the read is tracked. */
export const hud = hudSignal;

export const updateHud = (patch: Partial<HudState>): void => {
  setHudSignal((previous) => ({ ...previous, ...patch }));
};

let toastId = 0;

export const showToast = (text: string, tone: ToastTone = "info"): void => {
  toastId += 1;
  const id = toastId;
  updateHud({ toast: { id, text, tone } });
  if (typeof window !== "undefined") {
    window.setTimeout(() => {
      if (hudSignal().toast?.id === id) updateHud({ toast: null });
    }, 4200);
  }
};

export const clearToast = (): void => updateHud({ toast: null });
