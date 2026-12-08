import { MAINLAND_ROADS as MR } from "../../world/mainlandRoads";
import { CITY, STRAND, TOWN } from "../../world/mainlandLayout";
import { getMainlandSites, type MainlandSites } from "../../world/mainlandSites";
import type { World } from "../../world/island";
import type { RoadEdge, RoadNetwork } from "../../world/roadNetwork";
import { planSignage, signGraphFromRoadNetwork, type SignPlace } from "../../world/signage";

/**
 * The mainland's sign plan (pure world data — runs in the stream workers, see
 * tasks.ts, so planning the whole network's signs never stalls a frame).
 */

/** The mainland's (+ causeway / lagoon crossing's) road signs. */
export function mainlandSignagePlan(world: World, sites: MainlandSites = getMainlandSites(world)) {
  return planSignage(mainlandSignGraph(world, sites), signPlaces(sites), { maxKm: 40 });
}

const SIGN_EDGES = new Set<string>([MR.causeway, MR.lagoonApproach, MR.lagoonBridge, MR.lagoonNorth]);

function mainlandSignGraph(world: World, s: MainlandSites) {
  const keep = (e: RoadEdge) => e.region === "mainland" || SIGN_EDGES.has(e.id);
  const net = { ...world.roads, edges: world.roads.edges.filter(keep), tees: world.roads.tees.filter((t) => keep(t.parent) && keep(t.branch)) } as RoadNetwork;
  const kindsPresent = [...new Set(net.edges.map((e) => e.kind))];
  const roadClass: Record<string, "major" | "minor" | "track"> = {};
  for (const e of net.edges) {
    if (e.kind === "strade" || e.kind === "towpath") roadClass[e.id] = "track";
    else if (e.kind === "cobble" || e.kind === "lane" || e.kind === "bridge-wood") roadClass[e.id] = "minor";
  }
  const ref = (r: string, origin?: string) => ({ ref: r, origin });
  const graph = signGraphFromRoadNetwork(net, {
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
  const canon = new Map<string, string>();
  for (const n of graph.nodes) {
    const twin = graph.nodes.find((m) => m !== n && canon.get(m.id) === m.id && Math.hypot(m.x - n.x, m.z - n.z) < 4);
    canon.set(n.id, twin ? twin.id : n.id);
  }
  graph.nodes = graph.nodes.filter((n) => canon.get(n.id) === n.id);
  graph.edges = graph.edges
    .map((e) => ({ ...e, from: canon.get(e.from) ?? e.from, to: canon.get(e.to) ?? e.to }))
    .filter((e) => {
      let len = 0;
      for (let i = 1; i < e.xs.length; i += 1) len += Math.hypot(e.xs[i] - e.xs[i - 1], e.zs[i] - e.zs[i - 1]);
      return len > 2;
    });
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
