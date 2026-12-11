// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  RESOLUTION_STORAGE_KEY,
  readResolutionSetting,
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

describe("resolution setting", () => {
  it("round-trips an auto setting", () => {
    const storage = memoryStorage();
    writeResolutionSetting({ mode: "auto", scale: 1 }, storage);
    expect(readResolutionSetting(storage)).toEqual({ mode: "auto", scale: 1 });
  });

  it("round-trips a pinned scale", () => {
    const storage = memoryStorage();
    writeResolutionSetting({ mode: "fixed", scale: 0.8 }, storage);
    expect(readResolutionSetting(storage)).toEqual({
      mode: "fixed",
      scale: 0.8,
    });
  });

  it("returns undefined for missing or malformed storage", () => {
    const storage = memoryStorage();
    expect(readResolutionSetting(storage)).toBeUndefined();

    storage.setItem(RESOLUTION_STORAGE_KEY, "not json");
    expect(readResolutionSetting(storage)).toBeUndefined();

    storage.setItem(RESOLUTION_STORAGE_KEY, '{"mode":"fixed","scale":2}');
    expect(readResolutionSetting(storage)).toEqual({
      mode: "fixed",
      scale: 1,
    });

    storage.setItem(RESOLUTION_STORAGE_KEY, '{"mode":"nonsense"}');
    expect(readResolutionSetting(storage)).toBeUndefined();
  });

  it("does not throw when storage is unavailable", () => {
    expect(readResolutionSetting(undefined)).toBeUndefined();
    expect(() =>
      writeResolutionSetting({ mode: "auto", scale: 1 }, undefined),
    ).not.toThrow();
  });
});
