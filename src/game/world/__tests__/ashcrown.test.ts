import { getWorld } from "../island";
import { NODE } from "../mainlandLayout";
import { ASHCROWN_ROADS, ASHCROWN_ROUTE_IDS } from "../roads/ashcrown";
import { GRADES, HAIRPIN_R, ashcrownPlan } from "../roads/ashcrownPlan";

describe("Mount Ashcrown", () => {
  const world = getWorld();
  const sections = (world.roads.chains.get(ASHCROWN_ROADS.chain) ?? []).map((id) => world.roads.edge(id)!);
  const part = (prefix: string) => sections.filter((e) => e.id.startsWith(prefix));
  type Line = (typeof sections)[number]["line"];
  const lines = (roads: typeof sections): Line[] => roads.map((e) => e.line);

  /** Max grade over 20 m windows, and rise / length. */
  const profile = (edges: typeof sections) => {
    const roads = lines(edges);
    let max = 0;
    let len = 0;
    for (const r of roads) {
      const w = Math.max(1, Math.round(10 / r.step));
      for (let i = w; i + w < r.count; i += 1) max = Math.max(max, Math.abs(r.ys[i + w] - r.ys[i - w]) / (2 * w * r.step));
      len += (r.count - 1) * r.step;
    }
    const first = roads[0];
    const last = roads[roads.length - 1];
    return { max, len, rise: last.ys[last.count - 1] - first.ys[0] };
  };

  /** Smallest turning radius (circumcircle through points `gap` m apart) along a set of roads. */
  const minRadius = (edges: typeof sections, gap = 6) => {
    const roads = lines(edges);
    let min = Infinity;
    for (const r of roads) {
      const k = Math.max(1, Math.round(gap / r.step));
      for (let i = k; i + k < r.count; i += 1) {
        const ax = r.xs[i - k];
        const az = r.zs[i - k];
        const bx = r.xs[i];
        const bz = r.zs[i];
        const cx = r.xs[i + k];
        const cz = r.zs[i + k];
        const a = Math.hypot(bx - cx, bz - cz);
        const b = Math.hypot(ax - cx, az - cz);
        const c = Math.hypot(ax - bx, az - bz);
        const area2 = Math.abs((bx - ax) * (cz - az) - (bz - az) * (cx - ax));
        if (area2 > 1e-6) min = Math.min(min, (a * b * c) / (2 * area2));
      }
    }
    return min;
  };

  it("climbs from V to the summit as an epic of hairpins within the grade limits", () => {
    const climb = part(ASHCROWN_ROADS.climb);
    expect(climb.length).toBeGreaterThan(15);
    const p = profile(climb);
    expect(p.len).toBeGreaterThan(12000);
    expect(p.rise).toBeGreaterThan(1300);
    expect(p.rise / p.len).toBeGreaterThan(0.07);
    expect(p.rise / p.len).toBeLessThan(0.095);
    expect(p.max).toBeLessThanOrEqual(GRADES.climb.max + 0.005);
  });

  it("descends the west face on a steeper, narrower back road", () => {
    const back = part(ASHCROWN_ROADS.back);
    const p = profile(back);
    expect(-p.rise).toBeGreaterThan(1200);
    // Design max 14.5%; the builder's own cap is 15%.
    expect(p.max).toBeLessThanOrEqual(0.151);
    expect(back[0].style.half).toBeLessThan(part(ASHCROWN_ROADS.climb)[0].style.half);
  });

  it("keeps hairpins wide enough (inner radius >= 12 m)", () => {
    const plan = ashcrownPlan();
    const pins = plan.hairpins;
    expect(pins.filter((h) => h.part === 0).length).toBeGreaterThanOrEqual(15);
    expect(pins.filter((h) => h.part === 1).length).toBeGreaterThanOrEqual(10);
    for (const h of pins) {
      expect(h.r).toBeGreaterThanOrEqual(Math.min(HAIRPIN_R.climb, HAIRPIN_R.back));
      const half = h.part === 0 ? 4 : 3.5;
      expect(h.r - half).toBeGreaterThanOrEqual(12);
    }
    // The built centreline (after smoothing) keeps the radius, too.
    expect(minRadius(part(ASHCROWN_ROADS.climb))).toBeGreaterThan(16);
    expect(minRadius(part(ASHCROWN_ROADS.back))).toBeGreaterThan(15.2);
  });

  it("joins the network at V and on the Hollowpine road", () => {
    const tees = world.roads.tees.filter((t) => t.branch.chain === ASHCROWN_ROADS.chain);
    expect(tees).toHaveLength(2);
    const atV = tees.find((t) => Math.hypot(t.mx - NODE.V[0], t.mz - NODE.V[1]) < 60);
    expect(atV).toBeDefined();
    expect(tees.some((t) => t.branch.id === ASHCROWN_ROADS.link)).toBe(true);
  });

  it("registers both routes with reverses and per-direction KOMs", () => {
    const ids = Object.values(ASHCROWN_ROUTE_IDS);
    for (const id of ids) expect(world.hasRoute(id)).toBe(true);
    for (const id of [ASHCROWN_ROUTE_IDS.ascent, ASHCROWN_ROUTE_IDS.loop]) {
      const fwd = world.routeById(id);
      const rev = world.routeById(`${id}-reverse`);
      expect(rev.length).toBeCloseTo(fwd.length, -1);
      const kf = fwd.segments.find((s) => s.name === "Ashcrown KOM");
      const kr = rev.segments.find((s) => s.name === "Ashcrown West Face KOM");
      expect(kf).toBeDefined();
      expect(kr).toBeDefined();
      expect(fwd.elevationAt(kf!.end) - fwd.elevationAt(kf!.start)).toBeGreaterThan(1300);
      expect(rev.elevationAt(kr!.end) - rev.elevationAt(kr!.start)).toBeGreaterThan(1200);
    }
  });
});
