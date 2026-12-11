/**
 * Rapier is the authority for the ball and the buggy.
 *
 * The old shot engine integrated a trace against the height field, which could
 * never make a ball lip out of a cup or drop into one. Here the greens are
 * real triangle meshes (the same CSG-cut LOD-0 chunks the renderer draws), the
 * cup liners are colliders too, and a ball is a CCD sphere. A shot is a real
 * launch velocity and everything after it is contact physics.
 *
 * One world holds both the ball and the buggy. There is no second simulation to
 * sync: the renderer reads rigid-body translations and rotations.
 */

import RAPIER from "@dimforge/rapier3d-deterministic/rapier.js";
import {
  heightAt,
  inBounds,
  pondAt,
  surfaceAt,
  type BakedCourse,
  type BakedLevel,
  type SurfaceId,
} from "@ar-golf/course";
import {
  BALL_RADIUS,
  distance2D,
  launchVelocity,
  type ShotEvent,
  type ShotRequest,
  type Vec3,
} from "@ar-golf/engine";
import { CUP_DEPTH, CUP_RADIUS, cupLiner } from "./cup";

const FIXED_DT = 1 / 300;
const MAX_SUBSTEPS = 18;
const MAX_FLIGHT_SECONDS = 26;

/** How quickly a rolling ball loses speed on each surface (engine values). */
const ROLL_DAMPING: Record<SurfaceId, number> = {
  0: 2.8, // rough
  1: 1.6, // fairway
  2: 1.2, // green
  3: 1.3, // tee
  4: 5.5, // sand
  5: 9, // water
};

const MEMBERSHIP = {
  terrain: 0x0001,
  ball: 0x0002,
  buggy: 0x0004,
} as const;

const groups = (membership: number, filter: number): number =>
  ((membership & 0xffff) << 16) | (filter & 0xffff);

const TERRAIN_GROUPS = groups(MEMBERSHIP.terrain, 0xffff);
const BALL_GROUPS = groups(MEMBERSHIP.ball, MEMBERSHIP.terrain);
const BUGGY_GROUPS = groups(
  MEMBERSHIP.buggy,
  MEMBERSHIP.terrain | MEMBERSHIP.buggy,
);

/**
 * Vehicle constants are copied from melty-karts' tuned kart, including the
 * 300 Hz vehicle update. At 60 Hz the same suspension is unstable and flips;
 * at 300 Hz it corners cleanly. Only the top speed is lower, because this is a
 * golf buggy rather than a racing kart.
 */
const KART_MAX_SPEED = 10;
const KART_STEER = (15 * Math.PI) / 180;
const KART_STEER_LERP = 8;
const KART_IMPULSE = 1;
const KART_REVERSE_IMPULSE = 0.42;
const KART_BRAKE = 3;
const WHEELS: ReadonlyArray<{ x: number; y: number; z: number }> = [
  { x: -0.4, y: 0.35, z: 0.4 },
  { x: 0.4, y: 0.35, z: 0.4 },
  { x: -0.4, y: 0.35, z: -0.4 },
  { x: 0.4, y: 0.35, z: -0.4 },
];
/** The chassis settles a little below its origin; lift the mesh to match. */
const BUGGY_VISUAL_LIFT = 0.11;

export interface BuggyInput {
  /** 1 forward, -1 reverse, 0 coast. */
  readonly throttle: number;
  /** -1 left, 1 right. */
  readonly steer: number;
  readonly brake: boolean;
}

export interface BuggyPose {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly qx: number;
  readonly qy: number;
  readonly qz: number;
  readonly qw: number;
}

/** A non-terminal ball contact, used for the one-shot impact sounds. */
export interface BallImpact {
  readonly kind: "ground" | "tree";
  readonly position: Vec3;
  /** Ball speed just before the contact step, in m/s. */
  readonly speed: number;
}

