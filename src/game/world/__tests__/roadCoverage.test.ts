import { BUCKET_M, RoadCoverage, RIDDEN_SHARE, coverageRoads } from "../roadCoverage";
import { getWorld } from "../island";
import { TOUR_ID } from "../routes/tour";

describe("road coverage", () => {
  const roads = [
    { id: "a", name: "Road A", length: 1000 },
    { id: "b", name: "Road B", length: 95 },
  ];

  it("marks a road ridden at 90% of its length, filling small steps but not jumps", () => {
    const c = new RoadCoverage(roads);
    let done = null;
    for (let s = 0; s < 1000 * RIDDEN_SHARE - BUCKET_M; s += 7) done = c.visit("a", s) ?? done;
    expect(done).toBeNull();
    expect(c.isRidden("a")).toBe(false);
    for (let s = 1000 * RIDDEN_SHARE - BUCKET_M; s <= 1000 * RIDDEN_SHARE + 5; s += 7) done = c.visit("a", s) ?? done;
    expect(done?.id).toBe("a");
    expect(c.progress()).toEqual({ ridden: 1, total: 2 });
    // A teleport across road B marks only where you land.
    c.visit("b", 5);
    c.visit("b", 90);
    expect(c.share("b")).toBeCloseTo(2 / 5, 6);
  });

  it("round-trips through its saved form, with awards", () => {
    const c = new RoadCoverage(roads);
    for (let s = 0; s <= 95; s += 5) c.visit("b", s);
    expect(c.award("tour")).toBe(true);
    expect(c.award("tour")).toBe(false);
    const back = new RoadCoverage(roads, JSON.parse(JSON.stringify(c.toJSON())));
    expect(back.isRidden("b")).toBe(true);
    expect(back.isRidden("a")).toBe(false);
    expect(back.hasAward("tour")).toBe(true);
    expect(back.share("b")).toBe(1);
  });

  it("riding the Tour of Cycloopia covers every road", () => {
    const world = getWorld();
    const c = new RoadCoverage(coverageRoads(world.roads));
    const r = world.routeById(TOUR_ID);
    for (let d = 0; d < r.length; d += 4) {
      const at = world.toEdge(TOUR_ID, d);
      if (at) c.visit(at.edge, at.s);
      else c.lift();
    }
    const p = c.progress();
    expect(p.total).toBeGreaterThan(100);
    expect(c.complete).toBe(true);
  });
});
