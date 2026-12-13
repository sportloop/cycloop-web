/**
 * Music theory helpers for the Cycloopia score. Everything is written in D
 * and recoloured by mode; notes are MIDI numbers. Pure, no audio.
 */

export type ModeId = "major" | "mixolydian" | "lydian" | "dorian" | "minor";

/** Offsets from D that each mode bends (D major degree → mode degree). */
export const MODES: Record<ModeId, { label: string; map: Partial<Record<number, number>> }> = {
  major: { label: "D major", map: {} },
  mixolydian: { label: "D Mixolydian", map: { 11: 10 } },
  lydian: { label: "D Lydian", map: { 5: 6 } },
  dorian: { label: "D Dorian", map: { 4: 3, 11: 10 } },
  minor: { label: "D minor", map: { 4: 3, 9: 8, 11: 10 } },
};

export const NOTE_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "G#", "A", "Bb", "B"];
const LETTER: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** "F#4" → 66. */
export function midi(name: string): number {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(name);
  if (!m) throw new Error(`Bad note: ${name}`);
  return LETTER[m[1]] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0) + 12 * (Number(m[3]) + 1);
}

/** Pitch class of a note letter ("F#" → 6). */
export const pitchClass = (name: string) => ((midi(`${name}4`) % 12) + 12) % 12;

export const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);

const offD = (m: number) => (((m - 2) % 12) + 12) % 12;

/** Recolour a D-major note into `mode`. */
export function inMode(m: number, mode: ModeId): number {
  const o = offD(m);
  const t = MODES[mode].map[o];
  return t === undefined ? m : m + (t - o);
}

export const scaleOf = (mode: ModeId) => [0, 2, 4, 5, 7, 9, 11].map((o) => MODES[mode].map[o] ?? o).sort((a, b) => a - b);

/** The diatonic third below `m` in `mode` (harmony voice). */
export function thirdBelow(m: number, mode: ModeId): number {
  const sc = scaleOf(mode);
  const o = offD(m);
  const i = sc.indexOf(o);
  if (i < 0) return m - 3;
  let t = i - 2;
  let oct = 0;
  if (t < 0) {
    t += 7;
    oct = -12;
  }
  return m - o + sc[t] + oct;
}

export type Chord = { name: string; bass: number; pad: number[] };

/** A triad (note letters, root first) in `mode`, voiced for pad (A3–G#4) and bass (D2–C#3). */
export function chordIn(names: readonly string[], mode: ModeId): Chord {
  const pcs = names.map((n) => inMode(60 + pitchClass(n), mode) % 12);
  const i1 = (pcs[1] - pcs[0] + 12) % 12;
  const i2 = (pcs[2] - pcs[1] + 12) % 12;
  // A diminished triad (e.g. Bm in Dorian) borrows the flat root instead: Bb major.
  if (i1 === 3 && i2 === 3) pcs[0] = (pcs[0] + 11) % 12;
  const q = (pcs[1] - pcs[0] + 12) % 12;
  return {
    name: NOTE_NAMES[pcs[0]] + (q === 3 ? "m" : ""),
    bass: 38 + ((pcs[0] - 2 + 12) % 12),
    pad: pcs.map((pc) => 57 + ((pc - 9 + 12) % 12)).sort((a, b) => a - b),
  };
}
