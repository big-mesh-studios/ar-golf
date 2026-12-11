/**
 * Game audio: Howler for the one-shot effects and buggy engine, plus browser
 * speech synthesis for commentary.
 *
 * Everything is lazy about autoplay. Howler is created up front so the Ogg
 * files decode while the level bakes, but playback waits for the first real
 * pointer or key gesture; commentary spoken before that gesture is held until
 * it happens. A muted game stays silent until the player asks for sound again.
 */

import { Howl, Howler } from "howler";
import type { ClubId } from "@ar-golf/engine";
import {
  chooseCommentaryLine,
  formatCommentary,
  parseToneText,
  type CommentaryContext,
  type CommentaryCue,
  type SpeechSegment,
} from "./commentary";

type SoundName =
  "swing" | "impact" | "ground" | "tree" | "applause" | "boo" | "engine";

const MUTE_KEY = "fairway-mirage:muted";

const clamp = (value: number, minimum: number, maximum: number): number =>
  Math.max(minimum, Math.min(maximum, value));

const readStoredMute = (): boolean => {
  try {
    return window.localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
};

const storeMute = (muted: boolean): void => {
  try {
    window.localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
  } catch {
    // Private mode and embedded webviews can refuse storage; muting still works
    // for this session.
  }
};

const pickVoice = (): SpeechSynthesisVoice | undefined => {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return undefined;
  }
  const voices = window.speechSynthesis.getVoices();
  if (voices.length === 0) return undefined;
  const preferred = [
    /daniel/i,
    /google uk english male/i,
    /rishi/i,
    /arthur/i,
    /alex/i,
    /google us english/i,
    /samantha/i,
  ];
  for (const pattern of preferred) {
    const match = voices.find(
      (voice) => voice.lang.startsWith("en") && pattern.test(voice.name),
    );
    if (match !== undefined) return match;
  }
  return voices.find((voice) => voice.lang.startsWith("en"));
};

export class GameAudio {
  private readonly sounds: Record<SoundName, Howl>;
  private muted = false;
  private unlocked = false;
  private enginePlaying = false;
  private engineRate = 0;
  private voice: SpeechSynthesisVoice | undefined;
  private speechToken = 0;
  private pendingCommentary:
    { cue: CommentaryCue; context: CommentaryContext } | undefined;
  private readonly lastLine = new Map<CommentaryCue, string>();

  /**
   * Resumes Howler and primes speech. Browsers only allow this inside a user
   * gesture, so the Start button calls it directly; the constructor also
   * installs one-shot listeners for players who jump straight into the game.
   */
  readonly unlock = (): void => {
    if (this.unlocked) return;
    this.unlocked = true;
    const context = Howler.ctx as AudioContext | undefined;
    if (context?.state === "suspended") void context.resume();
    this.voice = pickVoice();
    if (!this.muted && "speechSynthesis" in window) {
      // Some browsers only allow speech after one utterance created inside a
      // gesture. A silent primer convincingly satisfies that check.
      const primer = new SpeechSynthesisUtterance(" ");
      primer.volume = 0;
      window.speechSynthesis.speak(primer);
    }
    const pending = this.pendingCommentary;
    this.pendingCommentary = undefined;
    if (pending !== undefined) {
      this.commentary(pending.cue, pending.context);
    }
  };

  private readonly onVoicesChanged = (): void => {
    this.voice = pickVoice();
  };

  constructor() {
    this.muted = typeof window === "undefined" ? false : readStoredMute();
    this.sounds = {
      swing: this.createSound("swing"),
      impact: this.createSound("impact"),
      ground: this.createSound("ground"),
      tree: this.createSound("tree"),
      applause: this.createSound("applause"),
      boo: this.createSound("boo"),
      engine: this.createSound("engine", { loop: true, volume: 0 }),
    };

    if (typeof window !== "undefined") {
      window.addEventListener("pointerdown", this.unlock, {
        capture: true,
        once: true,
      });
      window.addEventListener("keydown", this.unlock, {
        capture: true,
        once: true,
      });
      window.addEventListener("touchstart", this.unlock, {
        capture: true,
        once: true,
      });
      if ("speechSynthesis" in window) {
        window.speechSynthesis.addEventListener(
          "voiceschanged",
          this.onVoicesChanged,
        );
        this.voice = pickVoice();
      }
    }
  }

