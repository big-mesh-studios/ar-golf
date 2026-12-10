/**
 * The three cameras a golf broadcast needs: address, a chase behind the ball in
 * flight, and a smooth return to the next player.
 *
 * The flight camera is the fun one. It sits behind and above the ball, looking
 * along the direction it is actually travelling, so a drive climbs away from
 * the viewer and a wedge drops toward the pin. It eases rather than snapping,
 * and it never dips below the terrain it is chasing over.
 */

import { PerspectiveCamera, Vector3 } from "@random-mesh/rmsl/scene";
import { heightAt, type BakedCourse } from "@ar-golf/course";
import type { Vec3 } from "@ar-golf/engine";

export type CameraMode = "address" | "flight" | "drive";

const clamp = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, value));

export class CameraRig {
  mode: CameraMode = "address";
  /** Extra orbit around the address view, in radians. */
  yaw = 0;
  /** Height angle, roughly −0.2…0.8. */
  pitch = 0.16;
  zoom = 1;

  private readonly position = new Vector3();
  private readonly look = new Vector3();
  private readonly targetPosition = new Vector3();
  private readonly targetLook = new Vector3();
  private readonly direction = new Vector3(0, 0, -1);
  private initialised = false;

  constructor(
    readonly camera: PerspectiveCamera,
    private readonly course: BakedCourse,
  ) {}

  orbit(deltaX: number, deltaY: number): void {
    this.yaw = clamp(this.yaw + deltaX * 0.006, -1.15, 1.15);
    this.pitch = clamp(this.pitch + deltaY * 0.004, -0.14, 0.78);
  }

  setZoom(delta: number): void {
    this.zoom = clamp(this.zoom * (1 + delta * 0.0012), 0.55, 1.9);
  }

  address(ball: Vec3, aim: number): void {
    this.mode = "address";
    const forwardX = Math.sin(aim);
    const forwardZ = -Math.cos(aim);
    const rightX = Math.cos(aim);
    const rightZ = Math.sin(aim);

    const behindX =
      -forwardX * Math.cos(this.yaw) + rightX * Math.sin(this.yaw);
    const behindZ =
      -forwardZ * Math.cos(this.yaw) + rightZ * Math.sin(this.yaw);
    const distance = 8.4 * this.zoom;

    this.targetPosition.set(
      ball.x + behindX * distance + rightX * 2.1,
      ball.y + 3.2 + this.pitch * 7.5,
      ball.z + behindZ * distance + rightZ * 2.1,
    );
    this.targetLook.set(
      ball.x + forwardX * 12,
      ball.y + 1.0 + this.pitch * 2.2,
      ball.z + forwardZ * 12,
    );
  }

  follow(ball: Vec3, previous: Vec3): void {
    this.mode = "flight";
    const dx = ball.x - previous.x;
    const dz = ball.z - previous.z;
    if (Math.hypot(dx, dz) > 0.03) {
      this.direction.set(dx, 0, dz).normalize();
    }

    const forwardX = this.direction.x;
    const forwardZ = this.direction.z;
    const rightX = -forwardZ;
    const rightZ = forwardX;
    const ground = heightAt(this.course, ball.x, ball.z);
    const air = Math.max(0, ball.y - ground);
    const back = 4.4 + Math.min(air * 0.09, 3.2);
    const height = 2.0 + Math.min(air * 0.22, 3.9);

    this.targetPosition.set(
      ball.x - forwardX * back + rightX * 1.15,
      ball.y + height,
      ball.z - forwardZ * back + rightZ * 1.15,
    );
    this.targetLook.set(
      ball.x + forwardX * 5.5,
      ball.y + 0.35,
      ball.z + forwardZ * 5.5,
    );
  }

  /**
   * A chase camera for the buggy. It sits behind the heading and looks a little
   * way down the nose, with the height and distance easing out as speed picks
   * up so a full-speed run across the fairway still reads clearly.
   */
  drive(
    position: { readonly x: number; readonly y: number; readonly z: number },
    heading: number,
    speed: number,
  ): void {
    this.mode = "drive";
    const forwardX = Math.sin(heading);
    const forwardZ = Math.cos(heading);
    const back = 6.3 + Math.min(speed * 0.32, 3.2);
    const height = 3.1 + Math.min(speed * 0.09, 1.2);

    this.targetPosition.set(
      position.x - forwardX * back,
      position.y + height,
      position.z - forwardZ * back,
    );
    this.targetLook.set(
      position.x + forwardX * 5.5,
      position.y + 1.05,
      position.z + forwardZ * 5.5,
    );
  }

  update(dt: number): void {
    if (!this.initialised) {
      this.position.copy(this.targetPosition);
      this.look.copy(this.targetLook);
      this.initialised = true;
    }

    const speed =
      this.mode === "flight" ? 5.8 : this.mode === "drive" ? 4.2 : 2.4;
    const alpha = 1 - Math.exp(-speed * dt);
    this.position.lerp(this.targetPosition, alpha);
    this.look.lerp(this.targetLook, Math.min(1, alpha * 1.3));

    // Never let the chase camera clip into a hill it is flying over.
    const floor =
      heightAt(this.course, this.position.x, this.position.z) + 1.05;
    if (this.position.y < floor) this.position.y = floor;

    this.camera.position.copy(this.position);
    this.camera.lookAt(this.look);
  }
}
