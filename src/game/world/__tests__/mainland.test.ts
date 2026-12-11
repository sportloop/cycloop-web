import { getWorld, islandNaturalHeight, naturalHeight } from "../island";
import { mainlandHeight, MAINLAND_DEBUG } from "../mainland";
import { getMainlandSites } from "../mainlandSites";
import { regionAt } from "../regions";

describe("mainland", () => {
  const world = getWorld();

  it("leaves the island's own land untouched", () => {
    for (let x = -1200; x <= 1200; x += 150)
      for (let z = -1000; z <= 1200; z += 150) {
        const h = islandNaturalHeight(x, z);
        if (h > 0) expect(naturalHeight(x, z)).toBe(h);
      }
  });

  it("has Ashcrown, the castle hill and regions where planned", () => {
    expect(mainlandHeight(MAINLAND_DEBUG.NODE.S[0], MAINLAND_DEBUG.NODE.S[1])).toBeGreaterThan(1300);
    expect(MAINLAND_DEBUG.castleTop() - MAINLAND_DEBUG.townFloor()).toBeCloseTo(80, 0);
    expect(regionAt(0, 0)?.id).toBe("cycloop");
    expect(regionAt(2000, -8000)?.id).toBe("mainland");
  });

  it("registers the mainland routes and their reverses", () => {
    for (const id of ["causeway-castle", "grand-cycloop", "saltwind-tt"]) {
      expect(world.hasRoute(id)).toBe(true);
      expect(world.hasRoute(`${id}-reverse`)).toBe(true);
      const r = world.routeById(id);
      expect(r.length).toBeGreaterThan(10000);
      expect(world.routeById(`${id}-reverse`).length).toBeCloseTo(r.length, -1);
    }
  });

  it("describes every kit site", () => {
    const s = getMainlandSites(world);
    // Ashcrown Ford, Weir Lane, Market, Mill Lane (Grand Tour lanes), Rivermouth.
    expect(s.riverCrossings).toHaveLength(5);
    expect(s.castle.climb.length).toBeGreaterThan(700);
    expect(s.castle.climb.avgGrade).toBeGreaterThan(0.07);
    expect(s.castle.climb.maxGrade).toBeLessThan(0.15);
    expect(s.villages).toHaveLength(3);
    expect(s.stradeLoop.gravel.length).toBeGreaterThanOrEqual(2);
    expect(Math.abs(s.levelCrossing.position.y - s.levelCrossing.rail.y)).toBeLessThan(0.6);
    expect(s.viaduct.crosses).not.toBeNull();
    expect(s.viaduct.crosses!.clearance).toBeGreaterThan(5);
    expect(s.windFarm.turbines.length).toBeGreaterThanOrEqual(3);
    expect(s.lavaField.polygon.length).toBeGreaterThan(10);
    // Deterministic.
    expect(JSON.stringify(getMainlandSites(world))).toBe(JSON.stringify(s));
  });
});
