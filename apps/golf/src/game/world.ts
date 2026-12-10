/**
 * The playable world: one scene, one course, one ball, and the turn loop that
 * ties the swing replay to a physics trace and a camera chase.
 *
 * The camera is deliberately coupled to the ball in flight. A drive is the
 * most watchable thing in golf, and a fixed address camera makes it a dot
 * leaving the screen. Here the view lifts off with the ball, follows the
 * direction it is actually travelling, and settles back down when it lands.
 */

import {
  AmbientLight,
  BoxGeometry,
  DirectionalLight,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  SphereGeometry,
  Vector3,
} from "@random-mesh/rmsl/scene";
import {
  heightAt,
  nearestDryPoint,
  type BakedCourse,
  type BakedLevel,
} from "@ar-golf/course";
import {
  BALL_RADIUS,
  GolfRound,
  SwingPlayback,
  simulateShot,
  type ClubId,
  type ClubId as Club,
  type RecordedSwing,
  type ShotOutcome,
  type Vec3,
} from "@ar-golf/engine";
import type { PoseLandmark } from "@ar-golf/vision";
import { createViewport, type Viewport } from "../render/viewport";
import { CameraRig } from "./camera";
import { Golfer } from "./avatar";
import { createCourseView, type CourseView } from "./course-view";
import { alignReplayProgress } from "./rig/swing-motion";
import { createInput } from "./input";
import { showToast, updateHud } from "../ui/state";

type Mode = "aim" | "swing" | "flight" | "settle" | "holeOver" | "finished";

interface ActivePlayback {
  readonly playback: SwingPlayback;
  readonly startedAt: number;
  fired: boolean;
}

interface ActiveFlight {
  readonly outcome: ShotOutcome;
  readonly startedAt: number;
  readonly shotOrigin: Vec3;
  previous: Vec3;
  index: number;
}

const PLAYERS = [
  { id: "p1", name: "Player 1", colour: "#7dd3fc" },
  { id: "p2", name: "Player 2", colour: "#fbbf24" },
];

const clamp = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, value));

export class GolfWorld {
  private readonly viewport: Viewport;
  private readonly course: BakedCourse;
  private readonly courseView: CourseView;
  private readonly cameraRig: CameraRig;
  private readonly golfer: Golfer;
  private readonly ball: Mesh;
  private readonly aimLine: Mesh;
  private readonly round: GolfRound;
  private readonly deleteInput: () => void;
  private readonly wind: Vec3;
  private readonly windLabel: string;

