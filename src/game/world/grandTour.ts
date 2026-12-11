import type { RoadEdge, RoadNetwork } from "./roadNetwork";

/**
 * The Grand Tour: the rideable road network as a multigraph, for the Euler
 * circuit ("Tour of Cycloopia" — every road once, back where you started)
 * and the ride-every-road achievement.
 *
 * Vertices are the places roads meet: T-junctions (a road's end on another
 * road's centreline), the joints between a chain's sections and dead ends.
 * A *junction* can be a small complex rather than a point:
 *  - roads meeting the same parent within `MERGE_M` of each other (a
 *    crossroads with its arms a few metres apart, or a "Y" — two roads off
 *    the same side of the parent, a car length apart) are one junction; the
 *    stub of parent between them is part of the junction (`stubs`), ridden
 *    as a connector when a route turns from one arm into the other;
 *  - a `JUNCTION_RINGS` loop (the castle courtyard) is a roundabout: every
 *    road onto it meets at the one junction and the loop itself is ridden as
 *    the connector (a full lap of honour, then round to the exit).
 * Pieces are the stretches of road edge between junctions.
 *
 * Which edges count: every rideable edge — including `hidden` ones (the
 * drawbridge deck and the velodrome's banked track are drawn by their kits
 * but ridden like any road; they sit inside chains). The dual carriageway and
 * its slip roads (live traffic, closed to riders: world/traffic.ts) are not
 * part of the network.
 *
 * Pure and deterministic (no three.js).
 */

/** Road ends closer than this (m) along the same parent are one junction. */
export const MERGE_M = 40;
/** Closed loops that are roundabouts (all their junctions are one; see above). */
export const JUNCTION_RINGS = ["castle-courtyard"];

/** Edges that are part of the riding network (not the carriageway or its slip roads). */
export function isTourEdge(e: RoadEdge): boolean {
  return e.kind !== "highway" && e.kind !== "ramp";
}

/** Edge length (m) as routes measure it (closed edges: a full lap). */
export function edgeLength(e: RoadEdge): number {
  const L = e.line;
  return L.closed ? L.count * L.step : (L.count - 1) * L.step;
}

/** A spot on an edge where roads meet (or a road ends). */
export type GraphCut = { k: number; edge: string; s: number; vertex: number };

export type GraphVertex = { id: number; x: number; z: number; degree: number; cuts: number[] };

/**
 * A stretch of edge `edge` from `from` to `to` (edge m; on a closed edge it
 * may wrap past 0, `to` < `from`), between cuts `ka` → `kb` (vertices `a`, `b`).
 */
export type GraphPiece = { id: number; edge: string; from: number; to: number; length: number; ka: number; kb: number; a: number; b: number };

/** Within a junction: cut `a` → cut `b` along `edge` (a stub or a ring), riding `dir` from `from` to `to`. */
export type GraphLink = { a: number; b: number; edge: string; from: number; to: number; dir: 1 | -1; ring?: boolean } | { a: number; b: number; edge?: undefined };

export type RoadGraph = {
  vertices: GraphVertex[];
  pieces: GraphPiece[];
  cuts: GraphCut[];
  /** Links between the cuts of one junction (zero-length joins, stubs, rings). */
  links: GraphLink[];
  /** Cut at an edge position (within `MERGE_M`), if any. */
  cutAt(edge: string, s: number): GraphCut | null;
  /** Riding heading (radians, atan2(dz, dx)) at edge distance `s` going `dir`. */
  heading(edge: string, s: number, dir: 1 | -1): number;
};

/**
 * `extraCuts`: additional vertices (e.g. a route's start line) — degree 2,
 * they don't change the graph's parity.
 */
