import { inMode, midi, type ModeId } from "./theory";

/**
 * The Cycloopia theme: three hooks in D over shared chords, each four bars of
 * 4/4. Melodies are [note, eighths]; null is a rest. Overview: docs/cycloopia-audio.md.
 *
 * A "The Loop" is the verse, B "Peloton" the chorus, C "Postcard" the bridge.
 * The final chorus stacks all three. The Loop clashes with the other two's
 * chords in bars 2–3, so it has counter-melody versions (`loopP`, `loopC`)
 * bent to fit; `__tests__/score.test.ts` keeps every stack clash-free.
 */

export type HookId = "loop" | "peloton" | "postcard" | "loopP" | "loopC";
export type DrumStyle = "motorik" | "stomp" | "funk" | "synthwave" | "brush" | "frame" | "island" | "none";
export type VoiceType = "synth" | "saw" | "brass" | "rhodes" | "pluck" | "harp" | "flute" | "whistle" | "steelpan" | "bell";

export type Hook = {
  name: string;
  /** Home arrangement: lead voice and drums when a region says "hook". */
  lead: VoiceType;
  drums: DrumStyle;
  chords: readonly (readonly [string, string, string])[];
  mel: readonly (readonly [string | null, number])[];
};

const D = ["D", "F#", "A"] as const;
const G = ["G", "B", "D"] as const;
const Bm = ["B", "D", "F#"] as const;
const Em = ["E", "G", "B"] as const;
const A = ["A", "C#", "E"] as const;

export const HOOKS: Record<HookId, Hook> = {
  loop: {
    name: "The Loop",
    lead: "synth",
    drums: "motorik",
    chords: [D, Bm, G, A],
    mel: [
      ["D4", 2], ["E4", 1], ["F#4", 1], ["A4", 4],
      ["B4", 3], ["A4", 1], ["F#4", 4],
      ["G4", 2], ["F#4", 1], ["E4", 1], ["D4", 2], ["E4", 2],
      ["E4", 4], [null, 2], ["A3", 2],
    ],
  },
  peloton: {
    name: "Peloton",
    lead: "brass",
    drums: "stomp",
    chords: [D, G, Bm, A],
    mel: [
      ["A4", 2], ["A4", 1], ["B4", 1], ["A4", 2], ["F#4", 2],
      ["G4", 2], ["G4", 1], ["A4", 1], ["G4", 2], ["D4", 2],
      ["F#4", 2], ["F#4", 1], ["G4", 1], ["F#4", 2], ["D4", 2],
      ["E4", 3], ["F#4", 1], ["E4", 2], ["C#4", 2],
    ],
  },
  postcard: {
    name: "Postcard",
    lead: "whistle",
    drums: "island",
    chords: [D, Em, G, A],
    mel: [
      ["F#4", 1], ["A4", 1], [null, 1], ["A4", 1], ["B4", 1], ["A4", 1], ["F#4", 2],
      ["E4", 1], ["G4", 1], [null, 1], ["G4", 1], ["A4", 1], ["G4", 1], ["E4", 2],
      ["D4", 1], ["E4", 1], ["F#4", 1], ["A4", 1], ["B4", 2], ["A4", 2],
      ["F#4", 1], ["E4", 1], ["D4", 1], ["E4", 3], [null, 2],
    ],
  },
  loopP: {
    name: "The Loop (over Peloton)",
    lead: "bell",
    drums: "motorik",
    chords: [D, G, Bm, A],
    mel: [
      ["D4", 2], ["E4", 1], ["F#4", 1], ["A4", 4],
      ["B4", 3], ["A4", 1], ["G4", 4],
      ["F#4", 2], ["E4", 1], ["D4", 1], ["D4", 2], ["E4", 2],
      ["E4", 4], [null, 2], ["A3", 2],
    ],
  },
  loopC: {
    name: "The Loop (over Postcard)",
    lead: "bell",
    drums: "motorik",
    chords: [D, Em, G, A],
    mel: [
      ["D4", 2], ["E4", 1], ["F#4", 1], ["A4", 4],
      ["B4", 3], ["A4", 1], ["G4", 4],
      ["G4", 2], ["F#4", 1], ["E4", 1], ["D4", 2], ["B4", 2],
      ["E4", 4], [null, 2], ["A3", 2],
    ],
  },
};

/** Sixteenth-note steps in one pass of a hook (4 bars). */
export const STEPS = 64;

export type Note = { midi: number; /** sixteenths */ len: number };

const melCache = new Map<string, (Note | null)[]>();

/** A hook as 64 sixteenth steps (a note where one starts), recoloured into `mode`. */
export function melody(id: HookId, mode: ModeId): (Note | null)[] {
  const key = `${id}:${mode}`;
  let out = melCache.get(key);
  if (out) return out;
  out = new Array(STEPS).fill(null);
  let pos = 0;
  for (const [n, eighths] of HOOKS[id].mel) {
    if (n) out[pos] = { midi: inMode(midi(n), mode), len: eighths * 2 };
    pos += eighths * 2;
  }
  melCache.set(key, out);
  return out;
}

// ---------------------------------------------------------------- song form

export type SectionId = "intro" | "v1" | "v2" | "c1" | "c2" | "b1" | "b2" | "f" | "outro";

export type Section = {
  id: SectionId;
  label: string;
  /** Lead melody (and its chords). */
  main: HookId;
  /** High counter-melody (bells, +1 octave). */
  counter?: HookId;
  /** Low line (pluck, −1 octave). */
  third?: HookId;
  /** Zone the section plays at in the linear song. */
  energy: 1 | 2 | 3 | 4 | 5;
  /** Semitones up (the final chorus's key change). */
  key?: number;
  /** Lead plays only its first bar (intro teaser). */
  teaser?: boolean;
  /** Final section: no drums, bell at the end. */
  end?: boolean;
};

export const SONG: readonly Section[] = [
  { id: "intro", label: "Intro", main: "loop", energy: 2, teaser: true },
  { id: "v1", label: "Verse · The Loop", main: "loop", energy: 3 },
  { id: "v2", label: "Verse · The Loop", main: "loop", energy: 4 },
  { id: "c1", label: "Chorus · Peloton", main: "peloton", energy: 4 },
  { id: "c2", label: "Chorus · Peloton + Loop", main: "peloton", counter: "loopP", energy: 5 },
  { id: "b1", label: "Bridge · Postcard", main: "postcard", energy: 3 },
  { id: "b2", label: "Bridge · Postcard + Loop", main: "postcard", counter: "loopC", energy: 4 },
  { id: "f", label: "Final chorus", main: "peloton", counter: "loopP", third: "postcard", energy: 5, key: 2 },
  { id: "outro", label: "Outro", main: "loop", energy: 2, end: true },
];

export const sectionById = (id: SectionId) => SONG.find((s) => s.id === id)!;
