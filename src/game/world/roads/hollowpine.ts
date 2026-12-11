import { NODE, type XZ } from "../mainlandLayout";
import { MAINLAND_ROADS } from "../mainlandRoads";
import type { RouteRoadSpec } from "../routeRoads";
import { ASHCROWN_ROADS } from "./ashcrown";
import { WF } from "./ashcrownPlan";
import { HP, hollowpineStreamAt, NARROWS_VIA, SUSPENSION, susPoint } from "../terrain/hollowpine";

/**
 * Hollowpine's roads (pure data; terrain and layout: world/terrain/hollowpine.ts).
 *
 *   Wf ─ Narrows Bridge (stone arches) ─ headland ─ H2 (village crossroads)
 *      ─ Pinewood Road (Pine Lake's north shore, the falls) ─ JW
 *      ─ through the forest to H ─ Hollowpine Bridge (suspension) ─ A
 *
 * is one chain (`HOLLOWPINE_ROADS.chain`), teed onto the Ashcrown chain at
 * the volcano's west foot (Wf) and onto the West Road at A. Two more roads
 * run between H2 and JW, so the island is a "theta":
 *
 *  - the Logging Trail (gravel): north out of the village up Hollow Fell's
 *    flank, past the sawmill and the clear-cut, over Sawtooth Knoll, round
 *    Hollow Water and over the knoll in Hollow Gap back to JW;
 *  - the Shore Road (paved lane): south out of the village past Mirror Tarn,
 *    along the south-east clifftops and Pine Lake's south shore to JW.
 *
 * Both tee onto the chain at H2 and at JW from opposite sides (crossroads),
 * so every Hollowpine junction is even:
 *  - H2: 4 (chain through, Logging Trail north, Shore Road south)
 *  - JW: 4 (chain through, Logging Trail west, Shore Road east)
 *  - H: 2 (section joint: Pinewood Road → Hollowpine Bridge)
 *  - A: 4 (West Road through, Dune Road south-east, Hollowpine Bridge north-north-west) — was 3
 *  - Wf: 3 (Ashcrown back road → Wildfoot Lane through, Narrows Bridge) — was 2
 *  - Wildfoot Lane's tee on the Hollowpine (west) road: 3 (unchanged)
 * Wildfoot Lane (world/roads/ashcrown.ts) is kept as a real road (no longer
 * provisional): without it the only way home from Wf is over the 1,450 m
 * summit. It is the one odd pair left in the north-west — its two ends — so
 * a Grand Tour can drop or double just that edge.
 *
 * Decks: the Narrows Bridge is a `bridge-stone` section (cobbled deck, no
 * grading); the suspension bridge is an ordinary `route` section whose
 * profile is lifted to the deck (`hollowpineDeckAt`) — the road network
 * finds the spans over water (generic decks the kit hides and replaces).
 */

export const HOLLOWPINE_ROADS = {
  chain: "hollowpine-crossing",
  narrows: "narrows-bridge",
  pinewood: "pinewood-road",
  bridge: "hollowpine-bridge",
  /** Logging Trail chain (gravel) and its sections. */
  loop: "hollowpine-loop",
  logging: "logging-trail",
  lakeTrack: "hollow-water-track",
  shore: "shore-road",
} as const;
const R = HOLLOWPINE_ROADS;

/** Junction places (world XZ). */
export const HOLLOWPINE_JUNCTIONS = {
  wf: WF,
  H2: HP.H2,
  JW: HP.JW,
  H: HP.H,
  A: NODE.A as XZ,
};

// ---------------------------------------------------------------------------
// Deck profiles
// ---------------------------------------------------------------------------

