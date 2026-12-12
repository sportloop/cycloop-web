import * as THREE from "three";
import type { World } from "../../../world/island";
import { HOLLOWPINE_ROADS as HR, suspensionFrame } from "../../../world/roads/hollowpine";
import { SUSPENSION, susPoint } from "../../../world/terrain/hollowpine";
import { STONE_PARAPET, SUSPENSION_FOOTWAY } from "../../../world/bridgeDeck";
import { pball, pcyl, prod } from "../../props/kit";
import { edgeFrames, type Frame } from "../features/common";
import { Facets, SpokesBuilder, lodSwitch, spokesKit, type P3 } from "../spokes/common";
import { bandStrip, clearRun, closedStrip } from "../solid";
import type { KitSteps } from "../steps";
import type { KitBuild, SiteContext } from "../types";

/**
 * Hollowpine's two crossings (the deck surface is the road network's; these
 * kits draw the structure and hide the generic bridge meshes):
 *
 *  - `suspensionBridgeSteps`: A → H. A concrete approach viaduct climbs off
 *    the beach on twin-column piers to the south anchorage; side span, the
 *    1,200 m main span between two 178 m steel towers (stepped legs, four
 *    portal struts, aviation lights), side span and the north anchorage under
 *    the cliff of Bridgehead Point. Two main cables, hangers every 15 m, an
 *    open Warren stiffening truss under a deck with walkways and railings.
 *    The towers, cables and truss are one merged mesh drawn from ~10 km (the
 *    far silhouette); railings and lamps are a near-only detail group.
 *  - `narrowsViaductSteps`: Wf → the headland. A three-/four-tier granite
 *    viaduct ~100 m over the strait (Pont-du-Gard style): small arches under
 *    the parapet, big round arches on stepped piers below, ledges at every
 *    tier, lamps on the parapets.
 */

// ---------------------------------------------------------------------------
// Facet helpers (winding fixed by an outward hint, so every face shows)
// ---------------------------------------------------------------------------

const sub = (a: P3, b: P3) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
function facing(a: P3, b: P3, c: P3, out: P3) {
  const u = sub(b, a);
  const v = sub(c, a);
  const n = { x: u.y * v.z - u.z * v.y, y: u.z * v.x - u.x * v.z, z: u.x * v.y - u.y * v.x };
  return n.x * out.x + n.y * out.y + n.z * out.z >= 0;
}
/** Quad a-b-c-d facing `out` (a direction). */
function quadOut(fc: Facets, a: P3, b: P3, c: P3, d: P3, out: P3, col: string) {
  if (facing(a, b, c, out)) fc.quad(a, b, c, d, col);
  else fc.quad(d, c, b, a, col);
}
/** Closed hexahedron: bottom ring a b c d, top ring e f g h (same order). Faces point away from its centre. Its own part of the merge (flush faces against another part are resolved: mainland/flush). */
function hexa(fc: Facets, p: P3[], col: string, capBottom = true) {
  fc.part();
  const c = p.reduce((m, q) => ({ x: m.x + q.x / 8, y: m.y + q.y / 8, z: m.z + q.z / 8 }), { x: 0, y: 0, z: 0 });
  const faces = [
    [4, 5, 6, 7],
    [0, 1, 5, 4],
    [1, 2, 6, 5],
    [2, 3, 7, 6],
    [3, 0, 4, 7],
  ];
  if (capBottom) faces.push([0, 1, 2, 3]);
  for (const f of faces) {
    const q = f.map((i) => p[i]);
    const m = q.reduce((s, v) => ({ x: s.x + v.x / 4, y: s.y + v.y / 4, z: s.z + v.z / 4 }), { x: 0, y: 0, z: 0 });
    quadOut(fc, q[0], q[1], q[2], q[3], sub(m, c), col);
  }
}
/** A bar of square-ish section (w across, h tall) from a to b (any direction). */
function bar(fc: Facets, a: P3, b: P3, w: number, h: number, col: string) {
  const d = sub(b, a);
  const l = Math.hypot(d.x, d.y, d.z) || 1;
  // Side axis: horizontal ⟂ d (or x for verticals); up axis ⟂ both.
  let sx = -d.z;
  let sz = d.x;
  let sl = Math.hypot(sx, sz);
  if (sl < 1e-3 * l) {
    sx = 1;
    sz = 0;
    sl = 1;
  }
  sx /= sl;
  sz /= sl;
  const ux = (d.y * sz) / l;
  const uy = (d.z * sx - d.x * sz) / l;
  const uz = (-d.y * sx) / l;
  const o = (p: P3, i: number, j: number): P3 => ({ x: p.x + sx * i * (w / 2) + ux * j * (h / 2), y: p.y + uy * j * (h / 2), z: p.z + sz * i * (w / 2) + uz * j * (h / 2) });
  hexa(fc, [o(a, -1, -1), o(a, 1, -1), o(a, 1, 1), o(a, -1, 1), o(b, -1, -1), o(b, 1, -1), o(b, 1, 1), o(b, -1, 1)], col);
}

// ---------------------------------------------------------------------------
// Suspension bridge
// ---------------------------------------------------------------------------

const STEEL = { tower: "#b8402b", towerDark: "#93321f", truss: "#a23a26", trussDark: "#7f2d1d", cable: "#c9492f", hanger: "#9a3a28" };
const CONCRETE = { face: "#b9b4aa", dark: "#9b968d", deck: "#8f8c86", walk: "#c9c4b8", footing: "#8a857c" };

