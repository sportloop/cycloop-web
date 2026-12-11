import type { Route } from "../../core/route";
import type { World } from "../../world/island";
import { CASTLE, CAUSEWAY_VIA, CITY, HOT_SPRINGS, STADIUM, STRAND, TOWN, VILLAGES, VILLAGE_NAMES, VOLCANO, WINERY } from "../../world/mainlandLayout";
import { RIVER_LINE } from "../../world/mainland";
import { mapToWorld, REGIONS, type Region } from "../../world/regions";
import { spokesLighthouse } from "../../world/terrain/spokes";
import type { EdgeKind } from "../../world/roadNetwork";
import { polylinePath } from "./contours";

/**
 * Everything the world map draws, derived from the live world (road graph,
 * route registry, regions, the mainland plan) so new roads, routes and
 * regions appear without touching the map. Built once per world (memoised).
 */

export type MapBounds = { minX: number; maxX: number; minZ: number; maxZ: number };
export type XZ = [number, number];

export type MapRoad = { id: string; kind: EdgeKind; d: string; provisional: boolean };

export type RouteCategory = "starter" | "flat" | "rolling" | "mountain" | "gravel" | "city";

export const CATEGORY_ORDER: RouteCategory[] = ["starter", "flat", "rolling", "mountain", "gravel", "city"];
export const CATEGORY_LABEL: Record<RouteCategory, { title: string; blurb: string }> = {
  starter: { title: "Starter loops", blurb: "Cycloop Island" },
  flat: { title: "Flat & TT", blurb: "Fast and steady" },
  rolling: { title: "Rolling", blurb: "Ups and downs" },
  mountain: { title: "Mountain", blurb: "Big climbs" },
  gravel: { title: "Gravel", blurb: "Loose surfaces" },
  city: { title: "City", blurb: "Streets and crits" },
};

export type MapSegment = { id: string; name: string; kind: "climb" | "sprint"; d: string; start: XZ; length: number; rise: number };

export type MapRoute = {
  id: string;
  /** Forward course id (reverse variants share their course's card). */
  courseId: string;
  route: Route;
  category: RouteCategory;
  /** Region names the route visits, in first-visit order. */
  regions: string[];
  d: string;
  /** Decimated polyline (hit testing). */
  pts: Float32Array;
  bbox: MapBounds;
  start: XZ;
  startHeading: number;
  arrows: { x: number; z: number; a: number }[];
  segments: MapSegment[];
  /** Stretches on loose surfaces (gravel, strade, towpath). */
  loose: string;
};

export type Landmark = {
  id: string;
  kind: "volcano" | "castle" | "city" | "velodrome" | "causeway" | "lighthouse" | "town" | "village" | "winery" | "springs";
  name: string;
  at: XZ;
  /** Not built yet (planning layout). */
  planned?: boolean;
  /** Zoom-out priority: 0 = always, 1 = medium, 2 = close up only. */
  tier: 0 | 1 | 2;
};

export type RegionLabel = { id: string; name: string; sub: string; at: XZ; rotate?: number; size: "xl" | "lg" | "md"; planned?: boolean };

export type PlannedArea = { id: string; name: string; sub: string; islands: string; roads: string[]; bridges: string[]; label: XZ };

export type WorldMapData = {
  bounds: MapBounds;
  roads: MapRoad[];
  routes: MapRoute[];
  river: string;
  landmarks: Landmark[];
  labels: RegionLabel[];
  planned: PlannedArea[];
};

// ---------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------

const near = (x: number, z: number, p: XZ, r: number) => (x - p[0]) ** 2 + (z - p[1]) ** 2 < r * r;

/** Route type from its own profile, surfaces and where it goes. */
export function classify(route: Route, regionIds: string[]): RouteCategory {
  if (regionIds.length > 0 && regionIds.every((r) => r === "cycloop")) return "starter";
  const km = Math.max(0.5, route.length / 1000);
  const perKm = route.totalAscent / km;
  const relief = route.maxElevation - route.minElevation;
  let inCity = 0;
  const stride = Math.max(1, Math.floor(route.count / 400));
  let n = 0;
  for (let i = 0; i < route.count; i += stride) {
    n += 1;
    if (near(route.xs[i], route.zs[i], CITY, 2300)) inCity += 1;
  }
  if (inCity / Math.max(1, n) > 0.5) return "city";
  if (route.gravelShare >= 0.3) return "gravel";
  if (relief >= 450 || perKm >= 18) return "mountain";
  if (perKm < 5) return "flat";
  return "rolling";
}

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------

