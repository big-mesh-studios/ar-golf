/** Pointer orbit, wheel zoom, arrow-key aim and the keyboard shortcuts. */

import type { ClubId } from "@ar-golf/engine";

export interface InputHandlers {
  onOrbit(deltaX: number, deltaY: number): void;
  onZoom(delta: number): void;
  onAim(delta: number): void;
  onSwing(): void;
  onClub(club: ClubId): void;
}

const CLUB_KEYS: Record<string, ClubId> = {
  "1": "driver",
  "2": "iron7",
  "3": "wedge",
  "4": "putter",
};

export const createInput = (
  canvas: HTMLCanvasElement,
  handlers: InputHandlers,
): (() => void) => {
  let dragging = false;
  let lastX = 0;
  let lastY = 0;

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
        handlers.onSwing();
        break;
      default: {
        const club = CLUB_KEYS[event.key];
        if (club !== undefined) handlers.onClub(club);
      }
    }
  };

  canvas.style.cursor = "grab";
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);
  canvas.addEventListener("wheel", onWheel, { passive: true });
  window.addEventListener("keydown", onKeyDown);

  return () => {
    canvas.removeEventListener("pointerdown", onPointerDown);
    canvas.removeEventListener("pointermove", onPointerMove);
    canvas.removeEventListener("pointerup", onPointerUp);
    canvas.removeEventListener("pointercancel", onPointerUp);
    canvas.removeEventListener("wheel", onWheel);
    window.removeEventListener("keydown", onKeyDown);
  };
};
