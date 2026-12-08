/**
 * Turns Mirage's object list into one swing hand.
 *
 * Mirage is a language-model detector, so the names are not a fixed class
 * list. We look for hand-ish words first, average the boxes if there are
 * several, and fall back to the lower corners of the largest person box. The
 * fallback is what keeps the game usable when the model sees a golfer but calls
 * the hands something we did not predict.
 */

import type {
  HandSample,
  ImageBox,
  MirageDetection,
  MirageObject,
} from "./types";

const HAND_WORDS = new Set([
  "hand",
  "hands",
  "wrist",
  "wrists",
  "palm",
  "palms",
  "fist",
  "fists",
  "arm",
  "arms",
  "glove",
  "gloves",
]);

const PERSON_WORDS = new Set([
  "person",
  "people",
  "golfer",
  "player",
  "man",
  "woman",
  "human",
  "athlete",
]);

const clamp = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, value));

const normaliseBox = (box: ImageBox): ImageBox => {
  const flip = box.every((value) => value >= 0 && value <= 1);
  const scale = flip ? 1000 : 1;
  const x1 = clamp(box[0] * scale, 0, 1000);
  const y1 = clamp(box[1] * scale, 0, 1000);
  const x2 = clamp(box[2] * scale, 0, 1000);
  const y2 = clamp(box[3] * scale, 0, 1000);
  return [
    Math.min(x1, x2),
    Math.min(y1, y2),
    Math.max(x1, x2),
    Math.max(y1, y2),
  ];
};

/**
 * Reads the shapes a JSON record is likely to use. The worker already parses
 * the model, but exported captures and tests use the raw array, so this is
 * deliberately forgiving rather than typed to one producer.
 */
export const readObjects = (value: unknown): MirageObject[] => {
  if (!Array.isArray(value)) return [];
  const objects: MirageObject[] = [];

  for (const item of value) {
    if (item === null || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const name =
      typeof record.name === "string"
        ? record.name
        : typeof record.label === "string"
          ? record.label
          : "";
    if (name === "") continue;

    let box: ImageBox | undefined;
    if (Array.isArray(record.box) && record.box.length >= 4) {
      box = record.box.slice(0, 4).map(Number) as unknown as ImageBox;
    } else if (Array.isArray(record.bbox) && record.bbox.length >= 4) {
      box = record.bbox.slice(0, 4).map(Number) as unknown as ImageBox;
    } else if (typeof record.x === "number" && typeof record.y === "number") {
      const w = typeof record.w === "number" ? record.w : 0;
      const h = typeof record.h === "number" ? record.h : 0;
      box = [record.x, record.y, record.x + w, record.y + h];
    }

    if (
      box === undefined ||
      box.some((coordinate) => !Number.isFinite(coordinate))
    ) {
      continue;
    }

    const score =
      typeof record.score === "number" && Number.isFinite(record.score)
        ? record.score
        : 0.5;

    objects.push({
      name,
      score,
      box: normaliseBox(box),
      position:
        typeof record.position === "string" ? record.position : undefined,
    });
  }

  return objects;
};

const averageBox = (
  objects: readonly MirageObject[],
  mirror: boolean,
): Omit<HandSample, "t" | "rawNames" | "direct"> => {
  let x1 = 0;
  let y1 = 0;
  let x2 = 0;
  let y2 = 0;
  let score = 0;

  for (const object of objects) {
    const box = object.box;
    x1 += mirror ? 1000 - box[2] : box[0];
    x2 += mirror ? 1000 - box[0] : box[2];
    y1 += box[1];
    y2 += box[3];
    score += object.score;
  }

  const n = objects.length;
  return {
    x: (x1 + x2) / (2 * n),
    y: (y1 + y2) / (2 * n),
    w: (x2 - x1) / n,
    h: (y2 - y1) / n,
    score: score / n,
  };
};

const distanceTo = (
  sample: { x: number; y: number },
  previous?: { x: number; y: number },
): number =>
  previous === undefined
    ? 0
    : Math.hypot(sample.x - previous.x, sample.y - previous.y);

/**
 * Extracts the hand a swing should follow. Coordinates are mirrored, so a hand
 * moving to the player's right moves right in the game and crosses the gate in
 * the same direction as the on-screen tracker.
 */
export const extractHand = (
  detection: MirageDetection,
  previous?: HandSample,
): HandSample | undefined => {
  const hands = detection.objects.filter((object) =>
    HAND_WORDS.has(object.name.toLowerCase().trim()),
  );
  const mirror = true;

  if (hands.length > 0) {
    const box = averageBox(hands, mirror);
    return {
      ...box,
      t: detection.t,
      rawNames: [...new Set(hands.map((object) => object.name))],
      direct: true,
    };
  }

  const people = detection.objects.filter((object) =>
    PERSON_WORDS.has(object.name.toLowerCase().trim()),
  );
  if (people.length === 0) return undefined;

  const person = people.reduce((largest, object) => {
    const area =
      (object.box[2] - object.box[0]) * (object.box[3] - object.box[1]);
    const bestArea =
      (largest.box[2] - largest.box[0]) * (largest.box[3] - largest.box[1]);
    return area > bestArea ? object : largest;
  }, people[0]!);

  const [bx1, by1, bx2, by2] = person.box;
  const width = Math.max(1, bx2 - bx1);
  const height = Math.max(1, by2 - by1);
  const left = { x: bx1 + width * 0.3, y: by1 + height * 0.74 };
  const right = { x: bx2 - width * 0.3, y: by1 + height * 0.74 };
  const previousMirrored =
    previous === undefined ? undefined : { x: previous.x, y: previous.y };

  const options = [left, right].map((point) => ({
    x: 1000 - point.x,
    y: point.y,
  }));
  const chosen =
    previousMirrored === undefined
      ? options[0]!
      : distanceTo(options[0]!, previousMirrored) <=
          distanceTo(options[1]!, previousMirrored)
        ? options[0]!
        : options[1]!;

  return {
    ...chosen,
    w: width * 0.22,
    h: height * 0.12,
    score: person.score,
    t: detection.t,
    rawNames: [person.name],
    direct: false,
  };
};

/** A short label for the HUD's PiP, describing where the sample came from. */
export const describeSample = (sample: HandSample): string =>
  sample.direct
    ? `hand: ${sample.rawNames.join(", ")}`
    : `person fallback: ${sample.rawNames.join(", ")}`;
