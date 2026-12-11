import { MAINLAND_ROADS as MR } from "../../world/mainlandRoads";
import { CITY, STRAND, TOWN } from "../../world/mainlandLayout";
import { getRailway } from "../../world/mainland";
import { getMainlandSites, type MainlandSites } from "../../world/mainlandSites";
import { onHairpinApron } from "../../world/roads/ashcrownPlan";
import type { World } from "../../world/island";
import type { RoadEdge, RoadNetwork } from "../../world/roadNetwork";
import { drainSteps, planSignageSteps, signGraphSteps, type SignPlace, type SignItem, type SignSteps, type SignagePlan } from "../../world/signage";

/**
 * The mainland's sign plan (pure world data — runs in the stream workers, see
 * tasks.ts, so planning the whole network's signs never stalls a frame).
 */

/** The mainland's (+ causeway / lagoon crossing's) road signs. */
export function mainlandSignagePlan(world: World, sites: MainlandSites = getMainlandSites(world)): SignagePlan {
  return drainSteps(mainlandSignagePlanSteps(world, sites));
}

/** `mainlandSignagePlan`, sliced (main-thread fallback without stream workers; same result). */
export function* mainlandSignagePlanSteps(world: World, sites: MainlandSites = getMainlandSites(world)): SignSteps<SignagePlan> {
  const graph = yield* mainlandSignGraph(world, sites);
  yield;
  const plan = yield* planSignageSteps(graph, signPlaces(sites), { maxKm: 40 });
  yield;
  plan.items = yield* settleSigns(world, plan.items);
  return plan;
}

/** Half width (m) of each kind of sign, for clearance. */
const SIGN_HALF: Record<string, number> = { direction: 1.5, km: 0.4, "place-entry": 1.1, "place-exit": 1.1, warning: 0.6, chevron: 0.7 };

/**
 * Check every planned sign against the world it lands in — the planner only
 * knows the road it serves. A sign may not stand on any road, on the
 * railway, where the ground is far off the road's level (cuttings, banks,
 * bridges), half inside a slope, or on top of another sign. It's moved a few
 * metres to the nearest good spot, or dropped.
 */
function* settleSigns(world: World, items: SignItem[]): SignSteps<SignItem[]> {
  const R = getRailway();
  const cell = 16;
  const rails = new Map<string, [number, number][]>();
  for (let i = 0; i < R.xs.length; i += 1) {
    const k = `${Math.floor(R.xs[i] / cell)},${Math.floor(R.zs[i] / cell)}`;
    const l = rails.get(k);
    if (l) l.push([R.xs[i], R.zs[i]]);
    else rails.set(k, [[R.xs[i], R.zs[i]]]);
  }
  const nearRail = (x: number, z: number) => {
    const cx = Math.floor(x / cell);
    const cz = Math.floor(z / cell);
    for (let i = -1; i <= 1; i += 1)
      for (let j = -1; j <= 1; j += 1) for (const [rx, rz] of rails.get(`${cx + i},${cz + j}`) ?? []) if (Math.hypot(rx - x, rz - z) < 5 + R.step / 2) return true;
    return false;
  };
  const placed: { x: number; z: number; r: number }[] = [];
  const good = (it: SignItem, x: number, z: number) => {
    const w = SIGN_HALF[it.kind] ?? 1;
    const ux = Math.cos(it.heading);
    const uz = -Math.sin(it.heading);
    for (const o of [-w, 0, w]) {
      const px = x + ux * o;
      const pz = z + uz * o;
      if (world.traffic.edgeDistance(px, pz, 6) < 0.35) return false;
      const loop = world.route.nearest(px, pz, 8);
      if (loop && loop.distance < 4.4) return false;
    }
    // Ashcrown's hairpins are paved wider on the inside (mainland/ashcrown/road.ts).
    if (onHairpinApron(x, z, world.traffic.edgeDistance(x, z, 6), it.kind === "chevron" ? 0 : 16)) return false;
    if (nearRail(x, z)) return false;
    const g = world.heightAt(x, z);
    if (g < 0.4 || Math.abs(g - it.y) > 1.4) return false;
    for (const o of [-w, w]) if (Math.abs(world.heightAt(x + ux * o, z + uz * o) - g) > 0.6) return false;
    // The face must not look into a bank.
    const fx = Math.sin(it.heading);
    const fz = Math.cos(it.heading);
    for (const d of [2, 5]) if (world.heightAt(x + fx * d, z + fz * d) > g + 1) return false;
    return !placed.some((p) => Math.hypot(p.x - x, p.z - z) < p.r + w + 0.5);
  };
  const out: SignItem[] = [];
  for (let n = 0; n < items.length; n += 1) {
    if (n % 4 === 3) yield;
    const it = items[n];
    const fx = Math.sin(it.heading);
    const fz = Math.cos(it.heading);
    // Outwards from the road (the rider's right is the sign's local +X).
    const ox = Math.cos(it.heading) * it.side;
    const oz = -Math.sin(it.heading) * it.side;
    // One warning at a time, gradient boards well apart, and none on the velodrome.
    if (it.kind === "warning") {
      if (it.edge.startsWith("velodrome-track")) continue;
      const crowded = out.some((o) => {
        if (o.kind !== "warning") return false;
        const d = Math.hypot(o.x - it.x, o.z - it.z);
        return d < 60 ? Math.cos(o.heading - it.heading) > 0.5 : d < 400 && it.hazard === "grade" && o.hazard === "grade";
      });
      if (crowded) continue;
    }
    search: for (const along of it.kind === "chevron" ? [0] : [0, 4, -4, 8, -8, 14, 20])
      for (const lat of [0, 0.8, 1.6]) {
        const x = it.x + fx * along + ox * lat;
        const z = it.z + fz * along + oz * lat;
        if (!good(it, x, z)) continue;
        placed.push({ x, z, r: SIGN_HALF[it.kind] ?? 1 });
        out.push({ ...it, x, z });
        break search;
      }
  }
  return out;
}

