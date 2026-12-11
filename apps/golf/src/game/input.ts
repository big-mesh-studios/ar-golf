/** Pointer orbit, wheel zoom, keyboard shortcuts and buggy driving. */

import type { ClubId } from "@ar-golf/engine";

export type DriveControl = "forward" | "back" | "left" | "right" | "brake";

export interface InputHandlers {
  onOrbit(deltaX: number, deltaY: number): void;
  onZoom(delta: number): void;
  onAim(delta: number): void;
  onSwingStart(): void;
  onSwingRelease(): void;
  onSwingCancel(): void;
  onClub(club: ClubId): void;
  onToggleBuggy(): void;
  isDriving(): boolean;
  onDrive(control: DriveControl, pressed: boolean): void;
}

const CLUB_KEYS: Record<string, ClubId> = {
  "1": "driver",
  "2": "iron7",
  "3": "wedge",
  "4": "putter",
};

const DRIVE_KEYS: Record<string, DriveControl> = {
  KeyW: "forward",
  ArrowUp: "forward",
  KeyS: "back",
  ArrowDown: "back",
  KeyA: "left",
  ArrowLeft: "left",
  KeyD: "right",
  ArrowRight: "right",
  Space: "brake",
};

export const createInput = (
  canvas: HTMLCanvasElement,
  handlers: InputHandlers,
): (() => void) => {
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  const held = new Set<DriveControl>();

  const releaseAll = (): void => {
    for (const control of held) handlers.onDrive(control, false);
    held.clear();
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    dragging = true;
    lastX = event.clientX;
    lastY = event.clientY;
    canvas.setPointerCapture(event.pointerId);
    canvas.style.cursor = "grabbing";
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (!dragging) return;
    handlers.onOrbit(event.clientX - lastX, event.clientY - lastY);
    lastX = event.clientX;
    lastY = event.clientY;
  };

  const onPointerUp = (event: PointerEvent): void => {
    dragging = false;
    if (canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
    canvas.style.cursor = "grab";
  };

  const onWheel = (event: WheelEvent): void => {
    handlers.onZoom(event.deltaY);
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.code === "KeyB") {
      event.preventDefault();
      if (!event.repeat) {
        releaseAll();
        handlers.onSwingCancel();
        handlers.onToggleBuggy();
      }
      return;
    }

    if (handlers.isDriving()) {
      const control = DRIVE_KEYS[event.code];
      if (control !== undefined) {
        event.preventDefault();
        if (!event.repeat) {
          held.add(control);
          handlers.onDrive(control, true);
        }
        return;
      }
    }

    if (
      event.repeat &&
      event.code !== "ArrowLeft" &&
      event.code !== "ArrowRight"
    ) {
      return;
    }
    switch (event.code) {
      case "ArrowLeft":
        event.preventDefault();
        handlers.onAim(-1);
        break;
      case "ArrowRight":
        event.preventDefault();
        handlers.onAim(1);
        break;
      case "Space":
        event.preventDefault();
        handlers.onSwingStart();
        break;
      default: {
        const club = CLUB_KEYS[event.key];
        if (club !== undefined) handlers.onClub(club);
      }
    }
  };

  const onKeyUp = (event: KeyboardEvent): void => {
    const control = DRIVE_KEYS[event.code];
    if (control !== undefined && held.has(control)) {
      held.delete(control);
      handlers.onDrive(control, false);
      return;
    }
    if (event.code === "Space") {
      event.preventDefault();
      handlers.onSwingRelease();
    }
  };

  const onBlur = (): void => {
    releaseAll();
    handlers.onSwingCancel();
  };

  canvas.style.cursor = "grab";
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);
  canvas.addEventListener("wheel", onWheel, { passive: true });
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);

  return () => {
    releaseAll();
    canvas.removeEventListener("pointerdown", onPointerDown);
    canvas.removeEventListener("pointermove", onPointerMove);
    canvas.removeEventListener("pointerup", onPointerUp);
    canvas.removeEventListener("pointercancel", onPointerUp);
    canvas.removeEventListener("wheel", onWheel);
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
    window.removeEventListener("blur", onBlur);
  };
};