/** Deck height of the suspension crossing by distance `s` from A (null outside its run). */
let susTable: Float32Array | null = null;
const SUS_STEP = 5;
function suspensionDeck(s: number): number | null {
  const S = SUSPENSION;
  if (s < 40 || s > S.end) return null;
  if (!susTable) {
    // Knots: off the beach, the approach viaduct at ~4.2 %, the main deck's
    // parabolic hump between the anchorages, level onto the clifftop.
    const knots: [number, number][] = [
      [0, 2.8],
      [55, 3.2],
      [S.southAnchor, S.deck],
    ];
    const mid = (S.southAnchor + S.northAnchor) / 2;
    const half = (S.northAnchor - S.southAnchor) / 2;
    for (let s1 = S.southAnchor + 100; s1 < S.northAnchor; s1 += 100) knots.push([s1, S.deck + S.hump * (1 - ((s1 - mid) / half) ** 2)]);
    knots.push([S.northAnchor, S.deck], [S.cliff, S.deck + 0.8], [S.end, S.deck + 1.6], [S.end + 200, S.deck + 1.6]);
    const n = Math.ceil((S.end + 200) / SUS_STEP) + 1;
    let y = new Float32Array(n);
    let k = 0;
    for (let i = 0; i < n; i += 1) {
      const si = i * SUS_STEP;
      while (k < knots.length - 2 && knots[k + 1][0] < si) k += 1;
      const [a, ya] = knots[k];
      const [b, yb] = knots[k + 1];
      y[i] = ya + (yb - ya) * Math.max(0, Math.min(1, (si - a) / (b - a)));
    }
    // Round the grade breaks (two 60 m box passes), keeping the ends pinned.
    for (let pass = 0; pass < 2; pass += 1) {
      const r = 12;
      const o = new Float32Array(n);
      for (let i = 0; i < n; i += 1) {
        let a = 0;
        for (let q = -r; q <= r; q += 1) a += y[Math.max(0, Math.min(n - 1, i + q))];
        o[i] = a / (2 * r + 1);
      }
      y = o;
    }
    susTable = y;
  }
  const f = s / SUS_STEP;
  const i = Math.min(susTable.length - 2, Math.floor(f));
  return susTable[i] + (susTable[i + 1] - susTable[i]) * (f - i);
}

/** Distance along the suspension line from A and the lateral offset of (x, z). */
export function suspensionFrame(x: number, z: number) {
  const [ax, az] = SUSPENSION.a;
  const [dx, dz] = SUSPENSION.dir;
  const s = (x - ax) * dx + (z - az) * dz;
  const lat = (x - ax) * -dz + (z - az) * dx;
  return { s, lat };
}

/** The suspension deck's design height at distance `s` from A (for the kit; null off the crossing). */
export const suspensionDeckAt = (s: number) => suspensionDeck(s);

/** Narrows Bridge: centreline (Wf → headland abutment) and its deck profile. */
type Narrows = { pts: XZ[]; cum: number[]; length: number; y0: number; y1: number };
let narrows: Narrows | null = null;
function narrowsLine(naturalHeight: (x: number, z: number) => number): Narrows {
  if (narrows) return narrows;
  const pts: XZ[] = [WF, ...NARROWS_VIA, HP.abutment];
  const cum = [0];
  for (let i = 1; i < pts.length; i += 1) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  narrows = { pts, cum, length: cum[cum.length - 1], y0: naturalHeight(WF[0], WF[1]), y1: naturalHeight(HP.abutment[0], HP.abutment[1]) };
  return narrows;
}

/** Narrows deck: a long, very slight hump from Wf's level down to the headland's. */
function narrowsDeck(N: Narrows, t: number) {
  const u = Math.max(0, Math.min(1, t / N.length));
  return N.y0 + (N.y1 - N.y0) * u + 1.6 * Math.sin(Math.PI * u);
}

/** Nearest point on the Narrows centreline: distance along it and lateral distance. */
function narrowsFrame(N: Narrows, x: number, z: number) {
  let best = { t: 0, d: Infinity };
  for (let i = 0; i + 1 < N.pts.length; i += 1) {
    const [ax, az] = N.pts[i];
    const [bx, bz] = N.pts[i + 1];
    const vx = bx - ax;
    const vz = bz - az;
    const L = Math.hypot(vx, vz);
    const u = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / (L * L)));
    const d = Math.hypot(x - (ax + vx * u), z - (az + vz * u));
    if (d < best.d) best = { t: N.cum[i] + u * L, d };
  }
  return best;
}

/** Narrows Bridge deck design at a point (for the kit), or null off it. */
export function narrowsDeckAt(x: number, z: number, naturalHeight: (x: number, z: number) => number): { y: number; t: number; length: number } | null {
  const N = narrowsLine(naturalHeight);
  const f = narrowsFrame(N, x, z);
  if (f.d > 14) return null;
  return { y: narrowsDeck(N, f.t), t: f.t, length: N.length };
}

/** Deck floor (m) under the chain: the two bridges' design profiles (−∞ elsewhere). */
export function hollowpineDeckAt(x: number, z: number, naturalHeight: (x: number, z: number) => number): number {
  // Suspension crossing (straight A → H).
  const f = suspensionFrame(x, z);
  if (Math.abs(f.lat) < 16) {
    const y = suspensionDeck(f.s);
    if (y !== null) return y;
  }
  // Narrows Bridge.
  if (x > -2100 && x < -950 && z > -13800 && z < -13350) {
    const N = narrowsLine(naturalHeight);
    const g = narrowsFrame(N, x, z);
    if (g.d < 16 && g.t > 18) return narrowsDeck(N, g.t);
  }
  return -Infinity;
}