export function buildRoadGraph(roads: RoadNetwork, extraCuts: { edge: string; s: number }[] = []): RoadGraph {
  const edges = roads.edges.filter(isTourEdge);
  const byId = new Map(edges.map((e) => [e.id, e]));
  const rings = new Set(JUNCTION_RINGS.filter((id) => byId.get(id)?.line.closed));
  const cutsOn = new Map<string, number[]>();
  const cuts: GraphCut[] = [];
  const parent: number[] = [];
  const find = (k: number): number => (parent[k] === k ? k : (parent[k] = find(parent[k])));
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  };
  const links: GraphLink[] = [];
  const cut = (edge: string, s: number) => {
    const e = byId.get(edge)!;
    const L = edgeLength(e);
    const ss = e.line.closed ? ((s % L) + L) % L : Math.max(0, Math.min(L, s));
    const list = cutsOn.get(edge) ?? [];
    cutsOn.set(edge, list);
    for (const k of list) if (Math.abs(cuts[k].s - ss) < 0.5) return k;
    const k = cuts.length;
    cuts.push({ k, edge, s: ss, vertex: -1 });
    parent.push(k);
    list.push(k);
    return k;
  };
  const join = (a: number, b: number) => {
    if (a === b) return;
    union(a, b);
    links.push({ a, b });
  };
  // Open edges' ends (in edge order, so ids are deterministic).
  for (const e of edges) {
    if (e.line.closed) continue;
    cut(e.id, 0);
    cut(e.id, edgeLength(e));
  }
  // T-junctions: the branch's end is a spot on the parent.
  for (const e of edges) {
    if (e.from && byId.has(e.from.edge)) join(cut(e.id, 0), cut(e.from.edge, e.from.s));
    if (e.to && byId.has(e.to.edge)) join(cut(e.id, edgeLength(e)), cut(e.to.edge, e.to.s));
  }
  // Chain joints: one section ends where the next starts.
  for (const ids of roads.chains.values()) {
    for (let k = 0; k + 1 < ids.length; k += 1) {
      const a = byId.get(ids[k]);
      const b = byId.get(ids[k + 1]);
      if (a && b) join(cut(a.id, edgeLength(a)), cut(b.id, 0));
    }
  }
  for (const p of extraCuts) if (byId.has(p.edge)) cut(p.edge, p.s);
  // A closed edge nothing joins still needs a vertex to hang its lap on.
  for (const e of edges) if (e.line.closed && !cutsOn.get(e.id)?.length) cut(e.id, 0);

  // Junction complexes: close cuts on one edge (stubs) and rings.
  const stubOf = new Set<string>();
  for (const e of edges) {
    const list = [...(cutsOn.get(e.id) ?? [])].sort((a, b) => cuts[a].s - cuts[b].s);
    const L = edgeLength(e);
    if (rings.has(e.id)) {
      for (let i = 0; i + 1 < list.length; i += 1) {
        union(list[i], list[i + 1]);
        links.push({ a: list[i], b: list[i + 1], edge: e.id, from: cuts[list[i]].s, to: cuts[list[i + 1]].s, dir: 1, ring: true });
      }
      continue;
    }
    const n = list.length;
    const pairs = e.line.closed ? n : n - 1;
    for (let i = 0; i < pairs && n > 1; i += 1) {
      const a = list[i];
      const b = list[(i + 1) % n];
      const gap = e.line.closed ? (cuts[b].s - cuts[a].s + L) % L || L : cuts[b].s - cuts[a].s;
      if (gap >= MERGE_M) continue;
      union(a, b);
      links.push({ a, b, edge: e.id, from: cuts[a].s, to: cuts[b].s, dir: 1 });
      stubOf.add(`${a}:${b}`);
    }
  }

  const vid = new Map<number, number>();
  const vertices: GraphVertex[] = [];
  for (const c of cuts) {
    const r = find(c.k);
    let v = vid.get(r);
    if (v === undefined) {
      v = vertices.length;
      vid.set(r, v);
      const L = byId.get(cuts[r].edge)!.line;
      const i = Math.min(L.count - 1, Math.round(cuts[r].s / L.step));
      vertices.push({ id: v, x: L.xs[i], z: L.zs[i], degree: 0, cuts: [] });
    }
    c.vertex = v;
    vertices[v].cuts.push(c.k);
  }

  const pieces: GraphPiece[] = [];
  for (const e of edges) {
    if (rings.has(e.id)) continue;
    const list = [...(cutsOn.get(e.id) ?? [])].sort((a, b) => cuts[a].s - cuts[b].s);
    const L = edgeLength(e);
    const n = list.length;
    const segs: [number, number, number, number][] = [];
    if (e.line.closed) {
      for (let k = 0; k < n; k += 1) {
        const a = list[k];
        const b = list[(k + 1) % n];
        segs.push([a, b, cuts[a].s, n === 1 ? cuts[a].s + L : cuts[b].s + (k + 1 === n ? L : 0)]);
      }
    } else {
      for (let k = 0; k + 1 < n; k += 1) segs.push([list[k], list[k + 1], cuts[list[k]].s, cuts[list[k + 1]].s]);
    }
    for (const [ka, kb, s0, s1] of segs) {
      if (stubOf.has(`${ka}:${kb}`)) continue;
      const a = cuts[ka].vertex;
      const b = cuts[kb].vertex;
      pieces.push({ id: pieces.length, edge: e.id, from: s0, to: e.line.closed ? s1 % L : s1, length: s1 - s0, ka, kb, a, b });
      vertices[a].degree += 1;
      vertices[b].degree += 1;
    }
  }
  return {
    vertices,
    pieces,
    cuts,
    links,
    heading(edge, s, dir) {
      const L = byId.get(edge)!.line;
      const i = Math.max(0, Math.min(L.count - 1, Math.round(s / L.step)));
      return Math.atan2(L.tzs[i] * dir, L.txs[i] * dir);
    },
    cutAt(edge, s) {
      let best: GraphCut | null = null;
      for (const k of cutsOn.get(edge) ?? []) if (Math.abs(cuts[k].s - s) < MERGE_M && (!best || Math.abs(cuts[k].s - s) < Math.abs(best.s - s))) best = cuts[k];
      return best;
    },
  };
}

