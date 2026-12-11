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
  Group,
  Mesh,
  MeshBasicMaterial,
  NearestFilter,
  SphereGeometry,
  Texture,
  Vector3,
} from "@random-mesh/rmsl/scene";
import { createGolfBallTexture } from "./ball-texture";
import { applyEquirectangularUv } from "./ball-uv";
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
  distance2D,
  launchVelocity,
  simulateShot,
  wrapAngle,
  type ClubId,
  type ClubId as Club,
  type HoleSummary,
  type RecordedSwing,
  type ShotEvent,
  type ShotOutcome,
  type ShotRequest,
  type Vec3,
} from "@ar-golf/engine";
import type { PoseLandmark } from "@ar-golf/vision";
import { createViewport, type Viewport } from "../render/viewport";
import {
  createResolutionController,
  type ResolutionController,
} from "../render/resolution-controller";
import { CameraRig } from "./camera";
import { Golfer } from "./avatar";
import { createCourseView, type CourseView } from "./course-view";
import { DestinationMarker } from "./destination-marker";
import { fallbackBuggyModel, loadBuggyModel } from "./kart-model";
import { GolfPhysics, type BuggyInput, type BuggyPose } from "./physics-world";
import { alignReplayProgress } from "./rig/swing-motion";
import { createInput, type DriveControl } from "./input";
import { GameAudio } from "./audio";
import { showToast, updateHud } from "../ui/state";

type Mode =
  "aim" | "drive" | "swing" | "flight" | "settle" | "holeOver" | "finished";

interface ActivePlayback {
  readonly playback: SwingPlayback;
  readonly startedAt: number;
  fired: boolean;
  whooshed: boolean;
}

interface ActiveFlight {
  readonly outcome: ShotOutcome;
  readonly startedAt: number;
  readonly shotOrigin: Vec3;
  previous: Vec3;
  index: number;
}

interface LiveFlight {
  readonly shotOrigin: Vec3;
  previous: Vec3;
  readonly startedAt: number;
}

interface FlightSummary {
  readonly final: Vec3;
  readonly events: readonly ShotEvent[];
  readonly carry: number;
  readonly total: number;
}

const PLAYERS = [
  { id: "p1", name: "Player 1", colour: "#7dd3fc" },
  { id: "p2", name: "Player 2", colour: "#fbbf24" },
];

export class GolfWorld {
  private readonly viewport: Viewport;
  private readonly resolution: ResolutionController;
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
  private readonly physics: GolfPhysics | undefined;
  private readonly buggyRoot: Group;
  private readonly marker: DestinationMarker;
  private readonly audio: GameAudio;

  private mode: Mode = "aim";
  private club: ClubId = "driver";
  private aim = 0;
  /** Overcharge error applied to the next launched shot, in radians. */
  private aimError = 0;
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
  private liveFlight: LiveFlight | undefined;
  private livePose: readonly PoseLandmark[] | undefined;
  private settleAt = 0;
  private settleAction: "advance" | "nextHole" = "advance";
  private lastCarry = 0;
  private lastHoleNumber = 0;
  private announcedHole = 0;
  private disposed = false;
  private readonly driveHeld: Record<DriveControl, boolean> = {
    forward: false,
    back: false,
    left: false,
    right: false,
    brake: false,
  };