/** Cable plane / tower-leg centres either side of the centreline. */
const CABLE = 10.2;
/** Stiffening truss chords (either side) and depth. */
const CHORD = 7.6;
const TRUSS_D = 7;
const PANEL = 7.5;
const HANGER_STEP = 15;

/** Main cable: tube radius and sides. */
const CABLE_R = 0.85;
const CABLE_SIDES = 8;
/** Lamp standards on the walkways: post (on the walkway, by the railing), height, arm reach towards the road. */
const LAMP_LAT = 7.0;
const LAMP_HEIGHT = 8.4;
const LAMP_REACH = 1.5;

/** Anchorage cable housing (either side; lateral offsets are absolute): a block from `sOut` (land side) to `sIn` (span side) whose top rises from `topOut` to `topIn`. */
export type AnchorageHousing = { sIn: number; sOut: number; lat0: number; lat1: number; bottom: number; topIn: number; topOut: number };

/**
 * The suspension bridge's cable system as numbers (the kit draws it; world
 * tests check it): the main cable's centre height by distance from A, the
 * stations its tube is built through (anchorage, both saddles, every 10 m),
 * the anchorage housings it ends inside, and the hangers (floor beam → cable).
 */
export function suspensionLayout(roadY: (s: number) => number) {
  const S = SUSPENSION;
  const sT = S.southTower;
  const nT = S.northTower;
  /** Cable centre over the saddles (inside the saddle housings on the tower tops). */
  const topY = S.towerTop + 1.2;
  const midS = (sT + nT) / 2;
  const lowY = roadY(midS) + S.sag;
  const anchorY = (s: number) => roadY(s) + 5.5;
  const cableY = (s: number): number => {
    if (s <= sT) {
      const u = (s - S.southAnchor) / (sT - S.southAnchor);
      return anchorY(S.southAnchor) + (topY - anchorY(S.southAnchor)) * u - 10 * 4 * u * (1 - u);
    }
    if (s >= nT) {
      const u = (s - nT) / (S.northAnchor - nT);
      return topY + (anchorY(S.northAnchor) - topY) * u - 10 * 4 * u * (1 - u);
    }
    const t = (s - midS) / ((nT - sT) / 2);
    return lowY + (topY - lowY) * t * t;
  };
  const stations: number[] = [];
  const run = (a: number, b: number) => {
    const n = Math.max(1, Math.round((b - a) / 10));
    for (let i = 0; i < n; i += 1) stations.push(a + ((b - a) * i) / n);
  };
  run(S.southAnchor, sT);
  run(sT, nT);
  run(nT, S.northAnchor);
  stations.push(S.northAnchor);
  /** Housing half length along the bridge. */
  const HALF = 22;
  const anchorage = (s: number, dirOut: number): AnchorageHousing => {
    const y = roadY(s);
    const sIn = s - dirOut * HALF;
    return { sIn, sOut: s + dirOut * HALF, lat0: CABLE - 2.6, lat1: CABLE + 3.4, bottom: y - 1.2, topIn: cableY(sIn) + CABLE_R + 2.6, topOut: y + 1.5 };
  };
  const hangers: { s: number; bottom: number; top: number }[] = [];
  for (let s = S.southAnchor + HANGER_STEP; s < S.northAnchor - 6; s += HANGER_STEP) {
    if (Math.abs(s - sT) < 8 || Math.abs(s - nT) < 8) continue;
    const top = cableY(s);
    // Floor-beam centre: its top (0.6 up) stays under the deck slab (road − 0.5).
    const bottom = roadY(s) - 1.15;
    if (top - CABLE_R - bottom < 1.5) continue;
    hangers.push({ s, bottom, top });
  }
  return { cableY, stations, anchorage, hangers, cableR: CABLE_R, cableLat: CABLE };
}

/** Lamp standard on a footway, one connected piece: post, knuckle, arm reaching `reach` m along `inward`, lantern on its end, glow under the lantern. */
export function footwayLamp(base: P3, inward: { x: number; z: number }, height: number, reach: number, col = "#5d6266") {
  const topY = base.y + height;
  const head = { x: base.x + inward.x * reach, y: topY - 0.15, z: base.z + inward.z * reach };
  const solid = [
    pcyl(0.12, 0.17, height, col, base.x, base.y, base.z, 6),
    pball(0.16, col, base.x, topY, base.z, 1, 6),
    prod({ x: base.x, y: topY - 0.15, z: base.z }, head, 0.08, col, 5),
    pcyl(0.18, 0.3, 0.32, col, head.x, head.y - 0.26, head.z, 6),
  ];
  const glow = pball(0.22, "#fff1c4", head.x, head.y - 0.3, head.z, 0.6, 6);
  return { solid, glow };
}

/**
 * The deck edge the near-detail draws (render: closed strips): from `r0` to
 * `r1` (m from A, abutment to abutment) a gutter slab from the carriageway
 * edge (`gutter`, the road's half width) to the footway kerb, its top
 * `gutterTop` over the road (just above the road's sloping shoulder, which it
 * hides).
 */
export const SUSPENSION_DECK = { r0: 48, r1: SUSPENSION.cliff + 20, gutter: 4, gutterTop: 0.012 };

export type SuspensionSpec = { world: World };