/** Vertices with an odd number of road ends (an Euler circuit needs none). */
export const oddVertices = (g: RoadGraph) => g.vertices.filter((v) => v.degree % 2 === 1);

/** Is every piece reachable from every other? */
export function isConnected(g: RoadGraph): boolean {
  if (!g.pieces.length) return true;
  const adj = g.vertices.map((): number[] => []);
  for (const p of g.pieces) {
    adj[p.a].push(p.b);
    adj[p.b].push(p.a);
  }
  const seen = new Set([g.pieces[0].a]);
  const stack = [g.pieces[0].a];
  while (stack.length) {
    for (const w of adj[stack.pop()!]) {
      if (seen.has(w)) continue;
      seen.add(w);
      stack.push(w);
    }
  }
  return g.pieces.every((p) => seen.has(p.a));
}

/** A piece ridden one way (+1: from → to along the edge, i.e. cut ka → kb). */
export type CircuitStep = { piece: GraphPiece; dir: 1 | -1 };

const startCut = (s: CircuitStep) => (s.dir > 0 ? s.piece.ka : s.piece.kb);
const endCut = (s: CircuitStep) => (s.dir > 0 ? s.piece.kb : s.piece.ka);

/**
 * Euler circuit from cut `start` (Hierholzer). Throws if the graph has odd
 * vertices or isn't connected. At a junction complex the walk prefers a
 * road leaving from the very spot it arrived at (fewest connectors).
 */