interface BallFlight {
  readonly origin: Vec3;
  readonly launchedAt: number;
  readonly sideSpin: number;
  readonly wind: Vec3;
  elapsed: number;
  carry: number;
  touched: boolean;
  still: number;
  leftGround: boolean;
  /** Height above the terrain at the previous physics step. */
  clearance: number;
  /** Ball speed sampled before the current physics step. */
  entrySpeed: number;
  /** Flight time of the last ground-impact sound, for debouncing bounces. */
  lastGroundSound: number;
}

const rotateForward = (q: {
  x: number;
  y: number;
  z: number;
  w: number;
}): { x: number; z: number } => {
  // Rotate (0, 0, 1) by the chassis quaternion; y is not needed for drive.
  return {
    x: 2 * (q.x * q.z + q.w * q.y),
    z: 1 - 2 * (q.x * q.x + q.y * q.y),
  };
};

const yawQuaternion = (yaw: number): RAPIER.Rotation => ({
  x: 0,
  y: Math.sin(yaw / 2),
  z: 0,
  w: Math.cos(yaw / 2),
});

/**
 * One physics world: terrain, cup liners, trees, ball and buggy.
 *
 * Terrain colliders are built from the worker's LOD-0 chunks. Skirt triangles
 * are omitted, so the undersides of chunk seams cannot block a rolling ball.
 */
export class GolfPhysics {
  private readonly world: RAPIER.World;
  private readonly course: BakedCourse;
  private readonly ballBody: RAPIER.RigidBody;
  private readonly ballCollider: RAPIER.Collider;
  private readonly buggyBody: RAPIER.RigidBody;
  private readonly vehicle: RAPIER.DynamicRayCastVehicleController;
  private readonly eventQueue: RAPIER.EventQueue;
  private readonly treeColliders = new Set<number>();

  private flight: BallFlight | undefined;
  private pendingEvent: ShotEvent | undefined;
  private pendingImpacts: BallImpact[] = [];
  private accumulator = 0;
  private steering = 0;
  private carry = 0;
  private disposed = false;

  constructor(level: BakedLevel, buggySpawn: Vec3, buggyHeading: number) {
    this.course = level.course;
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = FIXED_DT;
    this.eventQueue = new RAPIER.EventQueue(true);

    const terrain = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    for (const mesh of level.chunkMeshes) {
      if (mesh.lod !== 0) continue;
      const vertices = mesh.positions.subarray(0, mesh.mainVertexCount * 3);
      const indices = mesh.indices.subarray(0, mesh.mainIndexCount);
      if (indices.length === 0) continue;
      const desc = RAPIER.ColliderDesc.trimesh(vertices, indices)
        .setFriction(0.72)
        .setRestitution(0.05)
        .setCollisionGroups(TERRAIN_GROUPS);
      this.world.createCollider(desc, terrain);
    }

    for (const hole of this.course.holes) {
      const liner = cupLiner(this.course, hole.pin);
      const desc = RAPIER.ColliderDesc.trimesh(liner.positions, liner.indices)
        .setFriction(0.5)
        .setRestitution(0.08)
        .setCollisionGroups(TERRAIN_GROUPS);
      this.world.createCollider(desc, terrain);
    }

    // Trunks use the same drawn height as the tree meshes.
    for (const tree of this.course.trees) {
      const halfHeight = 1.92 * tree.scale;
      const radius = 0.31 * tree.scale;
      const desc = RAPIER.ColliderDesc.cylinder(halfHeight, radius)
        .setTranslation(tree.x, tree.y + halfHeight, tree.z)
        .setFriction(0.8)
        .setCollisionGroups(TERRAIN_GROUPS)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
      const collider = this.world.createCollider(desc, terrain);
      this.treeColliders.add(collider.handle);
    }

    // The ball is parked as a kinematic body until a shot launches it, so it
    // cannot roll away while the player is aiming.
    this.ballBody = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased(),
    );
    this.ballCollider = this.world.createCollider(
      RAPIER.ColliderDesc.ball(BALL_RADIUS)
        .setMass(0.046)
        .setFriction(0.55)
        .setRestitution(0.34)
        .setCollisionGroups(BALL_GROUPS)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      this.ballBody,
    );

