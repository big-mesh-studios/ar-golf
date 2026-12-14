/**
 * Turn order and scoring. A round is a small state machine over the course's
 * holes; the renderer owns the bodies and cameras, and asks this who is away.
 */

import { distance2D, type Vec3 } from "./types";

export type RoundPhase = "aim" | "flight" | "holeOver" | "finished";

export interface RoundPlayer {
  readonly id: string;
  readonly name: string;
  /** A CSS colour for the HUD and the ball marker. */
  readonly colour: string;
}

/** Distinct, legible colours for the HUD, scorecard and ball markers. */
export const PLAYER_COLOURS = [
  "#7dd3fc",
  "#fbbf24",
  "#f472b6",
  "#a3e635",
  "#c084fc",
  "#fb923c",
  "#34d399",
  "#f87171",
] as const;

/** Trims a typed name to a scorecard-friendly length, with a fallback. */
export function sanitizeName(name: string, fallback: string): string {
  const trimmed = name.trim().slice(0, 40);
  return trimmed.length === 0 ? fallback : trimmed;
}

/**
 * Turns a list of names from the setup screen into round players. Order sets
 * the ids and colours, so any number of players works and an empty list still
 * yields a solo round.
 */
export function createRoundPlayers(names: readonly string[]): RoundPlayer[] {
  const list = names.length === 0 ? [""] : names;
  return list.map((name, index) => ({
    id: `p${index + 1}`,
    name: sanitizeName(name, `Player ${index + 1}`),
    colour: PLAYER_COLOURS[index % PLAYER_COLOURS.length]!,
  }));
}

export interface HoleSummary {
  readonly number: number;
  readonly par: number;
  readonly tee: Vec3;
  readonly pin: Vec3;
}

export interface PlayerHoleScore {
  strokes: number;
  penalties: number;
  holed: boolean;
  pickedUp: boolean;
}

export interface HoleResult {
  readonly holeNumber: number;
  readonly par: number;
  readonly scores: readonly PlayerHoleScore[];
}

export interface ScoreRow {
  readonly name: string;
  readonly colour: string;
  /** One entry per hole so far; null for a hole not started. */
  readonly holes: readonly (number | null)[];
  readonly totals: readonly number[];
  readonly total: number;
  readonly toPar: number;
}

export interface RoundSnapshot {
  readonly holeNumber: number;
  readonly par: number;
  readonly holeIndex: number;
  readonly holeCount: number;
  readonly active: number;
  readonly phase: RoundPhase;
  readonly current: readonly PlayerHoleScore[];
  readonly rows: readonly ScoreRow[];
  readonly toPar: number;
}

const emptyScore = (): PlayerHoleScore => ({
  strokes: 0,
  penalties: 0,
  holed: false,
  pickedUp: false,
});

export class GolfRound {
  holeIndex = 0;
  active = 0;
  phase: RoundPhase = "aim";
  balls: Vec3[] = [];
  scores: PlayerHoleScore[] = [];
  readonly results: HoleResult[] = [];

  constructor(
    readonly players: readonly RoundPlayer[],
    readonly holes: readonly HoleSummary[],
    readonly maxStrokes = 9,
  ) {
    if (players.length === 0) throw new Error("A round needs a player.");
    if (holes.length === 0) throw new Error("A round needs a hole.");
    this.beginHole();
  }

  get hole(): HoleSummary {
    return this.holes[this.holeIndex]!;
  }

  get currentPlayer(): RoundPlayer {
    return this.players[this.active]!;
  }

  get isFinished(): boolean {
    return this.phase === "finished";
  }

  get allDone(): boolean {
    return this.scores.every((score) => score.holed || score.pickedUp);
  }

  get currentStrokes(): number {
    const score = this.scores[this.active];
    return score === undefined ? 0 : score.strokes + score.penalties;
  }

  get shouldPickUp(): boolean {
    return this.currentStrokes >= this.maxStrokes;
  }

