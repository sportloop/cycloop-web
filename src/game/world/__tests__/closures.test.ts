import { getWorld } from "../island";
import { getLandscape, LANE_HALF } from "../landscape";
import { buildRoadGeometry } from "../roadNetwork";
import { edgeRidden, onRiddenRoad, planClosures } from "../closures";

/**
 * ROAD CLOSED barriers are scenery for roads nobody can ride: never across a
 * road any route uses, and the same whatever route is followed.
 */
describe("road closures", () => {
  const world = getWorld();

  it("dead-end stub barriers stand only on unrideable roads, clear of every ridden road", () => {
    const bad: string[] = [];
    for (const a of planClosures(world)) {
      const e = world.roads.edge(a.edge)!;
      if (edgeRidden(world, e)) bad.push(`${a.edge}: ridden`);
      for (const l of [-a.half, 0, a.half]) {
        const x = a.x - a.az * l;
        const z = a.z + a.ax * l;
        if (onRiddenRoad(world, x, z)) bad.push(`${a.edge} @${a.s.toFixed(0)}: on a ridden road`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("slip-road closures close unreachable roads and stand off ridden ones", () => {
    const geo = buildRoadGeometry(world.roads, getLandscape().junctions, world.heightAt, LANE_HALF);
    expect(geo.closures.length).toBeGreaterThan(0);
    // The check itself sees ridden roads: the loop road's centre is one.
    const loop = world.roads.edges[0].line;
    expect(onRiddenRoad(world, loop.xs[100], loop.zs[100])).toBe(true);
    const bad: string[] = [];
    for (const c of geo.closures) {
      if (edgeRidden(world, c.node.branch)) bad.push(`${c.node.branch.id}: a route rides the closed road`);
      const spots: [string, number, number][] = [
        ...c.cones.map((p, i): [string, number, number] => [`cone ${i}`, p[0], p[2]]),
        ...c.boards.map((b, i): [string, number, number] => [`board ${i}`, b.x, b.z]),
        ["marshal", c.marshal.x, c.marshal.z],
        ["police", c.police.x, c.police.z],
      ];
      if (c.sign) spots.push(["sign", c.sign.x, c.sign.z]);
      for (const [what, x, z] of spots) if (onRiddenRoad(world, x, z, 0.2)) bad.push(`${c.node.id} ${what} on a ridden road`);
    }
    expect(bad).toEqual([]);
  });
});