/** Deterministic wobbly blob (planned islands). */
function blob(cx: number, cy: number, rx: number, ry: number, seed: number, rough = 0.12, n = 40): XZ[] {
  const ph = [1.3, 2.1, 0.4, 4.2].map((p) => p * (seed % 7) + seed * 0.37);
  const out: XZ[] = [];
  for (let i = 0; i < n; i += 1) {
    const a = (2 * Math.PI * i) / n;
    let k = 1;
    [2, 3, 5, 7].forEach((f, j) => (k += rough * 0.6 ** j * Math.sin(f * a + ph[j])));
    out.push(mapToWorld(cx + rx * k * Math.cos(a), cy + ry * k * Math.sin(a)));
  }
  return out;
}

const closedPath = (pts: XZ[]) => {
  // Catmull-Rom → cubic Béziers (round planning shapes).
  const n = pts.length;
  let d = `M${pts[0][0].toFixed(0)} ${pts[0][1].toFixed(0)}`;
  for (let i = 0; i < n; i += 1) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${c1[0].toFixed(0)} ${c1[1].toFixed(0)} ${c2[0].toFixed(0)} ${c2[1].toFixed(0)} ${p2[0].toFixed(0)} ${p2[1].toFixed(0)}`;
  }
  return `${d}Z`;
};
const linePath = (pts: XZ[]) => pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(0)} ${p[1].toFixed(0)}`).join("");
const M = (pts: [number, number][]) => pts.map(([x, y]) => mapToWorld(x, y));

const hasRegion = (needle: string) => REGIONS.some((r) => r.id.toLowerCase().includes(needle) || r.name.toLowerCase().includes(needle));

/** Areas on the plan that aren't built yet (hidden automatically once a region of that name exists). */
function plannedAreas(): PlannedArea[] {
  const out: PlannedArea[] = [];
  if (!hasRegion("hollowpine")) {
    const loop = blob(318, 205, 52, 48, 99, 0.14, 24);
    out.push({
      id: "hollowpine",
      name: "Hollowpine",
      sub: "Forest island · lakes · gravel",
      islands: closedPath(blob(330, 215, 88, 92, 23, 0.1)),
      roads: [closedPath(loop), linePath(M([[392, 228], [365, 270], [332, 300]]))],
      bridges: [linePath(M([[332, 300], [372, 425]])), linePath(M([[458, 245], [392, 228]]))],
      label: mapToWorld(330, 120),
    });
  }
  if (!hasRegion("spokes")) {
    const isl: [number, number, number][] = [[842, 742, 24], [898, 752, 22], [948, 722, 24], [982, 672, 22]];
    out.push({
      id: "spokes",
      name: "The Spokes",
      sub: "Islets · wooden bridges",
      islands: isl.map(([x, y, r], i) => closedPath(blob(x, y, r, r * 0.85, 60 + i, 0.18, 20))).join(""),
      roads: [],
      bridges: [linePath(M([[880, 500], [930, 580], [965, 630], [982, 672], [948, 722], [898, 752], [842, 742], [790, 688]]))],
      label: mapToWorld(1005, 790),
    });
  }
  return out;
}