  beginHole(): void {
    const hole = this.hole;
    this.balls = this.players.map(() => ({ ...hole.tee }));
    this.scores = this.players.map(() => emptyScore());
    this.active = 0;
    this.phase = "aim";
  }

  /** Records the stroke that is about to be played. */
  beginShot(): void {
    this.scores[this.active]!.strokes += 1;
    this.phase = "flight";
  }

  addPenalty(count = 1): void {
    this.scores[this.active]!.penalties += Math.max(0, Math.floor(count));
  }

  placeBall(position: Vec3): void {
    this.balls[this.active] = { ...position };
  }

  holeOut(): void {
    this.scores[this.active]!.holed = true;
    this.scores[this.active]!.pickedUp = false;
    this.balls[this.active] = { ...this.hole.pin };
  }

  pickUp(): void {
    this.scores[this.active]!.pickedUp = true;
    this.scores[this.active]!.holed = false;
  }

  /** Finishes a flight: either continues the hole or closes it. */
  advance(): "continue" | "holeOver" | "finished" {
    if (!this.allDone) {
      this.active = this.furthestFromPin();
      this.phase = "aim";
      return "continue";
    }

    if (this.phase !== "holeOver" && this.phase !== "finished") {
      this.results.push({
        holeNumber: this.hole.number,
        par: this.hole.par,
        scores: this.scores.map((score) => ({ ...score })),
      });
      this.phase =
        this.holeIndex + 1 >= this.holes.length ? "finished" : "holeOver";
    }

    return this.phase === "finished" ? "finished" : "holeOver";
  }

  nextHole(): void {
    if (this.holeIndex + 1 >= this.holes.length) {
      this.phase = "finished";
      return;
    }
    this.holeIndex += 1;
    this.beginHole();
  }

  furthestFromPin(): number {
    let best = this.active;
    let bestDistance = -1;
    for (let i = 0; i < this.players.length; i++) {
      const score = this.scores[i]!;
      if (score.holed || score.pickedUp) continue;
      const distance = distance2D(this.balls[i]!, this.hole.pin);
      if (distance > bestDistance) {
        bestDistance = distance;
        best = i;
      }
    }
    return best;
  }

  snapshot(): RoundSnapshot {
    const rows: ScoreRow[] = this.players.map((player, index) => {
      const holes: (number | null)[] = this.results.map(
        (result) =>
          result.scores[index]!.strokes + result.scores[index]!.penalties,
      );
      const current = this.scores[index]!;
      const holeClosed = this.phase === "holeOver" || this.phase === "finished";
      if (!holeClosed) {
        const inProgress = current.strokes + current.penalties;
        if (inProgress > 0 || current.holed || current.pickedUp) {
          holes.push(inProgress);
        } else {
          holes.push(null);
        }
      }
      for (let i = holes.length; i < this.holes.length; i++) holes.push(null);

      const total = holes.reduce<number>((sum, value) => sum + (value ?? 0), 0);
      const playedPar = this.holes.reduce((sum, hole, holeIndexValue) => {
        const value = holes[holeIndexValue];
        return value === null ? sum : sum + hole.par;
      }, 0);

      return {
        name: player.name,
        colour: player.colour,
        holes,
        totals: holes.map((value) => value ?? 0),
        total,
        toPar: total - playedPar,
      };
    });

    return {
      holeNumber: this.hole.number,
      par: this.hole.par,
      holeIndex: this.holeIndex,
      holeCount: this.holes.length,
      active: this.active,
      phase: this.phase,
      current: this.scores.map((score) => ({ ...score })),
      rows,
      toPar: rows.reduce((sum, row) => sum + row.toPar, 0),
    };
  }
}

/** “+2”, “E”, “−1” — the way a scorecard says it. */
export const formatToPar = (value: number): string => {
  if (value === 0) return "E";
  return value > 0 ? `+${value}` : `${value}`;
};
