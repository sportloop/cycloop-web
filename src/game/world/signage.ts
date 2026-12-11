import type { Centreline, EdgeKind, RoadNetwork } from "./roadNetwork";

/**
 * Road signage planner: given a road graph and a list of named places, works
 * out where every sign goes and what it says.
 *
 * - **Direction signs** before each junction, one per arm entering it: a
 *   finger board per exit listing the places best reached that way (shortest
 *   road path), with road distances in km.
 * - **Kilometre stones** every km along each road, counted from its origin.
 * - **Place boards** where a road crosses a village / town / city boundary:
 *   the name for riders coming in, the crossed-out name for riders leaving.
 * - **Warnings** from geometry and edge data: steep grades (≥ 8 %, the % on
 *   the sign), sharp bends (warning triangle + chevron boards on the outside),
 *   cattle grids, level crossings, cobbles, gravel.
 *
 * The planner works on a small abstract graph (`SignGraph`: junction nodes +
 * polyline edges) so it runs on any road layout; `signGraphFromRoadNetwork`
 * derives one from the game's `RoadNetwork` (splitting edges at T-junctions).
 *
 * Pure and deterministic (no three.js, no randomness, SSR-safe). The output is
 * plain data; render/mainland/signage builds the meshes.
 *
 * Conventions: world XZ metres, right-hand traffic by default. `heading` is a
 * yaw (three.js `rotation.y`): the sign's local +Z (its readable face) points
 * along (sin h, cos h), i.e. back toward the riders it's meant for. The rider's
 * right is the sign's local +X.
 */

// ---------------------------------------------------------------------------
// Input types
// ---------------------------------------------------------------------------

export type PlaceKind = "town" | "village" | "city" | "landmark" | "island";

export type SignPlace = {
  name: string;
  x: number;
  z: number;
  kind: PlaceKind;
  /** Built-up radius (m) for entry/exit boards; defaults per kind (`opts.placeRadius`). */
  radius?: number;
  /** Importance multiplier for destination ranking (defaults per kind). */
  weight?: number;
};

export type HazardKind = "grade" | "bend" | "cattle-grid" | "level-crossing" | "cobbles" | "gravel";

/** A spot hazard along an edge (s..s1 in edge distance, s1 defaults to s). */
export type SignEdgeFeature = { kind: "cattle-grid" | "level-crossing" | "cobbles" | "gravel"; s: number; s1?: number };

/** Board colour family: blue = major destinations, white = local, yellow = leisure / cycle / gravel. */
export type BoardTone = "white" | "blue" | "yellow";

export type SignEdge = {
  id: string;
  /** Node ids at the polyline's first / last sample (equal for a closed loop). */
  from: string;
  to: string;
  /** Centreline samples (any spacing). */
  xs: ArrayLike<number>;
  zs: ArrayLike<number>;
  /** Road elevations (for grade warnings and sign heights). */
  ys?: ArrayLike<number>;
  /** Paved half width (m). Default 4. */
  half?: number;
  /** Road class; picks the board tone (track → yellow). Default "major". */
  roadClass?: "major" | "minor" | "track";
  /** Whole-edge surface: "cobbles" / "gravel" put a warning at each end. */
  surface?: string;
  features?: SignEdgeFeature[];
  /** Not signposted as a destination route (e.g. closed slip roads). */
  noThrough?: boolean;
};

/** A road for kilometre stones (a polyline in its own distance axis). Defaults to one road per edge. */
export type SignRoad = {
  id: string;
  /** Short reference painted on the stones' caps ("D7"). */
  ref?: string;
  /** Name of the place the kilometres count from. */
  origin?: string;
  xs: ArrayLike<number>;
  zs: ArrayLike<number>;
  ys?: ArrayLike<number>;
  closed?: boolean;
  half?: number;
  /** Count kilometres from the polyline's end instead of its start. */
  reverse?: boolean;
};

export type SignNode = { id: string; x: number; z: number };

export type SignGraph = { nodes: SignNode[]; edges: SignEdge[]; roads?: SignRoad[] };

export type SignageOptions = {
  /** +1 right-hand traffic (signs on the right), -1 left-hand. */
  side?: 1 | -1;
  /** Distance (m) before a junction for its direction signs. */
  approach?: number;
  /** Destinations per direction sign (raised to one per exit when there are more exits). */
  maxDestinations?: number;
  /** Destination lines per finger board. */
  maxPerBoard?: number;
  /** Ignore destinations farther than this by road (km). */
  maxKm?: number;
  /** Kilometre stone spacing (m). */
  kmSpacing?: number;
  /** Steep-grade warning threshold (fraction). */
  steepGrade?: number;
  /** Bends tighter than this radius (m) … */
  bendRadius?: number;
  /** … turning at least this much in total (radians) get warnings + chevrons. */
  bendMinTurn?: number;
  /** Warning signs stand this far (m) before the hazard. */
  warnAhead?: number;
  /** Gap (m) between the paved edge and a sign. */
  lateral?: number;
  /** Built-up radius per place kind (m). */
  placeRadius?: Partial<Record<PlaceKind, number>>;
  /** Per-road km options, keyed by road id (overrides SignRoad.ref/origin/reverse). */
  roads?: Record<string, { ref?: string; origin?: string; reverse?: boolean }>;
  /** Kinds of sign to plan (default: all). */
  include?: Partial<Record<"direction" | "km" | "place" | "warning", boolean>>;
};

