// @vitest-environment node
import { describe, expect, it } from "vitest";
import { bakeCourse, DEFAULT_COURSE, type CourseSpec } from "@ar-golf/course";
import { clubById, CLUBS } from "./clubs";
import { wrapAngle } from "./math";
import {
  BALL_RADIUS,
  launchVelocity,
  restingBall,
  simulateShot,
} from "./physics";
import {
  GolfRound,
  createRoundPlayers,
  formatToPar,
  sanitizeName,
} from "./round";
import {
  BACKSWING_X,
  GATE_X,
  SwingPlayback,
  SwingRecorder,
  demoSwingSamples,
} from "./swing";
import { vec3 } from "./types";

const flatCourse = (): CourseSpec => ({
  seed: 4321,
  name: "Practice Flat",
  bounds: { xMin: -100, xMax: 100, zMin: -220, zMax: 20 },
  height: {
    seed: 4321,
    base: 6,
    amplitude: 0.15,
    frequency: 0.02,
    octaves: 2,
    designFrequency: 0.01,
    designAmplitude: 0.1,
    designOctaves: 2,
    flats: {
      seed: 24680,
      cell: 40,
      threshold: -1.5,
      edge: 0.1,
      plateauFrequency: 0.004,
      plateauOctaves: 2,
    },
  },
  holes: [
    {
      number: 1,
      par: 4,
      name: "Straight",
      tee: { x: 0, z: 0 },
      pin: { x: 0, z: -180 },
      dogleg: 0,
      fairwayHalfWidth: 20,
      greenRadius: 12,
      teeRadius: 6,
    },
  ],
  ponds: [],
  bunkers: [],
  chunkSize: 40,
  lodSteps: [2, 4, 8],
  treeSeed: 1,
  maxTrees: 0,
});

describe("angles", () => {
  it("wraps aim through full turns without clamping", () => {
    const turn = Math.PI * 2;
    expect(wrapAngle(0)).toBe(0);
    expect(wrapAngle(turn)).toBe(0);
    expect(wrapAngle(turn + 0.5)).toBeCloseTo(0.5, 12);
    expect(wrapAngle(-0.5)).toBeCloseTo(turn - 0.5, 12);
    expect(wrapAngle(-turn - 0.5)).toBeCloseTo(turn - 0.5, 12);
  });
});

describe("clubs", () => {
  it("has a full bag", () => {
    expect(CLUBS.map((club) => club.id)).toEqual([
      "driver",
      "iron7",
      "wedge",
      "putter",
    ]);
    for (const id of ["driver", "iron7", "wedge", "putter"] as const) {
      expect(clubById(id).launchSpeed).toBeGreaterThan(0);
    }
  });
});

describe("launch", () => {
  it("sends the ball down −z with loft", () => {
    const { velocity, speed } = launchVelocity({
      club: "driver",
      power: 1,
      aim: 0,
      curve: 0,
    });
    expect(velocity.z).toBeLessThan(0);
    expect(velocity.y).toBeGreaterThan(0);
    expect(velocity.x).toBeCloseTo(0, 6);
    expect(speed).toBeCloseTo(70.7, 1);
  });

  it("turns the shot when aimed", () => {
    const right = launchVelocity({
      club: "iron7",
      power: 0.8,
      aim: Math.PI / 2,
      curve: 0,
    });
    expect(right.velocity.x).toBeGreaterThan(0);
    expect(Math.abs(right.velocity.z)).toBeLessThan(0.01);
  });

  it("scales with power and puts curve into side spin", () => {
    const soft = launchVelocity({
      club: "wedge",
      power: 0.3,
      aim: 0,
      curve: 0,
    });
    const hard = launchVelocity({ club: "wedge", power: 1, aim: 0, curve: 0 });
    expect(hard.speed).toBeGreaterThan(soft.speed);
    const faded = launchVelocity({
      club: "wedge",
      power: 1,
      aim: 0,
      curve: 0.5,
    });
    expect(faded.sideSpin).toBeGreaterThan(0);
  });
});