    const chassis = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(
        buggySpawn.x,
        heightAt(this.course, buggySpawn.x, buggySpawn.z) + 0.25,
        buggySpawn.z,
      )
      .setRotation(yawQuaternion(buggyHeading))
      .setCanSleep(false)
      .setCcdEnabled(true)
      .setLinearDamping(0.1)
      .setAngularDamping(5)
      .setAdditionalMass(5);
    chassis.centerOfMass = { x: 0, y: 0.08, z: 0.25 };
    this.buggyBody = this.world.createRigidBody(chassis);
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(0.3, 0.2, 0.6)
        .setTranslation(0, 0.35, 0)
        .setRestitution(0)
        .setFriction(0.8)
        .setCollisionGroups(BUGGY_GROUPS),
      this.buggyBody,
    );

    this.vehicle = this.world.createVehicleController(this.buggyBody);
    this.vehicle.indexUpAxis = 1;
    this.vehicle.setIndexForwardAxis = 2;
    WHEELS.forEach((wheel, index) => {
      this.vehicle.addWheel(
        wheel,
        { x: 0, y: -1, z: 0 },
        { x: -1, y: 0, z: 0 },
        0.1,
        0.25,
      );
      this.vehicle.setWheelFrictionSlip(index, 3.5);
      const front = index <= 1;
      this.vehicle.setWheelSuspensionStiffness(index, front ? 22 : 18);
      this.vehicle.setWheelSuspensionCompression(index, 28);
      this.vehicle.setWheelSuspensionRelaxation(index, front ? 30 : 28);
      this.vehicle.setWheelMaxSuspensionForce(index, 2000);
      this.vehicle.setWheelMaxSuspensionTravel(index, 0.6);
    });

    // Physics is paused while the player is only aiming, so the buggy has to
    // be dropped onto its suspension once here rather than hanging above the
    // turf until the first drive.
    this.settleBuggy();
  }

  /** Parks the ball at a point without simulating it. */
  placeBall(position: Vec3): void {
    this.flight = undefined;
    this.pendingEvent = undefined;
    this.pendingImpacts = [];
    this.eventQueue.clear();
    this.ballBody.setBodyType(
      RAPIER.RigidBodyType.KinematicPositionBased,
      true,
    );
    this.ballBody.setTranslation(position, true);
    this.ballBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.ballBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }

  /** Launches the ball with the club's real velocity. */
  launchBall(origin: Vec3, shot: ShotRequest, now: number): void {
    const { velocity, sideSpin } = launchVelocity(shot);
    const start = {
      x: origin.x,
      y: Math.max(
        origin.y,
        heightAt(this.course, origin.x, origin.z) + BALL_RADIUS,
      ),
      z: origin.z,
    };
    this.pendingEvent = undefined;
    this.pendingImpacts = [];
    this.eventQueue.clear();
    this.carry = 0;
    this.ballBody.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    this.ballBody.setTranslation(start, true);
    this.ballBody.setLinvel(velocity, true);
    this.ballBody.setAngvel({ x: 0, y: sideSpin, z: 0 }, true);
    this.flight = {
      origin: start,
      launchedAt: now,
      sideSpin,
      wind: shot.wind ?? { x: 0, y: 0, z: 0 },
      elapsed: 0,
      carry: 0,
      touched: false,
      still: 0,
      leftGround: false,
      clearance: 1,
      entrySpeed: Math.hypot(velocity.x, velocity.y, velocity.z),
      lastGroundSound: -1,
    };
  }

  /** The terminal event of the current shot, once, for the round rules. */
  takeBallEvent(): ShotEvent | undefined {
    const event = this.pendingEvent;
    this.pendingEvent = undefined;
    return event;
  }

  /** Non-terminal ground/tree contacts since the last call. */
  takeBallImpacts(): BallImpact[] {
    if (this.pendingImpacts.length === 0) return [];
    const impacts = this.pendingImpacts;
    this.pendingImpacts = [];
    return impacts;
  }

  ballPosition(): Vec3 {
    const p = this.ballBody.translation();
    return { x: p.x, y: p.y, z: p.z };
  }

  /** The ball body's current rotation, as a quaternion-like {x,y,z,w}. */
  ballRotation(): { x: number; y: number; z: number; w: number } {
    const q = this.ballBody.rotation();
    return { x: q.x, y: q.y, z: q.z, w: q.w };
  }

  ballSpeed(): number {
    const v = this.ballBody.linvel();
    return Math.hypot(v.x, v.y, v.z);
  }

  /** The carry distance recorded when the current shot first touched down. */
  ballCarry(): number {
    return this.carry;
  }

  hasBallEvent(): boolean {
    return this.pendingEvent !== undefined;
  }

  buggyPose(): BuggyPose {
    const p = this.buggyBody.translation();
    const q = this.buggyBody.rotation();
    return {
      x: p.x,
      y: p.y + BUGGY_VISUAL_LIFT,
      z: p.z,
      qx: q.x,
      qy: q.y,
      qz: q.z,
      qw: q.w,
    };
  }

  buggySpeed(): number {
    const v = this.buggyBody.linvel();
    return Math.hypot(v.x, v.z);
  }

  respawnBuggy(position: Vec3, heading: number): void {
    this.buggyBody.setTranslation(
      {
        x: position.x,
        y: heightAt(this.course, position.x, position.z) + 0.25,
        z: position.z,
      },
      true,
    );
    this.buggyBody.setRotation(yawQuaternion(heading), true);
    this.buggyBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.buggyBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.steering = 0;
    this.vehicle.setWheelSteering(0, 0);
    this.vehicle.setWheelSteering(1, 0);
    this.settleBuggy();
  }

  /**
   * Runs the suspension alone until the chassis is resting on its wheels.
   * Used after spawning or respawning, because `update` is skipped entirely
   * while the player is aiming.
   */
  private settleBuggy(): void {
    for (let i = 0; i < 240; i++) {
      this.vehicle.updateVehicle(
        FIXED_DT,
        RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC,
        BUGGY_GROUPS,
      );
      this.world.timestep = FIXED_DT;
      this.world.step();
    }
    this.accumulator = 0;
  }

  /**
   * Advances the world in the same 300 Hz slices the kart was tuned at.
   * Driving input is applied once per frame; suspension and contact run at the
   * fixed rate.
   */
  update(dt: number, input: BuggyInput): void {
    if (this.disposed) return;
    this.applyDrive(input);

    this.accumulator += Math.min(dt, 0.05);
    let steps = 0;
    while (this.accumulator >= FIXED_DT && steps < MAX_SUBSTEPS) {
      this.accumulator -= FIXED_DT;
      steps += 1;
      if (this.flight !== undefined) {
        this.flight.entrySpeed = this.ballSpeed();
      }
      this.applyBallForces(FIXED_DT);
      this.vehicle.updateVehicle(
        FIXED_DT,
        RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC,
        BUGGY_GROUPS,
      );
      this.world.timestep = FIXED_DT;
      this.world.step(this.eventQueue);
      this.drainBallCollisions();
      this.checkBall(FIXED_DT);
      if (this.pendingEvent !== undefined) break;
    }
    if (steps >= MAX_SUBSTEPS) this.accumulator = 0;
  }

  /**
   * A tree contact is a discrete collision event. Ground contacts are detected
   * by `checkBall`, because a rolling ball against the terrain mesh should not
   * fire an impact three hundred times a second.
   */
  private drainBallCollisions(): void {
    const flight = this.flight;
    if (flight === undefined) return;
    this.eventQueue.drainCollisionEvents((handle1, handle2, started) => {
      if (!started) return;
      const ballHandle = this.ballCollider.handle;
      const other =
        handle1 === ballHandle
          ? handle2
          : handle2 === ballHandle
            ? handle1
            : undefined;
      if (other === undefined || !this.treeColliders.has(other)) return;
      const position = this.ballBody.translation();
      this.pendingImpacts.push({
        kind: "tree",
        position: { x: position.x, y: position.y, z: position.z },
        speed: Math.max(flight.entrySpeed, this.ballSpeed()),
      });
    });
  }

  private applyDrive(input: BuggyInput): void {
    const rotation = this.buggyBody.rotation();
    const forward = rotateForward(rotation);
    const velocity = this.buggyBody.linvel();
    const forwardSpeed = forward.x * velocity.x + forward.z * velocity.z;

    const throttle = Math.max(-1, Math.min(1, input.throttle));
    if (throttle !== 0) {
      const limit = throttle > 0 ? KART_MAX_SPEED : KART_MAX_SPEED * 0.4;
      const factor = Math.max(0, 1 - forwardSpeed / limit);
      const impulse =
        throttle > 0
          ? KART_IMPULSE * factor
          : -KART_REVERSE_IMPULSE * Math.max(0, 1 + forwardSpeed / limit);
      if (Math.abs(impulse) > 0.001) {
        this.buggyBody.applyImpulse(
          { x: forward.x * impulse, y: 0, z: forward.z * impulse },
          true,
        );
      }
    }

    const target = Math.max(-1, Math.min(1, input.steer)) * KART_STEER;
    this.steering += (target - this.steering) * KART_STEER_LERP * FIXED_DT;
    // The steer lerp is usually advanced per frame; five 1/300 slices make one
    // 60 Hz frame, so this is the same response melty-karts gets.
    this.vehicle.setWheelSteering(0, this.steering);
    this.vehicle.setWheelSteering(1, this.steering);
    for (let i = 0; i < WHEELS.length; i++) {
      this.vehicle.setWheelBrake(i, input.brake ? KART_BRAKE : 0);
    }
  }

  private applyBallForces(dt: number): void {
    const flight = this.flight;
    if (flight === undefined) return;
    const velocity = this.ballBody.linvel();
    const speed = Math.hypot(velocity.x, velocity.y, velocity.z);
    const drag = 0.0042 * speed;
    const x =
      velocity.x +
      (-drag * velocity.x + flight.sideSpin * 0.9 + flight.wind.x) * dt;
    const y = velocity.y + -drag * velocity.y * dt;
    const z = velocity.z + (-drag * velocity.z + flight.wind.z) * dt;
    this.ballBody.setLinvel({ x, y, z }, true);

    const position = this.ballBody.translation();
    const ground = heightAt(this.course, position.x, position.z);
    const grounded = position.y <= ground + BALL_RADIUS + 0.08;
    if (grounded) {
      const surface = surfaceAt(this.course, position.x, position.z);
      const damping = Math.exp(-ROLL_DAMPING[surface] * dt);
      const current = this.ballBody.linvel();
      let vx = current.x * damping;
      let vz = current.z * damping;
      // Near the hole the ball should settle instead of creeping forever.
      if (surface === 2) {
        const horizontal = Math.hypot(vx, vz);
        if (horizontal < 0.9) {
          const settle = Math.exp(-1.4 * dt);
          vx *= settle;
          vz *= settle;
        }
      }
      this.ballBody.setLinvel({ x: vx, y: current.y, z: vz }, true);
      // Grass grabs the ball on the ground; keep spin/damping low in the air.
      this.ballBody.setAngularDamping(2.5);
      this.ballBody.setLinearDamping(0.35);
    } else {
      // In flight, keep damping low so the ball carries naturally.
      this.ballBody.setAngularDamping(0.2);
      this.ballBody.setLinearDamping(0.05);
    }
  }

  private checkBall(dt: number): void {
    const flight = this.flight;
    if (flight === undefined || this.pendingEvent !== undefined) return;

    const position = this.ballBody.translation();
    const velocity = this.ballBody.linvel();
    flight.elapsed += dt;

    const pond = pondAt(this.course, position.x, position.z);
    if (
      pond !== undefined &&
      position.y - BALL_RADIUS <= pond.waterY + 0.06 &&
      velocity.y <= 0.4
    ) {
      this.endFlight(
        {
          kind: "water",
          position: { x: position.x, y: pond.waterY, z: position.z },
          at: flight.elapsed,
        },
        { x: position.x, y: pond.waterY, z: position.z },
      );
      return;
    }

    if (!inBounds(this.course, position.x, position.z)) {
      this.endFlight(
        {
          kind: "ob",
          position: { x: position.x, y: position.y, z: position.z },
          at: flight.elapsed,
        },
        { x: position.x, y: position.y, z: position.z },
      );
      return;
    }

    const ground = heightAt(this.course, position.x, position.z);
    if (position.y > ground + BALL_RADIUS + 0.35) flight.leftGround = true;
    const clearance = position.y - (ground + BALL_RADIUS);
    if (
      velocity.y < -0.8 &&
      clearance <= 0.12 &&
      flight.clearance > 0.12 &&
      flight.elapsed - flight.lastGroundSound > 0.09
    ) {
      flight.lastGroundSound = flight.elapsed;
      this.pendingImpacts.push({
        kind: "ground",
        position: { x: position.x, y: position.y, z: position.z },
        speed: flight.entrySpeed,
      });
    }
    flight.clearance = clearance;

    if (
      !flight.touched &&
      flight.leftGround &&
      position.y <= ground + BALL_RADIUS + 0.1
    ) {
      flight.touched = true;
      flight.carry = distance2D(position, {
        x: flight.origin.x,
        y: 0,
        z: flight.origin.z,
      });
      this.carry = flight.carry;
    }

    for (const hole of this.course.holes) {
      const distance = Math.hypot(
        position.x - hole.pin.x,
        position.z - hole.pin.z,
      );
      if (
        distance < CUP_RADIUS * 0.92 &&
        position.y + BALL_RADIUS < ground + 0.03
      ) {
        const cupGround = heightAt(this.course, hole.pin.x, hole.pin.z);
        const resting = {
          x: hole.pin.x,
          y: cupGround - CUP_DEPTH + BALL_RADIUS,
          z: hole.pin.z,
        };
        this.endFlight(
          {
            kind: "holed",
            position: resting,
            at: flight.elapsed,
          },
          resting,
        );
        return;
      }
    }

    const horizontal = Math.hypot(velocity.x, velocity.z);
    const onGround = position.y <= ground + BALL_RADIUS + 0.12;
    if (onGround && horizontal < 0.35 && Math.abs(velocity.y) < 0.5) {
      flight.still += dt;
    } else {
      flight.still = 0;
    }

    if (
      flight.still > 0.35 ||
      flight.elapsed > MAX_FLIGHT_SECONDS ||
      this.ballBody.isSleeping()
    ) {
      this.endFlight(
        {
          kind: "rest",
          position: { x: position.x, y: position.y, z: position.z },
          at: flight.elapsed,
        },
        { x: position.x, y: position.y, z: position.z },
      );
    }
  }

  private endFlight(event: ShotEvent, position: Vec3): void {
    this.flight = undefined;
    this.pendingEvent = event;
    this.ballBody.setBodyType(
      RAPIER.RigidBodyType.KinematicPositionBased,
      true,
    );
    this.ballBody.setTranslation(position, true);
    this.ballBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.ballBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }

  dispose(): void {
    this.disposed = true;
    this.eventQueue.free();
    this.world.free();
  }
}
