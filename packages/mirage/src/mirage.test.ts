// @vitest-environment node
import { describe, expect, it } from "vitest";
import { extractHand, readObjects } from "./parse";
import { simulatedIdleSample, simulatedSwingSamples } from "./simulated";
import type { MirageDetection } from "./types";

const detection = (
  objects: {
    name: string;
    box: [number, number, number, number];
    score?: number;
  }[],
  t = 1000,
): MirageDetection => ({
  t,
  objects: objects.map((object) => ({
    name: object.name,
    score: object.score ?? 0.9,
    box: object.box,
  })),
});

describe("readObjects", () => {
  it("reads box, bbox and x/y/w/h shapes", () => {
    const objects = readObjects([
      { name: "hand", box: [10, 20, 110, 220], score: 0.8 },
      { label: "person", bbox: [0, 0, 500, 900] },
      { name: "ball", x: 100, y: 200, w: 20, h: 30 },
    ]);
    expect(objects).toHaveLength(3);
    expect(objects[0]!.box).toEqual([10, 20, 110, 220]);
    expect(objects[1]!.name).toBe("person");
    expect(objects[2]!.box).toEqual([100, 200, 120, 230]);
  });

  it("scales 0…1 boxes up to 0…1000", () => {
    const objects = readObjects([{ name: "hand", box: [0.1, 0.2, 0.3, 0.4] }]);
    expect(objects[0]!.box).toEqual([100, 200, 300, 400]);
  });

  it("drops records without a name or box", () => {
    expect(
      readObjects([{ box: [0, 0, 1, 1] }, { name: "hand" }, null]),
    ).toEqual([]);
  });
});

describe("extractHand", () => {
  it("averages hand boxes and mirrors them", () => {
    const hand = extractHand(
      detection([
        { name: "hand", box: [100, 200, 200, 300] },
        { name: "hands", box: [300, 200, 400, 300] },
      ]),
    );
    expect(hand).toBeDefined();
    expect(hand!.direct).toBe(true);
    // unmirrored average centre x is 250, so mirrored is 750.
    expect(hand!.x).toBeCloseTo(750, 5);
    expect(hand!.y).toBeCloseTo(250, 5);
    expect(hand!.w).toBeCloseTo(100, 5);
    expect(hand!.rawNames).toEqual(["hand", "hands"]);
  });

  it("falls back to the largest person box and chooses the nearer hand", () => {
    const person = {
      name: "person",
      box: [100, 100, 500, 900] as [number, number, number, number],
    };
    const previous = { ...simulatedIdleSample(0), x: 1000 - 380, y: 692 };
    const hand = extractHand(detection([person]), previous);
    expect(hand).toBeDefined();
    expect(hand!.direct).toBe(false);
    expect(hand!.rawNames).toEqual(["person"]);
    expect(hand!.rawNames[0]).toBe("person");
    // At least one of the two derived points, mirrored.
    expect(hand!.x).toBeCloseTo(1000 - 380, 5);
  });

  it("returns undefined when there is nothing to follow", () => {
    expect(
      extractHand(detection([{ name: "tree", box: [0, 0, 10, 10] }])),
    ).toBeUndefined();
  });
});

describe("simulated swing", () => {
  it("produces a backswing and a gate crossing", () => {
    const samples = simulatedSwingSamples(0, 0.8, 0.1);
    const xs = samples.map((sample) => sample.x);
    expect(Math.min(...xs)).toBeLessThan(430);
    expect(Math.max(...xs)).toBeGreaterThanOrEqual(500);
    expect(samples[0]!.t).toBeLessThan(samples[samples.length - 1]!.t);
    expect(samples.every((sample) => sample.direct)).toBe(true);
  });

  it("keeps the idle dot inside the frame", () => {
    for (let t = 0; t < 5000; t += 100) {
      const sample = simulatedIdleSample(t);
      expect(sample.x).toBeGreaterThan(0);
      expect(sample.x).toBeLessThan(1000);
    }
  });
});
