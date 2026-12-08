/** The four clubs in the bag, tuned to metre-scale distances. */

import type { Club, ClubId } from "./types";

export const CLUBS: readonly Club[] = [
  {
    id: "driver",
    name: "Driver",
    shortName: "DR",
    loftDegrees: 11.5,
    launchSpeed: 70.7,
    maxCarry: 224,
    spinFactor: 0.75,
    colour: "#7dd3fc",
  },
  {
    id: "iron7",
    name: "7 Iron",
    shortName: "7I",
    loftDegrees: 29,
    launchSpeed: 54.5,
    maxCarry: 142,
    spinFactor: 1.15,
    colour: "#86efac",
  },
  {
    id: "wedge",
    name: "Wedge",
    shortName: "PW",
    loftDegrees: 43,
    launchSpeed: 42,
    maxCarry: 96,
    spinFactor: 1.45,
    colour: "#fde68a",
  },
  {
    id: "putter",
    name: "Putter",
    shortName: "PT",
    loftDegrees: 0,
    launchSpeed: 16.5,
    maxCarry: 24,
    spinFactor: 0.15,
    colour: "#e2e8f0",
  },
];

export const clubById = (id: ClubId): Club =>
  CLUBS.find((club) => club.id === id) ?? CLUBS[0]!;

/** How far a full-power, straight shot carries, for the launch monitor. */
export const clubCarry = (club: Club, power: number): number =>
  Math.round(club.maxCarry * Math.max(0.2, Math.min(1, power)));
