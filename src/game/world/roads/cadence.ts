import { clamp, lerp, smoothstep } from "../../core/math";
import { getPads } from "../mainland";
import { CRIT_COURSE, CRIT_JUNCTIONS, CRIT_LOOP, cityWaterSD } from "../cadenceLayout";
import { STADIUM, type XZ } from "../mainlandLayout";
import type { RouteRoadSpec, SurfaceKind } from "../routeRoads";
import { DOCKS, HARBOUR_HILL, HILL_SOUTH, MARINA_MOUTH, QUAY_Y, SEA_WALL, cadenceWaterAt } from "../terrain/cadence";

/**
 * Port Cadence's streets (pure data, appended to the mainland's road specs
 * in world/mainlandRoads.ts). The crit circuit itself is the mainland's
 * `cadence-crit` loop (its shape: `CRIT_CORNERS` in mainlandLayout.ts).
 *
 * Road graph (every junction a crossroads — even degree; places: world/cadenceLayout.ts):
 *  - J_N (top of the cathedral climb): west road out × Cathedral Boulevard in.
 *  - J_S (on the rollers): coast road out × Cathedral Boulevard in.
 *  - J_H (market square, foot of the climb): Harbour Hill road out × Rue du Port in.
 *  - J_G (before the flag turn): Stadium Boulevard (end of the harbour road) out × Rue du Port in.
 *  - Y2 / Y (promenade): the velodrome loop (in at Y2, out at Y) west × the Lido pier east.
 *
 * - Harbour road (chain J_H → J_G): up Harbour Hill's switchbacks to the
 *   viewpoint, down the harbour side to the docks, over the marina mouth on
 *   the drawbridge (hidden section: the kit draws the moving deck), south
 *   along the promenade (1.3 km dead flat by the sea), round the stadium on
 *   Stadium Boulevard and back to the crit.
 * - Velodrome loop (chain Y2 → Y): Velodrome Avenue to the north entrance
 *   tunnel, 1¾ laps of the banked track (hidden section: the stadium kit
 *   draws the track; heights + banking from `velodromeSurfaceAt`), out
 *   through the second tunnel back to the promenade.
 */

export const CADENCE_ROADS = {
  boulevard: "cadence-boulevard",
  ruePort: "cadence-rue-du-port",
  /** Chain J_H → J_G. */
  harbour: "cadence-harbour-road",
  hillClimb: "harbour-hill-climb",
  hillDescent: "harbour-hill-descent",
  docks: "cadence-dock-road",
  drawbridge: "cadence-drawbridge",
  promenade: "cadence-promenade",
  stadiumBoulevard: "cadence-stadium-boulevard",
  /** Chain Y2 → Y. */
  velodrome: "cadence-velodrome-loop",
  velodromeIn: "velodrome-avenue",
  velodromeTrack: "velodrome-track",
  velodromeOut: "velodrome-exit",
  pier: "cadence-lido-pier",
} as const;
const R = CADENCE_ROADS;

/** Promenade centreline (x), just inside the sea wall. */
export const PROMENADE_X = SEA_WALL.x - 34;

/** Junction places (world XZ). */
export const CADENCE_JUNCTIONS = {
  /** Same places as MAINLAND_JUNCTIONS.critNorth / critSouth (the west and coast roads tee in there). */
  north: CRIT_JUNCTIONS.north,
  south: CRIT_JUNCTIONS.south,
  hill: CRIT_JUNCTIONS.hill,
  stadium: CRIT_JUNCTIONS.stadium,
  /** Velodrome loop leaves the promenade (Y2) / rejoins it (Y). */
  velodromeIn: [PROMENADE_X, -6930] as XZ,
  velodromeOut: [PROMENADE_X, -6866] as XZ,
  /** Viewpoint at the top of Harbour Hill. */
  summit: [HARBOUR_HILL.x + 6, HARBOUR_HILL.z + 30] as XZ,
  /** Start / finish of the crit (on the Vieux Port's quay). */
  critFinish: CRIT_JUNCTIONS.finish,
  /** Middle of the promenade (Harbour Hill's start / finish). */
  promenade: [PROMENADE_X, -7560] as XZ,
};
const J = CADENCE_JUNCTIONS;

