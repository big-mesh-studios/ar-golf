// @vitest-environment node
/**
 * Physics that only a real solver can get right: a ball must fall into the cup
 * because the ground is missing there, and the buggy must stay on its wheels.
 *
 * Vitest cannot load Rapier's wasm entry the way Vite does, so the glue module
 * is instantiated by hand first. That is the one place in the app that touches
 * the `_bg` file directly.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import * as bg from "@dimforge/rapier3d-deterministic/rapier_wasm3d_bg.js";
import {
  Surface,
  type BakedCourse,
  type BakedHole,
  type BakedLevel,
  type ChunkMeshData,
} from "@ar-golf/course";
import { GolfPhysics, type BuggyInput } from "./physics-world";

const require = createRequire(import.meta.url);
const wasm = readFileSync(
  require.resolve("@dimforge/rapier3d-deterministic/rapier_wasm3d_bg.wasm"),
);
const { instance } = await WebAssembly.instantiate(wasm, {
  "./rapier_wasm3d_bg.js": bg,
});
bg.__wbg_set_wasm(instance.exports);

const IDLE: BuggyInput = { throttle: 0, steer: 0, brake: false };
const CUP_PIN = { x: 0, z: 0 };

/** A flat, dry, in-bounds course with one cup at the origin. */
const flatCourse = (): BakedCourse => {
  const cells = 64;
  const hole: BakedHole = {
    number: 1,
    par: 3,
    name: "Test hole",
    tee: { x: 0, z: 2 },
    pin: CUP_PIN,
    dogleg: 0,
    fairwayHalfWidth: 12,
    greenRadius: 10,
    teeRadius: 4,
    centerline: [
      { x: 0, z: 2 },
      { x: 0, z: 0 },
    ],
    profile: [0, 0],
    length: 2,
  };

  return {
    spec: {
      seed: 1,
      name: "Test Links",
      bounds: { xMin: -32, xMax: 32, zMin: -32, zMax: 32 },
      height: {
        seed: 1,
        base: 0,
        amplitude: 0,
        frequency: 0.01,
        octaves: 1,
        designFrequency: 0.01,
        designAmplitude: 0,
        designOctaves: 1,
      },
      holes: [hole],
      ponds: [],
      bunkers: [],
      chunkSize: 64,
      lodSteps: [1],
      treeSeed: 1,
      maxTrees: 0,
    },
    resolution: 1,
    xMin: -32,
    zMin: -32,
    xMax: 32,
    zMax: 32,
    width: cells,
    depth: cells,
    heights: new Float32Array(cells * cells),
    surfaces: new Uint8Array(cells * cells).fill(Surface.Green),
    holes: [hole],
    ponds: [],
    trees: [],
  };
};

/**
 * A flat sheet with a real opening at the cup. The cup liner closes the sides and
 * bottom, so this is enough terrain for both the ball and the buggy.
 */
const flatChunk = (): ChunkMeshData => {
  const segments = 96;
  const inner = 0.5;
  const outer = 30;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < segments; i++) {
    const angle = (i / segments) * Math.PI * 2;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    positions.push(cos * inner, 0, sin * inner);
    positions.push(cos * outer, 0, sin * outer);
  }
  for (let i = 0; i < segments; i++) {
    const next = (i + 1) % segments;
    const a = i * 2;
    const b = i * 2 + 1;
    const c = next * 2;
    const d = next * 2 + 1;
    indices.push(a, b, c, c, b, d);
  }
  const vertexCount = positions.length / 3;
  return {
    chunkX: 0,
    chunkZ: 0,
    lod: 0,
    positions: new Float32Array(positions),
    normals: new Float32Array(positions.length),
    colors: new Uint8Array(vertexCount * 4),
    indices: new Uint32Array(indices),
    mainVertexCount: vertexCount,
    mainIndexCount: indices.length,
  };
};

const level = (): BakedLevel => ({
  course: flatCourse(),
  chunkMeshes: [flatChunk()],
  chunkCountX: 1,
  chunkCountZ: 1,
});

const runUntilEvent = (physics: GolfPhysics, frames = 1200): void => {
  for (let frame = 0; frame < frames; frame++) {
    physics.update(1 / 60, IDLE);
    if (physics.hasBallEvent()) return;
  }
};

describe("cup physics", () => {
  it("drops a putt into the hole instead of ignoring the opening", () => {
    const physics = new GolfPhysics(level(), { x: 10, y: 0, z: 10 }, 0);
    // A gentle putt from two metres away, straight down the pin line (−z).
    physics.launchBall(
      { x: 0, y: 0, z: 2 },
      { club: "putter", power: 0.15, aim: 0, curve: 0 },
      0,
    );
    runUntilEvent(physics);

    const event = physics.takeBallEvent();
    expect(event?.kind).toBe("holed");
    if (event?.kind === "holed") {
      expect(event.position.y).toBeLessThan(-0.1);
    }
  });

  it("leaves a ball rolling well wide of the cup on the grass", () => {
    const physics = new GolfPhysics(level(), { x: 10, y: 0, z: 10 }, 0);
    physics.launchBall(
      { x: 1.4, y: 0, z: 2 },
      { club: "putter", power: 0.15, aim: 0, curve: 0 },
      0,
    );
    runUntilEvent(physics);

    expect(physics.takeBallEvent()?.kind).not.toBe("holed");
  });
});

describe("ball impact audio events", () => {
  it("reports a ground contact when an approach lands", () => {
    const physics = new GolfPhysics(level(), { x: 20, y: 0, z: 20 }, 0);
    physics.launchBall(
      { x: 12, y: 0, z: 12 },
      { club: "wedge", power: 0.15, aim: 0, curve: 0 },
      0,
    );
    for (let frame = 0; frame < 600; frame++) {
      physics.update(1 / 60, IDLE);
    }

    expect(
      physics.takeBallImpacts().some((impact) => impact.kind === "ground"),
    ).toBe(true);
  });
});

describe("buggy physics", () => {
  it("stays on its wheels at full throttle", () => {
    const physics = new GolfPhysics(level(), { x: 10, y: 0, z: 10 }, 0);
    const start = physics.buggyPose();
    // Up-axis y-component of the chassis quaternion: 1 is level, 0 on its side.
    const upY = (): number => {
      const pose = physics.buggyPose();
      return 1 - 2 * (pose.qx * pose.qx + pose.qz * pose.qz);
    };

    for (let frame = 0; frame < 60 * 2; frame++) {
      physics.update(1 / 60, { throttle: 1, steer: 0, brake: false });
      expect(upY()).toBeGreaterThan(0.7);
      expect(physics.buggyPose().y).toBeGreaterThan(-0.5);
    }

    const end = physics.buggyPose();
    expect(Math.hypot(end.x - start.x, end.z - start.z)).toBeGreaterThan(8);
    expect(physics.buggySpeed()).toBeGreaterThan(2);
  });

  it("reverses when the back control is held", () => {
    const physics = new GolfPhysics(level(), { x: 10, y: 0, z: 10 }, 0);
    const start = physics.buggyPose();

    for (let frame = 0; frame < 60 * 2; frame++) {
      physics.update(1 / 60, { throttle: -1, steer: 0, brake: false });
    }

    const end = physics.buggyPose();
    // Heading 0 points down +z, so reverse travels back down −z.
    expect(end.z).toBeLessThan(start.z - 2);
    expect(physics.buggySpeed()).toBeGreaterThan(1);
  });
});