// ---------------------------------------------------------------------------
// Output types
// ---------------------------------------------------------------------------

type SignBase = {
  id: string;
  x: number;
  /** Road elevation at the sign's station (if the edge has elevations), else 0. */
  y: number;
  z: number;
  /** Yaw: the readable face points along (sin, cos) — toward the riders it serves. */
  heading: number;
  /** Side of the road relative to the served direction of travel (+1 right). */
  side: 1 | -1;
  /** Edge (or road, for km stones) and distance along it of the station. */
  edge: string;
  s: number;
  /** Lateral offset (m) of the sign from the centreline (positive = the `side` side). */
  offset: number;
  /** Text lines, top to bottom (for debugging, tooltips and simple renderers). */
  lines: string[];
};

export type SignDestination = { name: string; kind: PlaceKind; km: number; text: string };

export type ArrowKind = "ahead" | "ahead-left" | "ahead-right" | "left" | "right";

export type DirectionBoard = {
  /** Exit edge id. */
  exit: string;
  /** Signed turn angle (radians, + = right) from the approach to the exit. */
  turn: number;
  arrow: ArrowKind;
  tone: BoardTone;
  destinations: SignDestination[];
};

export type DirectionSign = SignBase & { kind: "direction"; node: string; boards: DirectionBoard[] };
export type KmStone = SignBase & { kind: "km"; road: string; ref: string; km: number; origin?: string };
export type PlaceBoard = SignBase & { kind: "place-entry" | "place-exit"; place: string; placeKind: PlaceKind };
export type WarningSign = SignBase & {
  kind: "warning";
  hazard: HazardKind;
  /** grade: signed fraction (+ climb ahead, − descent). */
  grade?: number;
  /** bend: +1 right, −1 left. */
  turn?: 1 | -1;
  /** Optional sub-plate text ("1.2 km"). */
  plate?: string;
};
/** Bend chevron board; two-sided (the arrows point into the bend in world space). */
export type ChevronBoard = SignBase & { kind: "chevron"; turn: 1 | -1 };

export type SignItem = DirectionSign | KmStone | PlaceBoard | WarningSign | ChevronBoard;

export type SignagePlan = {
  items: SignItem[];
  /** Junctions found (degree ≥ 3). */
  junctions: { id: string; x: number; z: number; degree: number }[];
};

// ---------------------------------------------------------------------------
// Polyline helper
// ---------------------------------------------------------------------------

type Frame = { x: number; z: number; y: number; tx: number; tz: number };

/** Arc-length parametrised polyline (also used by the render-side furniture). */
export class Poly {
  readonly n: number;
  readonly cum: Float64Array;
  readonly length: number;
  constructor(
    readonly xs: ArrayLike<number>,
    readonly zs: ArrayLike<number>,
    readonly ys: ArrayLike<number> | undefined,
    readonly closed: boolean
  ) {
    this.n = xs.length;
    const segs = closed ? this.n : this.n - 1;
    this.cum = new Float64Array(segs + 1);
    for (let i = 0; i < segs; i += 1) {
      const j = (i + 1) % this.n;
      this.cum[i + 1] = this.cum[i] + Math.hypot(xs[j] - xs[i], zs[j] - zs[i]);
    }
    this.length = this.cum[segs];
  }

  /** Segment index and fraction at distance s (clamped, or wrapped when closed). */
  private locate(s: number): [number, number] {
    const L = this.length;
    if (this.closed) s = ((s % L) + L) % L;
    else s = Math.max(0, Math.min(L, s));
    let lo = 0;
    let hi = this.cum.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.cum[mid] <= s) lo = mid;
      else hi = mid;
    }
    const seg = this.cum[lo + 1] - this.cum[lo];
    return [lo, seg > 1e-9 ? (s - this.cum[lo]) / seg : 0];
  }

  at(s: number): Frame {
    const [i, f] = this.locate(s);
    const j = (i + 1) % this.n;
    const x = this.xs[i] + (this.xs[j] - this.xs[i]) * f;
    const z = this.zs[i] + (this.zs[j] - this.zs[i]) * f;
    const y = this.ys ? this.ys[i] + (this.ys[j] - this.ys[i]) * f : 0;
    // Tangent from a short chord (smooths polyline kinks).
    const d = Math.min(4, this.length / 4);
    const a = this.pos(s - d);
    const b = this.pos(s + d);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return { x, z, y, tx: (b[0] - a[0]) / len, tz: (b[1] - a[1]) / len };
  }

  pos(s: number): [number, number] {
    const [i, f] = this.locate(s);
    const j = (i + 1) % this.n;
    return [this.xs[i] + (this.xs[j] - this.xs[i]) * f, this.zs[i] + (this.zs[j] - this.zs[i]) * f];
  }

  /** Nearest station to (x, z): distance along, distance away. */
  project(x: number, z: number): { s: number; d: number } {
    let best = { s: 0, d: Infinity };
    const segs = this.cum.length - 1;
    for (let i = 0; i < segs; i += 1) {
      const j = (i + 1) % this.n;
      const ax = this.xs[i];
      const az = this.zs[i];
      const dx = this.xs[j] - ax;
      const dz = this.zs[j] - az;
      const l2 = dx * dx + dz * dz;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
      const d = Math.hypot(ax + dx * t - x, az + dz * t - z);
      if (d < best.d) best = { s: this.cum[i] + t * (this.cum[i + 1] - this.cum[i]), d };
    }
    return best;
  }
}