// ---------------------------------------------------------------------------
// Velodrome (must match render/mainland/plateau/stadium.ts's default oval)
// ---------------------------------------------------------------------------

export type VelodromeData = {
  centre: XZ;
  /** Riding direction on the home straight (yaw). */
  heading: number;
  /** Track centreline (1 m samples, anticlockwise from the finish line) and outward unit normals. */
  xs: Float64Array;
  zs: Float64Array;
  ox: Float64Array;
  oz: Float64Array;
  /** Surface height on the centreline and tan(banking) per sample. */
  ys: Float64Array;
  tanB: Float64Array;
  n: number;
  width: number;
  /** Infield level (the stadium pad) and the track's inner edge level. */
  y0: number;
  innerY: number;
  /** Tunnels through the stands (track sample index where each meets the outer edge): entry, exit. */
  tunnels: { idx: number; x: number; z: number }[];
  /** Tunnel geometry (as the kit builds it). */
  tunnelWidth: number;
  /** Outward offset of the back wall and the tunnel floor's run beyond the outer edge. */
  backO: number;
  tunnelLen: number;
};

const V_WIDTH = 9;
const BANK_STRAIGHT = (12 * Math.PI) / 180;
const BANK_TURN = (32 * Math.PI) / 180;
const V_STRAIGHT = 90;
const V_RADIUS = 34;
/** Back-straight x of the entry (west) and exit (east) tunnels. */
const TUNNEL_X = [STADIUM[0] - 27, STADIUM[0] + 28];
/** Riders' line: this far inside the track's centreline (m). */
export const VELODROME_LINE = -1.5;

let velo: VelodromeData | null = null;
/** The velodrome track (world data; the stadium kit builds the same oval). */
export function velodrome(): VelodromeData {
  if (velo) return velo;
  const c = { x: STADIUM[0], z: STADIUM[1] };
  const heading = Math.atan2(1, 0);
  const fx = Math.sin(heading);
  const fz = Math.cos(heading);
  const rx = -fz;
  const rz = fx;
  const ls = V_STRAIGHT;
  const r = V_RADIUS;
  const L = 2 * ls + 2 * Math.PI * r;
  const raw: { x: number; z: number }[] = [];
  for (let s = 0; s < L; s += 1) {
    let u: number;
    let v: number;
    let t = (s + ls / 2) % L;
    if (t < ls) {
      u = -ls / 2 + t;
      v = r;
    } else if ((t -= ls) < Math.PI * r) {
      const a = t / r;
      u = ls / 2 + Math.sin(a) * r;
      v = Math.cos(a) * r;
    } else if ((t -= Math.PI * r) < ls) {
      u = ls / 2 - t;
      v = -r;
    } else {
      t -= ls;
      const a = t / r;
      u = -ls / 2 - Math.sin(a) * r;
      v = -Math.cos(a) * r;
    }
    raw.push({ x: c.x + fx * u + rx * v, z: c.z + fz * u + rz * v });
  }
  const n = raw.length;
  const cx = raw.reduce((a, p) => a + p.x, 0) / n;
  const cz = raw.reduce((a, p) => a + p.z, 0) / n;
  const tang = raw.map((_, i) => {
    const a = raw[(i - 1 + n) % n];
    const b = raw[(i + 1) % n];
    const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    return { x: (b.x - a.x) / l, z: (b.z - a.z) / l };
  });
  let sgn = 0;
  raw.forEach((p, i) => (sgn += -tang[i].z * (p.x - cx) + tang[i].x * (p.z - cz) > 0 ? 1 : -1));
  const os = sgn >= 0 ? 1 : -1;
  const curv = raw.map((_, i) => {
    const a = tang[(i - 3 + n) % n];
    const b = tang[(i + 3) % n];
    return Math.abs(a.x * b.z - a.z * b.x) / 6;
  });
  const kMax = Math.max(...curv, 1e-4);
  const smoothK = curv.map((_, i) => {
    let s = 0;
    for (let d = -14; d <= 14; d++) s += curv[(i + d + n) % n];
    return s / 29;
  });
  const pad = getPads().find((p) => p.id === "stadium");
  const y0 = pad?.y ?? 5.5;
  const innerY = y0 + 0.3;
  const xs = new Float64Array(n);
  const zs = new Float64Array(n);
  const ox = new Float64Array(n);
  const oz = new Float64Array(n);
  const ys = new Float64Array(n);
  const tanB = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    xs[i] = raw[i].x;
    zs[i] = raw[i].z;
    ox[i] = -tang[i].z * os;
    oz[i] = tang[i].x * os;
    const b = BANK_STRAIGHT + (BANK_TURN - BANK_STRAIGHT) * clamp(smoothK[i] / (kMax * 0.9), 0, 1);
    tanB[i] = Math.tan(b);
    ys[i] = innerY + (V_WIDTH / 2) * tanB[i];
  }
  const nearestIdx = (x: number, z: number) => {
    let best = Infinity;
    let bi = 0;
    for (let i = 0; i < n; i += 1) {
      const d = (xs[i] - x) ** 2 + (zs[i] - z) ** 2;
      if (d < best) {
        best = d;
        bi = i;
      }
    }
    return bi;
  };
  const back = c.z - r; // back straight (north side)
  const tunnels = TUNNEL_X.map((x) => {
    const idx = nearestIdx(x, back);
    return { idx, x: xs[idx], z: zs[idx] };
  });
  const backO = V_WIDTH / 2 + 0.35 + 12 * 0.85 + 0.3;
  velo = { centre: [c.x, c.z], heading, xs, zs, ox, oz, ys, tanB, n, width: V_WIDTH, y0, innerY, tunnels, tunnelWidth: 7, backO, tunnelLen: backO - V_WIDTH / 2 + 14 };
  return velo;
}