describe("shot simulation", () => {
  const course = bakeCourse(flatCourse());
  const tee = restingBall(course, 0, 0);

  it("returns a finite 60 Hz trace", () => {
    const shot = simulateShot(course, tee.position, {
      club: "iron7",
      power: 0.8,
      aim: 0,
      curve: 0,
    });
    expect(shot.trace.length).toBeGreaterThan(30);
    expect(shot.duration).toBeGreaterThan(1);
    expect(shot.duration).toBeLessThanOrEqual(26);
    for (const point of shot.trace) {
      expect(Number.isFinite(point.x)).toBe(true);
      expect(Number.isFinite(point.y)).toBe(true);
      expect(Number.isFinite(point.z)).toBe(true);
    }
    expect(shot.apex).toBeGreaterThan(0);
    expect(shot.final.y).toBeGreaterThan(0);
  });

  it("is deterministic", () => {
    const a = simulateShot(course, tee.position, {
      club: "wedge",
      power: 0.7,
      aim: 0.1,
      curve: -0.2,
      wind: { x: 0.3, y: 0, z: 0 },
    });
    const b = simulateShot(course, tee.position, {
      club: "wedge",
      power: 0.7,
      aim: 0.1,
      curve: -0.2,
      wind: { x: 0.3, y: 0, z: 0 },
    });
    expect(b.final).toEqual(a.final);
    expect(b.duration).toBe(a.duration);
    expect(b.trace.length).toBe(a.trace.length);
  });

  it("bounces and rolls on the ground", () => {
    const shot = simulateShot(course, tee.position, {
      club: "wedge",
      power: 0.75,
      aim: 0,
      curve: 0,
    });
    const ground = shot.final.y - BALL_RADIUS;
    expect(ground).toBeGreaterThan(0);
    expect(shot.events.some((event) => event.kind === "rest")).toBe(true);
    // A 96 m wedge should finish on the course.
    expect(shot.total).toBeGreaterThan(20);
    expect(shot.events.every((event) => event.kind !== "ob")).toBe(true);
  });

  it("finds water", () => {
    const wet = { ...flatCourse(), ponds: [{ x: 0, z: -6, rx: 8, rz: 6 }] };
    const wetCourse = bakeCourse(wet);
    const shot = simulateShot(
      wetCourse,
      restingBall(wetCourse, 0, 0).position,
      {
        club: "putter",
        power: 1,
        aim: 0,
        curve: 0,
      },
    );
    expect(shot.events.some((event) => event.kind === "water")).toBe(true);
  });

  it("reports out of bounds", () => {
    const shot = simulateShot(course, tee.position, {
      club: "driver",
      power: 1,
      aim: Math.PI,
      curve: 0,
    });
    expect(shot.events.some((event) => event.kind === "ob")).toBe(true);
  });
});

describe("swing recorder", () => {
  it("records a backswing and gate crossing", () => {
    const recorder = new SwingRecorder();
    expect(recorder.state).toBe("idle");
    let recorded;
    for (const sample of demoSwingSamples(0.85, 0.1)) {
      recorded = recorder.feed(sample) ?? recorded;
    }
    expect(recorded).toBeDefined();
    expect(recorded!.impact.x).toBe(GATE_X);
    expect(recorded!.power).toBeGreaterThan(0.4);
    expect(recorded!.impactIndex).toBeGreaterThan(0);
    expect(recorded!.samples.length).toBeGreaterThan(recorded!.impactIndex);
    expect(recorded!.backswing).toBeGreaterThan(0.7);
    expect(recorded!.curve).toBeCloseTo(recorded!.pathSlope, 6);
    expect(recorder.state).toBe("idle");
  });

  it("records a right-handed swing mirrored across the gate", () => {
    const recorder = new SwingRecorder();
    let recorded;
    // Mirroring the demo turns a left-to-right backswing into a right-to-left
    // one, exactly like a right-handed player seen in the webcam.
    for (const sample of demoSwingSamples(0.85, 0.1)) {
      recorded = recorder.feed({ ...sample, x: 1000 - sample.x }) ?? recorded;
    }
    expect(recorded).toBeDefined();
    expect(recorded!.direction).toBe(-1);
    expect(recorded!.impact.x).toBe(GATE_X);
    expect(recorded!.backswing).toBeGreaterThan(0.7);
    expect(recorder.state).toBe("idle");
  });

  it("ignores a hand that never goes back", () => {
    const recorder = new SwingRecorder();
    let recorded;
    for (let i = 0; i < 20; i++) {
      recorded = recorder.feed({ x: 700 + i, y: 500, t: i * 100 }) ?? recorded;
    }
    expect(recorded).toBeUndefined();
    expect(recorder.state).toBe("idle");
  });

  it("resets after a long gap", () => {
    const recorder = new SwingRecorder();
    recorder.feed({ x: 470, y: 500, t: 0 });
    recorder.feed({ x: 400, y: 500, t: 100 });
    expect(recorder.state).toBe("backswing");
    recorder.tick(2000);
    expect(recorder.state).toBe("idle");
  });

  it("plays a recording back in slow motion", () => {
    const recorder = new SwingRecorder();
    let recorded;
    for (const sample of demoSwingSamples(0.9, 0, 0)) {
      recorded = recorder.feed(sample) ?? recorded;
    }
    const playback = new SwingPlayback(recorded!, 2400);
    expect(playback.impactMs).toBeGreaterThan(0);
    const early = playback.sampleAt(0);
    const middle = playback.sampleAt(playback.impactMs);
    const end = playback.sampleAt(2400);
    expect(early.sample.x).toBeGreaterThan(BACKSWING_X - 5);
    expect(middle.impact).toBe(true);
    expect(end.done).toBe(true);
    expect(end.sample.x).toBeGreaterThan(GATE_X);
  });
});

