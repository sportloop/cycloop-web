import { RemoteRiderController } from "../controllers";
import { computeDraft } from "../drafting";
import { SegmentTracker } from "../segments";
import { createRiderState } from "../types";

const profile = {
  id: "r",
  name: "Remote",
  kind: "remote" as const,
  weight: 70,
  height: 175,
  appearance: { jersey: "#fff", accent: "#000", skin: "#000", bike: "#000" },
};

describe("RemoteRiderController", () => {
  it("interpolates between snapshots in the past", () => {
    const c = new RemoteRiderController(profile, "x");
    c.push({ ...createRiderState("r", "x", 100), speed: 10, time: 1 }, 1000);
    c.push({ ...createRiderState("r", "x", 110), speed: 10, time: 2 }, 2000);
    c.sampleAt(1500);
    expect(c.state.distance).toBeCloseTo(105);
  });

  it("dead-reckons briefly when packets are late, then holds", () => {
    const c = new RemoteRiderController(profile, "x");
    c.push({ ...createRiderState("r", "x", 100), speed: 10, time: 1 }, 1000);
    c.sampleAt(1500);
    expect(c.state.distance).toBeCloseTo(105);
    c.sampleAt(5000);
    expect(c.state.distance).toBeCloseTo(110); // capped at 1 s extrapolation
  });

  it("ignores out-of-order packets", () => {
    const c = new RemoteRiderController(profile, "x");
    c.push({ ...createRiderState("r", "x", 100), time: 5 }, 1000);
    c.push({ ...createRiderState("r", "x", 50), time: 4 }, 1100);
    c.sampleAt(1050);
    expect(c.state.distance).toBe(100);
  });
});

describe("drafting", () => {
  const me = createRiderState("me", "x", 100, 0);
  it("is strongest right behind a wheel and fades with gap", () => {
    const close = computeDraft(me, [createRiderState("a", "x", 101.5, 0)], 1000);
    const far = computeDraft(me, [createRiderState("a", "x", 108, 0)], 1000);
    expect(close).toBeGreaterThan(far);
    expect(far).toBeGreaterThan(0);
  });
  it("needs lateral alignment and doesn't come from riders behind", () => {
    expect(computeDraft(me, [createRiderState("a", "x", 102, 3)], 1000)).toBe(0);
    expect(computeDraft(me, [createRiderState("a", "x", 98, 0)], 1000)).toBe(0);
  });
  it("works across the start/finish line", () => {
    const atEnd = createRiderState("me", "x", 999, 0);
    expect(computeDraft(atEnd, [createRiderState("a", "x", 1001.5, 0)], 1000)).toBeGreaterThan(0);
  });
});

describe("SegmentTracker", () => {
  it("times an effort and flags PBs, lap after lap", () => {
    const t = new SegmentTracker([{ id: "s", name: "S", kind: "climb", start: 100, end: 200 }], 1000, () => 60000);
    expect(t.update(50, 0)).toEqual([]);
    t.update(150, 10000);
    expect(t.current(150, 12000)?.remaining).toBeCloseTo(50);
    const [effort] = t.update(250, 40000);
    expect(effort).toMatchObject({ segmentId: "s", elapsed: 30000, isPersonalBest: true });
    t.update(1150, 100000);
    const [lap2] = t.update(1210, 200000);
    expect(lap2.elapsed).toBe(100000);
    expect(lap2.isPersonalBest).toBe(false);
  });
});
