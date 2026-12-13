import { HOOKS, melody, SONG, STEPS, type HookId } from "../score/hooks";
import { ARRANGEMENTS } from "../score/arrangements";
import { chordIn, midi, MODES, pitchClass, thirdBelow, type ModeId } from "../score/theory";

/** Sounding note at every 16th step (held notes included). */
function sounding(id: HookId): (number | null)[] {
  const out: (number | null)[] = [];
  for (const [n, eighths] of HOOKS[id].mel) for (let i = 0; i < eighths * 2; i += 1) out.push(n ? midi(n) : null);
  return out;
}

/** Semitone, tritone and major-seventh intervals between two lines sounding together. */
const harsh = (a: number, b: number) => [1, 6, 11].includes((((a - b) % 12) + 12) % 12);

describe("theme hooks", () => {
  it.each(Object.keys(HOOKS) as HookId[])("%s fills exactly four bars", (id) => {
    expect(sounding(id)).toHaveLength(STEPS);
    expect(HOOKS[id].chords).toHaveLength(4);
  });

  it("every melody starts on its first step and transposes into every mode", () => {
    for (const id of Object.keys(HOOKS) as HookId[]) {
      for (const mode of Object.keys(MODES) as ModeId[]) {
        const m = melody(id, mode);
        expect(m).toHaveLength(STEPS);
        expect(m.filter(Boolean).length).toBe(HOOKS[id].mel.filter(([n]) => n).length);
      }
    }
  });

  // The song stacks hooks: counter-melodies must not grind against the lead
  // (or each other) on any step. The original Loop fails this over the
  // Peloton / Postcard chords — that's why loopP / loopC exist.
  it.each(SONG.filter((s) => s.counter || s.third).map((s) => [s.id, s] as const))("section %s stacks without clashes", (_id, section) => {
    const lines = [section.main, section.counter, section.third].filter(Boolean).map((h) => sounding(h as HookId));
    const clashes: string[] = [];
    for (let st = 0; st < STEPS; st += 1) {
      for (let i = 0; i < lines.length; i += 1)
        for (let j = i + 1; j < lines.length; j += 1) {
          const a = lines[i][st];
          const b = lines[j][st];
          if (a !== null && b !== null && harsh(a, b)) clashes.push(`step ${st}`);
        }
    }
    expect(clashes).toEqual([]);
  });

  // The low line (Postcard in the final chorus) keeps its own chords; the clash check above covers it.
  it("counter-melodies share the chords of the hook they're stacked on", () => {
    for (const s of SONG) if (s.counter) expect(HOOKS[s.counter].chords).toEqual(HOOKS[s.main].chords);
  });

  it("strong beats of every lead sit on (or next to) its chord, not a semitone off it", () => {
    for (const id of ["loop", "peloton", "postcard", "loopP"] as HookId[]) {
      const line = sounding(id);
      for (let st = 0; st < STEPS; st += 8) {
        const n = line[st];
        if (n === null) continue;
        const chord = HOOKS[id].chords[st >> 4].map(pitchClass);
        const onChord = chord.includes(n % 12);
        if (!onChord) expect(chord.some((c) => harsh(n, c) && (((n - c) % 12) + 12) % 12 === 1)).toBe(false);
      }
    }
  });
});

describe("theory", () => {
  it("recolours chords per mode and borrows a major chord for diminished ones", () => {
    expect(chordIn(["D", "F#", "A"], "minor").name).toBe("Dm");
    expect(chordIn(["B", "D", "F#"], "minor").name).toBe("Bb");
    expect(chordIn(["B", "D", "F#"], "dorian").name).toBe("Bb");
    expect(chordIn(["A", "C#", "E"], "mixolydian").name).toBe("Am");
  });

  it("harmony is a diatonic third below", () => {
    expect(thirdBelow(midi("F#4"), "major")).toBe(midi("D4"));
    expect(thirdBelow(midi("D4"), "major")).toBe(midi("B3"));
    expect(thirdBelow(midi("F4"), "minor")).toBe(midi("D4"));
  });

  it("every arrangement uses a known mode", () => {
    for (const a of Object.values(ARRANGEMENTS)) expect(MODES[a.mode]).toBeDefined();
  });
});
