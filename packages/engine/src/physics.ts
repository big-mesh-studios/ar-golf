/**
 * Metre-scale ball flight, bounce and roll.
 *
 * All distances are metres, velocities are metres per second, and accelerations
 * are metres per second squared. The HUD converts fast values to km/h for
 * display; the simulation itself never leaves SI.
 *
 * The course is the authority on the ground: every step samples the baked
 * height field, so a ball that looks like it is on a slope really is. Shots are
 * simulated ahead of time into a 60 Hz trace. The renderer plays that trace
 * back, which keeps the camera chase smooth, makes the result deterministic,
 * and means a slow-motion swing and a fast ball flight cannot disagree about
 * where the ball went.
 */

import {
  Surface,
  heightAt,
  inBounds,
  normalAt,
  pondAt,
  surfaceAt,
  type BakedCourse,
  type SurfaceId,
} from "@ar-golf/course";
import { clubById } from "./clubs";
import { clamp, lerp, smoothstep } from "./math";
import {
  distance2D,
  type BallState,
  type ShotEvent,
  type ShotOutcome,
  type ShotRequest,
  type TracePoint,
  type Vec3,
} from "./types";

export const GRAVITY = 9.81;
export const BALL_RADIUS = 0.146;
export const CUP_RADIUS = 0.66;
export const MAX_FLIGHT_SECONDS = 26;

const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;

const add = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.x + b.x,
  y: a.y + b.y,
  z: a.z + b.z,
});

const scale = (a: Vec3, s: number): Vec3 => ({
  x: a.x * s,
  y: a.y * s,
  z: a.z * s,
});

/** How quickly a rolling ball loses speed on each surface. */
const ROLL_DAMPING: Record<SurfaceId, number> = {
  [Surface.Rough]: 2.8,
  [Surface.Fairway]: 1.6,
  [Surface.Green]: 1.2,
  [Surface.Tee]: 1.3,
  [Surface.Sand]: 5.5,
  [Surface.Water]: 9,
};

/** Aim direction: 0 is −z, positive turns toward +x. */
export const aimDirection = (aim: number): Vec3 => ({
  x: Math.sin(aim),
  y: 0,
  z: -Math.cos(aim),
});

/** Builds a resting ball at a point on the ground. */
export const restingBall = (
  course: BakedCourse,
  x: number,
  z: number,
): BallState => ({
  position: {
    x,
    y: heightAt(course, x, z) + BALL_RADIUS,
    z,
  },
  velocity: { x: 0, y: 0, z: 0 },
  sideSpin: 0,
  resting: true,
  inAir: false,
  surface: surfaceAt(course, x, z),
});

/** The launch velocity for a shot. Exposed so the HUD can show the numbers. */
export const launchVelocity = (
  shot: ShotRequest,
): {
  readonly velocity: Vec3;
  readonly sideSpin: number;
  readonly speed: number;
} => {
  const club = clubById(shot.club);
  const power = clamp(shot.power, 0.15, 1);
  const loft = (club.loftDegrees * Math.PI) / 180;
  const curve = clamp(shot.curve, -1, 1);
  const yaw = shot.aim + (curve * 11 * Math.PI) / 180;
  const speed = club.launchSpeed * (0.2 + 0.8 * power);
  const horizontal = Math.cos(loft) * speed;
  const vertical = Math.sin(loft) * speed;

  return {
    velocity: {
      x: Math.sin(yaw) * horizontal,
      y: vertical,
      z: -Math.cos(yaw) * horizontal,
    },
    sideSpin: curve * 6.86 * club.spinFactor * power,
    speed,
  };
};

interface StepResult {
  readonly event?: ShotEvent;
}

/**
 * Advances one fixed physics step. Mutates `ball` and returns a terminal event
 * when the ball found water, left the course, or found the cup.
 */
