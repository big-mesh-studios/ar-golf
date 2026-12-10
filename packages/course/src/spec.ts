/**
 * The shipped course. Change this file to design a different eighteen (or three).
 *
 * Every length is in metres: a hole is ~170–300 m, a fairway is ~30 m wide, a
 * green is ~22 m across, and the 40 m chunks are a convenient meshing unit.
 */

import type { CourseSpec } from "./types";

export const DEFAULT_COURSE: CourseSpec = {
  seed: 20261208,
  name: "Mirage Links",
  // Rough padding around the three holes. The tee row sits at z = 0, the
  // farthest pin at z = -302, and the outermost pins at x = ±176, so this
  // leaves ~80 m behind the tees, ~140 m beyond the far green and ~145 m to
  // either side. The extra rough keeps the boundary out of the playable view.
  bounds: {
    xMin: -320,
    xMax: 320,
    zMin: -440,
    zMax: 80,
  },
  height: {
    seed: 20261208,
    base: 9,
    amplitude: 15,
    frequency: 0.0075,
    octaves: 4,
    designFrequency: 0.0028,
    designAmplitude: 5,
    designOctaves: 3,
    flats: {
      seed: 7411,
      cell: 54,
      threshold: -0.05,
      edge: 0.2,
      plateauFrequency: 0.0016,
      plateauOctaves: 2,
    },
  },
  holes: [
    {
      number: 1,
      par: 4,
      name: "Cedar Bend",
      tee: { x: -170, z: 0 },
      pin: { x: -176, z: -282 },
      dogleg: 30,
      fairwayHalfWidth: 17,
      greenRadius: 12,
      teeRadius: 6,
    },
    {
      number: 2,
      par: 4,
      name: "Mirage Reach",
      tee: { x: 0, z: 0 },
      pin: { x: 8, z: -302 },
      dogleg: -26,
      fairwayHalfWidth: 16,
      greenRadius: 11,
      teeRadius: 6,
    },
    {
      number: 3,
      par: 3,
      name: "Island Short",
      tee: { x: 170, z: 0 },
      pin: { x: 176, z: -168 },
      dogleg: 12,
      fairwayHalfWidth: 15,
      greenRadius: 13,
      teeRadius: 5.5,
    },
  ],
  ponds: [
    { x: -112, z: -172, rx: 22, rz: 14 },
    { x: -58, z: -208, rx: 18, rz: 26 },
    { x: 142, z: -104, rx: 16, rz: 12 },
  ],
  bunkers: [
    { x: -150, z: -275, rx: 9, rz: 6, depth: 0.65 },
    { x: -190, z: -262, rx: 7, rz: 5, depth: 0.5 },
    { x: 20, z: -292, rx: 8, rz: 6, depth: 0.6 },
    { x: -18, z: -280, rx: 6, rz: 5, depth: 0.5 },
    { x: 188, z: -158, rx: 7, rz: 5, depth: 0.5 },
    { x: 152, z: -172, rx: 6, rz: 4, depth: 0.45 },
    { x: -135, z: -120, rx: 6, rz: 4, depth: 0.4 },
    { x: 30, z: -90, rx: 7, rz: 5, depth: 0.4 },
    { x: 185, z: -70, rx: 5, rz: 4, depth: 0.35 },
  ],
  chunkSize: 40,
  lodSteps: [2, 4, 8],
  treeSeed: 99173,
  maxTrees: 2800,
};