/** Nearest track sample to (x, z). */
export function velodromeIndex(x: number, z: number): number {
  const v = velodrome();
  let best = Infinity;
  let bi = 0;
  for (let i = 0; i < v.n; i += 1) {
    const d = (v.xs[i] - x) ** 2 + (v.zs[i] - z) ** 2;
    if (d < best) {
      best = d;
      bi = i;
    }
  }
  return bi;
}

/** Point on the riders' line at track sample `i` (+ `o` m outward). */
export function velodromeLine(i: number, o = VELODROME_LINE): XZ {
  const v = velodrome();
  const k = ((i % v.n) + v.n) % v.n;
  return [v.xs[k] + v.ox[k] * o, v.zs[k] + v.oz[k] * o];
}

/**
 * Riding-surface height inside the stadium (the banked track, its inner
 * apron and the two tunnel floors, exactly as the stadium kit builds them),
 * or null elsewhere.
 */
export function velodromeSurfaceAt(x: number, z: number): number | null {
  const v = velodrome();
  if (Math.abs(x - v.centre[0]) > 140 || Math.abs(z - v.centre[1]) > 110) return null;
  const i = velodromeIndex(x, z);
  const o = (x - v.xs[i]) * v.ox[i] + (z - v.zs[i]) * v.oz[i];
  const half = v.width / 2;
  // Tunnels first (they run on beyond the outer edge).
  const edgeY = (k: number) => v.ys[k] + half * v.tanB[k];
  for (const t of v.tunnels) {
    const k = t.idx;
    const dx = x - v.xs[k];
    const dz = z - v.zs[k];
    const d = dx * v.ox[k] + dz * v.oz[k] - half;
    const lat = dx * -v.oz[k] + dz * v.ox[k];
    if (Math.abs(lat) > v.tunnelWidth / 2 + 1.5 || d < 0) continue;
    if (d > v.tunnelLen + 10) continue;
    if (d < 4) return edgeY(k);
    return lerp(edgeY(k), v.y0 + 0.1, clamp((d - 4) / (v.tunnelLen - 8), 0, 1));
  }
  if (o > half + 0.5 || o < -half - 4.5) return null;
  if (o < -half) return o < -half - 1.8 ? v.y0 + 0.15 : v.innerY - 0.15 * ((-half - o) / 1.8);
  return v.ys[i] + Math.min(o, half) * v.tanB[i];
}

/**
 * The cathedral climb's brick paving: the course from the hill's foot to the
 * square (corner 4 → 5 of `CRIT_COURSE`, `t` 0.3 → 0.86 of the way). The
 * crit kit draws it; the loop rides it as cobbles.
 */