export const stepBall = (
  course: BakedCourse,
  ball: BallState,
  dt: number,
  wind: Vec3 = { x: 0, y: 0, z: 0 },
  now = 0,
): StepResult => {
  if (ball.resting) return {};

  if (ball.inAir) {
    const speed = Math.hypot(ball.velocity.x, ball.velocity.y, ball.velocity.z);
    const drag = 0.0042 * speed;
    ball.velocity = {
      x:
        ball.velocity.x +
        (-drag * ball.velocity.x + ball.sideSpin * 0.9 + wind.x) * dt,
      y: ball.velocity.y + (-drag * ball.velocity.y - GRAVITY) * dt,
      z: ball.velocity.z + (-drag * ball.velocity.z + wind.z) * dt,
    };
    ball.position = add(ball.position, scale(ball.velocity, dt));
  } else {
    // Rolling: slope pulls the ball downhill, turf friction slows it.
    const normal = normalAt(course, ball.position.x, ball.position.z);
    const surface = surfaceAt(course, ball.position.x, ball.position.z);
    // Greens are mown smooth but still grab a rolling ball; keep slope gentle.
    const slopeFactor = surface === Surface.Green ? 0.28 : 0.55;
    const slope = GRAVITY * slopeFactor;
    ball.velocity = {
      x: ball.velocity.x - normal.x * slope * dt,
      y: 0,
      z: ball.velocity.z - normal.z * slope * dt,
    };
    const damp = Math.exp(-ROLL_DAMPING[surface] * dt);
    ball.velocity = scale(ball.velocity, damp);
    // Extra grass drag when the ball is crawling near the hole.
    if (surface === Surface.Green) {
      const speed = Math.hypot(ball.velocity.x, ball.velocity.z);
      if (speed < 0.9) {
        const settle = Math.exp(-1.4 * dt);
        ball.velocity = scale(ball.velocity, settle);
      }
    }
    ball.position = add(ball.position, scale(ball.velocity, dt));
    ball.position = {
      ...ball.position,
      y: heightAt(course, ball.position.x, ball.position.z) + BALL_RADIUS,
    };
    ball.surface = surface;
  }

  // The pond wins before the ground does: a ball at the water line is wet.
  const pond = pondAt(course, ball.position.x, ball.position.z);
  if (
    pond !== undefined &&
    ball.position.y - BALL_RADIUS <= pond.waterY + 0.1 &&
    ball.velocity.y <= 0
  ) {
    ball.position = {
      x: ball.position.x,
      y: pond.waterY,
      z: ball.position.z,
    };
    ball.velocity = { x: 0, y: 0, z: 0 };
    ball.resting = true;
    ball.inAir = false;
    ball.surface = Surface.Water;
    return { event: { kind: "water", position: ball.position, at: now } };
  }

  if (!inBounds(course, ball.position.x, ball.position.z)) {
    ball.velocity = { x: 0, y: 0, z: 0 };
    ball.resting = true;
    ball.inAir = false;
    return { event: { kind: "ob", position: ball.position, at: now } };
  }

  const ground = heightAt(course, ball.position.x, ball.position.z);
  const contact = ground + BALL_RADIUS;

  if (ball.position.y <= contact) {
    ball.position = { ...ball.position, y: contact };

    if (ball.inAir) {
      const normal = normalAt(course, ball.position.x, ball.position.z);
      const into = dot(ball.velocity, normal);
      if (into < 0) {
        // Reflect off the slope, then lose energy to the turf.
        const bounce = 1.32;
        ball.velocity = add(ball.velocity, scale(normal, -bounce * into));
      }
      ball.velocity = {
        x: ball.velocity.x * 0.72,
        y: ball.velocity.y * 0.44,
        z: ball.velocity.z * 0.72,
      };
      ball.sideSpin *= 0.35;

      const downward = Math.abs(ball.velocity.y);
      if (downward < 1.0 || normal.y > 0.985) {
        ball.inAir = false;
        ball.velocity = { ...ball.velocity, y: 0 };
      }
    } else {
      ball.surface = surfaceAt(course, ball.position.x, ball.position.z);
    }
  }

  // A thin trunk in the rough is enough to stop a ball. Only the air phase can
  // strike it; a rolling ball is assumed to pass beneath the canopy.
  if (ball.inAir) {
    for (const tree of course.trees) {
      const trunkRadius = 0.31 * tree.scale;
      const dx = ball.position.x - tree.x;
      const dz = ball.position.z - tree.z;
      const horizontal = Math.hypot(dx, dz);
      const trunkTop = tree.y + 3.84 * tree.scale;
      if (
        horizontal < trunkRadius + BALL_RADIUS &&
        ball.position.y > tree.y &&
        ball.position.y < trunkTop &&
        horizontal > 1e-4
      ) {
        const nx = dx / horizontal;
        const nz = dz / horizontal;
        const into = ball.velocity.x * nx + ball.velocity.z * nz;
        if (into < 0) {
          ball.velocity = {
            x: (ball.velocity.x - 1.35 * into * nx) * 0.38,
            y: Math.abs(ball.velocity.y) * 0.3 + 0.4,
            z: (ball.velocity.z - 1.35 * into * nz) * 0.38,
          };
          ball.position = {
            x: tree.x + nx * (trunkRadius + BALL_RADIUS + 0.02),
            y: ball.position.y,
            z: tree.z + nz * (trunkRadius + BALL_RADIUS + 0.02),
          };
        }
      }
    }
  }

  const speed = Math.hypot(ball.velocity.x, ball.velocity.z);
  const grounded = ball.position.y <= contact + 0.01;

  if (grounded) {
    // A slow ball within the cup drops.
    const pin = course.holes.find(
      (hole) =>
        distance2D(ball.position, { x: hole.pin.x, y: 0, z: hole.pin.z }) <
        CUP_RADIUS,
    );
    if (pin !== undefined && speed < 3.8) {
      ball.position = {
        x: pin.pin.x,
        y: heightAt(course, pin.pin.x, pin.pin.z) + BALL_RADIUS,
        z: pin.pin.z,
      };
      ball.velocity = { x: 0, y: 0, z: 0 };
      ball.resting = true;
      ball.inAir = false;
      ball.surface = Surface.Green;
      return { event: { kind: "holed", position: ball.position, at: now } };
    }

    if (!ball.inAir && speed < 0.38) {
      ball.velocity = { x: 0, y: 0, z: 0 };
      ball.resting = true;
    }
  }

  return {};
};

