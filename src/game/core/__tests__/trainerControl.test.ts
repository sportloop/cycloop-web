import { TrainerController, mapGrade, DEFAULT_TRAINER_SETTINGS } from "../trainerControl";

const frame = (grade: number, extra: Partial<Parameters<TrainerController["update"]>[1]> = {}) => ({
  mode: "sim" as const,
  grade,
  draft: 0,
  cda: 0.32,
  targetPower: null,
  ...extra,
});

describe("trainer control", () => {
  it("scales gradient by difficulty, descents further reduced", () => {
    const s = { ...DEFAULT_TRAINER_SETTINGS, difficulty: 0.5, descentScale: 0.5 };
    expect(mapGrade(0.1, s)).toBeCloseTo(5);
    expect(mapGrade(-0.08, s)).toBeCloseTo(-2);
    expect(mapGrade(0.1, { ...s, difficulty: 1 })).toBeCloseTo(10);
    expect(mapGrade(0.3, { ...s, difficulty: 1 })).toBe(20);
  });

  it("sends immediately, then rate limits to 1 Hz and dedupes", () => {
    const c = new TrainerController({ difficulty: 1 });
    const first = c.update(0, frame(0.05));
    expect(first).toMatchObject({ type: "simulation", grade: 5 });
    expect(c.update(500, frame(0.08))).toBeNull(); // too soon
    expect(c.update(1100, frame(0.08))).not.toBeNull(); // changed
    expect(c.update(2200, frame(0.08))).not.toBeNull(); // still easing toward 8%
  });

  it("eases sudden gradient changes rather than jolting", () => {
    const c = new TrainerController({ difficulty: 1 });
    c.update(0, frame(0));
    const cmd = c.update(1000, frame(0.1));
    expect(cmd!.type).toBe("simulation");
    const g = (cmd as { grade: number }).grade;
    expect(g).toBeGreaterThan(5);
    expect(g).toBeLessThan(10);
  });

  it("drafting lowers the wind resistance coefficient", () => {
    const c = new TrainerController();
    const a = c.update(0, frame(0)) as { cw: number };
    c.invalidate();
    const b = c.update(2000, frame(0, { draft: 0.3 })) as { cw: number };
    expect(b.cw).toBeLessThan(a.cw);
  });

  it("ERG mode sends target power and switches modes immediately", () => {
    const c = new TrainerController();
    c.update(0, frame(0.05));
    expect(c.update(100, frame(0.05, { mode: "erg", targetPower: 220 }))).toEqual({ type: "targetPower", watts: 220 });
    expect(c.update(700, frame(0.05, { mode: "erg", targetPower: 220 }))).toBeNull();
    expect(c.update(800, frame(0.05, { mode: "erg", targetPower: 250 }))).toEqual({ type: "targetPower", watts: 250 });
    expect(c.update(900, frame(0.05, { mode: "off" }))).toBeNull();
  });
});