export const CRIT_BRICK: [XZ, XZ] = (() => {
  const [ax, az] = CRIT_COURSE[4];
  const [bx, bz] = CRIT_COURSE[5];
  const at = (t: number): XZ => [ax + (bx - ax) * t, az + (bz - az) * t];
  return [at(0.3), at(0.86)];
})();

/** The crit loop's surface override (`RouteRoadSpec.surfaceOverride`): brick (cobbles) on the climb. */
export function critSurfaceAt(x: number, z: number): SurfaceKind | null {
  const [a, b] = CRIT_BRICK;
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const L2 = dx * dx + dz * dz;
  const t = ((x - a[0]) * dx + (z - a[1]) * dz) / L2;
  if (t < 0 || t > 1) return null;
  const d = Math.abs((x - a[0]) * -dz + (z - a[1]) * dx) / Math.sqrt(L2);
  return d < 8 ? "cobble" : null;
}

/** City water under a road (canal, Vieux Port): level 0, or null on dry ground. */
export function cityWaterAt(x: number, z: number): number | null {
  return cityWaterSD(x, z) < 3 ? 0 : null;
}

/** Deck level over the canal (the streets cross it on bridges at quay level + a hump). */
export function canalDeckAt(x: number, z: number): number {
  const d = cityWaterSD(x, z);
  return d < 8 ? 4.6 + 0.5 * (1 - smoothstep(-10, 8, d)) : -Infinity;
}

/** The crit loop's spec (registered in world/mainlandRoads.ts). */
export function critRoadSpec(id: string, waterAt: (x: number, z: number) => number | null): RouteRoadSpec {
  return {
    id,
    name: "Port Cadence Crit",
    style: "route",
    closed: true,
    via: CRIT_LOOP,
    // The cathedral climb's brick (drawn by the crit kit).
    surfaceOverride: critSurfaceAt,
    minElevation: 3.6,
    minAt: canalDeckAt,
    // Short smoothing: the climb keeps its kick, the rollers their shape.
    smoothing: 26,
    maxGrade: 0.1,
    waterAt: (x, z) => waterAt(x, z) ?? cityWaterAt(x, z),
  };
}

/**
 * Along-track level on the banked track (the inner edge's height — banking
 * taken out), null off the track proper (tunnels, apron): routes read their
 * grade from it, so the line rising onto the bankings doesn't show as climbing.
 */
export function velodromeLevelAt(x: number, z: number): number | null {
  if (velodromeSurfaceAt(x, z) === null) return null;
  const v = velodrome();
  const i = velodromeIndex(x, z);
  const o = (x - v.xs[i]) * v.ox[i] + (z - v.zs[i]) * v.oz[i];
  return o >= -v.width / 2 && o < v.width / 2 ? v.innerY : null;
}

// ---------------------------------------------------------------------------
// Specs
// ---------------------------------------------------------------------------

/** Drawbridge deck level over the marina mouth. */
export const DECK_Y = QUAY_Y + 0.45;

/** The harbour road's level across the marina mouth: the deck, ramped up from the quays (null elsewhere). */
export function drawbridgeSurfaceAt(x: number, z: number): number | null {
  const M = MARINA_MOUTH;
  if (Math.abs(x - PROMENADE_X) > 12) return null;
  const out = Math.max(M.z0 - z, z - M.z1);
  if (out > 34) return null;
  return lerp(DECK_Y, QUAY_Y - 0.05, smoothstep(8, 32, out));
}

/**
 * Harbour Hill's switchbacks: legs across the south face (towards the city)
 * between bearings `a0` / `a1` from the summit, each leg ending closer to the
 * top (in the hill's own stretched distance, so every leg climbs), joined by
 * hairpins. Returns the climb's via points from the foot to the top.
 */