/**
 * Simulates a shot to rest and returns a 60 Hz trace plus the events that the
 * rules care about. The trace is what the renderer plays, so the camera can
 * chase the ball instead of guessing where it is going.
 */
export const simulateShot = (
  course: BakedCourse,
  origin: Vec3,
  shot: ShotRequest,
): ShotOutcome => {
  const { velocity, speed, sideSpin } = launchVelocity(shot);
  const ball: BallState = {
    position: {
      x: origin.x,
      y: Math.max(origin.y, heightAt(course, origin.x, origin.z) + BALL_RADIUS),
      z: origin.z,
    },
    velocity,
    sideSpin,
    resting: false,
    inAir: clubById(shot.club).loftDegrees > 1,
    surface: surfaceAt(course, origin.x, origin.z),
  };

  const trace: TracePoint[] = [
    { t: 0, x: ball.position.x, y: ball.position.y, z: ball.position.z },
  ];
  const events: ShotEvent[] = [];
  const wind = shot.wind ?? { x: 0, y: 0, z: 0 };
  const h = 1 / 120;
  const sampleEvery = 1 / 60;
  let now = 0;
  let recordAt = sampleEvery;
  let apex = ball.position.y;
  let carry = 0;
  let touchedGround = false;
  let lastInside = ball.position;

  while (now < MAX_FLIGHT_SECONDS) {
    now += h;
    const step = stepBall(course, ball, h, wind, now);

    if (inBounds(course, ball.position.x, ball.position.z)) {
      lastInside = ball.position;
    }

    apex = Math.max(apex, ball.position.y);
    if (
      !touchedGround &&
      ball.position.y <=
        heightAt(course, ball.position.x, ball.position.z) + BALL_RADIUS + 0.05
    ) {
      touchedGround = true;
      carry = distance2D(ball.position, { x: origin.x, y: 0, z: origin.z });
    }

    if (now >= recordAt || step.event !== undefined) {
      trace.push({
        t: now,
        x: ball.position.x,
        y: ball.position.y,
        z: ball.position.z,
      });
      recordAt += sampleEvery;
    }

    if (step.event !== undefined) {
      events.push(step.event);
      break;
    }

    if (ball.resting) {
      const rest = {
        kind: "rest" as const,
        position: ball.position,
        at: now,
      };
      events.push(rest);
      break;
    }
  }

  const final = ball.position;
  const terminal =
    events.find((event) => event.kind !== "rest") ?? events[events.length - 1];
  const finalPoint = terminal?.kind === "ob" ? lastInside : final;

  if (trace[trace.length - 1]!.t < now) {
    trace.push({ t: now, x: final.x, y: final.y, z: final.z });
  }

  return {
    trace,
    events,
    launch: origin,
    final: finalPoint,
    launchSpeed: speed,
    apex: apex - origin.y,
    carry,
    total: distance2D(finalPoint, { x: origin.x, y: 0, z: origin.z }),
    duration: now,
    surface: ball.surface,
  };
};

/** An eased 0…1 for the swing arc; kept here so the avatar and HUD agree. */
export const swingEase = (t: number): number => {
  const x = clamp(t, 0, 1);
  return smoothstep(0, 1, x) * 0.85 + x * 0.15;
};
