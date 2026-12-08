import { getWorld } from "../../../world/island";
import { contourLoops, loopArea } from "../contours";
import { CATEGORY_ORDER, worldMapData } from "../data";

describe("contours", () => {
  it("traces a closed loop round a hill, holes included", () => {
    const n = 21;
    const h = new Float32Array(n * n);
    for (let j = 0; j < n; j += 1)
      for (let i = 0; i < n; i += 1) {
        const r = Math.hypot(i - 10, j - 10);
        h[j * n + i] = r < 3 ? -5 : 10 - r; // ring-shaped island with a lake
      }
    const loops = contourLoops({ x0: 0, z0: 0, step: 10, nx: n, nz: n, h }, 0);
    expect(loops).toHaveLength(2);
    const areas = loops.map(loopArea).sort((a, b) => a - b);
    expect(areas[1]).toBeGreaterThan(Math.PI * 90 * 90);
    expect(areas[1]).toBeLessThan(Math.PI * 110 * 110);
    expect(areas[0]).toBeGreaterThan(Math.PI * 20 * 20);
  });
});

describe("world map data", () => {
  const world = getWorld();
  const data = worldMapData(world);

  it("lists every route with geometry, a category and its regions", () => {
    expect(data.routes.map((r) => r.id)).toEqual(world.routes.map((r) => r.id));
    for (const r of data.routes) {
      expect(CATEGORY_ORDER).toContain(r.category);
      expect(r.regions.length).toBeGreaterThan(0);
      expect(r.d.startsWith("M")).toBe(true);
      expect(r.segments).toHaveLength(r.route.segments.length);
      expect(r.bbox.maxX).toBeGreaterThan(r.bbox.minX);
    }
  });

  it("puts reverse variants on their course's card", () => {
    for (const r of data.routes.filter((x) => x.route.reverse && x.route.oppositeId)) expect(r.courseId).toBe(r.route.oppositeId);
  });

  it("covers every road and the whole map", () => {
    expect(data.roads.length).toBeGreaterThan(10);
    for (const r of data.routes) {
      expect(r.bbox.minX).toBeGreaterThan(data.bounds.minX);
      expect(r.bbox.maxZ).toBeLessThan(data.bounds.maxZ);
    }
  });
});