function switchbacks(): XZ[] {
  const H = HARBOUR_HILL;
  const at = (deg: number, d: number): XZ => {
    const a = (deg * Math.PI) / 180;
    const c = Math.cos(a);
    const sn = Math.sin(a);
    // Inverse of terrain/cadence.ts's stretch: east 0.78, west 1.08; south HILL_SOUTH.
    return [H.x + d * c * (c > 0 ? 0.78 : 1.08), H.z + (d * sn) / HILL_SOUTH];
  };
  const out: XZ[] = [];
  // Leg k runs from bearing A[k % 2] to A[(k + 1) % 2], climbing `lift` (stretched metres);
  // the hairpin at its end swings round its apex and climbs another `gap`.
  const A = [116, 76];
  const lift = 56;
  const gap = 30;
  let d = 500;
  for (let k = 0; k < 5; k += 1) {
    const from = A[k % 2];
    const to = A[(k + 1) % 2];
    for (let j = 0; j < 4; j += 1) out.push(at(from + ((to - from) * j) / 4, d - (lift * j) / 4));
    d -= lift;
    out.push(at(to, d));
    // Apex: a few metres beyond the leg's end, half way up the hairpin.
    const swing = ((gap * 0.55) / Math.max(60, d)) * (180 / Math.PI);
    out.push(at(to + Math.sign(to - from) * swing, d - gap / 2));
    d -= gap;
  }
  out.push(at(98, Math.max(40, d)));
  return out;
}

/** Index of `p` in `via` (section cuts). */
const ix = (via: XZ[], p: XZ) => via.indexOf(p);