function regionLabels(planned: PlannedArea[]): RegionLabel[] {
  const out: RegionLabel[] = REGIONS.map((r: Region) => ({
    id: r.id,
    name: r.name,
    sub: r.id === "cycloop" ? "Starter island" : r.id === "mainland" ? "Farms · river valley · castle hill" : r.id === "spokes" ? "Islets · bridges · lighthouse" : "",
    at: r.id === "mainland" ? ([r.centre.x, r.centre.z + 1400] as XZ) : r.id === "cycloop" ? ([0, 1950] as XZ) : r.id === "spokes" ? ([r.centre.x + 1700, r.centre.z + 1500] as XZ) : ([r.centre.x, r.centre.z] as XZ),
    size: r.id === "mainland" ? ("xl" as const) : ("lg" as const),
  }));
  out.push(
    { id: "ashcrown", name: "Mount Ashcrown", sub: `Volcano · ${VOLCANO.height.toLocaleString("en")} m`, at: [VOLCANO.x, VOLCANO.z - 3500], size: "lg" },
    { id: "cadence", name: "Port Cadence", sub: "City · crits · velodrome", at: [CITY[0] + 3100, CITY[1] - 900], size: "lg" },
    { id: "strand", name: "Saltwind Strand", sub: "", at: [STRAND.x - 650, (STRAND.z0 + STRAND.z1) / 2], rotate: -90, size: "md" }
  );
  for (const p of planned) out.push({ id: p.id, name: p.name, sub: p.sub, at: p.label, size: "lg", planned: true });
  return out;
}

function landmarks(world: World, planned: PlannedArea[]): Landmark[] {
  const mid = CAUSEWAY_VIA[Math.floor(CAUSEWAY_VIA.length / 2)];
  const harbour = world.route;
  const out: Landmark[] = [
    { id: "volcano", kind: "volcano", name: "Ashcrown summit", at: [VOLCANO.x, VOLCANO.z], tier: 0 },
    { id: "castle", kind: "castle", name: "Castle", at: CASTLE, tier: 0 },
    { id: "town", kind: "town", name: "Cadence Market", at: TOWN, tier: 1 },
    { id: "city", kind: "city", name: "", at: CITY, tier: 0 },
    { id: "velodrome", kind: "velodrome", name: "Velodrome", at: STADIUM, tier: 1 },
    { id: "causeway", kind: "causeway", name: "The Causeway", at: mid, tier: 0 },
    { id: "harbour", kind: "lighthouse", name: "Harbour", at: [harbour.xs[0], harbour.zs[0]], tier: 0 },
    { id: "winery", kind: "winery", name: "Winery", at: WINERY, tier: 2 },
    { id: "springs", kind: "springs", name: "Hot springs", at: HOT_SPRINGS, tier: 2 },
    ...VILLAGES.map((v, i): Landmark => ({ id: `village-${i}`, kind: "village", name: VILLAGE_NAMES[i], at: v, tier: 2 })),
  ];
  if (planned.some((p) => p.id === "spokes")) out.push({ id: "spokes-light", kind: "lighthouse", name: "Spokes light", at: mapToWorld(985, 650), planned: true, tier: 1 });
  else out.push({ id: "spokes-light", kind: "lighthouse", name: "Rimhead Light", at: spokesLighthouse(), tier: 1 });
  return out;
}

