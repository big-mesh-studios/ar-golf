// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { Viewport } from "./viewport";
import { createResolutionController } from "./resolution-controller";
import {
  RESOLUTION_STORAGE_KEY,
  writeResolutionSetting,
} from "./resolution-setting";

const memoryStorage = (): Storage => {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => void values.delete(key),
    setItem: (key, value) => void values.set(key, value),
  };
};

const fakeViewport = (): { readonly viewport: Viewport; scales: number[] } => {
  const scales: number[] = [];
  const viewport = {
    setResolutionScale: (scale: number) => scales.push(scale),
  } as unknown as Viewport;
  return { viewport, scales };
};

describe("resolution controller", () => {
  it("starts at full resolution when nothing was saved", () => {
    const { viewport, scales } = fakeViewport();
    const control = createResolutionController(viewport, memoryStorage());

    expect(scales).toEqual([1]);
    expect(control.scale).toBe(1);
    expect(control.describe()).toContain("pinned");

    // Off by default means adaptation does nothing, however slow the frames.
    for (let i = 0; i < 200; i++) control.update(100);
    expect(control.scale).toBe(1);
    expect(scales).toEqual([1]);
  });

  it("remembers an adaptive setting and lowers the scale when frames miss", () => {
    const storage = memoryStorage();
    const { viewport, scales } = fakeViewport();
    const control = createResolutionController(viewport, storage);

    expect(control.setAuto()).toContain("adapting");
    expect(JSON.parse(storage.getItem(RESOLUTION_STORAGE_KEY) ?? "")).toEqual({
      mode: "auto",
      scale: 1,
    });

    for (let i = 0; i < 200; i++) control.update(100);
    expect(control.scale).toBeLessThan(1);
    expect(scales[scales.length - 1]).toBe(control.scale);
  });

  it("pins and remembers a fixed scale", () => {
    const storage = memoryStorage();
    const { viewport, scales } = fakeViewport();
    const control = createResolutionController(viewport, storage);

    control.setFixed(0.5);
    expect(control.scale).toBe(0.5);
    expect(scales).toEqual([1, 0.5]);
    expect(JSON.parse(storage.getItem(RESOLUTION_STORAGE_KEY) ?? "")).toEqual({
      mode: "fixed",
      scale: 0.5,
    });
  });

  it("restores a saved setting on the next load", () => {
    const storage = memoryStorage();
    writeResolutionSetting({ mode: "fixed", scale: 0.75 }, storage);
    const pinned = fakeViewport();
    expect(createResolutionController(pinned.viewport, storage).scale).toBe(
      0.75,
    );
    expect(pinned.scales).toEqual([0.75]);

    writeResolutionSetting({ mode: "auto", scale: 1 }, storage);
    const adaptive = fakeViewport();
    const control = createResolutionController(adaptive.viewport, storage);
    expect(control.describe()).toContain("adapting");
    expect(adaptive.scales).toEqual([1]);
  });
});