export function cadenceRoadSpecs(): RouteRoadSpec[] {
  const P = PROMENADE_X;

  // --- Harbour road: J_H → Harbour Hill → docks → drawbridge → promenade → Stadium Boulevard → J_G.
  const hillTop: XZ = J.summit;
  const descentEnd: XZ = [10215, -8585];
  const docksEnd: XZ = [P, MARINA_MOUTH.z0 - 34];
  const bridgeEnd: XZ = [P, MARINA_MOUTH.z1 + 34];
  const promEnd: XZ = [P - 4, -6640];
  const harbourVia: XZ[] = [
    // North out of the market square, round the Old Town's north-east foot.
    [J.hill[0] - 6, J.hill[1] - 90],
    [9230, -7700],
    [9150, -7840],
    [9080, -7960],
    [9062, -8013],
    [9120, -8140],
    [9330, -8195],
    // Switchbacks up the south face (legs across the slope, hairpins at the ends).
    ...switchbacks(),
    hillTop,
    // Down the harbour side (the punchy side, ridden up from the docks).
    [9870, -8672],
    [10000, -8690],
    [10120, -8655],
    descentEnd,
    // Dock road south past the container terminal.
    [10330, -8470],
    [P, -8360],
    [P, -8220],
    docksEnd,
    bridgeEnd,
    // Promenade: dead straight along the sea wall.
    [P, -7800],
    [P, -7560],
    [P, -7320],
    [P, -7080],
    [P, -6900],
    promEnd,
    // Stadium Boulevard: west, south of the stadium, back to the crit.
    [10300, -6545],
    [10000, -6530],
    [9700, -6540],
    [9400, -6640],
    [9396, -6860],
    [J.stadium[0] + 4, -7050],
  ];

  // --- Velodrome loop: Y2 → Velodrome Avenue → entry tunnel → 1¾ laps → exit tunnel → Y.
  const v = velodrome();
  const [tIn, tOut] = v.tunnels;
  const wallIn: XZ = [tIn.x, tIn.z - v.backO + 0.4];
  const wallOut: XZ = [tOut.x, tOut.z - v.backO + 0.4];
  const veloVia: XZ[] = [
    [P - 70, -6934],
    [10150, -6936],
    [9960, -6934],
    [9900, -6912],
    [tIn.x, -6870],
    [tIn.x, tIn.z - v.backO - 12],
    wallIn,
    [tIn.x, tIn.z - v.width / 2 - 2.5],
  ];
  // Onto the riders' line heading along the track, round 1¾ laps to the exit tunnel.
  const first = tIn.idx + 9;
  const last = tOut.idx - 9 + v.n * 2;
  for (let k = first; k <= last; k += 3) veloVia.push(velodromeLine(k));
  veloVia.push([tOut.x, tOut.z - v.width / 2 - 2.5], wallOut, [tOut.x, tOut.z - v.backO - 12], [tOut.x + 6, -6852], [10040, -6866], [10250, -6868], [P - 60, -6866]);

  return [
    {
      id: R.boulevard,
      name: "Cathedral Boulevard",
      style: "route",
      from: { edge: "cadence-crit", at: J.north },
      to: { edge: "cadence-crit", at: J.south },
      // From the top of the climb past the square, straight down the Old Town's south-east flank, over the canal.
      via: [
        [J.north[0] + 8, J.north[1] + 50],
        [8950, -7540],
        [8972, -7440],
        [8994, -7350],
        [9010, -7262],
        [9022, -7210],
      ],
      minElevation: 3.6,
      minAt: canalDeckAt,
      waterAt: cityWaterAt,
      maxGrade: 0.09,
      smoothing: 40,
      lead: 10,
    },
    {
      id: R.ruePort,
      name: "Rue du Port",
      style: "lane",
      from: { edge: "cadence-crit", at: J.hill },
      to: { edge: "cadence-crit", at: J.stadium },
      // South from the market square through the harbour quarter, over the canal to the rollers.
      via: [
        [J.hill[0] + 10, J.hill[1] + 60],
        [9312, -7420],
        [9338, -7340],
        [9360, -7258],
        [9372, -7215],
      ],
      minElevation: 3.6,
      minAt: canalDeckAt,
      waterAt: cityWaterAt,
      maxGrade: 0.08,
      smoothing: 40,
      lead: 10,
    },
    {
      id: R.harbour,
      name: "Harbour Road",
      style: "lane",
      from: { edge: "cadence-crit", at: J.hill },
      to: { edge: "cadence-crit", at: J.stadium },
      via: harbourVia,
      sections: [
        { id: R.hillClimb, name: "Harbour Hill", style: "lane", to: ix(harbourVia, hillTop) },
        { id: R.hillDescent, name: "Harbour Hill", style: "lane", to: ix(harbourVia, descentEnd) },
        { id: R.docks, name: "Dock Road", style: "route", to: ix(harbourVia, docksEnd) },
        { id: R.drawbridge, name: "Marina Drawbridge", style: "route", to: ix(harbourVia, bridgeEnd), hidden: true },
        { id: R.promenade, name: "Promenade", style: "route", to: ix(harbourVia, promEnd) },
        { id: R.stadiumBoulevard, name: "Stadium Boulevard", style: "route" },
      ],
      minElevation: 3,
      // The drawbridge deck over the marina mouth, ramped up from the quays.
      surfaceAt: drawbridgeSurfaceAt,
      maxGrade: 0.135,
      smoothing: 50,
      lead: 12,
    },
    {
      id: R.velodrome,
      name: "Velodrome Loop",
      style: "lane",
      from: { edge: R.promenade, at: J.velodromeIn },
      to: { edge: R.promenade, at: J.velodromeOut },
      via: veloVia,
      sections: [
        { id: R.velodromeIn, name: "Velodrome Avenue", style: "lane", to: ix(veloVia, wallIn) },
        { id: R.velodromeTrack, name: "Port Cadence Velodrome", style: "route", to: ix(veloVia, wallOut), hidden: true },
        { id: R.velodromeOut, name: "Velodrome Exit", style: "lane" },
      ],
      minElevation: 3,
      maxGrade: 0.1,
      smoothing: 30,
      lead: 12,
      surfaceAt: velodromeSurfaceAt,
      levelAt: velodromeLevelAt,
    },
    {
      // The Lido pier: a plank deck loop out over the sea from the promenade.
      id: R.pier,
      name: "Lido Pier",
      style: "bridge-wood",
      from: { edge: R.promenade, at: J.velodromeOut },
      to: { edge: R.promenade, at: J.velodromeIn },
      via: [
        [SEA_WALL.x + 14, -6862],
        [SEA_WALL.x + 52, -6872],
        [SEA_WALL.x + 56, -6912],
        [SEA_WALL.x + 14, -6930],
      ],
      sections: [{ id: `${R.pier}-deck`, name: "Lido Pier", style: "bridge-wood" }],
      minElevation: DECK_Y,
      maxGrade: 0.05,
      smoothing: 30,
      lead: 10,
    },
  ];
}

/** Docks, hill and stadium constants re-exported for the kit. */
export { CRIT_JUNCTIONS };
export { DOCKS, HARBOUR_HILL, MARINA_MOUTH, SEA_WALL, QUAY_Y, cadenceWaterAt };