// ---------------------------------------------------------------------------
// Planner
// ---------------------------------------------------------------------------

const PLACE_RADIUS: Record<PlaceKind, number> = { village: 110, town: 200, city: 420, landmark: 0, island: 0 };
const PLACE_WEIGHT: Record<PlaceKind, number> = { city: 4, island: 3, town: 2.6, landmark: 1.8, village: 1.4 };
/** Distance (m) around a junction kept clear of km stones / warnings. */
const NODE_CLEAR = 22;

const DEFAULTS = {
  side: 1 as 1 | -1,
  approach: 55,
  maxDestinations: 3,
  maxPerBoard: 2,
  maxKm: 80,
  kmSpacing: 1000,
  steepGrade: 0.08,
  bendRadius: 40,
  bendMinTurn: (50 * Math.PI) / 180,
  warnAhead: 70,
  lateral: 1.3,
};

/** "0.8", "3.5", "12" — one decimal under 10 km (dropped when whole). */
export function formatKm(km: number) {
  if (km < 9.95) {
    const r = Math.round(km * 10) / 10;
    return Number.isInteger(r) ? String(r) : r.toFixed(1);
  }
  return String(Math.round(km));
}

const headingOf = (tx: number, tz: number) => Math.atan2(tx, tz);

type Arm = { edge: SignEdge; poly: Poly; end: "start" | "end"; node: string };

/** A sliced computation: `yield`s between bounded pieces of work (~1.5 ms each). */
export type SignSteps<T> = Generator<void, T, void>;

