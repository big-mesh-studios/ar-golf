/**
 * Golf commentary script and its tiny tone-annotation language.
 *
 * Browser speech synthesis does not agree on SSML: Chrome reads some tags,
 * Firefox ignores most of them, and either way a stray `<prosody>` is often
 * spoken aloud. Instead, each phrase carries its own annotation and the game
 * speaks the phrases as separate utterances:
 *
 *     "[[pitch=1.18 rate=1.06]]That's pure!|{distance} metres from the pin."
 *
 * `|` starts a new utterance, and `[[key=value ...]]` sets its pitch, rate,
 * volume and the pause after it. That keeps the commentary expressive without
 * relying on markup the speech engine may not understand.
 */

export interface SpeechSegment {
  readonly text: string;
  readonly pitch: number;
  readonly rate: number;
  readonly volume: number;
  /** Milliseconds to wait before the next segment. */
  readonly pause: number;
}

export interface CommentaryContext {
  readonly hole?: number;
  readonly par?: number;
  readonly player?: string;
  readonly distance?: number;
}

export type CommentaryCue =
  | "holeStart"
  | "fairway"
  | "big"
  | "close"
  | "holed"
  | "water"
  | "ob"
  | "pickup"
  | "holeOver"
  | "roundOver"
  | "buggy";

const DEFAULT_SPEECH: Omit<SpeechSegment, "text"> = {
  pitch: 0.96,
  rate: 1,
  volume: 0.92,
  pause: 0,
};

const LINES: Record<CommentaryCue, readonly string[]> = {
  holeStart: [
    "Hole {hole}. Par {par}.|[[pitch=0.92 rate=0.96]]{player} to tee off.",
    "This is the {hole}th, a par {par}.|[[pitch=1.04]]{player} steps up.",
    "[[pitch=1.02]]Hole {hole}, par {par}.|Let's see how {player} plays it.",
    "Welcome to Mirage Links.|Hole {hole}, par {par}.|[[pitch=1.04]]{player} is away.",
  ],
  fairway: [
    "That's away safely.|[[pitch=0.95]]{distance} metres from the tee.",
    "Down the fairway.|[[pitch=1.02 rate=1.02]]Good, steady tempo.",
    "[[pitch=0.96]]A tidy strike.|{distance} metres.",
    "Right down the middle.|[[pitch=1.04]]Nice line.",
    "[[pitch=1.02]]That's a lovely strike.|It's sitting {distance} metres from the tee.",
    "Oh, that's on a string.|{distance} metres up the fairway.",
  ],
  big: [
    "[[pitch=1.14 rate=1.06]]Oh, that is flushed!|{distance} metres.",
    "[[pitch=1.12]]That's a big one!|{distance} metres from the tee.",
    "[[pitch=1.08 rate=1.04]]What a strike.|{distance} metres.",
    "[[pitch=1.16 rate=1.06]]He's absolutely launched it!|{distance} metres!",
    "[[pitch=1.1]]That's out of the screws!|{distance} metres.",
  ],
  close: [
    "[[pitch=1.1 rate=1.03]]That's stiff!|{distance} metres from the pin.",
    "[[pitch=1.08]]Great approach.|Just {distance} metres left.",
    "[[pitch=1.12]]Oh, that's close.|{distance} metres away.",
    "[[pitch=1.12]]Be the right club!|[[pitch=1.04]]It is. {distance} metres.",
    "[[pitch=1.1]]That is a dart.|{distance} metres from the cup.",
  ],
  holed: [
    "[[pitch=1.2 rate=1.05]]It's in the hole!|[[pitch=1.05]]What a shot!",
    "[[pitch=1.18]]In she goes!|[[pitch=1.02]]That is a beauty.",
    "[[pitch=1.16 rate=1.04]]Holed out!|[[pitch=0.98]]Take a bow.",
    "[[pitch=1.22]]Get in the hole!|[[pitch=1.08]]Oh, that's magic.",
    "[[pitch=1.18]]Never in doubt!|[[pitch=1.0]]What a putt.",
  ],
  water: [
    "[[pitch=0.88 rate=0.94]]That's wet.|[[pitch=0.92]]One-stroke penalty.",
    "[[pitch=0.9]]Into the water, I'm afraid.|Take the drop on the rim.",
    "[[pitch=0.86]]Oh no, that's wet.|[[pitch=0.92]]Penalty stroke.",
  ],
  ob: [
    "[[pitch=0.88 rate=0.94]]That's out of bounds.|[[pitch=0.92]]One-stroke penalty.",
    "[[pitch=0.9]]Out of bounds.|Replay the shot from where it started.",
    "[[pitch=0.86]]That's gone out of bounds.|[[pitch=0.92]]One-stroke penalty.",
  ],
  pickup: [
    "[[pitch=0.9 rate=0.95]]That's the maximum.|We'll pick up and move on.",
    "[[pitch=0.92]]Stroke limit reached.|On to the next one.",
    "[[pitch=0.88]]We'll wave the white flag on that one.|[[pitch=0.94]]Pick it up.",
  ],
  holeOver: [
    "Hole {hole} is complete.|[[pitch=1.03]]{player} takes the turn.",
    "[[pitch=1.0]]That's the hole.|{player} leads the turn.",
    "[[pitch=1.02]]Hole {hole} in the books.|[[pitch=0.96]]{player} has the honour.",
  ],
  roundOver: [
    "[[pitch=1.08 rate=1.0]]That's the round.|Check the scorecard.",
    "[[pitch=1.05]]And that's a wrap.|[[pitch=0.96]]Have a look at the card.",
    "[[pitch=1.06]]That's the round.|[[pitch=0.98]]Mirage Links is conquered. Or survived.",
    "[[pitch=1.02]]Scorecards, please.|[[pitch=0.96]]That's the round.",
  ],
  buggy: [
    "Hop in.|[[pitch=1.04]]Let's go and find that ball.",
    "[[pitch=1.02]]Buggy time.|[[pitch=0.96]]Hold on.",
    "[[pitch=1.0]]Right, let's go.|[[pitch=1.04]]We've got a ball to find.",
  ],
};