export function* suspensionBridgeSteps(ctx: SiteContext, spec: SuspensionSpec): KitSteps<KitBuild> {
  const S = SUSPENSION;
  const [ax, az] = S.a;
  const [dx, dz] = S.dir;
  const H = ctx.heightAt;
  const P = (s: number, lat: number, y: number): P3 => ({ x: ax + dx * s - dz * lat, y, z: az + dz * s + dx * lat });
  const along = { x: dx, y: 0, z: dz };
  const right = { x: -dz, y: 0, z: dx };
  const down = { x: 0, y: -1, z: 0 };
  const neg = (v: P3) => ({ x: -v.x, y: -v.y, z: -v.z });

  // Road height by distance from A (the deck surface the network graded).
  const F = edgeFrames(spec.world, HR.bridge, 0, Infinity, 4);
  const rs = F.map((f) => suspensionFrame(f.x, f.z).s);
  const order = rs.map((_, i) => i).sort((i, j) => rs[i] - rs[j]);
  const ss = order.map((i) => rs[i]);
  const ys = order.map((i) => F[i].y);
  const roadY = (s: number) => {
    if (s <= ss[0]) return ys[0];
    if (s >= ss[ss.length - 1]) return ys[ys.length - 1];
    let lo = 0;
    let hi = ss.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (ss[m] <= s) lo = m;
      else hi = m;
    }
    return ys[lo] + ((ys[hi] - ys[lo]) * (s - ss[lo])) / (ss[hi] - ss[lo] || 1);
  };
  const bed = (s: number, lat: number) => {
    const p = P(s, lat, 0);
    return Math.min(H(p.x, p.z), 0) - 1.5;
  };

  const root = new THREE.Group();
  root.name = "hollowpine-suspension";
  const main = new SpokesBuilder();
  const conc = new Facets();
  const steel = new Facets();

  // --- Cable profile -------------------------------------------------------
  const L = suspensionLayout(roadY);
  const { cableY } = L;
  const sT = S.southTower;
  const nT = S.northTower;

  // --- Approach viaducts (concrete box girder on twin-column piers) ----------
  const girder = (s0: number, s1: number) => {
    const n = Math.max(1, Math.round((s1 - s0) / 6));
    for (let i = 0; i < n; i += 1) {
      const a = s0 + ((s1 - s0) * i) / n;
      const b = s0 + ((s1 - s0) * (i + 1)) / n;
      const ya = roadY(a);
      const yb = roadY(b);
      for (const sd of [-1, 1]) {
        const o = sd > 0 ? right : neg(right);
        // Cantilever edge (deck slab edge, under the footway strip) then the sloping web down to the soffit.
        quadOut(conc, P(a, sd * 7.2, ya - 0.5), P(b, sd * 7.2, yb - 0.5), P(b, sd * 7.2, yb - 0.75), P(a, sd * 7.2, ya - 0.75), o, CONCRETE.face);
        quadOut(conc, P(a, sd * 7.2, ya - 0.75), P(b, sd * 7.2, yb - 0.75), P(b, sd * 4.6, yb - 1.1), P(a, sd * 4.6, ya - 1.1), down, CONCRETE.dark);
        quadOut(conc, P(a, sd * 4.6, ya - 1.1), P(b, sd * 4.6, yb - 1.1), P(b, sd * 3.6, yb - 3.6), P(a, sd * 3.6, ya - 3.6), o, CONCRETE.face);
      }
      quadOut(conc, P(a, -3.6, ya - 3.6), P(b, -3.6, yb - 3.6), P(b, 3.6, yb - 3.6), P(a, 3.6, ya - 3.6), down, CONCRETE.dark);
    }
  };
  const pier = (s: number) => {
    const y = roadY(s) - 3.6;
    for (const sd of [-1, 1]) {
      const lo = bed(s, sd * 3.2);
      if (lo > y - 1) continue;
      const c = P(s, sd * 3.2, 0);
      const ring = (yy: number, ht: number, hr: number) =>
        [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ].map(([i, j]) => ({ x: c.x + dx * i * ht - dz * j * hr, y: yy, z: c.z + dz * i * ht + dx * j * hr }));
      // Column top buried in the cap beam (not flush with the cap's top).
      hexa(conc, [...ring(lo, 1.5, 1.2), ...ring(y - 0.7, 1.12, 0.92)], CONCRETE.face, false);
      // Footing at the waterline.
      if (lo < -0.5) hexa(conc, [...ring(lo, 2.6, 2.2), ...ring(0.6, 2.4, 2)], CONCRETE.footing, false);
    }
    // Cap beam.
    const a = P(s, 0, y);
    bar(conc, { x: a.x - right.x * 5.5, y: y - 0.7, z: a.z - right.z * 5.5 }, { x: a.x + right.x * 5.5, y: y - 0.7, z: a.z + right.z * 5.5 }, 2.2, 1.4, CONCRETE.dark);
  };
  girder(48, S.southAnchor - 18);
  for (let s = 110; s < S.southAnchor - 30; s += 62) pier(s);
  girder(S.northAnchor + 18, S.cliff + 25);
  yield;

  // --- Anchorages -------------------------------------------------------------
  const anchorage = (s: number, dirOut: number) => {
    const y = roadY(s);
    const lo = Math.min(bed(s, 0), bed(s - 20, 0), bed(s + 20, 0));
    const len = 44;
    const ring = (yy: number, h: number, w: number, s0 = s) =>
      [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ].map(([i, j]) => P(s0 + i * h, j * w, yy));
    // Plinth carrying the deck.
    hexa(conc, [...ring(lo, len / 2 + 2, CABLE + 6), ...ring(y - 1.2, len / 2, CABLE + 5)], CONCRETE.face, false);
    // Cable housings either side of the road, rising towards the span: the main cable enters the span-side face and ends inside.
    const A = L.anchorage(s, dirOut);
    for (const sd of [-1, 1]) {
      const l0 = sd * A.lat0;
      const l1 = sd * A.lat1;
      hexa(
        conc,
        [P(A.sIn, l0, A.bottom), P(A.sIn, l1, A.bottom), P(A.sOut, l1, A.bottom), P(A.sOut, l0, A.bottom), P(A.sIn, l0, A.topIn), P(A.sIn, l1, A.topIn), P(A.sOut, l1, A.topOut), P(A.sOut, l0, A.topOut)],
        CONCRETE.dark,
        false,
      );
    }
  };
  anchorage(S.southAnchor, -1);
  anchorage(S.northAnchor, 1);
  yield;

  // --- Towers -----------------------------------------------------------------
  const tower = (s: number) => {
    const deckY = roadY(s);
    const base = Math.min(bed(s, 0), bed(s, CABLE), bed(s, -CABLE));
    // Caisson.
    const ring = (yy: number, h: number, w: number) =>
      [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ].map(([i, j]) => P(s + i * h, j * w, yy));
    hexa(conc, [...ring(base, 11, CABLE + 9), ...ring(5, 10, CABLE + 8)], CONCRETE.footing, false);
    // Legs: stepped sections between the strut levels.
    const levels = [5, deckY - TRUSS_D - 3, deckY + 38, deckY + 76, deckY + 108, S.towerTop];
    const secT = [5.2, 4.6, 4.0, 3.5, 3.0];
    const secR = [4.2, 3.7, 3.2, 2.8, 2.5];
    for (const sd of [-1, 1]) {
      for (let k = 0; k + 1 < levels.length; k += 1) {
        const c = P(s, sd * CABLE, 0);
        const r = (yy: number, h: number, w: number) =>
          [
            [-1, -1],
            [1, -1],
            [1, 1],
            [-1, 1],
          ].map(([i, j]) => ({ x: c.x + dx * i * h - dz * j * w, y: yy, z: c.z + dz * i * h + dx * j * w }));
        hexa(steel, [...r(levels[k], secT[k] / 2, secR[k] / 2), ...r(levels[k + 1], (secT[k + 1] ?? secT[k] - 0.4) / 2 + 0.25, (secR[k + 1] ?? secR[k] - 0.3) / 2 + 0.2)], k % 2 ? STEEL.tower : STEEL.towerDark, false);
      }
      // Saddle housing on top + aviation light.
      const top = P(s, sd * CABLE, S.towerTop);
      hexa(
        steel,
        [P(s - 2.2, sd * CABLE - 1.7, S.towerTop), P(s + 2.2, sd * CABLE - 1.7, S.towerTop), P(s + 2.2, sd * CABLE + 1.7, S.towerTop), P(s - 2.2, sd * CABLE + 1.7, S.towerTop), P(s - 1.6, sd * CABLE - 1.3, S.towerTop + 2.4), P(s + 1.6, sd * CABLE - 1.3, S.towerTop + 2.4), P(s + 1.6, sd * CABLE + 1.3, S.towerTop + 2.4), P(s - 1.6, sd * CABLE + 1.3, S.towerTop + 2.4)],
        STEEL.towerDark,
      );
      main.glow(pball(0.7, "#ff3b2a", top.x, S.towerTop + 2.9, top.z, 1, 6));
    }
    // Portal struts: below the deck (carrying it) and three above, the top one deepest.
    const struts: [number, number][] = [
      [deckY - TRUSS_D - 3, 3.2],
      [deckY + 38, 4.5],
      [deckY + 76, 5],
      [deckY + 108, 5.5],
      [S.towerTop - 4, 7],
    ];
    for (const [y, h] of struts) {
      const a = P(s, -CABLE, y);
      const b = P(s, CABLE, y);
      bar(steel, a, b, 3.2, h, STEEL.towerDark);
      // Arched soffit look: two corner brackets.
      for (const sd of [-1, 1]) {
        const c0 = P(s, sd * (CABLE - 1.6), y - h / 2);
        const c1 = P(s, sd * (CABLE - 5), y - h / 2);
        const c2 = P(s, sd * (CABLE - 1.6), y - h / 2 - 4);
        quadOut(steel, c0, c1, c2, c2, along, STEEL.tower);
        quadOut(steel, c0, c1, c2, c2, neg(along), STEEL.tower);
      }
    }
  };
  tower(sT);
  tower(nT);
  yield;

  // --- Stiffening truss + floor (anchorage to anchorage) ------------------------
  const t0 = S.southAnchor + 20;
  const t1 = S.northAnchor - 20;
  const nP = Math.round((t1 - t0) / PANEL);
  const pS = (t1 - t0) / nP;
  for (let i = 0; i < nP; i += 1) {
    const a = t0 + i * pS;
    const b = a + pS;
    const ya = roadY(a) - 0.4;
    const yb = roadY(b) - 0.4;
    for (const sd of [-1, 1]) {
      const l = sd * CHORD;
      bar(steel, P(a, l, ya), P(b, l, yb), 0.9, 1.1, STEEL.truss); // top chord
      bar(steel, P(a, l, ya - TRUSS_D), P(b, l, yb - TRUSS_D), 0.9, 1.1, STEEL.truss); // bottom chord
      bar(steel, P(a, l, ya - TRUSS_D), P(a, l, ya), 0.6, 0.6, STEEL.trussDark); // vertical
      // Warren diagonal (alternating).
      if (i % 2) bar(steel, P(a, l, ya), P(b, l, yb - TRUSS_D), 0.55, 0.55, STEEL.trussDark);
      else bar(steel, P(a, l, ya - TRUSS_D), P(b, l, yb), 0.55, 0.55, STEEL.trussDark);
    }
    // Deck slab (underside) + its edges.
    quadOut(steel, P(a, -CHORD, ya - 0.5), P(b, -CHORD, yb - 0.5), P(b, CHORD, yb - 0.5), P(a, CHORD, ya - 0.5), down, CONCRETE.dark);
    // Bottom lateral bracing (one X per two panels).
    if (i % 2 === 0 && i + 1 < nP) {
      const c = b + pS;
      const yc = roadY(c) - 0.4;
      bar(steel, P(a, -CHORD, ya - TRUSS_D), P(c, CHORD, yc - TRUSS_D), 0.35, 0.35, STEEL.trussDark);
      bar(steel, P(a, CHORD, ya - TRUSS_D), P(c, -CHORD, yc - TRUSS_D), 0.35, 0.35, STEEL.trussDark);
    }
    if (i % 40 === 39) yield;
  }
  yield;

  // --- Main cables + hangers ----------------------------------------------------
  // One tube per side, anchorage → saddle → mid-span → saddle → anchorage; its
  // rings are square to the cable's tangent and every quad faces out of the tube.
  for (const sd of [-1, 1]) {
    let prev: P3[] | null = null;
    let prevC: P3 | null = null;
    const st = L.stations;
    for (let i = 0; i < st.length; i += 1) {
      const c = P(st[i], sd * CABLE, cableY(st[i]));
      const a = st[Math.max(0, i - 1)];
      const b = st[Math.min(st.length - 1, i + 1)];
      // Tangent in the cable's (vertical) plane: (along, dy) normalised; ring axes: lateral and the in-plane normal.
      const ds = b - a;
      const dy = cableY(b) - cableY(a);
      const tl = Math.hypot(ds, dy);
      const nAlong = -dy / tl;
      const nUp = ds / tl;
      const ring: P3[] = [];
      for (let k = 0; k < CABLE_SIDES; k += 1) {
        const ang = (k / CABLE_SIDES) * Math.PI * 2;
        const u = Math.cos(ang) * CABLE_R;
        const v = Math.sin(ang) * CABLE_R;
        ring.push({ x: c.x + right.x * u + along.x * nAlong * v, y: c.y + nUp * v, z: c.z + right.z * u + along.z * nAlong * v });
      }
      if (prev && prevC) {
        const mid = { x: (c.x + prevC.x) / 2, y: (c.y + prevC.y) / 2, z: (c.z + prevC.z) / 2 };
        for (let k = 0; k < CABLE_SIDES; k += 1) {
          const k1 = (k + 1) % CABLE_SIDES;
          const q = { x: (prev[k].x + ring[k1].x) / 2, y: (prev[k].y + ring[k1].y) / 2, z: (prev[k].z + ring[k1].z) / 2 };
          quadOut(steel, prev[k], ring[k], ring[k1], prev[k1], sub(q, mid), STEEL.cable);
        }
      }
      prev = ring;
      prevC = c;
    }
    // Hangers: from the floor-beam end up into the cable (its centre line at that station).
    for (const h of L.hangers) bar(steel, P(h.s, sd * CABLE, h.bottom), P(h.s, sd * CABLE, h.top), 0.22, 0.22, STEEL.hanger);
    yield;
  }
  // Floor beams under the deck slab at every hanger, out past the railings to the hanger feet (top 0.55 m under the road: nothing pokes through the deck).
  for (const h of L.hangers) bar(steel, P(h.s, -CABLE - 0.6, h.bottom), P(h.s, CABLE + 0.6, h.bottom), 0.8, 1.2, STEEL.trussDark);

  main.vc(conc.geometry());
  main.vc(steel.geometry());
  yield* main.buildSteps(root);

  // --- Near detail: walkways, railings, lamps ------------------------------------------
  const near = new SpokesBuilder();
  const rail = new Facets();
  const { r0, r1 } = SUSPENSION_DECK;
  const step = 9;
  const { inner: wi, outer: wo, top: wt } = SUSPENSION_FOOTWAY;
  // Deck edge, both sides, as closed strips (solid.ts): a gutter slab from the
  // carriageway edge to the kerb (over the road's shoulder, so no water shows
  // between them), the raised footway (crowds stand on it: world/bridgeDeck.ts)
  // down to the deck slab, the handrail and the traffic rail; all capped at the
  // abutments. Rows every `step` m.
  const rowsS: number[] = [];
  for (let s = r0; s < r1; s += step) rowsS.push(s);
  rowsS.push(r1);
  const fr = (sd: number) => rowsS.map((s) => ({ ...P(s, 0, roadY(s)), rx: right.x * sd, rz: right.z * sd }));
  for (const sd of [-1, 1]) {
    const F = fr(sd);
    const o = sd > 0 ? right : neg(right);
    bandStrip(rail, F, SUSPENSION_DECK.gutter, wi, -0.5, SUSPENSION_DECK.gutterTop, { side: CONCRETE.dark, top: CONCRETE.deck });
    bandStrip(rail, F, wi, wo, -0.5, wt, { side: CONCRETE.dark, top: CONCRETE.walk });
    // Handrail over a mesh panel (both faces), posts every 4.5 m (and at both ends).
    bandStrip(rail, F, 7.23, 7.37, 1.28, 1.42, STEEL.towerDark);
    for (let i = 0; i + 1 < rowsS.length; i += 1) {
      const s = rowsS[i];
      const b = rowsS[i + 1];
      const m0 = P(s, sd * 7.3, roadY(s) + 0.3);
      const m1 = P(b, sd * 7.3, roadY(b) + 0.3);
      const m2 = P(b, sd * 7.3, roadY(b) + 1.28);
      const m3 = P(s, sd * 7.3, roadY(s) + 1.28);
      quadOut(rail, m0, m1, m2, m3, o, STEEL.trussDark);
      quadOut(rail, m0, m1, m2, m3, neg(o), STEEL.trussDark);
    }
    // Traffic rail on the footway just behind the kerb, on its own posts.
    bandStrip(rail, F, wi + 0.2, wi + 0.32, 0.6, 0.86, "#d9d6cf");
    for (let s = r0; s <= r1 + 0.01; s += 4.5) {
      const u = Math.min(s, r1);
      const yu = roadY(u);
      bar(rail, P(u, sd * 7.3, yu + wt), P(u, sd * 7.3, yu + 1.42), 0.12, 0.12, STEEL.towerDark);
      bar(rail, P(u, sd * (wi + 0.26), yu + wt), P(u, sd * (wi + 0.26), yu + 0.86), 0.1, 0.1, "#9a978f");
    }
    yield;
  }
  // Abutments: a concrete bank seat under each deck end (from the ground up to
  // the deck), with a pier block either side closing the footway and railings.
  for (const [s, dir] of [
    [r0, 1],
    [r1, -1],
  ] as const) {
    const y = roadY(s);
    const sIn = s + dir * 6;
    const sOut = s - dir * 4;
    const g = Math.min(H(P(s, 0, 0).x, P(s, 0, 0).z), H(P(sOut, 0, 0).x, P(sOut, 0, 0).z), H(P(s, wo, 0).x, P(s, wo, 0).z), H(P(s, -wo, 0).x, P(s, -wo, 0).z)) - 1.5;
    const ring = (ss: number, y0: number, y1: number, l0: number, l1: number) => [P(ss, l0, y0), P(ss, l1, y0), P(ss, l1, y1), P(ss, l0, y1)];
    if (g < y - 0.6) closedStrip(rail, [ring(sOut, g, y - 0.52, -wo - 0.4, wo + 0.4), ring(sIn, g, y - 0.52, -wo - 0.4, wo + 0.4)], CONCRETE.face);
    for (const sd of [-1, 1]) {
      const l0 = sd * (wi + 0.05);
      const l1 = sd * (wo + 0.2);
      // Just over the handrail (1.42) and just long enough to take the rail ends: no bulky gatehouse.
      closedStrip(rail, [ring(s - dir * 0.8, Math.min(g, y - 0.6), y + 1.55, l0, l1), ring(s + dir * 0.4, Math.min(g, y - 0.6), y + 1.55, l0, l1)], { side: CONCRETE.face, top: CONCRETE.walk });
    }
  }
  near.vc(rail.geometry());
  for (let s = 80, n = 0; s < S.cliff; s += 50, n += 1) {
    const sd = n % 2 ? 1 : -1;
    const lamp = footwayLamp(P(s, sd * LAMP_LAT, roadY(s) + SUSPENSION_FOOTWAY.top), { x: -right.x * sd, z: -right.z * sd }, LAMP_HEIGHT, LAMP_REACH);
    for (const g of lamp.solid) near.vc(g);
    near.glow(lamp.glow);
  }
  const detail = new THREE.Group();
  detail.name = "detail";
  yield* near.buildSteps(detail, false);
  root.add(detail);
  const lod = lodSwitch([detail], 900);
  return spokesKit(root, (_t, cam) => lod(cam));
}

