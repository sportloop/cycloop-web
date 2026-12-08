import { formatKm, planSignage, signGraphFromRoadNetwork, signageStrings, type SignEdge, type SignGraph, type SignPlace, type WarningSign } from "../signage";
import type { RoadNetwork } from "../roadNetwork";

/** Straight polyline sampled every 10 m. */
function line(id: string, from: string, to: string, a: [number, number], b: [number, number], extra: Partial<SignEdge> = {}): SignEdge {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const n = Math.ceil(L / 10) + 1;
  const xs: number[] = [];
  const zs: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const t = i / (n - 1);
    xs.push(a[0] + (b[0] - a[0]) * t);
    zs.push(a[1] + (b[1] - a[1]) * t);
  }
  return { id, from, to, xs, zs, ...extra };
}

/**
 * Junction J at the origin. West road to Westby (village), east road to
 * Eastport (city), north road climbs steeply (12 % between 600 m and 1100 m),
 * turns hard right (90° at r = 25 m) at ~1500 m and crosses a cattle grid.
 */
function northRoad(): SignEdge {
  const xs: number[] = [];
  const zs: number[] = [];
  const ys: number[] = [];
  let y = 0;
  const push = (x: number, z: number) => {
    if (xs.length) {
      const d = Math.hypot(x - xs[xs.length - 1], z - zs[zs.length - 1]);
      const s = (zs.length ? -zs[zs.length - 1] : 0) + 0;
      const steep = s >= 600 && s < 1100 && x === 0;
      y += d * (steep ? 0.12 : 0.01);
    }
    xs.push(x);
    zs.push(z);
    ys.push(y);
  };
  for (let s = 0; s <= 1500; s += 5) push(0, -s);
  // 90° right turn (heading north = −z, right = +x), radius 25.
  const r = 25;
  for (let i = 1; i <= 16; i += 1) {
    const a = (i / 16) * (Math.PI / 2);
    push(r - r * Math.cos(a), -1500 - r * Math.sin(a));
  }
  for (let s = 5; s <= 1200; s += 5) push(r + s, -1525);
  return { id: "north", from: "J", to: "N", xs, zs, ys, features: [{ kind: "cattle-grid", s: 1900 }] };
}

const graph: SignGraph = {
  nodes: [
    { id: "J", x: 0, z: 0 },
    { id: "W", x: -3000, z: 0 },
    { id: "E", x: 3000, z: 0 },
    { id: "N", x: 1225, z: -1525 },
  ],
  edges: [line("west", "W", "J", [-3000, 0], [0, 0]), line("east", "J", "E", [0, 0], [3000, 0]), northRoad()],
};

const places: SignPlace[] = [
  { name: "Westby", x: -2500, z: 0, kind: "village" },
  { name: "Eastport", x: 2900, z: 60, kind: "city" },
  { name: "Old Fort", x: 1200, z: -1560, kind: "landmark" },
];