export function eulerCircuit(g: RoadGraph, start: number): CircuitStep[] {
  const odd = oddVertices(g);
  if (odd.length) throw new Error(`Grand Tour: ${odd.length} odd junction(s)`);
  if (!isConnected(g)) throw new Error("Grand Tour: road network is not connected");
  const adj = g.vertices.map((): number[] => []);
  for (const p of g.pieces) {
    adj[p.a].push(p.id);
    if (p.b !== p.a) adj[p.b].push(p.id);
  }
  const used = new Uint8Array(g.pieces.length);
  type Frame = { v: number; at: number; step: CircuitStep | null };
  const stack: Frame[] = [{ v: g.cuts[start].vertex, at: start, step: null }];
  const out: CircuitStep[] = [];
  while (stack.length) {
    const top = stack[stack.length - 1];
    // Straightest way on (a junction complex's other cuts cost a little: the stub between them).
    const arrive = top.step ? g.heading(top.step.piece.edge, top.step.dir > 0 ? top.step.piece.to : top.step.piece.from, top.step.dir) : null;
    let pick: CircuitStep | null = null;
    let best = Infinity;
    for (const id of adj[top.v]) {
      if (used[id]) continue;
      const p = g.pieces[id];
      const options: CircuitStep[] = [];
      if (p.a === top.v) options.push({ piece: p, dir: 1 });
      if (p.b === top.v) options.push({ piece: p, dir: -1 });
      for (const o of options) {
        const from = startCut(o);
        const leave = g.heading(p.edge, o.dir > 0 ? p.from : p.to, o.dir);
        const turn = arrive === null ? 0 : Math.abs(Math.atan2(Math.sin(leave - arrive), Math.cos(leave - arrive)));
        const score = turn + (from === top.at ? 0 : 0.35);
        if (score < best) {
          best = score;
          pick = o;
        }
      }
    }
    if (!pick) {
      stack.pop();
      if (top.step) out.push(top.step);
      continue;
    }
    used[pick.piece.id] = 1;
    const end = endCut(pick);
    stack.push({ v: g.cuts[end].vertex, at: end, step: pick });
  }
  return out.reverse();
}

/** A stretch of edge ridden one way (the shape of world/routes.ts `RouteLeg`). */
export type TourLeg = { edge: string; dir: 1 | -1; from: number; to: number };

/** Connector legs inside a junction from cut `a` to cut `b` (stubs / roundabout laps). */
function connector(g: RoadGraph, a: number, b: number): TourLeg[] {
  if (a === b) return [];
  // BFS over the junction's links.
  const prev = new Map<number, { from: number; link: GraphLink; fwd: boolean }>();
  const queue = [a];
  const seen = new Set([a]);
  while (queue.length) {
    const c = queue.shift()!;
    if (c === b) break;
    for (const l of g.links) {
      const fwd = l.a === c;
      if (!fwd && l.b !== c) continue;
      const n = fwd ? l.b : l.a;
      if (seen.has(n)) continue;
      seen.add(n);
      prev.set(n, { from: c, link: l, fwd });
      queue.push(n);
    }
  }
  if (!prev.has(b)) throw new Error(`Grand Tour: no way through the junction from cut ${a} to ${b}`);
  // Walk back from b, collecting legs in reverse riding order.
  const rev: TourLeg[] = [];
  for (let c = b; c !== a; ) {
    const p = prev.get(c)!;
    const l = p.link;
    if ("from" in l) {
      const s0 = p.fwd ? l.from : l.to;
      const s1 = p.fwd ? l.to : l.from;
      if (l.ring) {
        // Roundabout: a full lap of honour, then on round to the exit (always the same way round).
        rev.push({ edge: l.edge, dir: 1, from: s0, to: s1 }, { edge: l.edge, dir: 1, from: s0, to: s0 });
      } else rev.push({ edge: l.edge, dir: s1 >= s0 ? 1 : -1, from: s0, to: s1 });
    }
    c = p.from;
  }
  return rev.reverse();
}

/**
 * The tour's legs: the Euler circuit from `start` (an `extraCuts` cut of the
 * graph) with junction connectors between pieces that don't meet at the
 * same spot.
 */
export function tourLegs(g: RoadGraph, start: number): TourLeg[] {
  const steps = eulerCircuit(g, start);
  const legs: TourLeg[] = [];
  let at = start;
  for (const st of [...steps, null]) {
    const next = st ? startCut(st) : start;
    legs.push(...connector(g, at, next));
    if (!st) break;
    const p = st.piece;
    legs.push(st.dir > 0 ? { edge: p.edge, dir: 1, from: p.from, to: p.to } : { edge: p.edge, dir: -1, from: p.to, to: p.from });
    at = endCut(st);
  }
  return legs;
}