  private mode: Mode = "aim";
  private club: ClubId = "driver";
  private aim = 0;
  /** The handedness of the last recorded swing, which sets the ball's side. */
  private lastDirection: -1 | 1 = 1;
  private clock = 0;
  private lastFrame = 0;
  private lastHud = 0;
  private frames = 0;
  private fpsClock = 0;
  private fps = 0;
  private playback: ActivePlayback | undefined;
  private flight: ActiveFlight | undefined;
  private livePose: readonly PoseLandmark[] | undefined;
  private settleAt = 0;
  private settleAction: "advance" | "nextHole" = "advance";
  private lastCarry = 0;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, level: BakedLevel) {
    this.course = level.course;
    this.viewport = createViewport(canvas);
    this.viewport.setBackground(0xa9cbe0);

    const scene = this.viewport.scene;
    const sun = new DirectionalLight(0xfff1d0, 1.35);
    sun.position.set(90, 150, 70);
    scene.add(sun);
    scene.add(new AmbientLight(0xbdd7e6, 0.85));

    this.courseView = createCourseView(scene, level);
    this.cameraRig = new CameraRig(this.viewport.camera, this.course);

    const holes = this.course.holes.map((hole) => ({
      number: hole.number,
      par: hole.par,
      tee: {
        x: hole.tee.x,
        y: heightAt(this.course, hole.tee.x, hole.tee.z) + BALL_RADIUS,
        z: hole.tee.z,
      },
      pin: {
        x: hole.pin.x,
        y: heightAt(this.course, hole.pin.x, hole.pin.z) + BALL_RADIUS,
        z: hole.pin.z,
      },
    }));
    this.round = new GolfRound(PLAYERS, holes);

    const firstHole = this.round.hole;
    // Wind is generated in m/s, then stored as an acceleration (m/s²) so the
    // physics stays SI. The HUD multiplies by 3.6 for a km/h readout.
    const windMps = 1.5 + Math.abs(Math.sin(firstHole.number * 2.3)) * 3.6;
    const leftToRight = Math.sin(firstHole.number * 1.7) >= 0;
    this.wind = { x: (leftToRight ? 1 : -1) * windMps * 0.22, y: 0, z: 0 };
    this.windLabel = `${Math.round(windMps * 3.6)} km/h ${
      leftToRight ? "L → R" : "R → L"
    }`;

    const ballGeometry = new SphereGeometry(BALL_RADIUS, 16, 12);
    this.ball = new Mesh(
      ballGeometry,
      new MeshLambertMaterial({ color: 0xffffff, emissive: 0x202020 }),
    );
    scene.add(this.ball);

    const aimGeometry = new BoxGeometry(0.07, 0.02, 10);
    this.aimLine = new Mesh(
      aimGeometry,
      new MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.5,
      }),
    );
    scene.add(this.aimLine);

    this.golfer = new Golfer(this.round.currentPlayer.colour);
    scene.add(this.golfer.root);

    this.deleteInput = createInput(canvas, {
      onOrbit: (dx, dy) => this.cameraRig.orbit(dx, dy),
      onZoom: (delta) => this.cameraRig.setZoom(delta),
      onAim: (direction) => this.nudgeAim(direction),
      onSwing: () => {
        // The HUD's auto-demo path owns the synthetic swing; Space is handled
        // by the app, which knows whether the pose tracker is live.
        window.dispatchEvent(new CustomEvent("fairway:autoswing"));
      },
      onClub: (club) => this.setClub(club),
    });

    this.viewport.renderer.setAnimationLoop((time) => this.frame(time));
    this.beginAim(0);
  }

  get canSwing(): boolean {
    return this.mode === "aim" && this.round.phase === "aim";
  }

  /**
   * Supplies the latest webcam pose. The avatar follows it while addressing the
   * ball; a recorded swing takes over the rig during the slow-motion replay.
   */
  setPlayerPose(landmarks: readonly PoseLandmark[] | undefined): void {
    this.livePose =
      landmarks !== undefined && landmarks.length >= 33 ? landmarks : undefined;
  }

  setClub(club: ClubId): void {
    if (this.mode !== "aim") return;
    this.club = club;
    const scorecard = this.round.snapshot();
    updateHud({
      clubId: club,
      clubName: clubName(club),
      scorecard,
    });
  }

  nudgeAim(direction: number): void {
    if (this.mode !== "aim") return;
    this.aim = clamp(this.aim + (direction * (1.5 * Math.PI)) / 180, -1.2, 1.2);
    this.updateAimLine();
    updateHud({ aimDegrees: Math.round((this.aim * 180) / Math.PI) });
  }

  /** Starts a recorded swing. Returns false when the ball is not addressable. */
  playSwing(recorded: RecordedSwing): boolean {
    if (!this.canSwing) return false;
    this.mode = "swing";
    this.lastDirection = recorded.direction;
    const ball = this.round.balls[this.round.active]!;
    this.golfer.place(ball, this.aim, this.lastDirection);
    this.playback = {
      playback: new SwingPlayback(recorded, 2400),
      startedAt: this.clock,
      fired: false,
    };
    this.aimLine.visible = false;
    updateHud({
      swingPhase: "playback",
      backswing: recorded.backswing,
      power: recorded.power,
      curveLabel: curveName(recorded.curve),
    });
    return true;
  }

  private frame(timeMs: number): void {
    if (this.disposed) return;
    const time = timeMs / 1000;
    const dt =
      this.lastFrame === 0 ? 1 / 60 : Math.min(0.05, time - this.lastFrame);
    this.lastFrame = time;
    this.clock = time;

    this.updatePlayback(time);
    this.updateFlight(time);

    if (this.mode === "aim") {
      const ball = this.round.balls[this.round.active]!;
      this.cameraRig.address(ball, this.aim);
      this.golfer.idle(time, dt, this.livePose);
      this.updateAimLine();
    } else if (this.mode === "swing") {
      const ball = this.round.balls[this.round.active]!;
      this.cameraRig.address(ball, this.aim);
    } else if (
      (this.mode === "settle" || this.mode === "holeOver") &&
      time >= this.settleAt
    ) {
      this.runSettle(time);
    }

    this.cameraRig.update(dt);
    this.courseView.update(time);
    this.courseView.updateLod(this.viewport.camera.position);

    this.frames += 1;
    if (time - this.fpsClock >= 0.5) {
      this.fps = Math.round(this.frames / (time - this.fpsClock));
      this.frames = 0;
      this.fpsClock = time;
    }

    if (time - this.lastHud >= 0.1) {
      this.lastHud = time;
      updateHud({
        fps: this.fps,
        swingPhase: this.playback === undefined ? "ready" : "playback",
      });
    }

    this.viewport.renderer.render(this.viewport.scene, this.viewport.camera);
  }

  private updatePlayback(time: number): void {
    const active = this.playback;
    if (active === undefined) return;
    const frame = active.playback.sampleAt((time - active.startedAt) * 1000);
    const impactShare = active.playback.impactMs / active.playback.durationMs;
    this.golfer.setSwing(
      alignReplayProgress(frame.progress, impactShare),
      active.playback.recorded.direction,
    );

    if (!active.fired && frame.impact) {
      active.fired = true;
      this.launchShot(active.playback.recorded, time);
    }
    if (frame.done) {
      this.playback = undefined;
      if (this.mode === "swing") this.mode = "aim";
      this.golfer.clearSwing();
    }
  }

  private launchShot(recorded: RecordedSwing, time: number): void {
    const ball = this.round.balls[this.round.active]!;
    const outcome = simulateShot(this.course, ball, {
      club: this.club,
      power: recorded.power,
      aim: this.aim,
      curve: recorded.curve,
      wind: this.wind,
    });

    this.round.beginShot();
    this.mode = "flight";
    this.flight = {
      outcome,
      startedAt: time,
      previous: ball,
      shotOrigin: ball,
      index: 0,
    };
    this.lastCarry = Math.round(outcome.carry);
    updateHud({
      ballSpeed: Math.round(outcome.launchSpeed * 3.6),
      curveLabel: curveName(recorded.curve),
      carry: this.lastCarry,
      lastCarry: this.lastCarry,
      power: recorded.power,
      backswing: recorded.backswing,
    });
  }

  private updateFlight(time: number): void {
    const active = this.flight;
    if (active === undefined) return;

    const elapsed = time - active.startedAt;
    const trace = active.outcome.trace;
    while (
      active.index + 1 < trace.length &&
      trace[active.index + 1]!.t <= elapsed
    ) {
      active.index += 1;
    }
    const point = trace[active.index]!;
    const previous = active.previous;
    this.ball.position.set(point.x, point.y, point.z);
    this.cameraRig.follow(point, previous);
    active.previous = { x: point.x, y: point.y, z: point.z };

    const last = trace[trace.length - 1]!;
    if (elapsed >= last.t) {
      this.finishFlight(active, time);
    }
  }

  private finishFlight(active: ActiveFlight, time: number): void {
    this.flight = undefined;
    const outcome = active.outcome;
    const terminal = outcome.events.find((event) => event.kind !== "rest");

    if (terminal?.kind === "water") {
      this.round.addPenalty(1);
      const drop = nearestDryPoint(
        this.course,
        terminal.position.x,
        terminal.position.z,
      );
      this.round.placeBall({
        x: drop.x,
        y: drop.y + BALL_RADIUS,
        z: drop.z,
      });
      showToast(
        "Water hazard — one-stroke penalty. Dropped on the rim.",
        "warn",
      );
    } else if (terminal?.kind === "ob") {
      this.round.addPenalty(1);
      this.round.placeBall(active.shotOrigin);
      showToast("Out of bounds — one-stroke penalty. Replay the shot.", "warn");
    } else if (terminal?.kind === "holed") {
      this.round.holeOut();
      showToast("Hole out!", "good");
    } else {
      this.round.placeBall(outcome.final);
      showToast(`${Math.round(outcome.total)} m.`, "info");
    }

    if (
      this.round.shouldPickUp &&
      !this.round.scores[this.round.active]!.holed
    ) {
      this.round.pickUp();
      showToast("Maximum strokes — picked up.", "warn");
    }

    this.ball.position.set(
      this.round.balls[this.round.active]!.x,
      this.round.balls[this.round.active]!.y,
      this.round.balls[this.round.active]!.z,
    );
    this.mode = "settle";
    this.settleAction = "advance";
    this.settleAt = time + 0.85;
    updateHud({
      carry: Math.round(outcome.carry),
      lastCarry: this.lastCarry,
    });
    this.publishRound();
  }

  private runSettle(time: number): void {
    if (this.settleAction === "nextHole") {
      this.round.nextHole();
      this.beginAim(time);
      return;
    }

    const result = this.round.advance();
    if (result === "continue") {
      this.beginAim(time);
      showToast(`${this.round.currentPlayer.name} is away.`, "info");
      return;
    }

    if (result === "holeOver") {
      this.mode = "holeOver";
      this.settleAction = "nextHole";
      this.settleAt = time + 2.4;
      this.publishRound();
      showToast(
        `Hole ${this.round.hole.number} complete — ${this.round.currentPlayer.name} leads the turn.`,
        "good",
      );
      return;
    }

    this.mode = "finished";
    this.publishRound();
    updateHud({ final: true });
    showToast("Round complete. Check the scorecard.", "good");
  }

  private beginAim(time: number): void {
    this.mode = "aim";
    this.flight = undefined;
    this.playback = undefined;
    this.aimLine.visible = true;

    const ball = this.round.balls[this.round.active]!;
    const pin = this.round.hole.pin;
    this.aim = Math.atan2(pin.x - ball.x, -(pin.z - ball.z));
    this.ball.position.set(ball.x, ball.y, ball.z);
    this.golfer.setColour(this.round.currentPlayer.colour);
    this.golfer.place(ball, this.aim, this.lastDirection);
    this.golfer.clearSwing();
    this.cameraRig.address(ball, this.aim);
    this.updateAimLine();
    this.publishRound();
    this.lastFrame = time;
  }

  private updateAimLine(): void {
    const ball = this.round.balls[this.round.active]!;
    const forwardX = Math.sin(this.aim);
    const forwardZ = -Math.cos(this.aim);
    this.aimLine.position.set(
      ball.x + forwardX * 5.2,
      ball.y + 0.06,
      ball.z + forwardZ * 5.2,
    );
    this.aimLine.rotation.y = -this.aim;
  }

  private publishRound(): void {
    const snapshot = this.round.snapshot();
    const score = snapshot.current[this.round.active];
    updateHud({
      holeNumber: this.round.hole.number,
      holeCount: this.round.holes.length,
      par: this.round.hole.par,
      playerName: this.round.currentPlayer.name,
      playerColour: this.round.currentPlayer.colour,
      strokes: score === undefined ? 0 : score.strokes + score.penalties,
      maxStrokes: this.round.maxStrokes,
      scorecard: snapshot,
      clubId: this.club,
      clubName: clubName(this.club),
      windLabel: this.windLabel,
      aimDegrees: Math.round((this.aim * 180) / Math.PI),
      final: this.mode === "finished",
    });
  }

  dispose(): void {
    this.disposed = true;
    this.deleteInput();
    this.viewport.renderer.setAnimationLoop(null);
    this.golfer.dispose();
    this.courseView.dispose();
    this.viewport.dispose();
  }
}

const clubName = (club: Club): string =>
  ({
    driver: "Driver",
    iron7: "7 Iron",
    wedge: "Wedge",
    putter: "Putter",
  })[club];

const curveName = (curve: number): string => {
  if (Math.abs(curve) < 0.06) return "Straight";
  return curve < 0
    ? `Draw ${Math.round(Math.abs(curve) * 100)}%`
    : `Fade ${Math.round(curve * 100)}%`;
};

export const createWorld = (
  canvas: HTMLCanvasElement,
  level: BakedLevel,
): GolfWorld => new GolfWorld(canvas, level);