/** Distance from (x, z) to the A → H crossing (the kit's extent). */
export function suspensionDistance(x: number, z: number) {
  const f = suspensionFrame(x, z);
  const s = Math.max(0, Math.min(SUSPENSION.end, f.s));
  const [px, pz] = susPoint(s);
  return Math.hypot(x - px, z - pz);
}

// ---------------------------------------------------------------------------
// Narrows viaduct (multi-tier granite arches)
// ---------------------------------------------------------------------------

const GRANITE = { face: "#bdb2a0", dark: "#a1968a", low: "#a89c8c", coping: "#d8cfbf", soffit: "#8e8478" };
/** Parapet wall top over the road (coping +0.16: world/bridgeDeck.ts STONE_PARAPET). */
const PARAPET = STONE_PARAPET.top - 0.16;
/** Tier 0 (under the parapet): small arches; tiers 1+: big arches on the same piers. */
const P0 = 17;
const P1 = 34;
const TIER0 = 14;
const TIER = 28;

export type NarrowsSpec = { frames: Frame[]; half: number; /** Another road's pavement at (x, z) (parapets stop short of it). */ otherRoad?: (x: number, z: number) => boolean };

export function* narrowsViaductSteps(ctx: SiteContext, spec: NarrowsSpec): KitSteps<KitBuild> {
  const F = spec.frames;
  const H = ctx.heightAt;
  const root = new THREE.Group();
  root.name = "hollowpine-narrows";
  const len = F[F.length - 1].s;
  const inner = spec.half + STONE_PARAPET.inset;
  const W = (k: number) => inner + STONE_PARAPET.width + (k === 0 ? 0 : 0.8 + 0.9 * k);
  /** Tier top below the deck (k ≥ 0) and bottom. */
  const top = (k: number, y: number) => (k === 0 ? y : y - TIER0 - (k - 1) * TIER);
  const bottom = (k: number, y: number) => (k === 0 ? y - TIER0 : y - TIER0 - k * TIER);
  // Pier grid centred on the deepest point (piers symmetric about the strait).
  let deep = 0;
  let deepY = Infinity;
  for (const f of F) {
    const g = H(f.x, f.z);
    if (g < deepY) {
      deepY = g;
      deep = f.s;
    }
  }
  const origin = deep - P1 / 2;
  const period = (k: number) => (k === 0 ? P0 : P1);
  const pierW = (k: number) => (k === 0 ? 2.6 : 4.2 + 0.6 * k);
  /** Arch soffit of tier k at s (deck y), or null inside a pier. */
  const soffit = (k: number, s: number, y: number): number | null => {
    const p = period(k);
    const u = s - origin;
    const c = Math.round(u / p) * p;
    const w = pierW(k);
    if (Math.abs(u - c) < w / 2) return null;
    const mid = (Math.floor(u / p) + 0.5) * p;
    const R = (p - w) / 2;
    const t = Math.min(R, Math.abs(u - mid));
    const crown = top(k, y) - (k === 0 ? 1.7 : 3.2);
    return crown - R + Math.sqrt(Math.max(0, R * R - t * t));
  };
  const ground = (f: Frame) => H(f.x, f.z);
  const at = (f: Frame, lat: number, y: number): P3 => ({ x: f.x + f.rx * lat, y, z: f.z + f.rz * lat });
  const up = { x: 0, y: 1, z: 0 };
  const down = { x: 0, y: -1, z: 0 };

  const walls = new Facets();
  const tops = new Facets();
  const b = new SpokesBuilder();
  for (let i = 0; i + 1 < F.length; i += 1) {
    const f0 = F[i];
    const f1 = F[i + 1];
    const g0 = ground(f0);
    const g1 = ground(f1);
    const fwd = { x: f0.tx, y: 0, z: f0.tz };
    for (let k = 0; k < 6; k += 1) {
      const T0 = top(k, f0.y);
      const T1 = top(k, f1.y);
      if (T0 < g0 - 1 && T1 < g1 - 1) break;
      const so0 = soffit(k, f0.s, f0.y);
      const so1 = soffit(k, f1.s, f1.y);
      const lo = (T: number, y: number, so: number | null, g: number) => Math.min(T, Math.max(g - 1, so ?? bottom(k, y)));
      const lo0 = lo(T0, f0.y, so0, g0);
      const lo1 = lo(T1, f1.y, so1, g1);
      // Tier 0's face stops under the parapet (a closed strip on top of it, below).
      const hi0 = k === 0 ? f0.y - 0.05 : T0;
      const hi1 = k === 0 ? f1.y - 0.05 : T1;
      const col = k === 0 ? GRANITE.face : k % 2 ? GRANITE.low : GRANITE.face;
      for (const sd of [-1, 1]) {
        const w = sd * W(k);
        const out = { x: f0.rx * sd, y: 0, z: f0.rz * sd };
        if (hi0 > lo0 + 0.05 || hi1 > lo1 + 0.05) quadOut(walls, at(f0, w, lo0), at(f1, w, lo1), at(f1, w, hi1), at(f0, w, hi0), out, col);
        // Ledge on top of a lower tier (where it steps out).
        if (k > 0 && (T0 > g0 || T1 > g1)) quadOut(tops, at(f0, sd * W(k - 1), T0), at(f1, sd * W(k - 1), T1), at(f1, w, T1), at(f0, w, T0), up, GRANITE.coping);
      }
      // Arch underside.
      if (so0 !== null && so1 !== null && (so0 > g0 || so1 > g1)) quadOut(walls, at(f0, -W(k), so0), at(f1, -W(k), so1), at(f1, W(k), so1), at(f0, W(k), so0), down, GRANITE.soffit);
      // Pier faces where an arch meets a pier.
      if ((so0 === null) !== (so1 === null)) {
        const f = so0 === null ? f1 : f0;
        const so = (so0 ?? so1)!;
        const g = so0 === null ? g1 : g0;
        const bot = Math.max(g - 1, bottom(k, f.y));
        if (so > bot) {
          const face = so0 === null ? fwd : { x: -fwd.x, y: 0, z: -fwd.z };
          quadOut(walls, at(f, -W(k), bot), at(f, W(k), bot), at(f, W(k), so), at(f, -W(k), so), face, GRANITE.dark);
        }
      }
    }
    if (i % 60 === 59) yield;
  }
  // Parapets, copings and kerbs as closed strips (solid.ts), each side stopping
  // short of any other road meeting the bridge end (a strip on that road would
  // be trimmed open), a pier closing each parapet end, and the spandrel walls
  // capped below the road at both ends.
  const other = spec.otherRoad ?? (() => false);
  for (const sd of [-1, 1]) {
    const [i0, i1] = clearRun(F.length, (i) => [inner - 0.25, W(0) + 0.3].some((l) => [0, 1.1, -1.1].some((u) => other(F[i].x + F[i].rx * sd * l + F[i].tx * u, F[i].z + F[i].rz * sd * l + F[i].tz * u))));
    if (i1 - i0 < 2) continue;
    const run = F.slice(i0, i1 + 1);
    bandStrip(walls, run, sd * inner, sd * W(0), -0.05, PARAPET, GRANITE.face);
    bandStrip(tops, run, sd * (inner - 0.08), sd * (W(0) + 0.1), PARAPET, PARAPET + 0.16, { side: GRANITE.coping, top: GRANITE.coping });
    bandStrip(tops, run, sd * (spec.half - 0.1), sd * inner, -0.3, 0.08, GRANITE.dark);
    // Past the parapet's ends (another road there): a verge slab out to the wall face closes the deck.
    if (i0 > 0) bandStrip(tops, F.slice(0, i0 + 1), sd * (spec.half - 0.1), sd * W(0), -0.05, -0.02, GRANITE.dark);
    if (i1 < F.length - 1) bandStrip(tops, F.slice(i1), sd * (spec.half - 0.1), sd * W(0), -0.05, -0.02, GRANITE.dark);
    for (const [f, dir] of [
      [F[i0], 1],
      [F[i1], -1],
    ] as const) {
      const lo = Math.min(ground(f), f.y) - 1.5;
      const p = (u: number, l: number, y: number): P3 => ({ x: f.x + f.tx * u * dir + f.rx * l, y, z: f.z + f.tz * u * dir + f.rz * l });
      const l0 = sd * (inner - 0.12);
      const l1 = sd * (W(0) + 0.18);
      const ring = (u: number, y0: number, y1: number) => [p(u, l0, y0), p(u, l1, y0), p(u, l1, y1), p(u, l0, y1)];
      closedStrip(walls, [ring(0, lo, f.y + PARAPET + 0.3), ring(1.0, lo, f.y + PARAPET + 0.3)], GRANITE.face);
      const cap = (u: number) => [p(u, l0 - sd * 0.08, f.y + PARAPET + 0.3), p(u, l1 + sd * 0.08, f.y + PARAPET + 0.3), p(u, l1 + sd * 0.08, f.y + PARAPET + 0.5), p(u, l0 - sd * 0.08, f.y + PARAPET + 0.5)];
      closedStrip(tops, [cap(-0.08), cap(1.08)], GRANITE.coping);
    }
  }
  for (const [f, dir] of [
    [F[0], 1],
    [F[F.length - 1], -1],
  ] as const) {
    const lo = Math.min(ground(f), f.y) - 1.5;
    const p = (u: number, l: number, y: number): P3 => ({ x: f.x + f.tx * u * dir + f.rx * l, y, z: f.z + f.tz * u * dir + f.rz * l });
    // End wall across the deck below the road (closes the spandrel walls); kept under any other road meeting the end.
    const t = [-W(0), 0, W(0)].some((l) => other(p(0.2, l, 0).x, p(0.2, l, 0).z)) ? f.y - 0.6 : f.y - 0.06;
    // Only where the ground falls away under the end (otherwise the hollow is underground already).
    if (Math.min(...[-W(0), W(0)].map((l) => H(p(0.2, l, 0).x, p(0.2, l, 0).z))) > t - 0.3) continue;
    closedStrip(walls, [[p(0, -W(0), lo), p(0, W(0), lo), p(0, W(0), t), p(0, -W(0), t)], [p(0.4, -W(0), lo), p(0.4, W(0), lo), p(0.4, W(0), t), p(0.4, -W(0), t)]], GRANITE.dark);
  }
  b.stone(walls.geometry(), 1);
  b.stone(tops.geometry(), 2);
  yield;

  // Lamps on the parapets (alternate sides every ~51 m: over every third tier-1 pier).
  const near = new SpokesBuilder();
  const frameAt = (s: number) => F[Math.max(0, Math.min(F.length - 1, Math.round((s / len) * (F.length - 1))))];
  for (let s = origin - Math.floor(origin / (P1 * 1.5)) * P1 * 1.5, n = 0; s < len - 10; s += P1 * 1.5, n += 1) {
    if (s < 10) continue;
    const f = frameAt(s);
    const sd = n % 2 ? 1 : -1;
    const x = f.x + f.rx * sd * (inner + 0.27);
    const z = f.z + f.rz * sd * (inner + 0.27);
    const y = f.y + PARAPET + 0.16;
    near.vc(pcyl(0.09, 0.13, 3.4, "#2b3238", x, y, z, 6));
    near.vc(pcyl(0.24, 0.16, 0.18, "#2b3238", x, y + 3.4, z, 6));
    near.glow(pball(0.22, "#fff1c4", x, y + 3.75, z, 1.3, 6));
  }
  yield* b.buildSteps(root);
  const detail = new THREE.Group();
  detail.name = "detail";
  yield* near.buildSteps(detail, false);
  root.add(detail);
  const lod = lodSwitch([detail], 650);
  return spokesKit(root, (_t, cam) => lod(cam));
}
