import { describe, expect, it } from "vitest";
import {
  chooseCommentaryLine,
  commentaryLineCount,
  formatCommentary,
  parseToneText,
} from "./commentary";

describe("parseToneText", () => {
  it("splits phrases and applies pitch/rate annotations", () => {
    const segments = parseToneText(
      "[[pitch=1.2 rate=1.1 volume=0.8 pause=120]]That's pure!|Right at the pin.",
    );
    expect(segments).toHaveLength(2);
    expect(segments[0]).toEqual({
      text: "That's pure!",
      pitch: 1.2,
      rate: 1.1,
      volume: 0.8,
      pause: 120,
    });
    expect(segments[1]).toMatchObject({
      text: "Right at the pin.",
      pitch: 0.96,
      rate: 1,
    });
  });

  it("clamps extremes and ignores unknown directives", () => {
    const [segment] = parseToneText(
      "[[pitch=9 rate=0.1 volume=-2 sparkle=yes]]Down she goes.",
    );
    expect(segment!.pitch).toBe(2);
    expect(segment!.rate).toBe(0.5);
    expect(segment!.volume).toBe(0);
  });

  it("treats a bare annotation as plain text when there is nothing after it", () => {
    expect(parseToneText("[[pitch=1.1]]   ")).toEqual([]);
  });
});

describe("formatCommentary", () => {
  it("fills tournament context without leaving empty braces", () => {
    expect(
      formatCommentary("Hole {hole}, par {par}. {player} to tee off.", {
        hole: 3,
        par: 5,
        player: "Player 2",
      }),
    ).toBe("Hole 3, par 5. Player 2 to tee off.");
  });
});

describe("chooseCommentaryLine", () => {
  it("avoids repeating the previous line", () => {
    const previous = chooseCommentaryLine("holed", undefined, () => 0);
    expect(previous.length).toBeGreaterThan(0);
    for (let index = 0; index < commentaryLineCount("holed") * 2; index++) {
      expect(chooseCommentaryLine("holed", previous, () => 0.99)).not.toBe(
        previous,
      );
    }
  });
});