describe("planSignage", () => {
  const plan = planSignage(graph, places);
  const of = <K extends string>(kind: K) => plan.items.filter((i) => i.kind === kind);

  it("finds the junction", () => {
    expect(plan.junctions).toHaveLength(1);
    expect(plan.junctions[0]).toMatchObject({ id: "J", degree: 3 });
  });

  it("puts a direction sign on each arm, listing the other exits with road distances", () => {
    const dirs = plan.items.filter((i) => i.kind === "direction");
    expect(dirs).toHaveLength(3);
    const fromWest = dirs.find((d) => d.edge === "west");
    if (fromWest?.kind !== "direction") throw new Error("no sign on the west arm");
    // 55 m before the junction, on the right (south = +z when riding east), facing west.
    expect(fromWest.x).toBeCloseTo(-55, 0);
    expect(fromWest.z).toBeGreaterThan(4);
    expect(Math.sin(fromWest.heading)).toBeCloseTo(-1, 3);
    const ahead = fromWest.boards.find((b) => b.arrow === "ahead");
    const left = fromWest.boards.find((b) => b.arrow === "left");
    expect(ahead?.exit).toBe("east");
    expect(ahead?.tone).toBe("blue");
    expect(ahead?.destinations[0]).toMatchObject({ name: "Eastport", text: "2.9" });
    expect(left?.exit).toBe("north");
    expect(left?.destinations[0].name).toBe("Old Fort");
    expect(left?.destinations[0].km).toBeCloseTo(2.7, 1);
    expect(left?.tone).toBe("yellow");
    // Westby lies behind: not on this sign.
    expect(fromWest.boards.flatMap((b) => b.destinations.map((d) => d.name))).not.toContain("Westby");
    // Ahead board listed first.
    expect(fromWest.boards[0].arrow).toBe("ahead");
  });

  it("caps destinations per sign", () => {
    for (const d of plan.items) if (d.kind === "direction") expect(d.boards.reduce((n, b) => n + b.destinations.length, 0)).toBeLessThanOrEqual(3);
  });

  it("places km stones every kilometre, away from the junction", () => {
    const east = of("km").filter((k) => k.edge === "east");
    expect(east.map((k) => k.s)).toEqual([1000, 2000]);
    expect(east.map((k) => k.lines[1])).toEqual(["1", "2"]);
    const reversed = planSignage(graph, places, { include: { km: true, direction: false, place: false, warning: false }, roads: { east: { ref: "D9", reverse: true } } });
    const r = reversed.items.filter((k) => k.edge === "east");
    expect(r.map((k) => Math.round(k.s))).toEqual([2000, 1000]);
    expect(r[0].lines).toEqual(["D9", "1"]);
  });

  it("puts entry and exit boards where roads cross a village boundary", () => {
    const boards = plan.items.filter((i) => (i.kind === "place-entry" || i.kind === "place-exit") && i.edge === "west");
    // The west road runs through Westby: two crossings, an entry + exit board each.
    expect(boards).toHaveLength(4);
    const xs = boards.map((b) => Math.round(b.s / 10) * 10).sort((a, b) => a - b);
    expect(xs).toEqual([390, 390, 610, 610]);
    const entryEast = boards.find((b) => b.kind === "place-entry" && Math.round(b.s) === 390);
    // Riding east (+s) toward the village at s=390 → faces west, on the south side.
    expect(Math.sin(entryEast!.heading)).toBeCloseTo(-1, 3);
    expect(entryEast!.z).toBeGreaterThan(0);
  });

  it("warns of steep grades with the percentage, both ways", () => {
    const grades = plan.items.filter((i): i is WarningSign => i.kind === "warning" && i.hazard === "grade");
    const up = grades.find((g) => (g.grade ?? 0) > 0);
    const down = grades.find((g) => (g.grade ?? 0) < 0);
    expect(up?.lines[0]).toBe("12%");
    expect(up!.s).toBeLessThan(600);
    expect(up!.s).toBeGreaterThan(450);
    expect(down?.lines[0]).toBe("12%");
    expect(down!.s).toBeGreaterThan(1100);
  });

  it("marks sharp bends with warnings and chevrons on the outside", () => {
    const bends = plan.items.filter((i): i is WarningSign => i.kind === "warning" && i.hazard === "bend");
    expect(bends.map((b) => b.turn).sort()).toEqual([-1, 1]);
    const fwd = bends.find((b) => b.turn === 1)!;
    expect(fwd.s).toBeLessThan(1500);
    const chev = plan.items.filter((i) => i.kind === "chevron");
    expect(chev.length).toBeGreaterThanOrEqual(2);
    // Right-hand bend about (25, −1500): chevrons stand outside its radius, facing riders.
    for (const c of chev) expect(Math.hypot(c.x - 25, c.z + 1500)).toBeGreaterThan(25 + 4);
  });

  it("signs edge features ahead in both directions", () => {
    const grids = plan.items.filter((i) => i.kind === "warning" && i.hazard === "cattle-grid");
    expect(grids.map((g) => Math.round(g.s)).sort()).toEqual([1830, 1970]);
  });

  it("is deterministic and lists its strings", () => {
    expect(JSON.stringify(planSignage(graph, places))).toBe(JSON.stringify(plan));
    const strings = signageStrings(plan);
    expect(strings).toEqual(expect.arrayContaining(["Eastport", "Old Fort", "Westby", "12%", "1", "2"]));
  });

  it("formats km", () => {
    expect([formatKm(0.84), formatKm(3), formatKm(9.96), formatKm(12.4)]).toEqual(["0.8", "3", "10", "12"]);
  });
});

describe("signGraphFromRoadNetwork", () => {
  it("cuts edges at T-junctions and joins branch ends there", () => {
    const n = 100;
    const ring = (i: number) => (i / n) * Math.PI * 2;
    const loopLine = {
      closed: true,
      count: n,
      step: (2 * Math.PI * 500) / n,
      length: 2 * Math.PI * 500,
      xs: Array.from({ length: n }, (_, i) => 500 * Math.cos(ring(i))),
      zs: Array.from({ length: n }, (_, i) => 500 * Math.sin(ring(i))),
      ys: new Array(n).fill(0),
      txs: new Array(n).fill(0),
      tzs: new Array(n).fill(1),
    };
    const spur = { closed: false, count: 41, step: 10, length: 400, xs: Array.from({ length: 41 }, (_, i) => 500 + i * 10), zs: new Array(41).fill(0), ys: new Array(41).fill(0), txs: new Array(41).fill(1), tzs: new Array(41).fill(0) };
    const style = { half: 4 };
    const loop = { id: "loop", kind: "route", closed: false, surface: "asphalt", style, line: loopLine };
    const branch = { id: "spur", kind: "road", closed: false, surface: "asphalt", style, line: spur };
    const net = { edges: [loop, branch], nodes: [], tees: [{ id: "t1", parent: loop, branch, attach: "start", sParent: 0 }] } as unknown as RoadNetwork;
    const g = signGraphFromRoadNetwork(net, { roads: { loop: { ref: "R1" } } });
    expect(g.edges.map((e) => e.id).sort()).toEqual(["loop", "spur"]);
    const loopEdge = g.edges.find((e) => e.id === "loop")!;
    expect(loopEdge.from).toBe("tee:t1");
    expect(loopEdge.to).toBe("tee:t1");
    expect(g.edges.find((e) => e.id === "spur")!.from).toBe("tee:t1");
    const plan = planSignage(g, [{ name: "Spurton", x: 880, z: 0, kind: "village", radius: 50 }]);
    expect(plan.junctions).toEqual([expect.objectContaining({ id: "tee:t1", degree: 3 })]);
    const km = plan.items.filter((i) => i.kind === "km" && i.edge === "loop");
    expect(km.map((k) => k.lines)).toEqual([["R1", "1"], ["R1", "2"], ["R1", "3"]]);
  });
});
