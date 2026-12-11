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
  | "good"
  | "duff"
  | "bad"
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
    "That's away.|[[pitch=0.96]]{distance} metres from the tee.",
    "Down the middle.|[[pitch=1.0]]{distance} metres.",
    "That's in play.|[[pitch=0.98]]{distance} metres down the fairway.",
    "[[pitch=1.0]]Safe enough.|{distance} metres.",
    "No trouble there.|[[pitch=0.96]]{distance} metres from the tee.",
  ],
  big: [
    "[[pitch=1.16 rate=1.08]]Oh, that is crushed!|{distance} metres.",
    "[[pitch=1.2 rate=1.1]]He absolutely murdered that ball!|{distance} metres!",
    "[[pitch=1.14 rate=1.06]]Goodness gracious!|That went {distance} metres.",
    "[[pitch=1.18]]Somebody go get that ball!|{distance} metres!",
    "[[pitch=1.12 rate=1.06]]That is a monster!|{distance} metres from the tee.",
  ],
  good: [
    "[[pitch=1.08 rate=1.02]]Nice shot.|That's better.",
    "[[pitch=1.06]]There you go.|That's a good golf shot.",
    "[[pitch=1.1]]Oh, that's lovely.|[[pitch=0.98]]Much better.",
    "[[pitch=1.05]]Good. Very good.|Right where it needed to be.",
  ],
  close: [
    "[[pitch=1.12 rate=1.04]]That's stiff!|{distance} metres from the pin.",
    "[[pitch=1.1]]Oh, that's close.|Just {distance} metres left.",
    "[[pitch=1.14 rate=1.05]]What a shot!|{distance} metres from the cup.",
    "[[pitch=1.12]]He is dancing around that pin!|{distance} metres away.",
    "[[pitch=1.1]]That's a dart.|{distance} metres.",
  ],
  duff: [
    "[[pitch=0.86 rate=0.92]]Oh... he barely touched it.|That went {distance} metres.",
    "[[pitch=0.84 rate=0.9]]That was not good.|[[pitch=0.9]]Only {distance} metres.",
    "[[pitch=0.88]]He got a piece of it.|[[pitch=0.84 rate=0.92]]A very small piece.",
    "[[pitch=0.82 rate=0.9]]Oh dear.|{distance} metres. That's all.",
    "[[pitch=0.86 rate=0.92]]The ball has left the tee.|[[pitch=0.82]]Just about.",
  ],
  bad: [
    "[[pitch=0.86 rate=0.94]]That is... not where the hole is.",
    "[[pitch=0.84 rate=0.92]]Oh no.|[[pitch=0.9]]That is heading the wrong way.",
    "[[pitch=0.88]]Somebody's closer!|[[pitch=0.82 rate=0.9]]But not to the hole.",
    "[[pitch=0.84 rate=0.92]]What was that?|[[pitch=0.9]]The crowd is confused.",
    "[[pitch=0.86]]He's playing his own course out there.|[[pitch=0.9]]The hole is the other way.",
    "[[pitch=0.82 rate=0.9]]That was ambitious.|[[pitch=0.88]]And it did not pay off.",
  ],
  holed: [
    "[[pitch=1.24 rate=1.08]]It's in the hole!|[[pitch=1.1]]What a shot!",
    "[[pitch=1.2 rate=1.06]]He got it!|[[pitch=1.08]]Unbelievable!",
    "[[pitch=1.22]]In she goes!|[[pitch=1.02]]The crowd goes wild!",
    "[[pitch=1.18 rate=1.04]]Holed out!|[[pitch=0.98]]Take a bow.",
    "[[pitch=1.2]]Down it goes!|[[pitch=1.06]]That's why you play the game!",
  ],
  water: [
    "[[pitch=0.86 rate=0.92]]And it's wet.|[[pitch=0.9]]One-stroke penalty.",
    "[[pitch=0.84 rate=0.9]]Oh, that's in the water.|[[pitch=0.92]]That's going to cost him.",
    "[[pitch=0.88]]Splash.|[[pitch=0.84 rate=0.92]]Not the kind of splash you want.",
  ],
  ob: [
    "[[pitch=0.86 rate=0.92]]That's out of bounds.|[[pitch=0.9]]One-stroke penalty.",
    "[[pitch=0.84 rate=0.9]]Oh, he has sent that into the great unknown.|Out of bounds.",
    "[[pitch=0.88]]Gone.|[[pitch=0.84 rate=0.92]]Way gone. Out of bounds.",
  ],
  pickup: [
    "[[pitch=0.88 rate=0.94]]That's enough.|[[pitch=0.92]]Pick it up and move on.",
    "[[pitch=0.86]]Stroke limit.|[[pitch=0.9]]We've all seen enough.",
    "[[pitch=0.84 rate=0.92]]Let's just...|[[pitch=0.9]]pick that up.",
  ],
  holeOver: [
    "Hole {hole} is complete.|[[pitch=1.03]]{player} takes the turn.",
    "[[pitch=1.0]]That's the hole.|{player} leads the turn.",
    "[[pitch=1.02]]Hole {hole} in the books.|[[pitch=0.96]]{player} has the honour.",
  ],
  roundOver: [
    "[[pitch=1.08 rate=1.0]]That's the round.|Check the scorecard.",
    "[[pitch=1.05]]And that's a wrap.|[[pitch=0.96]]Have a look at the card.",
    "[[pitch=1.06]]That's the round.|[[pitch=0.98]]Mirage Links survives another day.",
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