// ---------------------------------------------------------------------------
// Specs
// ---------------------------------------------------------------------------

/** The chain's via points (Wf → A, excluding the tees) and the index of each section end. */
function chainVia(): { via: XZ[]; abutment: number; h: number } {
  const via: XZ[] = [
    ...NARROWS_VIA,
    HP.abutment,
    // Headland road along the plateau into the village.
    [-2150, -13664],
    [-2380, -13655],
    HP.H2,
    // Pinewood Road: west out of the village, along Pine Lake's north shore under the falls.
    [-2850, -13630],
    [-3060, -13610],
    [-3250, -13600],
    [-3420, -13603],
    [-3600, -13585],
    [-3780, -13540],
    [-3870, -13410],
    HP.JW,
    // South through the forest to Bridgehead Point.
    [-3946, -12980],
    [-3966, -12720],
    [-3972, -12480],
    HP.H,
    // The crossing: dead straight from H to A.
    susPoint(SUSPENSION.cliff),
    susPoint(SUSPENSION.northTower),
    susPoint((SUSPENSION.northTower + SUSPENSION.southTower) / 2),
    susPoint(SUSPENSION.southTower),
    susPoint(SUSPENSION.southAnchor),
    susPoint(550),
    susPoint(180),
  ];
  return { via, abutment: NARROWS_VIA.length, h: via.indexOf(HP.H) };
}

export function hollowpineRoadSpecs(naturalHeight: (x: number, z: number) => number): RouteRoadSpec[] {
  const C = chainVia();
  const sea = (x: number, z: number) => (naturalHeight(x, z) < -0.3 ? 0 : null);
  return [
    {
      id: R.chain,
      name: "Hollowpine Road",
      style: "route",
      from: { edge: ASHCROWN_ROADS.chain, at: WF },
      to: { edge: MAINLAND_ROADS.west, at: NODE.A },
      via: C.via,
      sections: [
        { id: R.narrows, name: "Narrows Bridge", style: "bridge-stone", to: C.abutment },
        { id: R.pinewood, name: "Pinewood Road", style: "route", to: C.h },
        { id: R.bridge, name: "Hollowpine Bridge", style: "route" },
      ],
      minElevation: 3,
      minAt: (x, z) => hollowpineDeckAt(x, z, naturalHeight),
      waterAt: (x, z) => hollowpineStreamAt(x, z) ?? sea(x, z),
      maxGrade: 0.1,
      smoothing: 110,
      lead: 16,
    },
    {
      // Logging Trail: north out of the village, round the island's north and west, back to JW.
      id: R.loop,
      name: "Logging Trail",
      style: "gravel",
      from: { edge: R.chain, at: HP.H2 },
      to: { edge: R.chain, at: HP.JW },
      via: [
        [-2618, -13700],
        [-2600, -13880],
        [-2560, -14080],
        [-2505, -14300],
        [-2500, -14500],
        [-2575, -14680],
        [-2745, -14830],
        [-2930, -14872],
        [-3120, -15010],
        [-3330, -15150],
        [-3520, -15275],
        [-3680, -15318],
        [-3860, -15320],
        [-4100, -15265], // 13
        [-4380, -15235],
        [-4700, -15290],
        [-5050, -15200],
        [-5330, -14990],
        [-5440, -14730],
        [-5290, -14500],
        [-4960, -14400],
        [-4600, -14390],
        [-4390, -14280],
        [-4250, -14110],
        [-4150, -13900],
        [-4105, -13660],
        [-4060, -13420],
        [-3990, -13280],
      ],
      sections: [
        { id: R.logging, name: "Logging Trail", style: "gravel", to: 13 },
        { id: R.lakeTrack, name: "Hollow Water Track", style: "gravel" },
      ],
      minElevation: 3,
      maxGrade: 0.14,
      smoothing: 50,
      lead: 12,
    },
    {
      // Shore Road: south out of the village past Mirror Tarn, the south-east clifftops, Pine Lake's south shore.
      id: R.shore,
      name: "Shore Road",
      style: "lane",
      from: { edge: R.chain, at: HP.H2 },
      to: { edge: R.chain, at: HP.JW },
      via: [
        [-2622, -13580],
        [-2600, -13440],
        [-2545, -13300],
        [-2530, -13140],
        [-2610, -12990],
        [-2800, -12860],
        [-3040, -12740],
        [-3260, -12850],
        [-3330, -13060],
        [-3480, -13150],
        [-3680, -13175],
        [-3850, -13240],
      ],
      minElevation: 3,
      maxGrade: 0.1,
      smoothing: 90,
      lead: 12,
    },
  ];
}