  constructor(canvas: HTMLCanvasElement, level: BakedLevel) {
    this.course = level.course;
    this.viewport = createViewport(canvas);
    this.viewport.setBackground(0xa9cbe0);
    this.resolution = createResolutionController(this.viewport);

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

    const ballGeometry = new SphereGeometry(BALL_RADIUS, 64, 32);
    applyEquirectangularUv(ballGeometry);
    const ballTexture = new Texture(createGolfBallTexture());
    ballTexture.magFilter = NearestFilter;
    ballTexture.minFilter = NearestFilter;
    this.ball = new Mesh(
      ballGeometry,
      new MeshBasicMaterial({ color: 0xffffff, map: ballTexture }),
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

    const buggySpawn = this.buggySpawnFor(firstHole);
    const buggyHeading = Math.atan2(
      firstHole.pin.x - buggySpawn.x,
      firstHole.pin.z - buggySpawn.z,
    );
    let physics: GolfPhysics | undefined;
    try {
      physics = new GolfPhysics(level, buggySpawn, buggyHeading);
    } catch (error) {
      console.warn(
        "Physics unavailable; falling back to the trace shot simulation.",
        error,
      );
    }
    this.physics = physics;
    this.lastHoleNumber = firstHole.number;
    this.physics?.placeBall(this.round.balls[this.round.active]!);
    this.audio = new GameAudio();
    updateHud({ audioMuted: this.audio.isMuted });

    this.buggyRoot = new Group();
    this.buggyRoot.name = "buggy";
    const placeholder = fallbackBuggyModel();
    this.buggyRoot.add(placeholder);
    scene.add(this.buggyRoot);
    void loadBuggyModel().then((model) => {
      if (this.disposed) return;
      this.buggyRoot.remove(placeholder);
      this.buggyRoot.add(model);
    });
    const pose = this.physics?.buggyPose();
    if (pose !== undefined) this.placeBuggyModel(pose);

    this.marker = new DestinationMarker(scene);

    this.deleteInput = createInput(canvas, {
      onOrbit: (dx, dy) => this.cameraRig.orbit(dx, dy),
      onZoom: (delta) => this.cameraRig.setZoom(delta),
      onAim: (direction) => this.nudgeAim(direction),
      onSwingStart: () => {
        // The app owns the synthetic swing and its power charge, because only it
        // knows whether the pose tracker is live.
        window.dispatchEvent(new CustomEvent("fairway:swingstart"));
      },
      onSwingRelease: () => {
        window.dispatchEvent(new CustomEvent("fairway:swingrelease"));
      },
      onSwingCancel: () => {
        window.dispatchEvent(new CustomEvent("fairway:swingcancel"));
      },
      onClub: (club) => this.setClub(club),
      onToggleBuggy: () => this.toggleBuggy(),
      isDriving: () => this.mode === "drive",
      onDrive: (control, pressed) => this.setDriveButton(control, pressed),
    });

    this.viewport.renderer.setAnimationLoop((time) => this.frame(time));
    this.beginAim(0);
  }

  get canSwing(): boolean {
    return this.mode === "aim" && this.round.phase === "aim";
  }

  /** The render-resolution setting, for the debug console. */
  get resolutionControl(): ResolutionController {
    return this.resolution;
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
    this.aim = wrapAngle(this.aim + (direction * (1.5 * Math.PI)) / 180);
    this.updateAimLine();
    updateHud({ aimDegrees: Math.round((this.aim * 180) / Math.PI) });
  }

  /** Hops into or out of the buggy. Driving is only allowed while aiming. */
  toggleBuggy(): void {
    if (this.physics === undefined) {
      showToast("Physics is unavailable on this device.", "warn");
      return;
    }
    if (this.mode === "aim") {
      this.mode = "drive";
      this.aimLine.visible = false;
      this.marker.setVisible(true);
      updateHud({ driving: true });
      this.audio.commentary("buggy");
      showToast(
        "Drive to the ball: WASD / arrows, or the touch pad. B to hop out.",
        "info",
      );
      return;
    }
    if (this.mode === "drive") {
      this.mode = "aim";
      this.clearDrive();
      this.marker.setVisible(false);
      this.aimLine.visible = true;
      const ball = this.round.balls[this.round.active]!;
      this.cameraRig.address(ball, this.aim);
      this.golfer.place(ball, this.aim, this.lastDirection);
      updateHud({ driving: false });
    }
  }

  setDriveButton(control: DriveControl, pressed: boolean): void {
    if (this.mode !== "drive" && pressed) return;
    this.driveHeld[control] = pressed;
  }

  /** Called from the Start button so audio can resume inside a real gesture. */
  startAudio(): void {
    this.audio.unlock();
  }

  /** Toggles every game sound, including commentary. */
  toggleAudio(): boolean {
    const muted = this.audio.toggleMuted();
    updateHud({ audioMuted: muted });
    showToast(muted ? "Sound off." : "Sound on.", "info");
    return muted;
  }

  /** Starts a recorded swing. Returns false when the ball is not addressable. */
  playSwing(recorded: RecordedSwing, aimError = 0): boolean {
    if (!this.canSwing) return false;
    this.mode = "swing";
    this.lastDirection = recorded.direction;
    this.aimError = aimError;
    const ball = this.round.balls[this.round.active]!;
    this.golfer.place(ball, this.aim, this.lastDirection);
    this.playback = {
      playback: new SwingPlayback(recorded, 2400),
      startedAt: this.clock,
      fired: false,
      whooshed: false,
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
    const gapMs = this.lastFrame === 0 ? 0 : (time - this.lastFrame) * 1000;
    const dt =
      this.lastFrame === 0 ? 1 / 60 : Math.min(0.05, time - this.lastFrame);
    this.lastFrame = time;
    this.clock = time;

    // Fed the real gap between animation frames, not the clamped physics step:
    // the scaler judges whether the display deadline was met, which is exactly
    // what that gap measures.
    this.resolution.update(gapMs);

    // The world is static while aiming: terrain is fixed, the ball is parked
    // as a kinematic body, and the buggy only moves while driven. Stepping
    // Rapier at 300 Hz for all of that is wasted CPU, especially on low-end
    // machines, so only run it for the two modes that have moving bodies.
    if (this.mode === "drive" || this.mode === "flight") {
      this.physics?.update(dt, this.driveInput());
    }
    const pose = this.physics?.buggyPose();
    if (pose !== undefined) this.placeBuggyModel(pose);
    this.audio.updateBuggy(
      this.mode === "drive",
      this.physics?.buggySpeed() ?? 0,
    );

    this.updatePlayback(time);
    this.updateFlight(time);

    if (this.mode === "aim") {
      const ball = this.round.balls[this.round.active]!;
      this.cameraRig.address(ball, this.aim);
      this.golfer.idle(time, dt, this.livePose);
      this.updateAimLine();
    } else if (this.mode === "drive") {
      const ball = this.round.balls[this.round.active]!;
      const ground = heightAt(this.course, ball.x, ball.z);
      this.marker.update(ball.x, ground + 0.03, ball.z, time);
      this.cameraRig.drive(
        pose ?? ball,
        this.buggyHeading(pose),
        this.physics?.buggySpeed() ?? 0,
      );
      this.golfer.idle(time, dt, this.livePose);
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
    this.courseView.updateLod(this.viewport.camera);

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

    if (!active.whooshed && frame.progress >= Math.max(0, impactShare - 0.12)) {
      active.whooshed = true;
      this.audio.swing(active.playback.recorded.power);
    }
    if (!active.fired && frame.impact) {
      active.fired = true;
      this.audio.impact(this.club, active.playback.recorded.power);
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
    const shot: ShotRequest = {
      club: this.club,
      power: recorded.power,
      aim: wrapAngle(this.aim + this.aimError),
      curve: recorded.curve,
      wind: this.wind,
    };
    this.aimError = 0;

    this.round.beginShot();
    this.mode = "flight";

    if (this.physics !== undefined) {
      this.physics.launchBall(ball, shot, time);
      this.liveFlight = {
        shotOrigin: ball,
        previous: ball,
        startedAt: time,
      };
      const launch = launchVelocity(shot);
      this.lastCarry = 0;
      updateHud({
        ballSpeed: Math.round(launch.speed * 3.6),
        curveLabel: curveName(recorded.curve),
        carry: 0,
        lastCarry: 0,
        power: recorded.power,
        backswing: recorded.backswing,
      });
      return;
    }

    const outcome = simulateShot(this.course, ball, shot);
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
    if (this.physics !== undefined) {
      for (const impact of this.physics.takeBallImpacts()) {
        if (impact.kind === "ground") {
          this.audio.ground(impact.speed);
        } else {
          this.audio.tree(impact.speed);
        }
      }
    }

    const live = this.liveFlight;
    if (live !== undefined && this.physics !== undefined) {
      const point = this.physics.ballPosition();
      this.setBallTransform(point);
      this.cameraRig.follow(point, live.previous);
      live.previous = { x: point.x, y: point.y, z: point.z };
      if (this.physics.hasBallEvent()) {
        const event = this.physics.takeBallEvent();
        if (event !== undefined) {
          const total = distance2D(event.position, {
            x: live.shotOrigin.x,
            y: 0,
            z: live.shotOrigin.z,
          });
          this.liveFlight = undefined;
          this.finishFlight(
            {
              final: event.position,
              events: [event],
              carry: this.physics.ballCarry(),
              total,
            },
            live.shotOrigin,
            time,
          );
        }
      }
      return;
    }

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
    this.setBallTransform(point);
    this.cameraRig.follow(point, previous);
    active.previous = { x: point.x, y: point.y, z: point.z };

    const last = trace[trace.length - 1]!;
    if (elapsed >= last.t) {
      this.flight = undefined;
      this.finishFlight(
        {
          final: active.outcome.final,
          events: active.outcome.events,
          carry: active.outcome.carry,
          total: active.outcome.total,
        },
        active.shotOrigin,
        time,
      );
    }
  }

  private finishFlight(
    summary: FlightSummary,
    shotOrigin: Vec3,
    time: number,
  ): void {
    const terminal = summary.events.find((event) => event.kind !== "rest");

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
      this.audio.boo();
      this.audio.commentary("water");
      showToast(
        "Water hazard — one-stroke penalty. Dropped on the rim.",
        "warn",
      );
    } else if (terminal?.kind === "ob") {
      this.round.addPenalty(1);
      this.round.placeBall(shotOrigin);
      this.audio.boo();
      this.audio.commentary("ob");
      showToast("Out of bounds — one-stroke penalty. Replay the shot.", "warn");
    } else if (terminal?.kind === "holed") {
      this.round.holeOut();
      this.audio.applause();
      this.audio.commentary("holed");
      showToast("Hole out!", "good");
    } else {
      this.round.placeBall(summary.final);
      const distance = Math.round(summary.total);
      showToast(`${distance} m.`, "info");
      const pin = this.round.hole.pin;
      const fromPin = Math.round(
        distance2D(summary.final, { x: pin.x, y: pin.y, z: pin.z }),
      );
      const startDist = distance2D(shotOrigin, { x: pin.x, y: 0, z: pin.z });
      const endDist = distance2D(summary.final, { x: pin.x, y: 0, z: pin.z });
      const progress = startDist - endDist;
      const isPutt = this.club === "putter";

      let cue: "close" | "good" | "duff" | "bad" | "big" | "fairway" =
        "fairway";
      let cueDistance = distance;
      if (endDist <= 2.5) {
        cue = "close";
        cueDistance = Math.max(1, fromPin);
      } else if (isPutt) {
        if (endDist <= 10) {
          cue = "close";
          cueDistance = Math.max(1, fromPin);
        } else if (progress > 0) {
          cue = "good";
          cueDistance = fromPin;
        } else {
          cue = "bad";
          cueDistance = fromPin;
        }
      } else if (distance < 25 && startDist > 60) {
        cue = "duff";
        cueDistance = distance;
      } else if (
        progress < -15 ||
        (startDist > 40 && endDist > startDist + 10)
      ) {
        cue = "bad";
        cueDistance = distance;
      } else if (endDist <= 10) {
        cue = "close";
        cueDistance = Math.max(1, fromPin);
      } else if (distance >= 170 && progress > 0) {
        cue = "big";
        cueDistance = distance;
      } else if (progress > startDist * 0.35) {
        cue = "good";
        cueDistance = fromPin;
      } else if (progress > 0) {
        cue = "fairway";
        cueDistance = distance;
      } else {
        cue = "bad";
        cueDistance = distance;
      }

      if (cue === "bad" || cue === "duff") {
        this.audio.boo();
      } else if (cue === "big" || cue === "close" || cue === "good") {
        this.audio.applause();
      }
      this.audio.commentary(cue, { distance: cueDistance });
    }

    if (
      this.round.shouldPickUp &&
      !this.round.scores[this.round.active]!.holed
    ) {
      this.round.pickUp();
      this.audio.boo();
      this.audio.commentary("pickup");
      showToast("Maximum strokes — picked up.", "warn");
    }

    const placed = this.round.balls[this.round.active]!;
    this.setBallTransform(placed);
    this.physics?.placeBall(placed);
    this.mode = "settle";
    this.settleAction = "advance";
    this.settleAt = time + 0.85;
    updateHud({
      carry: Math.round(summary.carry),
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
      this.audio.commentary("holeOver", {
        hole: this.round.hole.number,
        player: this.round.currentPlayer.name,
      });
      showToast(
        `Hole ${this.round.hole.number} complete — ${this.round.currentPlayer.name} leads the turn.`,
        "good",
      );
      return;
    }

    this.mode = "finished";
    this.publishRound();
    updateHud({ final: true });
    this.audio.applause();
    this.audio.commentary("roundOver");
    showToast("Round complete. Check the scorecard.", "good");
  }

  private beginAim(time: number): void {
    this.mode = "aim";
    this.flight = undefined;
    this.liveFlight = undefined;
    this.playback = undefined;
    this.aimError = 0;
    this.aimLine.visible = true;
    this.marker.setVisible(false);
    this.clearDrive();
    updateHud({ driving: false, charging: false, power: 0, overcharge: 0 });

    const ball = this.round.balls[this.round.active]!;
    const pin = this.round.hole.pin;
    this.aim = wrapAngle(Math.atan2(pin.x - ball.x, -(pin.z - ball.z)));
    this.setBallTransform(ball);
    this.physics?.placeBall(ball);
    this.golfer.setColour(this.round.currentPlayer.colour);
    this.golfer.place(ball, this.aim, this.lastDirection);
    this.golfer.clearSwing();
    this.cameraRig.address(ball, this.aim);

    if (this.round.hole.number !== this.lastHoleNumber) {
      this.lastHoleNumber = this.round.hole.number;
      const spawn = this.buggySpawnFor(this.round.hole);
      const heading = Math.atan2(pin.x - spawn.x, pin.z - spawn.z);
      this.physics?.respawnBuggy(spawn, heading);
    }

    this.updateAimLine();
    this.publishRound();
    if (this.round.hole.number !== this.announcedHole) {
      this.announcedHole = this.round.hole.number;
      this.audio.commentary("holeStart", {
        hole: this.round.hole.number,
        par: this.round.hole.par,
        player: this.round.currentPlayer.name,
      });
    }
    this.lastFrame = time;
  }

  private buggySpawnFor(hole: HoleSummary): Vec3 {
    const x = hole.tee.x + 4;
    const z = hole.tee.z + 6;
    return { x, y: heightAt(this.course, x, z) + BALL_RADIUS, z };
  }

  private driveInput(): BuggyInput {
    const held = this.driveHeld;
    const throttle =
      held.forward && !held.back ? 1 : held.back && !held.forward ? -1 : 0;
    const steer = (held.left ? 1 : 0) - (held.right ? 1 : 0);
    return { throttle, steer, brake: held.brake };
  }

  private clearDrive(): void {
    this.driveHeld.forward = false;
    this.driveHeld.back = false;
    this.driveHeld.left = false;
    this.driveHeld.right = false;
    this.driveHeld.brake = false;
  }

  private buggyHeading(pose: BuggyPose | undefined): number {
    if (pose === undefined) return Math.PI;
    return Math.atan2(
      2 * (pose.qw * pose.qy + pose.qx * pose.qz),
      1 - 2 * (pose.qy * pose.qy + pose.qz * pose.qz),
    );
  }

  private placeBuggyModel(pose: BuggyPose): void {
    this.buggyRoot.position.set(pose.x, pose.y, pose.z);
    this.buggyRoot.quaternion.set(pose.qx, pose.qy, pose.qz, pose.qw);
  }

  /** Moves the ball mesh to a point and follows the physics rotation. */
  private setBallTransform(point: { x: number; y: number; z: number }): void {
    this.ball.position.set(point.x, point.y, point.z);
    if (this.physics !== undefined) {
      const rotation = this.physics.ballRotation();
      this.ball.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
    }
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
    this.physics?.dispose();
    this.marker.dispose();
    this.golfer.dispose();
    this.courseView.dispose();
    this.audio.dispose();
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
