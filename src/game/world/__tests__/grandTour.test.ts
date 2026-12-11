import { buildRoadGraph, edgeLength, eulerCircuit, isConnected, isTourEdge, oddVertices, tourLegs } from "../grandTour";
import { getWorld } from "../island";
import { LOOP_ROAD } from "../roadNetwork";

/**
 * The Grand Tour: Cycloopia's whole road network (every rideable edge; the
 * dual carriageway and its slip roads excluded) is one connected graph with
 * every junction even, so a single ride can use every road exactly once.
 */
describe("grand tour", () => {
  const world = getWorld();
  const graph = buildRoadGraph(world.roads, [{ edge: LOOP_ROAD, s: 0 }]);

  it("is one connected network", () => {
    expect(graph.pieces.length).toBeGreaterThan(100);
    expect(isConnected(graph)).toBe(true);
  });

  it("has no odd junctions", () => {
    const odd = oddVertices(graph).map((v) => graph.vertices[v.id].cuts.map((k) => `${graph.cuts[k].edge}@${Math.round(graph.cuts[k].s)}`).join(" "));
    expect(odd).toEqual([]);
  });

  it("covers every rideable edge with pieces (nothing left out of the graph)", () => {
    const covered = new Map<string, number>();
    for (const p of graph.pieces) covered.set(p.edge, (covered.get(p.edge) ?? 0) + p.length);
    for (const e of world.roads.edges.filter(isTourEdge)) {
      // Junction stubs (≤ MERGE_M) and the courtyard roundabout are ridden as connectors.
      if (e.id === "castle-courtyard") continue;
      expect([e.id, covered.get(e.id) ?? 0]).toEqual([e.id, expect.any(Number)]);
      expect(covered.get(e.id) ?? 0).toBeGreaterThan(edgeLength(e) - 45);
    }
  });

  it("has an Euler circuit from the island start line using every piece once", () => {
    const start = graph.cutAt(LOOP_ROAD, 0)!;
    expect(start).not.toBeNull();
    const steps = eulerCircuit(graph, start.k);
    expect(steps).toHaveLength(graph.pieces.length);
    expect(new Set(steps.map((s) => s.piece.id)).size).toBe(graph.pieces.length);
    // Consecutive pieces meet at the same junction, and the circuit closes at the start.
    const at = (s: (typeof steps)[number], end: boolean) => (s.dir > 0 === end ? s.piece.b : s.piece.a);
    for (let i = 0; i + 1 < steps.length; i += 1) expect(at(steps[i], true)).toBe(at(steps[i + 1], false));
    expect(at(steps[0], false)).toBe(start.vertex);
    expect(at(steps[steps.length - 1], true)).toBe(start.vertex);
  });

  it("builds the tour's legs: continuous, start and finish on the island start line", () => {
    const start = graph.cutAt(LOOP_ROAD, 0)!;
    const legs = tourLegs(graph, start.k);
    expect(legs[0].edge).toBe(LOOP_ROAD);
    expect(legs[0].from).toBeCloseTo(0, 6);
    const last = legs[legs.length - 1];
    expect(last.edge).toBe(LOOP_ROAD);
    expect(last.to % edgeLength(world.roads.edge(LOOP_ROAD)!)).toBeCloseTo(0, 6);
    // Each leg ends where the next starts (same place in the world, within a junction's stub).
    const pos = (edge: string, s: number) => {
      const e = world.roads.edge(edge)!;
      const len = edgeLength(e);
      const i = Math.min(e.line.count - 1, Math.round((e.line.closed ? ((s % len) + len) % len : s) / e.line.step));
      return [e.line.xs[i], e.line.zs[i]];
    };
    for (let i = 0; i < legs.length; i += 1) {
      const a = legs[i];
      const b = legs[(i + 1) % legs.length];
      const [x0, z0] = pos(a.edge, a.to);
      const [x1, z1] = pos(b.edge, b.from);
      expect(Math.hypot(x1 - x0, z1 - z0)).toBeLessThan(16);
    }
  });
});