/** Run a sliced computation to completion. */
export function drainSteps<T>(steps: SignSteps<T>): T {
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/** Work clock for sliced loops: `due()` once ~`ms` of work has passed since the last `reset()`. */
function workClock(ms = 1.5) {
  const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
  let t = now();
  return {
    due: () => now() - t > ms,
    reset: () => {
      t = now();
    },
  };
}

export function planSignage(graph: SignGraph, places: SignPlace[], options: SignageOptions = {}): SignagePlan {
  return drainSteps(planSignageSteps(graph, places, options));
}

/** `planSignage`, sliced (yields every ~1.5 ms of work; same result). */
export function* planSignageSteps(graph: SignGraph, places: SignPlace[], options: SignageOptions = {}): SignSteps<SignagePlan> {
  const clk = workClock();
  const o = { ...DEFAULTS, ...options };
  const include = { direction: true, km: true, place: true, warning: true, ...options.include };
  const radiusOf = (p: SignPlace) => p.radius ?? options.placeRadius?.[p.kind] ?? PLACE_RADIUS[p.kind];
  const weightOf = (p: SignPlace) => p.weight ?? PLACE_WEIGHT[p.kind];
  const side = o.side;

  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const edges = graph.edges.filter((e) => e.xs.length >= 2);
  const polys = new Map<string, Poly>();
  for (const e of edges) {
    polys.set(e.id, new Poly(e.xs, e.zs, e.ys, false));
    if (clk.due()) {
      yield;
      clk.reset();
    }
  }
  const arms = new Map<string, Arm[]>();
  for (const e of edges) {
    for (const end of ["start", "end"] as const) {
      const node = end === "start" ? e.from : e.to;
      if (!arms.has(node)) arms.set(node, []);
      arms.get(node)!.push({ edge: e, poly: polys.get(e.id)!, end, node });
    }
  }
  const junctions = [...arms.entries()].filter(([, a]) => a.length >= 3).map(([id, a]) => {
    const n = nodes.get(id);
    const p = a[0].end === "start" ? a[0].poly.pos(0) : a[0].poly.pos(a[0].poly.length);
    return { id, x: n?.x ?? p[0], z: n?.z ?? p[1], degree: a.length };
  });
  const junctionPts = junctions.map((j) => [j.x, j.z] as const);
  const nearJunction = (x: number, z: number, r = NODE_CLEAR) => junctionPts.some(([jx, jz]) => Math.hypot(jx - x, jz - z) < r);

  const items: SignItem[] = [];
  /** Occupied stations per (edge, direction): keeps signs from piling up. */
  const taken = new Map<string, number[]>();
  const reserve = (edge: string, dir: 1 | -1, s: number) => {
    const k = `${edge}|${dir}`;
    if (!taken.has(k)) taken.set(k, []);
    taken.get(k)!.push(s);
  };
  /** Moves s back (against `dir`) until it's clear of other signs for that direction. */
  const free = (edge: string, dir: 1 | -1, s: number, L: number) => {
    const list = taken.get(`${edge}|${dir}`) ?? [];
    for (let k = 0; k < 6; k += 1) {
      if (!list.some((t) => Math.abs(t - s) < 9)) return s;
      s -= dir * 11;
    }
    return s >= 0 && s <= L ? s : NaN;
  };

  /** Common fields for a sign at edge distance s serving travel direction `dir` (+1 = increasing s). */
  const station = (id: string, edgeId: string, poly: Poly, s: number, dir: 1 | -1, half: number, extra = 0, signSide = side) => {
    const f = poly.at(s);
    const tx = f.tx * dir;
    const tz = f.tz * dir;
    // Rider's right = (-tz, tx).
    const offset = half + o.lateral + extra;
    return {
      id,
      x: f.x + -tz * offset * signSide,
      y: f.y,
      z: f.z + tx * offset * signSide,
      heading: headingOf(-tx, -tz),
      side: signSide,
      edge: edgeId,
      s,
      offset,
    };
  };

  // ---- Direction signs ---------------------------------------------------
  if (include.direction && places.length) {
    // Road graph with place anchors inserted as vertices.
    type V = { id: string; adj: { to: number; w: number; arm: number }[] };
    const verts: V[] = [];
    const vIndex = new Map<string, number>();
    const vert = (id: string) => {
      let i = vIndex.get(id);
      if (i === undefined) {
        i = verts.length;
        verts.push({ id, adj: [] });
        vIndex.set(id, i);
      }
      return i;
    };
    const anchors: ({ edge: SignEdge; s: number; d: number } | null)[] = [];
    for (const p of places) {
      let best: { edge: SignEdge; s: number; d: number } | null = null;
      for (const e of edges) {
        if (e.noThrough) continue;
        const pr = polys.get(e.id)!.project(p.x, p.z);
        if (!best || pr.d < best.d) best = { edge: e, s: pr.s, d: pr.d };
        if (clk.due()) {
          yield;
          clk.reset();
        }
      }
      anchors.push(best);
    }
    // Arm ids: per (edge, end), so Dijkstra can label the first arm taken.
    const armIds = new Map<string, number>();
    const armKey = (edge: string, end: "start" | "end") => `${edge}|${end}`;
    for (const e of edges) {
      if (e.noThrough) continue;
      const L = polys.get(e.id)!.length;
      const stops: { s: number; v: number }[] = [
        { s: 0, v: vert(`n:${e.from}`) },
        { s: L, v: vert(`n:${e.to}`) },
      ];
      anchors.forEach((a, pi) => {
        if (a && a.edge === e) stops.push({ s: Math.min(L, Math.max(0, a.s)), v: vert(`p:${pi}`) });
      });
      stops.sort((a, b) => a.s - b.s);
      const startArm = armIds.size;
      armIds.set(armKey(e.id, "start"), startArm);
      const endArm = armIds.size;
      armIds.set(armKey(e.id, "end"), endArm);
      for (let i = 0; i + 1 < stops.length; i += 1) {
        const w = stops[i + 1].s - stops[i].s;
        // The arm label only matters for the first hop out of a junction.
        verts[stops[i].v].adj.push({ to: stops[i + 1].v, w, arm: i === 0 ? startArm : -1 });
        verts[stops[i + 1].v].adj.push({ to: stops[i].v, w, arm: i + 1 === stops.length - 1 ? endArm : -1 });
      }
    }
    const placeVerts = places.map((_, pi) => vIndex.get(`p:${pi}`));

    for (const j of junctions) {
      if (clk.due()) {
        yield;
        clk.reset();
      }
      const src = vIndex.get(`n:${j.id}`);
      if (src === undefined) continue;
      // Dijkstra labelling each vertex with the arm leaving the junction.
      const dist = new Float64Array(verts.length).fill(Infinity);
      const first = new Int32Array(verts.length).fill(-1);
      const done = new Uint8Array(verts.length);
      dist[src] = 0;
      for (;;) {
        let u = -1;
        for (let i = 0; i < verts.length; i += 1) if (!done[i] && dist[i] < Infinity && (u < 0 || dist[i] < dist[u])) u = i;
        if (u < 0) break;
        done[u] = 1;
        for (const a of verts[u].adj) {
          const d = dist[u] + a.w;
          if (d < dist[a.to] - 1e-6) {
            dist[a.to] = d;
            first[a.to] = u === src ? a.arm : first[u];
          }
        }
      }
      // Arm leaving the junction at an edge's start → that edge's "start" arm, etc.
      const jArms = arms.get(j.id)!;
      const reach = jArms.map(() => [] as { place: SignPlace; km: number; score: number }[]);
      places.forEach((p, pi) => {
        const v = placeVerts[pi];
        if (v === undefined || first[v] < 0) return;
        if (Math.hypot(p.x - j.x, p.z - j.z) < Math.max(radiusOf(p), 60)) return; // already here
        const km = dist[v] / 1000;
        if (km > o.maxKm) return;
        const armIdx = jArms.findIndex((a) => armIds.get(armKey(a.edge.id, a.end)) === first[v]);
        if (armIdx < 0) return;
        reach[armIdx].push({ place: p, km, score: Math.max(km, 0.3) / weightOf(p) });
      });
      for (const list of reach) list.sort((a, b) => a.score - b.score);

      jArms.forEach((inArm, ai) => {
        const poly = inArm.poly;
        const L = poly.length;
        if (L < 24) return;
        // Travel toward the junction along the approach arm.
        const dir: 1 | -1 = inArm.end === "end" ? 1 : -1;
        const sJ = inArm.end === "end" ? L : 0;
        const back = Math.min(o.approach, L * 0.45);
        let s = sJ - dir * back;
        s = free(inArm.edge.id, dir, s, L);
        if (!Number.isFinite(s)) return;
        const fin = poly.at(sJ);
        const tin = { x: fin.tx * dir, z: fin.tz * dir };
        const exits = jArms
          .map((arm, bi) => ({ arm, bi }))
          .filter(({ bi }) => bi !== ai && reach[bi].length)
          .map(({ arm, bi }) => {
            const ap = arm.poly;
            const look = Math.min(25, ap.length * 0.5);
            const [px, pz] = ap.pos(arm.end === "start" ? look : ap.length - look);
            const len = Math.hypot(px - j.x, pz - j.z) || 1;
            const ox = (px - j.x) / len;
            const oz = (pz - j.z) / len;
            // Signed turn (+ right): right of travel = (-tz, tx).
            const turn = Math.atan2(ox * -tin.z + oz * tin.x, ox * tin.x + oz * tin.z);
            return { arm, bi, turn };
          });
        if (!exits.length) return;
        // One destination per exit first (best score), then fill up to the cap.
        const cap = Math.max(o.maxDestinations, exits.length);
        const chosen = new Map<number, typeof reach[number]>();
        let count = 0;
        for (const ex of [...exits].sort((a, b) => reach[a.bi][0].score - reach[b.bi][0].score)) {
          if (count >= cap) break;
          chosen.set(ex.bi, [reach[ex.bi][0]]);
          count += 1;
        }
        const rest = exits
          .filter((ex) => chosen.has(ex.bi))
          .flatMap((ex) => reach[ex.bi].slice(1).map((r) => ({ r, bi: ex.bi })))
          .sort((a, b) => a.r.score - b.r.score);
        for (const { r, bi } of rest) {
          if (count >= cap) break;
          const list = chosen.get(bi)!;
          if (list.length >= o.maxPerBoard) continue;
          list.push(r);
          count += 1;
        }
        const boards: DirectionBoard[] = exits
          .filter((ex) => chosen.has(ex.bi))
          .map((ex) => {
            const dests = chosen.get(ex.bi)!.sort((a, b) => a.km - b.km);
            const a = Math.abs(ex.turn);
            const lr = ex.turn > 0 ? "right" : "left";
            const arrow: ArrowKind = a < (25 * Math.PI) / 180 ? "ahead" : a < (62 * Math.PI) / 180 ? (`ahead-${lr}` as ArrowKind) : lr;
            const cls = ex.arm.edge.roadClass ?? "major";
            const tone: BoardTone = cls === "track" ? "yellow" : dests.some((d) => d.place.kind === "city" || d.place.kind === "island") ? "blue" : dests.every((d) => d.place.kind === "landmark") ? "yellow" : "white";
            return {
              exit: ex.arm.edge.id,
              turn: ex.turn,
              arrow,
              tone,
              destinations: dests.map((d) => ({ name: d.place.name, kind: d.place.kind, km: Math.round(d.km * 10) / 10, text: formatKm(d.km) })),
            };
          });
        // Reading order: ahead first, then left, then right.
        const rank = (b: DirectionBoard) => (b.arrow === "ahead" ? 0 : b.turn < 0 ? 1 : 2) + Math.abs(b.turn) * 0.01;
        boards.sort((a, b) => rank(a) - rank(b));
        reserve(inArm.edge.id, dir, s);
        const st = station(`dir:${j.id}:${inArm.edge.id}:${inArm.end}`, inArm.edge.id, poly, s, dir, inArm.edge.half ?? 4);
        items.push({
          ...st,
          kind: "direction",
          node: j.id,
          boards,
          lines: boards.flatMap((b) => b.destinations.map((d) => `${arrowGlyph(b.arrow)} ${d.name} ${d.text}`)),
        });
      });
    }
  }

  // ---- Place boards ------------------------------------------------------
  if (include.place) {
    const towns = places.filter((p) => radiusOf(p) > 0 && p.kind !== "landmark" && p.kind !== "island");
    for (const e of edges) {
      const poly = polys.get(e.id)!;
      const L = poly.length;
      for (const p of towns) {
        if (clk.due()) {
          yield;
          clk.reset();
        }
        const r = radiusOf(p);
        const step = 4;
        const xs: number[] = [];
        let prev = Math.hypot(poly.at(0).x - p.x, poly.at(0).z - p.z) - r;
        for (let s = step; s <= L + 1e-6; s += step) {
          const sc = Math.min(s, L);
          const [x, z] = poly.pos(sc);
          const cur = Math.hypot(x - p.x, z - p.z) - r;
          if ((prev > 0) !== (cur > 0)) xs.push(sc - step * (cur / (cur - prev)));
          prev = cur;
        }
        // Drop wiggles: a pair of crossings within 40 m cancels out.
        const cross: number[] = [];
        for (const s of xs) {
          if (cross.length && s - cross[cross.length - 1] < 40) cross.pop();
          else cross.push(s);
        }
        for (const s0 of cross) {
          const s = Math.max(12, Math.min(L - 12, s0));
          const [ax, az] = poly.pos(s - 6);
          const [bx, bz] = poly.pos(s + 6);
          const inward: 1 | -1 = Math.hypot(bx - p.x, bz - p.z) < Math.hypot(ax - p.x, az - p.z) ? 1 : -1;
          const half = e.half ?? 4;
          for (const [kind, dir] of [
            ["place-entry", inward],
            ["place-exit", -inward as 1 | -1],
          ] as const) {
            reserve(e.id, dir, s);
            const st = station(`${kind}:${p.name}:${e.id}:${Math.round(s)}`, e.id, poly, s, dir, half);
            items.push({ ...st, kind, place: p.name, placeKind: p.kind, lines: [kind === "place-exit" ? `~~${p.name}~~` : p.name] });
          }
        }
      }
    }
  }

  // ---- Warnings ------------------------------------------------------------
  if (include.warning) {
    for (const e of edges) {
      if (clk.due()) {
        yield;
        clk.reset();
      }
      const poly = polys.get(e.id)!;
      const L = poly.length;
      const half = e.half ?? 4;
      const warn = (hazard: HazardKind, sHaz: number, dir: 1 | -1, extra: Partial<WarningSign> = {}, lines: string[] = []) => {
        let s = sHaz - dir * o.warnAhead;
        if (s < 6 || s > L - 6) s = Math.max(6, Math.min(L - 6, sHaz - dir * Math.min(o.warnAhead, 20)));
        s = free(e.id, dir, s, L);
        if (!Number.isFinite(s)) return;
        const f = poly.at(s);
        if (nearJunction(f.x, f.z, 12)) return;
        reserve(e.id, dir, s);
        const st = station(`warn:${hazard}:${e.id}:${dir}:${Math.round(sHaz)}`, e.id, poly, s, dir, half);
        items.push({ ...st, kind: "warning", hazard, ...extra, lines });
      };

      // Steep grades (needs elevations).
      if (e.ys && L > 80) {
        const step = 5;
        const n = Math.floor(L / step) + 1;
        const g = new Float64Array(n);
        const W = 25;
        for (let i = 0; i < n; i += 1) {
          const s = i * step;
          const a = Math.max(0, s - W);
          const b = Math.min(L, s + W);
          g[i] = b > a ? (poly.at(b).y - poly.at(a).y) / (b - a) : 0;
        }
        for (const dir of [1, -1] as const) {
          // Runs where the grade (in travel direction) is at/above the threshold.
          const runs: [number, number][] = [];
          let start = -1;
          for (let i = 0; i <= n; i += 1) {
            const steep = i < n && g[i] * dir >= o.steepGrade;
            if (steep && start < 0) start = i;
            if (!steep && start >= 0) {
              const r: [number, number] = [start * step, (i - 1) * step];
              if (runs.length && r[0] - runs[runs.length - 1][1] < 80) runs[runs.length - 1][1] = r[1];
              else runs.push(r);
              start = -1;
            }
          }
          for (const [a, b] of runs) {
            if (b - a < 50) continue;
            let peak = 0;
            for (let i = Math.round(a / step); i <= Math.round(b / step); i += 1) peak = Math.max(peak, g[i] * dir);
            const pct = Math.max(Math.round(o.steepGrade * 100), Math.round(peak * 100));
            const sHaz = dir > 0 ? a : b;
            const runLen = b - a;
            warn("grade", sHaz, dir, { grade: pct / 100, plate: `${formatKm(runLen / 1000)} km` }, [`${pct}%`, `${formatKm(runLen / 1000)} km`]);
          }
          // Descents for this direction are the other direction's climbs: mirror them.
          for (const [a, b] of runs) {
            if (b - a < 50) continue;
            let peak = 0;
            for (let i = Math.round(a / step); i <= Math.round(b / step); i += 1) peak = Math.max(peak, g[i] * dir);
            const pct = Math.max(Math.round(o.steepGrade * 100), Math.round(peak * 100));
            const rdir = -dir as 1 | -1;
            const sHaz = rdir > 0 ? a : b;
            warn("grade", sHaz, rdir, { grade: -pct / 100, plate: `${formatKm((b - a) / 1000)} km` }, [`${pct}%`, `${formatKm((b - a) / 1000)} km`]);
          }
        }
      }

      if (clk.due()) {
        yield;
        clk.reset();
      }
      // Sharp bends: curvature from headings over a 5 m step.
      if (L > 40) {
        const step = 5;
        const n = Math.floor(L / step);
        const k = new Float64Array(n);
        const head = (s: number) => {
          const f = poly.at(s);
          return Math.atan2(f.tx, f.tz);
        };
        for (let i = 1; i < n; i += 1) {
          let d = head(i * step) - head((i - 1) * step);
          while (d > Math.PI) d -= 2 * Math.PI;
          while (d < -Math.PI) d += 2 * Math.PI;
          // atan2(tx, tz) grows turning left (toward +x when heading +z … ) — sign so + = right.
          k[i] = -d / step;
        }
        const kMin = 1 / o.bendRadius;
        let i = 1;
        while (i < n) {
          if (Math.abs(k[i]) < kMin) {
            i += 1;
            continue;
          }
          const sign = Math.sign(k[i]);
          let j = i;
          let turn = 0;
          while (j < n && k[j] * sign >= kMin * 0.6) {
            turn += k[j] * step;
            j += 1;
          }
          const a = (i - 1) * step;
          const b = (j - 1) * step;
          i = j;
          if (Math.abs(turn) < o.bendMinTurn) continue;
          const mid = (a + b) / 2;
          const fm = poly.at(mid);
          if (nearJunction(fm.x, fm.z, 35)) continue;
          const right = (turn > 0 ? 1 : -1) as 1 | -1;
          // Forward travel turns `right`; reverse travel turns the other way.
          warn("bend", a, 1, { turn: right }, [right > 0 ? "bend right" : "bend left"]);
          warn("bend", b, -1, { turn: (-right) as 1 | -1 }, [right > 0 ? "bend left" : "bend right"]);
          // Chevrons on the outside of the bend (left of forward travel for a right bend).
          const n3 = Math.max(2, Math.min(5, Math.round((b - a) / 14) + 1));
          for (let c = 0; c < n3; c += 1) {
            const s = a + ((c + 0.5) / n3) * (b - a);
            const st = station(`chev:${e.id}:${Math.round(s)}`, e.id, poly, s, 1, half, 0.4, (-right) as 1 | -1);
            items.push({ ...st, kind: "chevron", turn: right, lines: [right > 0 ? ">>>" : "<<<"] });
          }
        }
      }

      // Edge data: whole-edge surfaces and spot features.
      const feats: SignEdgeFeature[] = [...(e.features ?? [])];
      for (const f of feats) {
        const s1 = f.s1 ?? f.s;
        warn(f.kind, f.s, 1, {}, [f.kind]);
        warn(f.kind, s1, -1, {}, [f.kind]);
      }
      if (e.surface === "cobbles" || e.surface === "gravel") {
        const kind = e.surface as "cobbles" | "gravel";
        const len = `${formatKm(L / 1000)} km`;
        // Just past each end, readable by riders entering the edge.
        warn(kind, Math.min(L * 0.3, 15) + o.warnAhead, 1, { plate: len }, [kind, len]);
        warn(kind, L - Math.min(L * 0.3, 15) - o.warnAhead, -1, { plate: len }, [kind, len]);
      }
    }
  }

  // ---- Kilometre stones ------------------------------------------------------
  if (include.km) {
    const roads: SignRoad[] = graph.roads ?? edges.map((e) => ({ id: e.id, xs: e.xs, zs: e.zs, ys: e.ys, half: e.half }));
    for (let ri = 0; ri < roads.length; ri += 1) {
      const r = roads[ri];
      if (clk.due()) {
        yield;
        clk.reset();
      }
      const poly = new Poly(r.xs, r.zs, r.ys, !!r.closed);
      const L = poly.length;
      const cfg = options.roads?.[r.id];
      const ref = cfg?.ref ?? r.ref ?? `C${ri + 1}`;
      const origin = cfg?.origin ?? r.origin;
      const reverse = cfg?.reverse ?? r.reverse ?? false;
      for (let km = 1; km * o.kmSpacing < L - 1; km += 1) {
        const s = reverse ? L - km * o.kmSpacing : km * o.kmSpacing;
        const f = poly.at(s);
        if (nearJunction(f.x, f.z)) continue;
        const dir: 1 | -1 = reverse ? -1 : 1;
        // On the right of the counting direction; faces across the road's direction (both faces carry the number).
        const offset = (r.half ?? 4) + o.lateral * 0.6;
        const tx = f.tx * dir;
        const tz = f.tz * dir;
        const label = formatKm((km * o.kmSpacing) / 1000);
        items.push({
          id: `km:${r.id}:${km}`,
          kind: "km",
          road: r.id,
          ref,
          km: (km * o.kmSpacing) / 1000,
          origin,
          x: f.x + -tz * offset * side,
          y: f.y,
          z: f.z + tx * offset * side,
          heading: headingOf(-tx, -tz),
          side,
          edge: r.id,
          s,
          offset,
          lines: [ref, label],
        });
      }
    }
  }

  return { items, junctions };
}

function arrowGlyph(a: ArrowKind) {
  return { ahead: "↑", "ahead-left": "↖", "ahead-right": "↗", left: "←", right: "→" }[a];
}

/** Unique strings a renderer must rasterise for this plan (names, km labels, percentages, refs). */
export function signageStrings(plan: SignagePlan): string[] {
  const out = new Set<string>();
  for (const it of plan.items) {
    if (it.kind === "direction") for (const b of it.boards) for (const d of b.destinations) out.add(d.name), out.add(d.text);
    else if (it.kind === "km") out.add(it.ref), out.add(it.lines[1]);
    else if (it.kind === "place-entry" || it.kind === "place-exit") out.add(it.place);
    else if (it.kind === "warning") {
      if (it.hazard === "grade") out.add(it.lines[0]);
      if (it.plate) out.add(it.plate);
    }
  }
  return [...out].sort();
}

// ---------------------------------------------------------------------------
// RoadNetwork adapter
// ---------------------------------------------------------------------------

export type RoadNetworkSignOptions = {
  /** Edge kinds that get signs (default: everything but the highway and its slip roads). */
  kinds?: EdgeKind[];
  /** Km stone road refs / origins by edge id. */
  roads?: Record<string, { ref?: string; origin?: string; reverse?: boolean }>;
  /** Spot hazards by edge id, in that edge's own distance axis. */
  features?: Record<string, SignEdgeFeature[]>;
  /** Override the road class per edge id. */
  roadClass?: Record<string, "major" | "minor" | "track">;
};

/**
 * The signage graph of a `RoadNetwork`: each edge is cut at the T-junctions on
 * it (`TeeNode.sParent`), branch ends join those cut nodes, unattached ends
 * become terminal nodes. Km stones run along the uncut edges.
 */
export function signGraphFromRoadNetwork(net: RoadNetwork, opts: RoadNetworkSignOptions = {}): SignGraph {
  return drainSteps(signGraphSteps(net, opts));
}

/** `signGraphFromRoadNetwork`, sliced (same result). */
export function* signGraphSteps(net: RoadNetwork, opts: RoadNetworkSignOptions = {}): SignSteps<SignGraph> {
  const clk = workClock();
  const kinds = new Set<EdgeKind>(opts.kinds ?? ["route", "road", "lane", "gravel"]);
  const ok = (e: { kind: EdgeKind; closed: boolean }) => kinds.has(e.kind) && !e.closed;
  const nodes = new Map<string, SignNode>();
  const cuts = new Map<string, { s: number; node: string }[]>();
  const ends = new Map<string, string>(); // `${edge}|start|end` → node
  const addNode = (id: string, x: number, z: number) => {
    if (!nodes.has(id)) nodes.set(id, { id, x, z });
    return id;
  };
  for (const t of net.tees) {
    if (!ok(t.parent) || !ok(t.branch)) continue;
    if (clk.due()) {
      yield;
      clk.reset();
    }
    const L = t.parent.line;
    const pp = new Poly(L.xs, L.zs, undefined, L.closed);
    const [x, z] = pp.pos(t.sParent);
    if (!cuts.has(t.parent.id)) cuts.set(t.parent.id, []);
    const list = cuts.get(t.parent.id)!;
    // Branches either side of the same spot are one crossroads, not two junctions.
    const shared = list.find((c) => Math.abs(c.s - t.sParent) < 1.5);
    const id = shared?.node ?? addNode(`tee:${t.id}`, x, z);
    if (!shared) list.push({ s: t.sParent, node: id });
    ends.set(`${t.branch.id}|${t.attach}`, id);
  }
  const edges: SignEdge[] = [];
  const roads: SignRoad[] = [];
  for (const e of net.edges) {
    if (!ok(e)) continue;
    if (clk.due()) {
      yield;
      clk.reset();
    }
    const L = e.line;
    const pts = linePoints(L);
    const poly = new Poly(pts.xs, pts.zs, pts.ys, L.closed);
    const len = poly.length;
    const cfg = opts.roads?.[e.id];
    roads.push({ id: e.id, ref: cfg?.ref, origin: cfg?.origin, reverse: cfg?.reverse, xs: pts.xs, zs: pts.zs, ys: pts.ys, closed: L.closed, half: e.style.half });
    const roadClass = opts.roadClass?.[e.id] ?? (e.kind === "gravel" ? "track" : e.kind === "lane" ? "minor" : "major");
    const base = { half: e.style.half, roadClass, surface: e.surface === "gravel" ? undefined : e.surface } as const;
    let stops = [...(cuts.get(e.id) ?? [])].sort((a, b) => a.s - b.s);
    if (!L.closed) {
      const startNode = ends.get(`${e.id}|start`) ?? addNode(`${e.id}:start`, pts.xs[0], pts.zs[0]);
      const endNode = ends.get(`${e.id}|end`) ?? addNode(`${e.id}:end`, pts.xs[pts.xs.length - 1], pts.zs[pts.zs.length - 1]);
      stops = [{ s: 0, node: startNode }, ...stops.filter((c) => c.s > 1 && c.s < len - 1), { s: len, node: endNode }];
    } else if (!stops.length) {
      const id = addNode(`${e.id}:0`, pts.xs[0], pts.zs[0]);
      stops = [{ s: 0, node: id }];
    }
    const pieces: [number, number, string, string][] = [];
    if (L.closed) {
      for (let i = 0; i < stops.length; i += 1) {
        const a = stops[i];
        const b = stops[(i + 1) % stops.length];
        pieces.push([a.s, b.s <= a.s ? b.s + len : b.s, a.node, b.node]);
      }
    } else {
      for (let i = 0; i + 1 < stops.length; i += 1) pieces.push([stops[i].s, stops[i + 1].s, stops[i].node, stops[i + 1].node]);
    }
    for (let pi = 0; pi < pieces.length; pi += 1) {
      const [s0, s1, from, to] = pieces[pi];
      if (clk.due()) {
        yield;
        clk.reset();
      }
      const sl = slice(poly, s0, s1);
      const feats = (opts.features?.[e.id] ?? [])
        .map((f) => ({ ...f, s: unwrap(f.s, s0, len, L.closed) - s0, s1: f.s1 === undefined ? undefined : unwrap(f.s1, s0, len, L.closed) - s0 }))
        .filter((f) => f.s >= 0 && f.s <= s1 - s0);
      edges.push({ id: pieces.length > 1 ? `${e.id}#${pi}` : e.id, from, to, ...sl, ...base, features: feats.length ? feats : undefined });
    }
  }
  return { nodes: [...nodes.values()], edges, roads };
}

function unwrap(s: number, s0: number, len: number, closed: boolean) {
  return closed && s < s0 ? s + len : s;
}

function linePoints(L: Centreline) {
  const n = L.count;
  const xs = new Float64Array(n);
  const zs = new Float64Array(n);
  const ys = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    xs[i] = L.xs[i];
    zs[i] = L.zs[i];
    ys[i] = L.ys[i];
  }
  return { xs, zs, ys };
}

/** Polyline between s0 and s1 (s1 may exceed the length on a closed line). */
function slice(poly: Poly, s0: number, s1: number) {
  const xs: number[] = [];
  const zs: number[] = [];
  const ys: number[] = [];
  const step = Math.max(1, Math.min(4, (s1 - s0) / 8));
  for (let s = s0; ; s += step) {
    const t = Math.min(s, s1);
    const f = poly.at(t);
    xs.push(f.x);
    zs.push(f.z);
    ys.push(f.y);
    if (t >= s1) break;
  }
  return { xs, zs, ys };
}