describe("round", () => {
  const players = [
    { id: "a", name: "Ada", colour: "#f00" },
    { id: "b", name: "Ben", colour: "#0f0" },
  ];
  const holes = [
    { number: 1, par: 4, tee: vec3(0, 0, 0), pin: vec3(0, 0, -180) },
    { number: 2, par: 3, tee: vec3(0, 0, -200), pin: vec3(0, 0, -330) },
  ];

  it("puts the furthest player away", () => {
    const round = new GolfRound(players, holes);
    expect(round.active).toBe(0);
    round.beginShot();
    round.placeBall(vec3(0, 0, -120));
    round.advance();
    // Ada is 60 m from the pin, Ben is still on the tee at 180 m.
    expect(round.active).toBe(1);
    expect(round.scores[0]!.strokes).toBe(1);
  });

  it("counts penalties and closes a hole when everyone is done", () => {
    const round = new GolfRound(players, holes);
    round.beginShot();
    round.addPenalty();
    round.holeOut();
    round.advance();
    expect(round.active).toBe(1);
    round.beginShot();
    round.pickUp();
    expect(round.advance()).toBe("holeOver");
    expect(round.results).toHaveLength(1);
    expect(round.results[0]!.scores[0]!.strokes).toBe(1);
    expect(round.results[0]!.scores[0]!.penalties).toBe(1);
    expect(round.results[0]!.scores[1]!.pickedUp).toBe(true);
  });

  it("moves to the next hole and finishes", () => {
    const round = new GolfRound(players, holes);
    for (let i = 0; i < 2; i++) {
      for (let p = 0; p < 2; p++) {
        round.active = p;
        round.beginShot();
        round.holeOut();
      }
      round.advance();
      if (i === 0) {
        expect(round.phase).toBe("holeOver");
        round.nextHole();
        expect(round.holeIndex).toBe(1);
      }
    }
    expect(round.phase).toBe("finished");
    const snapshot = round.snapshot();
    expect(snapshot.holeCount).toBe(2);
    expect(snapshot.rows[0]!.holes).toEqual([1, 1]);
    expect(snapshot.rows[0]!.toPar).toBe(-5);
    expect(formatToPar(0)).toBe("E");
    expect(formatToPar(2)).toBe("+2");
    expect(formatToPar(-1)).toBe("-1");
  });

  it("pick-up threshold is inclusive", () => {
    const round = new GolfRound(players, holes, 3);
    round.beginShot();
    round.beginShot();
    round.beginShot();
    expect(round.shouldPickUp).toBe(true);
  });

  it("builds any number of players from the setup names", () => {
    const field = createRoundPlayers([" Ada ", "", "Ada", "Zed"]);
    expect(field).toHaveLength(4);
    expect(field[0]).toMatchObject({ id: "p1", name: "Ada" });
    expect(field[1]!.name).toBe("Player 2");
    expect(field[2]!.name).toBe("Ada");
    expect(new Set(field.map((player) => player.colour)).size).toBe(4);
    expect(sanitizeName("x".repeat(80), "Fallback")).toHaveLength(40);
    expect(sanitizeName("   ", "Fallback")).toBe("Fallback");
    expect(createRoundPlayers([])).toEqual([
      expect.objectContaining({ id: "p1", name: "Player 1" }),
    ]);
  });

  it("gives every player a turn in a four-ball round", () => {
    const four = createRoundPlayers(["Ada", "Ben", "Cal", "Dee"]);
    const round = new GolfRound(four, holes);
    expect(round.scores).toHaveLength(4);
    expect(round.balls).toHaveLength(4);
    for (let i = 0; i < 4; i++) {
      round.beginShot();
      // Land each shot nearer the pin so the next furthest player is away.
      round.placeBall(vec3(0, 0, -120 + i));
      round.advance();
      expect(round.scores.filter((score) => score.strokes > 0)).toHaveLength(
        i + 1,
      );
    }
  });
});

describe("default course", () => {
  it("bakes with trees and features", () => {
    const course = bakeCourse({
      ...DEFAULT_COURSE,
      bounds: { xMin: -90, xMax: 90, zMin: -130, zMax: 20 },
      holes: [DEFAULT_COURSE.holes[2]!],
      ponds: [],
      bunkers: [],
      maxTrees: 40,
    });
    expect(course.trees.length).toBeGreaterThan(0);
    expect(course.holes[0]!.length).toBeGreaterThan(150);
  });
});
