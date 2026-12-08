/** The vocabulary the golf simulation shares with the HUD and the renderer. */

import type { SurfaceId } from "@ar-golf/course";

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export const vec3 = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

export const distance2D = (a: Vec3, b: Vec3): number =>
  Math.hypot(a.x - b.x, a.z - b.z);

export const distance3D = (a: Vec3, b: Vec3): number =>
  Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

export type ClubId = "driver" | "iron7" | "wedge" | "putter";

export interface Club {
  readonly id: ClubId;
  readonly name: string;
  readonly shortName: string;
  readonly loftDegrees: number;
  /** Ball speed at full power, in metres per second. */
  readonly launchSpeed: number;
  /** Carry if struck perfectly at full power, in metres. Used by the HUD. */
  readonly maxCarry: number;
  /** How much the swing path bends the shot. */
  readonly spinFactor: number;
  readonly colour: string;
}

export interface ShotRequest {
  readonly club: ClubId;
  /** 0…1. */
  readonly power: number;
  /** Aim in radians; 0 is straight down −z, positive turns toward +x. */
  readonly aim: number;
  /** −1 draw … 0 straight … 1 fade. */
  readonly curve: number;
  /** Horizontal wind acceleration, metres per second squared. */
  readonly wind?: Vec3;
}

export interface ShotEvent {
  readonly kind: "rest" | "water" | "ob" | "holed";
  readonly position: Vec3;
  readonly at: number;
}

export interface TracePoint {
  readonly t: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface ShotOutcome {
  /** Sampled at 60 Hz for the flight camera and the ball trail. */
  readonly trace: readonly TracePoint[];
  readonly events: readonly ShotEvent[];
  readonly launch: Vec3;
  readonly final: Vec3;
  readonly launchSpeed: number;
  readonly apex: number;
  readonly carry: number;
  readonly total: number;
  readonly duration: number;
  readonly surface: SurfaceId;
}

export interface BallState {
  position: Vec3;
  velocity: Vec3;
  /** Side spin; positive fades right, negative draws left. */
  sideSpin: number;
  resting: boolean;
  inAir: boolean;
  surface: SurfaceId;
}

/** A hand position from the vision tracker, in 0…1000 image coordinates. */
export interface SwingSample {
  readonly x: number;
  readonly y: number;
  /** Milliseconds. */
  readonly t: number;
}