const SIGN_EDGES = new Set<string>([MR.causeway, MR.lagoonApproach, MR.lagoonBridge, MR.lagoonNorth]);

function* mainlandSignGraph(world: World, s: MainlandSites) {
  const keep = (e: RoadEdge) => e.region === "mainland" || e.region === "spokes" || SIGN_EDGES.has(e.id);
  yield;
  const net = { ...world.roads, edges: world.roads.edges.filter(keep), tees: world.roads.tees.filter((t) => keep(t.parent) && keep(t.branch)) } as RoadNetwork;
  const kindsPresent = [...new Set(net.edges.map((e) => e.kind))];
  const roadClass: Record<string, "major" | "minor" | "track"> = {};
  for (const e of net.edges) {
    if (e.kind === "strade" || e.kind === "towpath") roadClass[e.id] = "track";
    else if (e.kind === "cobble" || e.kind === "lane" || e.kind === "bridge-wood") roadClass[e.id] = "minor";
  }
  const ref = (r: string, origin?: string) => ({ ref: r, origin });
  const graph = yield* signGraphSteps(net, {
    kinds: kindsPresent,
    roadClass,
    roads: {
      [MR.cadenceRoad]: ref("D1", "Port Cadence"),
      [MR.ashcrownFoot]: ref("D1", "Port Cadence"),
      [MR.hollowpineRoad]: ref("D1", "Port Cadence"),
      [MR.strand]: ref("D1"),
      [MR.causeway]: ref("D1"),
      [MR.lagoonRoad]: ref("D2"),
      [MR.southCoast]: ref("D2"),
      [MR.cadenceCoast]: ref("D2"),
      [MR.valley]: ref("D3"),
      [MR.plateau]: ref("D4"),
      [MR.dune]: ref("D5"),
      [MR.farmRoad]: ref("C1"),
      [MR.wineryLane]: ref("C2"),
    },
    features: { [s.levelCrossing.road.edge]: [{ kind: "level-crossing", s: s.levelCrossing.road.s }] },
  });
  // Surface warnings: cobbles / gravel at each end of those edges.
  const surfaceOf: Record<string, string | undefined> = {};
  for (const e of net.edges) surfaceOf[e.id] = e.kind === "cobble" ? "cobbles" : e.kind === "strade" || e.kind === "towpath" ? "gravel" : undefined;
  for (const e of graph.edges) e.surface = surfaceOf[e.id.split("#")[0]];
  // Crossroads are two tees at the same spot of the through road (town square,
  // D): merge their nodes and drop the zero-length piece between them.
  yield;
  const canon = new Map<string, string>();
  let k = 0;
  for (const n of graph.nodes) {
    if (++k % 64 === 0) yield;
    const twin = graph.nodes.find((m) => m !== n && canon.get(m.id) === m.id && Math.hypot(m.x - n.x, m.z - n.z) < 4);
    canon.set(n.id, twin ? twin.id : n.id);
  }
  yield;
  graph.nodes = graph.nodes.filter((n) => canon.get(n.id) === n.id);
  const kept: typeof graph.edges = [];
  for (const e0 of graph.edges) {
    if (++k % 64 === 0) yield;
    const e = { ...e0, from: canon.get(e0.from) ?? e0.from, to: canon.get(e0.to) ?? e0.to };
    let len = 0;
    for (let i = 1; i < e.xs.length; i += 1) len += Math.hypot(e.xs[i] - e.xs[i - 1], e.zs[i] - e.zs[i - 1]);
    if (len > 2) kept.push(e);
  }
  graph.edges = kept;
  return graph;
}

function signPlaces(s: MainlandSites): SignPlace[] {
  return [
    { name: "Cadence Market", kind: "town", x: TOWN[0], z: TOWN[1], radius: 230 },
    { name: "Castle", kind: "landmark", x: s.castle.top.x, z: s.castle.top.z, radius: 80 },
    ...s.villages.map((v): SignPlace => ({ name: v.name, kind: "village", x: v.centre.x, z: v.centre.z, radius: 120 })),
    { name: "Port Cadence", kind: "city", x: CITY[0], z: CITY[1], radius: 900 },
    { name: "Winery", kind: "landmark", x: s.vineyards.winery.x, z: s.vineyards.winery.z, radius: 60 },
    { name: "Hot Springs", kind: "landmark", x: s.hotSprings.centre.x, z: s.hotSprings.centre.z, radius: 100 },
    { name: "Stadium", kind: "landmark", x: s.stadium.centre.x, z: s.stadium.centre.z, radius: 130 },
    { name: "Cycloop Island", kind: "island", x: 0, z: 0, radius: 1500 },
    { name: "Saltwind Strand", kind: "landmark", x: STRAND.x, z: (STRAND.z0 + STRAND.z1) / 2, radius: 200 },
  ];
}