  get isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    if (this.muted === muted) return;
    this.muted = muted;
    if (typeof window !== "undefined") storeMute(muted);
    if (muted) {
      this.stopEngine();
      this.cancelSpeech();
      this.pendingCommentary = undefined;
    }
  }

  toggleMuted(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  /** Club air whoosh, scheduled just before the slow-motion impact. */
  swing(power: number): void {
    const strength = clamp(power, 0, 1);
    this.play("swing", 0.9 + strength * 0.22, 0.32 + strength * 0.22);
  }

  /** Clubface meeting the ball. The putter is a lighter, brighter click. */
  impact(club: ClubId, power: number): void {
    const strength = clamp(power, 0, 1);
    const rate =
      club === "putter"
        ? 1.24
        : club === "wedge"
          ? 1.1
          : club === "iron7"
            ? 1.03
            : 0.95;
    this.play("impact", rate + strength * 0.04, 0.34 + strength * 0.38);
  }

  /** A bounce or landing, scaled from the ball's pre-step speed. */
  ground(speed: number): void {
    if (speed < 1.2) return;
    const strength = clamp(speed / 28, 0.08, 1);
    this.play("ground", 0.82 + strength * 0.5, 0.12 + strength * 0.54);
  }

  /** Wooden knock when the ball catches a trunk. */
  tree(speed: number): void {
    if (speed < 1) return;
    const strength = clamp(speed / 22, 0.1, 1);
    this.play("tree", 0.88 + strength * 0.34, 0.18 + strength * 0.58);
  }

  /** A ripple of applause for a holed putt or the end of the round. */
  applause(): void {
    this.play("applause", 1, 0.34);
  }

  /** The crowd's disappointment after a water ball, OB or a pick-up. */
  boo(): void {
    this.play("boo", 1, 0.3);
  }

  /**
   * Runs the buggy engine loop. Speed is in m/s; the unit idles at rate 0.62
   * and rises to about 1.17 at the buggy's 10 m/s top speed.
   */
  updateBuggy(driving: boolean, speed: number): void {
    if (this.muted || !driving) {
      this.stopEngine();
      return;
    }
    const engine = this.sounds.engine;
    if (!this.enginePlaying) {
      engine.play();
      this.enginePlaying = true;
      this.engineRate = 0;
    }
    const strength = clamp(speed / 10, 0, 1);
    const rate = 0.62 + strength * 0.55;
    if (Math.abs(rate - this.engineRate) > 0.008) {
      engine.rate(rate);
      this.engineRate = rate;
    }
    engine.volume(0.07 + strength * 0.14);
  }

  /**
   * Speaks one of the scripted commentary cues. Lines may contain the tone
   * annotations documented in `commentary.ts`.
   */
  commentary(cue: CommentaryCue, context: CommentaryContext = {}): void {
    if (this.muted || typeof window === "undefined") return;
    if (!("speechSynthesis" in window)) return;
    if (!this.unlocked) {
      this.pendingCommentary = { cue, context };
      return;
    }

    const previous = this.lastLine.get(cue);
    const line = chooseCommentaryLine(cue, previous);
    this.lastLine.set(cue, line);
    this.speak(parseToneText(formatCommentary(line, context)));
  }

  dispose(): void {
    if (typeof window !== "undefined") {
      window.removeEventListener("pointerdown", this.unlock, { capture: true });
      window.removeEventListener("keydown", this.unlock, { capture: true });
      window.removeEventListener("touchstart", this.unlock, { capture: true });
      if ("speechSynthesis" in window) {
        window.speechSynthesis.removeEventListener(
          "voiceschanged",
          this.onVoicesChanged,
        );
      }
    }
    this.cancelSpeech();
    for (const sound of Object.values(this.sounds)) {
      sound.stop();
      sound.unload();
    }
  }

  private createSound(
    name: SoundName,
    options: Partial<ConstructorParameters<typeof Howl>[0]> = {},
  ): Howl {
    return new Howl({
      src: [`./sounds/${name}.ogg`],
      preload: true,
      ...options,
      onloaderror: (_id, error) =>
        console.warn(`Could not load sounds/${name}.ogg`, error),
    });
  }

  private play(name: SoundName, rate: number, volume: number): void {
    if (this.muted) return;
    const sound = this.sounds[name];
    const id = sound.play();
    if (typeof id !== "number") return;
    sound.rate(rate, id);
    sound.volume(volume, id);
  }

  private stopEngine(): void {
    if (!this.enginePlaying) return;
    this.enginePlaying = false;
    this.engineRate = 0;
    this.sounds.engine.stop();
  }

  private speak(segments: readonly SpeechSegment[]): void {
    if (segments.length === 0 || this.muted) return;
    this.speechToken += 1;
    const token = this.speechToken;
    const synthesis = window.speechSynthesis;
    synthesis.cancel();
    this.voice ??= pickVoice();

    const speakAt = (index: number): void => {
      if (token !== this.speechToken || this.muted) return;
      const segment = segments[index];
      if (segment === undefined) return;
      const utterance = new SpeechSynthesisUtterance(segment.text);
      if (this.voice !== undefined) utterance.voice = this.voice;
      utterance.pitch = segment.pitch;
      utterance.rate = segment.rate;
      utterance.volume = segment.volume;
      utterance.onend = () => {
        if (token !== this.speechToken || this.muted) return;
        if (segment.pause > 0) {
          window.setTimeout(() => speakAt(index + 1), segment.pause);
        } else {
          speakAt(index + 1);
        }
      };
      utterance.onerror = () => {
        if (token === this.speechToken && !this.muted) speakAt(index + 1);
      };
      synthesis.speak(utterance);
    };
    speakAt(0);
  }

  private cancelSpeech(): void {
    this.speechToken += 1;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }
}