const clamp = (value: number, minimum: number, maximum: number): number =>
  Math.max(minimum, Math.min(maximum, value));

/**
 * Parses annotation markup into timed speech segments. Unknown annotations are
 * ignored, so old commentary keeps working when a new directive is added.
 */
export const parseToneText = (text: string): SpeechSegment[] =>
  text
    .split("|")
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => {
      let payload = part;
      const segment = { ...DEFAULT_SPEECH, text: "" };
      const annotation = /^\[\[([^\]]*)\]\]\s*/.exec(payload);
      if (annotation !== null) {
        payload = payload.slice(annotation[0].length).trim();
        for (const token of annotation[1]!.split(/[\s,]+/)) {
          const [key, raw] = token.split("=");
          const value = Number(raw);
          if (!Number.isFinite(value)) continue;
          switch (key) {
            case "pitch":
              segment.pitch = clamp(value, 0.5, 2);
              break;
            case "rate":
              segment.rate = clamp(value, 0.5, 2);
              break;
            case "volume":
              segment.volume = clamp(value, 0, 1);
              break;
            case "pause":
              segment.pause = clamp(value, 0, 2000);
              break;
          }
        }
      }
      return { ...segment, text: payload };
    })
    .filter((segment) => segment.text.length > 0);

export const formatCommentary = (
  template: string,
  context: CommentaryContext,
): string =>
  template
    .replace(/\{(\w+)\}/g, (_match, key: string) => {
      const value = context[key as keyof CommentaryContext];
      return value === undefined ? "" : String(value);
    })
    .replace(/\s{2,}/g, " ")
    .trim();

/**
 * Picks a line for a cue, avoiding the immediately previous line when there is
 * more than one choice. The random source is injectable for tests.
 */
export const chooseCommentaryLine = (
  cue: CommentaryCue,
  previous?: string,
  random: () => number = Math.random,
): string => {
  const lines = LINES[cue];
  const choices =
    previous !== undefined && lines.length > 1
      ? lines.filter((line) => line !== previous)
      : lines;
  const index = Math.min(
    choices.length - 1,
    Math.max(0, Math.floor(random() * choices.length)),
  );
  return choices[index]!;
};

export const commentaryLineCount = (cue: CommentaryCue): number =>
  LINES[cue].length;
