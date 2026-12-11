import { getWorld, naturalHeight } from "../island";
import { NODE } from "../mainlandLayout";
import { regionAt } from "../regions";
import { HOLLOWPINE_JUNCTIONS as HJ, HOLLOWPINE_ROADS as HR, suspensionFrame } from "../roads/hollowpine";
import { HOLLOWPINE_ROUTE_IDS } from "../routes/hollowpine";
import { HP, LAKES, SUSPENSION } from "../terrain/hollowpine";

describe("Hollowpine", () => {
  const world = getWorld();
  const edge = (id: string) => world.roads.edge(id)!;
  const maxGrade = (id: string) => {
    const L = edge(id).line;
    let m = 0;
    for (let i = 1; i < L.count; i += 1) m = Math.max(m, Math.abs(L.ys[i] - L.ys[i - 1]) / L.step);
    return m;
  };

  it("is its own streamed region, an island off the mainland", () => {
    expect(regionAt(HP.centre[0], HP.centre[1])?.id).toBe("hollowpine");
    expect(naturalHeight(HP.centre[0], HP.centre[1])).toBeGreaterThan(20);
    // Sea between the mainland and the island under the suspension bridge, and in the Narrows.
    const mid = (SUSPENSION.southTower + SUSPENSION.northTower) / 2;
    const [dx, dz] = SUSPENSION.dir;
    expect(naturalHeight(SUSPENSION.a[0] + dx * mid, SUSPENSION.a[1] + dz * mid)).toBeLessThan(-5);
    expect(naturalHeight(-1560, -13660)).toBeLessThan(-2);
    // Lakes hold water below the surrounding land.
    for (const l of LAKES) expect(naturalHeight(l.x, l.z)).toBeLessThan(l.level - 1);
  });

  it("carries the suspension bridge deck high over the sea, with a hump at mid-span", () => {
    const e = edge(HR.bridge);
    expect(e.bridges.length).toBeGreaterThan(0);
    const L = e.line;
    let atTowers = 0;
    let top = 0;
    for (let i = 0; i < L.count; i += 1) {
      const s = suspensionFrame(L.xs[i], L.zs[i]).s;
      if (Math.abs(s - SUSPENSION.southTower) < 5) atTowers = L.ys[i];
      if (s > SUSPENSION.southTower && s < SUSPENSION.northTower) top = Math.max(top, L.ys[i]);
    }
    expect(atTowers).toBeGreaterThan(SUSPENSION.deck - 2);
    expect(top).toBeGreaterThan(atTowers + 2.5);
    expect(maxGrade(HR.bridge)).toBeLessThan(0.06);
  });

  it("crosses the Narrows on a stone bridge high above the strait", () => {
    const e = edge(HR.narrows);
    expect(e.surface).toBe("cobble");
    const L = e.line;
    let gap = 0;
    for (let i = 0; i < L.count; i += 1) gap = Math.max(gap, L.ys[i] - naturalHeight(L.xs[i], L.zs[i]));
    expect(gap).toBeGreaterThan(60);
  });

  it("keeps roads within their grades (gravel has its punchy ramps)", () => {
    expect(maxGrade(HR.pinewood)).toBeLessThan(0.09);
    expect(maxGrade(HR.shore)).toBeLessThan(0.11);
    expect(maxGrade(HR.logging)).toBeGreaterThan(0.1);
    expect(maxGrade(HR.logging)).toBeLessThan(0.16);
    expect(edge(HR.logging).surface).toBe("gravel");
  });

  it("joins the network with no dead ends (crossroads at H2 and JW, tees at Wf and A)", () => {
    const tees = world.roads.tees;
    const near = (p: readonly [number, number], r = 60) => tees.filter((t) => Math.hypot(t.mx - p[0], t.mz - p[1]) < r);
    expect(near(HJ.H2).length).toBe(2);
    expect(near(HJ.JW).length).toBe(2);
    expect(near(NODE.A).length).toBeGreaterThanOrEqual(2);
    expect(tees.some((t) => t.branch.chain === HR.chain && Math.hypot(t.mx - HJ.wf[0], t.mz - HJ.wf[1]) < 120)).toBe(true);
  });

  it("registers its three routes with reverses and per-direction segments", () => {
    for (const id of Object.values(HOLLOWPINE_ROUTE_IDS)) {
      expect(world.hasRoute(id)).toBe(true);
      const r = world.routeById(id);
      // Loops: back where they started.
      expect(Math.hypot(r.xs[0] - r.xs[r.count - 1], r.zs[0] - r.zs[r.count - 1])).toBeLessThan(15);
      expect(r.segments.length).toBeGreaterThanOrEqual(2);
      expect(r.segments.some((s) => s.kind === "climb")).toBe(true);
      expect(r.segments.some((s) => s.kind === "sprint")).toBe(true);
    }
    const b2b = world.routeById(HOLLOWPINE_ROUTE_IDS.bridges);
    expect(b2b.length).toBeGreaterThan(11000);
  });
});