function mapRoute(world: World, route: Route, byId: Map<string, Route>): MapRoute {
  const legs = world.legs(route.id);
  const regionIds: string[] = [];
  for (const leg of legs) {
    const r = world.roads.edge(leg.edge)?.region;
    if (r && !regionIds.includes(r)) regionIds.push(r);
  }
  const regions = regionIds.map((id) => REGIONS.find((r) => r.id === id)?.name ?? id);
  const course = route.reverse && route.oppositeId && byId.has(route.oppositeId) ? route.oppositeId : route.id;
  const n = route.count;
  const stride = Math.max(1, Math.round(20 / route.step));
  const pts: number[] = [];
  const bbox = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (let i = 0; i < n; i += stride) {
    const x = route.xs[i];
    const z = route.zs[i];
    pts.push(x, z);
    bbox.minX = Math.min(bbox.minX, x);
    bbox.maxX = Math.max(bbox.maxX, x);
    bbox.minZ = Math.min(bbox.minZ, z);
    bbox.maxZ = Math.max(bbox.maxZ, z);
  }
  pts.push(route.xs[0], route.zs[0]);
  // Direction chevrons every ~400 m (the view thins them when zoomed out).
  const arrows: MapRoute["arrows"] = [];
  const count = Math.max(8, Math.min(60, Math.round(route.length / 400)));
  for (let k = 0; k < count; k += 1) {
    const s = route.sample(((k + 0.5) / count) * route.length);
    arrows.push({ x: s.x, z: s.z, a: (Math.atan2(s.tz, s.tx) * 180) / Math.PI });
  }
  const segments: MapSegment[] = route.segments.map((seg) => {
    const i0 = Math.max(0, Math.floor(seg.start / route.step));
    const i1 = Math.min(n, Math.ceil(seg.end / route.step) + 1);
    const wraps = seg.end < seg.start;
    let d: string;
    if (!wraps) d = polylinePath(route.xs, route.zs, 10, false, i0, i1);
    else d = polylinePath(route.xs, route.zs, 10, false, i0, n) + polylinePath(route.xs, route.zs, 10, false, 0, Math.ceil(seg.end / route.step) + 1);
    const length = wraps ? route.length - seg.start + seg.end : seg.end - seg.start;
    return {
      id: seg.id,
      name: seg.name,
      kind: seg.kind,
      d,
      start: [route.xs[i0], route.zs[i0]],
      length,
      rise: route.elevationAt(seg.end) - route.elevationAt(seg.start),
    };
  });
  // Loose-surface stretches (surface codes: 1 gravel, 3 strade, 4 towpath).
  let loose = "";
  if (route.surfaces.length === n) {
    let from = -1;
    for (let i = 0; i <= n; i += 1) {
      const on = i < n && (route.surfaces[i] === 1 || route.surfaces[i] === 3 || route.surfaces[i] === 4);
      if (on && from < 0) from = i;
      else if (!on && from >= 0) {
        loose += polylinePath(route.xs, route.zs, 10, false, from, Math.min(n, i + 1));
        from = -1;
      }
    }
  }
  return {
    id: route.id,
    courseId: course,
    loose,
    route,
    category: classify(route, regionIds),
    regions,
    d: polylinePath(route.xs, route.zs, 12, true),
    pts: new Float32Array(pts),
    bbox,
    start: [route.xs[0], route.zs[0]],
    startHeading: (Math.atan2(route.tzs[0], route.txs[0]) * 180) / Math.PI,
    arrows,
    segments,
  };
}

const cache = new WeakMap<World, WorldMapData>();

export function worldMapData(world: World): WorldMapData {
  const hit = cache.get(world);
  if (hit) return hit;
  const planned = plannedAreas();
  // Map extent: every region and planned area, plus some sea.
  const b = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  const grow = (x: number, z: number) => {
    b.minX = Math.min(b.minX, x);
    b.maxX = Math.max(b.maxX, x);
    b.minZ = Math.min(b.minZ, z);
    b.maxZ = Math.max(b.maxZ, z);
  };
  for (const r of REGIONS) {
    grow(r.bounds.minX, r.bounds.minZ);
    grow(r.bounds.maxX, r.bounds.maxZ);
  }
  for (const [x, y] of [[230, 110], [430, 320], [1020, 790]] as [number, number][]) grow(...mapToWorld(x, y));
  const pad = 600;
  const bounds = { minX: b.minX - pad, maxX: b.maxX + pad, minZ: b.minZ - pad, maxZ: b.maxZ + pad + 600 };

  const roads: MapRoad[] = world.roads.edges
    .filter((e) => e.kind !== "ramp")
    .map((e) => ({ id: e.id, kind: e.kind, d: polylinePath(e.line.xs, e.line.zs, 15, e.line.closed), provisional: !!e.provisional }));

  const byId = new Map(world.routes.map((r) => [r.id, r]));
  const routes = world.routes.map((r) => mapRoute(world, r, byId));

  const river = polylinePath(
    RIVER_LINE.map((p) => p[0]),
    RIVER_LINE.map((p) => p[1]),
    30
  );

  const data: WorldMapData = { bounds, roads, routes, river, landmarks: landmarks(world, planned), labels: regionLabels(planned), planned };
  cache.set(world, data);
  return data;
}

/** Squared distance (m²) from (x, z) to a route's decimated polyline. */
export function distanceToRoute(r: MapRoute, x: number, z: number): number {
  const p = r.pts;
  let best = Infinity;
  for (let k = 0; k + 3 < p.length; k += 2) {
    const ax = p[k];
    const az = p[k + 1];
    const dx = p[k + 2] - ax;
    const dz = p[k + 3] - az;
    const l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
    const ex = ax + dx * t - x;
    const ez = az + dz * t - z;
    const d = ex * ex + ez * ez;
    if (d < best) best = d;
  }
  return best;
}
