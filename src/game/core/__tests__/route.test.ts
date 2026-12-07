import { Route } from "../route";
import { getWorld } from "../../world/island";

describe("Route", () => {
  const flat = new Route(
    { id: "sq", name: "square", controlPoints: [[0, 0], [100, 0], [100, 100], [0, 100]] },
    () => 0
  );

  it("wraps distance around the loop", () => {
    const a = flat.sample(10);
    const b = flat.sample(10 + flat.length * 3);
    expect(b.x).toBeCloseTo(a.x, 3);
    expect(b.z).toBeCloseTo(a.z, 3);
  });

  it("produces unit tangents", () => {
    const s = flat.sample(37);
    expect(Math.hypot(s.tx, s.tz)).toBeCloseTo(1, 5);
  });

  it("the island loop is rideable: closed, capped gradients, real climbing", () => {
    const { route, segments } = getWorld();
    expect(route.length).toBeGreaterThan(5000);
    expect(route.totalAscent).toBeGreaterThan(100);
    let max = 0;
    for (let i = 0; i < route.count; i += 1) max = Math.max(max, Math.abs(route.grades[i]));
    expect(max).toBeLessThanOrEqual(0.145);
    expect(route.minElevation).toBeGreaterThanOrEqual(2.9);
    const kom = segments.find((s) => s.id === "kom")!;
    expect(route.elevationAt(kom.end) - route.elevationAt(kom.start)).toBeGreaterThan(80);
  });

  it("nearest() finds the centre line", () => {
    const { route } = getWorld();
    const s = route.sample(1234);
    const near = route.nearest(s.x + 3, s.z, 50)!;
    expect(near.distance).toBeLessThan(4);
  });
});
