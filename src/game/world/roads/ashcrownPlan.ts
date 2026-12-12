import { clamp, smoothstep } from "../../core/math";
import { mainlandPadded } from "../mainland";
import { NODE, type XZ } from "../mainlandLayout";

/**
 * Mount Ashcrown's roads in plan: the summit climb from V (south foot), the
 * back road down the west side to Wf and the link from Wf back to the
 * Hollowpine road — one centreline, traced from *turns*.
 *
 * A turn is a circle the road goes round: hairpins are small circles
 * (centreline radius ≥ 16 m, so the inside kerb is ≥ 12 m), ordinary bends are
 * big ones, and the straights between them are the circles' common tangents —
 * so every bend is a true constant-radius arc with tangent straights, never a
 * spline kink. Bends can also be given as polygon corners with a fillet radius
 * (converted to circles). Stacks of hairpins are generated up a slope.
 *
 * `design` fits the road's elevation profile to the hillside within grade
 * limits per stretch (climb ≤ 12%, hairpins flatter; the back road steeper);
 * world/terrain/ashcrown.ts grades the ground to it.
 *
 * Pure geometry, deterministic, no world access (the terrain hands in its
 * height function).
 */

// ---------------------------------------------------------------------------
// Turns → centreline
// ---------------------------------------------------------------------------

/** A point the road passes (ends only), a circle it goes round, or a polygon corner rounded with radius `r`. */
export type PlanTurn = (
  | { kind: "pt"; x: number; z: number }
  | { kind: "circle"; x: number; z: number; r: number; hairpin?: boolean }
  | { kind: "corner"; x: number; z: number; r: number }
) & {
  /** Act (stretch of the road, `ACT`) the road is in up to the end of this turn. */
  act?: number;
};

type Circle = { x: number; z: number; r: number; dir: 1 | -1; hairpin: boolean };

const cross = (ax: number, az: number, bx: number, bz: number) => ax * bz - az * bx;

/** Turn a corner (vertex `v` between `a` and `b`) into its fillet circle. */
function filletCircle(a: XZ, v: { x: number; z: number; r: number }, b: XZ): Circle {
  let ux = v.x - a[0];
  let uz = v.z - a[1];
  let l = Math.hypot(ux, uz) || 1;
  ux /= l;
  uz /= l;
  let wx = b[0] - v.x;
  let wz = b[1] - v.z;
  l = Math.hypot(wx, wz) || 1;
  wx /= l;
  wz /= l;
  const dir: 1 | -1 = cross(ux, uz, wx, wz) >= 0 ? 1 : -1;
  // Inward bisector and the half deflection.
  let bx = wx - ux;
  let bz = wz - uz;
  const bl = Math.hypot(bx, bz) || 1;
  bx /= bl;
  bz /= bl;
  const defl = Math.acos(clamp(ux * wx + uz * wz, -1, 1));
  const off = v.r / Math.cos(defl / 2);
  return { x: v.x + bx * off, z: v.z + bz * off, r: v.r, dir, hairpin: false };
}

/**
 * Common tangent leaving circle `a` towards circle `b` (each driven round in
 * its `dir`: +1 = centre on the left, i.e. (−tz, tx)): the two tangent points.
 */
function tangent(a: Circle, b: Circle) {
  const ra = a.r * a.dir;
  const rb = b.r * b.dir;
  const Dx = b.x - a.x;
  const Dz = b.z - a.z;
  const D2 = Dx * Dx + Dz * Dz;
  const delta = rb - ra;
  const lam = Math.sqrt(Math.max(1e-6, D2 - delta * delta));
  const ang = Math.atan2(Dz, Dx) - Math.atan2(delta, lam);
  const tx = Math.cos(ang);
  const tz = Math.sin(ang);
  // Left normal.
  const lx = -tz;
  const lz = tx;
  return {
    a: [a.x - ra * lx, a.z - ra * lz] as XZ,
    b: [b.x - rb * lx, b.z - rb * lz] as XZ,
    tx,
    tz,
    ok: D2 > delta * delta + 1,
  };
}

export type TracedTurn = {
  x: number;
  z: number;
  r: number;
  dir: 1 | -1;
  hairpin: boolean;
  /** Vertex range of its arc in the traced line. */
  i0: number;
  i1: number;
  /** Turned angle (rad, > 0). */
  sweep: number;
  /** Index of the turn in the input list. */
  k: number;
};

/** Trace turns into a dense polyline (vertices every ≤ `step` m). */
export function traceTurns(turns: PlanTurn[], step = 4) {
  // Resolve corners into circles (their neighbours' positions as the polygon).
  const pos = (t: PlanTurn): XZ => [t.x, t.z];
  const circles: Circle[] = turns.map((t, k) => {
    if (t.kind === "pt") return { x: t.x, z: t.z, r: 0, dir: 1, hairpin: false };
    if (t.kind === "corner") return filletCircle(pos(turns[k - 1]), t, pos(turns[k + 1]));
    const a = pos(turns[k - 1]);
    const b = pos(turns[k + 1]);
    const dir: 1 | -1 = cross(t.x - a[0], t.z - a[1], b[0] - t.x, b[1] - t.z) >= 0 ? 1 : -1;
    return { x: t.x, z: t.z, r: t.r, dir, hairpin: !!t.hairpin };
  });
  const xs: number[] = [];
  const zs: number[] = [];
  const push = (x: number, z: number) => {
    if (xs.length && Math.hypot(x - xs[xs.length - 1], z - zs[zs.length - 1]) < 1e-3) return;
    xs.push(x);
    zs.push(z);
  };
  const line = (a: XZ, b: XZ) => {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(L / step));
    for (let k = 1; k <= n; k += 1) push(a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n);
  };
  const traced: TracedTurn[] = [];
  const tans = circles.slice(0, -1).map((c, k) => tangent(c, circles[k + 1]));
  push(...tans[0].a);
  for (let k = 0; k < tans.length; k += 1) {
    if (k > 0) {
      // Arc round circle k from the incoming tangent's end to the outgoing one's start.
      const c = circles[k];
      const p0 = tans[k - 1].b;
      const p1 = tans[k].a;
      const a0 = Math.atan2(p0[1] - c.z, p0[0] - c.x);
      const a1 = Math.atan2(p1[1] - c.z, p1[0] - c.x);
      let sw = c.dir > 0 ? a1 - a0 : a0 - a1;
      while (sw < 0) sw += Math.PI * 2;
      while (sw >= Math.PI * 2) sw -= Math.PI * 2;
      const i0 = xs.length - 1;
      const n = Math.max(1, Math.ceil((sw * c.r) / step));
      for (let j = 1; j <= n; j += 1) {
        const a = a0 + c.dir * sw * (j / n);
        push(c.x + Math.cos(a) * c.r, c.z + Math.sin(a) * c.r);
      }
      traced.push({ x: c.x, z: c.z, r: c.r, dir: c.dir, hairpin: c.hairpin, i0, i1: xs.length - 1, sweep: sw, k });
    }
    line(tans[k].a, tans[k].b);
  }
  return { xs, zs, turns: traced, ok: tans.every((t) => t.ok) };
}


// ---------------------------------------------------------------------------
// The plan
// ---------------------------------------------------------------------------

const [SX, SZ] = NODE.S;
/** World point at bearing `deg` (0 = east, 90 = south) and distance `d` from the summit. */
export const polar = (deg: number, d: number): XZ => [SX + d * Math.cos((deg * Math.PI) / 180), SZ + d * Math.sin((deg * Math.PI) / 180)];
/** Bearing (deg, 0 = east, 90 = south) and distance of (x, z) from the summit. */
export const bearingOf = (x: number, z: number) => ({ deg: (Math.atan2(z - SZ, x - SX) * 180) / Math.PI, d: Math.hypot(x - SX, z - SZ) });

/** Hairpin centreline radii (inside kerb ≥ 12 m). */
export const HAIRPIN_R = { climb: 17, back: 16 };

/** Ashcrown's radial profile (fraction of the summit height) at elliptic radius `r` (world/terrain/ashcrown.ts). */
export const ASHCROWN_RIM = 260;
export const ashcrownProfile = (r: number) => (r < ASHCROWN_RIM ? 1 : Math.exp(-(((r - ASHCROWN_RIM) / 1800) ** 1.6)));

/**
 * The hillside the plan pegs its grade lines on: the mainland before the
 * road bench (world/mainland.ts), lightly smoothed (a 5-point stencil ±30 m)
 * so a turn isn't placed by one rock.
 */
function model(x: number, z: number) {
  const R = 30;
  return (mainlandPadded(x, z) * 2 + mainlandPadded(x + R, z) + mainlandPadded(x - R, z) + mainlandPadded(x, z + R) + mainlandPadded(x, z - R)) / 6;
}

/**
 * The road's acts — stretches with their own gradient and their own scenery
 * (docs/mountain-city-proposal.py). Climb from V: orchard road, torrent
 * gorge, lava cutting, forest hairpins, alpine meadow, ridge tunnel, north
 * balcony, the Wall; the summit plateau; the descent to Wf: snow bowl
 * sweepers, cliff hairpins, forest sweepers; Wildfoot Lane.
 */
export const ACT = {
  orchard: 0,
  gorge: 1,
  lava: 2,
  forest: 3,
  meadow: 4,
  tunnel: 5,
  balcony: 6,
  wall: 7,
  plateau: 8,
  bowl: 9,
  cliff: 10,
  woods: 11,
  link: 12,
} as const;

export const ACT_NAMES = ["Orchard Road", "Torrent Gorge", "Lava Cutting", "Forest Hairpins", "Alpine Meadow", "Ridge Tunnel", "North Balcony", "The Wall", "Summit Plateau", "Snow Bowl", "Cliff Hairpins", "Forest Sweepers", "Wildfoot Lane"];

/**
 * Grade bands per act (rise per metre in the direction of travel along the
 * chain, i.e. climbing on the climb, descending on the back road). The fit
 * keeps each act inside its band, so each one rides differently.
 */
export const ACT_GRADES: { lo: number; hi: number; pin?: number }[] = [
  { lo: 0.03, hi: 0.065 }, // orchard
  { lo: 0.065, hi: 0.095 }, // gorge
  { lo: 0.02, hi: 0.05 }, // lava cutting (recovery)
  { lo: 0.085, hi: 0.118, pin: 0.075 }, // forest hairpins
  { lo: 0.03, hi: 0.06 }, // meadow (recovery)
  { lo: 0.06, hi: 0.08 }, // tunnel
  { lo: 0.065, hi: 0.1 }, // balcony
  { lo: 0.105, hi: 0.135, pin: 0.09 }, // the Wall
  { lo: -0.03, hi: 0.03 }, // plateau (pinned to it)
  { lo: -0.125, hi: -0.06 }, // snow bowl
  { lo: -0.145, hi: -0.09, pin: -0.09 }, // cliff hairpins
  { lo: -0.11, hi: -0.04 }, // forest sweepers
  { lo: -0.08, hi: 0.08 }, // link
];

/**
 * Lays turns out along a grade line: each corner / hairpin is placed on its
 * bearing at the distance from the summit where the (modelled) hillside is
 * at the elevation the road reaches there at grade `g` — the way a road
 * engineer pegs a grade line up a slope. `sense` +1 climbs, −1 descends.
 */
class GradeLine {
  turns: PlanTurn[] = [];
  e: number;
  last: XZ;
  private a = 0;
  /** Named turn indices (features hang off them). */
  marks = new Map<string, number>();
  constructor(
    start: XZ,
    private sense: 1 | -1
  ) {
    this.turns.push({ kind: "pt", x: start[0], z: start[1] });
    this.last = start;
    this.e = model(start[0], start[1]);
  }
  /** Following turns belong to act `a`. */
  act(a: number) {
    this.a = a;
    return this;
  }
  /** Name the next turn. */
  mark(name: string) {
    this.marks.set(name, this.turns.length);
    return this;
  }
  private push(t: PlanTurn) {
    this.turns.push({ ...t, act: this.a });
  }
  /** Distance on bearing `deg` (offset `side` m across it) where the grade line from the last turn meets the hillside. */
  private solve(deg: number, g: number, side: number) {
    const at = (d: number): XZ => {
      const a = (deg * Math.PI) / 180;
      const [x, z] = polar(deg, d);
      return [x - Math.sin(a) * side, z + Math.cos(a) * side];
    };
    const f = (d: number) => {
      const p = at(d);
      const len = Math.hypot(p[0] - this.last[0], p[1] - this.last[1]);
      return model(p[0], p[1]) - (this.e + this.sense * g * len);
    };
    // Climbing: inwards of the last turn; descending: outwards.
    const dl = Math.hypot(this.last[0] - SX, this.last[1] - SZ);
    let lo = this.sense > 0 ? 280 : dl;
    let hi = this.sense > 0 ? dl + 200 : 7000;
    for (let k = 0; k < 50; k += 1) {
      const m = (lo + hi) / 2;
      // f decreases with d (the hillside falls away from the summit).
      if (f(m) > 0) lo = m;
      else hi = m;
    }
    const p = at((lo + hi) / 2);
    this.e = model(p[0], p[1]);
    this.last = p;
    return p;
  }
  corner(deg: number, g: number, r: number) {
    const [x, z] = this.solve(deg, g, 0);
    this.push({ kind: "corner", x, z, r });
    return this;
  }
  /** A big constant-radius bend (circle) on bearing `deg`, offset `side` m across it. */
  bend(deg: number, g: number, r: number, side = 0) {
    const [x, z] = this.solve(deg, g, side);
    this.push({ kind: "circle", x, z, r });
    return this;
  }
  /** A wide bend (circle, not a hairpin) round a fixed spot. */
  loop(deg: number, d: number, r: number) {
    const [x, z] = polar(deg, d);
    this.push({ kind: "circle", x, z, r });
    this.last = [x, z];
    this.e = model(x, z);
    return this;
  }
  /** A corner at a fixed spot. */
  at(deg: number, d: number, r: number) {
    const [x, z] = polar(deg, d);
    this.push({ kind: "corner", x, z, r });
    this.last = [x, z];
    this.e = model(x, z);
    return this;
  }
  /** A corner at a fixed offset from the summit. */
  off(dx: number, dz: number, r: number) {
    const [x, z] = offSummit(dx, dz);
    this.push({ kind: "corner", x, z, r });
    this.last = [x, z];
    this.e = model(x, z);
    return this;
  }
  /**
   * A stack of `n` hairpins alternating either side of bearing `deg`, `span`
   * m out (first on side `first`: +1 = clockwise), legs at grade `g`;
   * `taper` scales the span from the first hairpin to the last; `hairpin`
   * false: wide sweepers (radius `r`) instead of hairpins.
   */
  stack(deg: number, n: number, span: number, g: number, first: 1 | -1, r: number, taper = 1, hairpin = true, wob = 0.12) {
    for (let k = 0; k < n; k += 1) {
      const f = n > 1 ? k / (n - 1) : 0;
      // A little irregularity per hairpin, so the stack follows the ground rather than a ruler.
      const wobble = 1 + wob * Math.sin(k * 2.17 + deg * 0.31);
      const side = (k % 2 ? -first : first) * span * (1 + (taper - 1) * f) * wobble;
      const [x, z] = this.solve(deg, g, side);
      this.push({ kind: "circle", x, z, r, hairpin });
    }
    return this;
  }
  end(p: XZ) {
    this.push({ kind: "pt", x: p[0], z: p[1] });
    return this.turns;
  }
}

/** World point at (dx, dz) from the summit (the crater's centre). */
export const offSummit = (dx: number, dz: number): XZ => [SX + dx, SZ + dz];

/**
 * The summit plateau: a broad shelf cut into the crater's west rim. The climb
 * tops out at its north end (the KOM line), the road sweeps across to the rim
 * viewpoint, along the crater and round the south end, and drops off the
 * south-west corner onto the back road. Shape: a chain of discs ([dx, dz,
 * radius] from the summit, radii interpolated between them). Its level
 * (`plateauY`) is a very shallow dome, so the road over it rolls at 0–3%.
 */
export const PLATEAU = {
  spine: [
    [-396, -214, 44],
    [-372, -128, 78],
    [-353, -55, 99],
    [-358, 30, 99],
    [-366, 118, 84],
  ] as const,
  top: 1444,
  /** The dome: `drop` m lower `reach` m along z from its crown (at dz = `crown`). */
  crown: 20,
  drop: 4.2,
  reach: 235,
};

/** Road-surface level (m) of the plateau at (x, z). */
export const plateauY = (_x: number, z: number) => PLATEAU.top - PLATEAU.drop * ((z - SZ - PLATEAU.crown) / PLATEAU.reach) ** 2;

/** Signed distance (m) from (x, z) to the plateau's edge (negative on it). */
export function plateauDistance(x: number, z: number) {
  const px = x - SX;
  const pz = z - SZ;
  let best = Infinity;
  const S = PLATEAU.spine;
  for (let i = 0; i + 1 < S.length; i += 1) {
    const [ax, az, ar] = S[i];
    const [bx, bz, br] = S[i + 1];
    const t = clamp(((px - ax) * (bx - ax) + (pz - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2), 0, 1);
    best = Math.min(best, Math.hypot(ax + (bx - ax) * t - px, az + (bz - az) * t - pz) - (ar + (br - ar) * t));
  }
  return best;
}

/** The plateau road's corners (dx, dz from the summit, radius): in off the climb, the crater rim, the south end; then the first descent bend. */
const PLATEAU_ROAD = {
  entry: [-442, -150, 62],
  rim: [-276, -74, 58],
  view: [-291, 20, 260],
  south: [-284, 148, 62],
  exit: [-446, 168, 46],
} as const;
/** Where the climb's road hands over to the back road: on the straight between the last two plateau bends (m past the `south` corner). */
const JOINT_AT = 78;
/** The summit joint: the plateau's end, where the descent starts (the back road's KOM line). */
export const SUMMIT: XZ = (() => {
  const [ax, az] = PLATEAU_ROAD.south;
  const [bx, bz] = PLATEAU_ROAD.exit;
  const l = Math.hypot(bx - ax, bz - az);
  return offSummit(ax + ((bx - ax) / l) * JOINT_AT, az + ((bz - az) / l) * JOINT_AT);
})();
/** Wf: the west foot (map node, docs/cycloopia-map.py), where the Hollowpine stone bridge will land. */
export const WF: XZ = [-1013, -13448];
/** The link's end on the Hollowpine road (west road, V → A). */
export const LINK_END: XZ = [-1280, -9905];

/** Parts of the chain. */
export const PART = { climb: 0, back: 1, link: 2 } as const;

// ---------------------------------------------------------------------------
// Water and rock the road meets (terrain: world/terrain/ashcrown.ts)
// ---------------------------------------------------------------------------

/**
 * The Ashfall torrent: off a spring high on the south flank it drops over the
 * Ashfall Force (a rock step), runs down its gorge under the climb's stone
 * bridge and on down the foothills beside the orchard road to Ashfall Tarn.
 * Polyline (bearing, distance from the summit) upstream → downstream; `bed`
 * is the gorge's depth below the hillside along it.
 */
export const TORRENT = {
  line: [
    [78.3, 2480],
    [78.6, 2660],
    [78.4, 2840],
    [78.7, 3000],
    [79.2, 3170],
    [79.6, 3330],
    [81.2, 3480],
    [85.5, 3600],
    [90.5, 3680],
    [94.8, 3740],
    [97.2, 3775],
  ] as [number, number][],
  /** Ashfall Tarn, where the torrent ends (centre: bearing, distance; radius). */
  tarn: { deg: 98.3, d: 3790, r: 44 },
};

/** The north balcony's ravine (the arch bridge spans it): bearing, distance range, depth under the road. */
export const RAVINE = { deg: -78, d0: 760, d1: 1900, depth: 46, half: 34 };

/** A resampled world polyline with arc lengths. */
export type Line2 = { xs: Float64Array; zs: Float64Array; cum: Float64Array; length: number };

function line2(pts: XZ[], step = 6): Line2 {
  const xs: number[] = [];
  const zs: number[] = [];
  for (let k = 0; k + 1 < pts.length; k += 1) {
    const [ax, az] = pts[k];
    const [bx, bz] = pts[k + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step));
    for (let j = 0; j < n; j += 1) {
      xs.push(ax + ((bx - ax) * j) / n);
      zs.push(az + ((bz - az) * j) / n);
    }
  }
  const l = pts[pts.length - 1];
  xs.push(l[0]);
  zs.push(l[1]);
  const cum = new Float64Array(xs.length);
  for (let i = 1; i < xs.length; i += 1) cum[i] = cum[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]);
  return { xs: Float64Array.from(xs), zs: Float64Array.from(zs), cum, length: cum[cum.length - 1] };
}

/** Nearest point of a line: distance, arc length, and the signed lateral offset (+ = right of downstream). */
export function nearestOnLine(L: Line2, x: number, z: number) {
  let best = Infinity;
  let bi = 0;
  let bt = 0;
  for (let i = 0; i + 1 < L.xs.length; i += 1) {
    const ax = L.xs[i];
    const az = L.zs[i];
    const ex = L.xs[i + 1] - ax;
    const ez = L.zs[i + 1] - az;
    const l2 = ex * ex + ez * ez || 1;
    const t = clamp(((x - ax) * ex + (z - az) * ez) / l2, 0, 1);
    const d2 = (ax + ex * t - x) ** 2 + (az + ez * t - z) ** 2;
    if (d2 < best) {
      best = d2;
      bi = i;
      bt = t;
    }
  }
  const ex = L.xs[bi + 1] - L.xs[bi];
  const ez = L.zs[bi + 1] - L.zs[bi];
  const l = Math.hypot(ex, ez) || 1;
  const px = L.xs[bi] + ex * bt;
  const pz = L.zs[bi] + ez * bt;
  const lat = ((x - px) * -ez + (z - pz) * ex) / l;
  return { d: Math.sqrt(best), s: L.cum[bi] + bt * l, lat, x: px, z: pz, tx: ex / l, tz: ez / l };
}

let torrentLine: Line2 | null = null;
/** The torrent's centreline (world, upstream → downstream). */
export function getTorrent(): Line2 {
  return (torrentLine ??= line2(TORRENT.line.map(([deg, d]) => polar(deg, d))));
}
let ravineLine: Line2 | null = null;
/** The ravine's thalweg (world, downhill). */
export function getRavine(): Line2 {
  return (ravineLine ??= line2([polar(RAVINE.deg - 1.5, RAVINE.d0), polar(RAVINE.deg, (RAVINE.d0 + RAVINE.d1) / 2), polar(RAVINE.deg + 2, RAVINE.d1)]));
}

// ---------------------------------------------------------------------------
// The climb and the back road
// ---------------------------------------------------------------------------

function climbTurns() {
  const R = HAIRPIN_R.climb;
  const g = new GradeLine(NODE.V, 1);
  g.act(ACT.orchard)
    // Orchard road: out of V past the tarn and the village, east through the olive groves.
    .at(97, 3970, 220)
    .at(86, 3900, 340)
    .at(77, 3720, 300)
    .act(ACT.gorge)
    // Torrent gorge: back west over the stone bridge, a lacet, then east under the Ashfall Force.
    .at(73.5, 3480, 150)
    .loop(88.5, 2960, 48)
    .act(ACT.lava)
    // Lava cutting: across the lava field, blasted through the flow fronts.
    .at(61, 2660, 460)
    .at(50, 2620, 380)
    .at(41, 2575, 300)
    .act(ACT.forest)
    // Forest hairpins: six, up the east flank's pine forest.
    .stack(34, 6, 215, 0.105, -1, R, 0.85)
    .act(ACT.meadow)
    // Alpine meadow: round the north-east shoulder on the grass.
    .corner(22, 0.05, 260)
    .mark("tunnel-in")
    .corner(4, 0.05, 420)
    .act(ACT.tunnel)
    // Ridge tunnel through the north-east shoulder (one long gentle curve inside).
    .corner(-20, 0.07, 900)
    .mark("tunnel-out")
    .corner(-36, 0.07, 300)
    .act(ACT.balcony)
    // North balcony: the cliff road, the ravine's arch bridge, the avalanche galleries.
    .corner(-58, 0.075, 420)
    .corner(-90, 0.065, 380)
    .corner(-120, 0.075, 380)
    .corner(-140, 0.075, 260)
    // A wide sweeper at the foot of the face turns it back east…
    .stack(-158, 1, 0, 0.1, -1, 42, 1, false, 0)
    .act(ACT.wall)
    // … into the Wall: five hairpins up the north-west face to the plateau.
    .stack(-134, 5, 270, 0.125, 1, R, 0.85)
    // The final ramp to the KOM line.
    .off(...PLATEAU_ROAD.entry);
  // Then the sweep across the plateau.
  g.act(ACT.plateau)
    .off(...PLATEAU_ROAD.rim)
    .off(...PLATEAU_ROAD.view)
    .off(...PLATEAU_ROAD.south);
  return { turns: g.end(SUMMIT), marks: g.marks };
}

export function backTurns() {
  const R = HAIRPIN_R.back;
  const g = new GradeLine(SUMMIT, -1);
  g.act(ACT.bowl)
    // Off the plateau's corner into the snow bowl: wide sweepers.
    .off(...PLATEAU_ROAD.exit)
    .stack(150, 3, 250, 0.115, -1, 50, 1.1, false, 0.05)
    .act(ACT.cliff)
    // The cliff: six tight hairpins down the rock band.
    .stack(164, 6, 130, 0.13, 1, R, 1.3)
    .act(ACT.woods)
    // Forest sweepers: long fast legs through the pines, back and forth across the west flank, out to Wf.
    .loop(-178, 1650, 110)
    .loop(142, 1880, 120)
    .loop(-172, 2280, 120)
    .loop(146, 2700, 120)
    .loop(-174, 3150, 120);
  return { turns: g.end(WF), marks: g.marks };
}

function linkTurns(): PlanTurn[] {
  return [
    { kind: "pt", x: WF[0], z: WF[1], act: ACT.link },
    { kind: "corner", x: -1250, z: -12700, r: 400, act: ACT.link },
    { kind: "corner", x: -1560, z: -11600, r: 500, act: ACT.link },
    { kind: "corner", x: -1420, z: -10600, r: 500, act: ACT.link },
    { kind: "pt", x: LINK_END[0], z: LINK_END[1], act: ACT.link },
  ];
}

export type AshcrownHairpin = {
  /** Hairpin number as signed for riders climbing (counts down to the summit: the climb from V, the back road from Wf). */
  n: number;
  part: number;
  act: number;
  x: number;
  z: number;
  r: number;
  dir: 1 | -1;
  /** Plan vertex range of the arc, and its apex. */
  i0: number;
  i1: number;
  apex: number;
};

/** A wide (non-hairpin) bend of the back road's sweepers. */
export type AshcrownSweeper = { act: number; x: number; z: number; r: number; dir: 1 | -1; i0: number; i1: number };

/** Structures the road runs through / over (plan vertex ranges). */
export type AshcrownSpan = { kind: "tunnel" | "bridge" | "gallery" | "falls"; id: string; i0: number; i1: number };

export type AshcrownPlan = {
  xs: Float64Array;
  zs: Float64Array;
  /** Arc length at each vertex. */
  cum: Float64Array;
  /** Part per vertex (PART). */
  part: Uint8Array;
  /** Act per vertex (ACT). */
  act: Uint8Array;
  /** 1 inside a hairpin arc. */
  hairpin: Uint8Array;
  /** Flat bench half width per vertex (m from the centreline). */
  flat: Float32Array;
  /** Bench strength (0 at the junctions with other roads → 1). */
  fade: Float32Array;
  /** 1 where a structure carries / covers the road (no bench: bridges, the tunnel). */
  free: Uint8Array;
  /** 0..1 steep (retained) cut / fill: portal approaches, the lava cutting, cliff ledges. */
  steep: Float32Array;
  hairpins: AshcrownHairpin[];
  sweepers: AshcrownSweeper[];
  spans: AshcrownSpan[];
  /** Vertex where each act starts (ACT order; −1 if absent). */
  actStart: Int32Array;
  /** Vertex of the climb's KOM line (the plateau's start), of the summit joint (its end) and of Wf. */
  kom: number;
  summit: number;
  wf: number;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** Design elevation per vertex, fitted to the hillside `base`. */
  design(base: (x: number, z: number) => number): Float32Array;
  /** The design if it has been fitted already (else null). */
  designed(): Float32Array | null;
  /** The hillside under each vertex before grading (filled by `design`). */
  ground?: Float32Array;
};

/** Plan vertices (≤ 4 m) the KOM line sits before the first plateau bend. */
const KOM_BACK = 3;
/** Distance (m) over which the grade eases off towards the plateau (either side). */
const EASE = 120;

let cached: AshcrownPlan | null = null;

/** Grade limits (rise per metre) per part (the acts' bands sit inside these). */
export const GRADES = {
  climb: { max: 0.135, hairpin: 0.09, min: 0.015 },
  back: { max: 0.145, hairpin: 0.09, min: 0.02 },
  link: { max: 0.08 },
};

/**
 * The Ridge Tunnel's bore (render/mainland/ashcrown/structures.ts lines it):
 * half width `r`, walls up to `spring` then a semicircular crown; the
 * mountain keeps at least `cover` m of ground over the crown.
 */
export const TUNNEL_BORE = { r: 5.5, spring: 3.0, cover: 4 };

/** Tunnel portals: cutting approach (m of road) retained steep before each portal. */
export const PORTAL_APPROACH = 46;
/** Bridge half lengths (m). */
const BRIDGE_HALF = { torrent: 21, ravine: 46 };

export function ashcrownPlan(): AshcrownPlan {
  if (cached) return cached;
  const climb = climbTurns();
  const back = backTurns();
  const parts = [climb.turns, back.turns, linkTurns()].map((t) => {
    const tr = traceTurns(t, 4);
    return { turns: t, xs: tr.xs, zs: tr.zs, tturns: tr.turns, ok: tr.ok };
  });
  const xs: number[] = [];
  const zs: number[] = [];
  const part: number[] = [];
  const act: number[] = [];
  const hp: number[] = [];
  const hairpins: AshcrownHairpin[] = [];
  const sweepers: AshcrownSweeper[] = [];
  const marks: number[] = [];
  const offs: number[] = [];
  parts.forEach((p, k) => {
    const off = xs.length ? xs.length - 1 : 0;
    offs.push(off);
    // Act per traced vertex: each turn's act runs to the end of its arc.
    const acts = new Array<number>(p.xs.length).fill(p.turns[p.turns.length - 1].act ?? 0);
    let from = 0;
    for (const t of p.tturns) {
      const a = p.turns[t.k].act ?? 0;
      for (let i = from; i <= t.i1; i += 1) acts[i] = a;
      from = t.i1 + 1;
    }
    p.xs.forEach((x, i) => {
      if (k > 0 && i === 0) return; // shared joint
      xs.push(x);
      zs.push(p.zs[i]);
      part.push(k);
      act.push(acts[i]);
      hp.push(0);
    });
    // Hairpins are numbered the way riders meet them climbing: counting down to the summit
    // (the climb from V; the back road from Wf, i.e. its first hairpin below the summit is no. 1).
    const hs = p.tturns.filter((t) => t.hairpin);
    for (const [j, t] of hs.entries()) {
      const num = k === PART.climb ? hs.length - j : j + 1;
      for (let i = t.i0; i <= t.i1; i += 1) hp[off + i] = 1;
      const apex = Math.round((t.i0 + t.i1) / 2);
      hairpins.push({ n: num, part: k, act: p.turns[t.k].act ?? 0, x: t.x, z: t.z, r: t.r, dir: t.dir, i0: off + t.i0, i1: off + t.i1, apex: off + apex });
    }
    for (const t of p.tturns) if (!t.hairpin && t.r >= 40 && t.r <= 200 && t.sweep > 2) sweepers.push({ act: p.turns[t.k].act ?? 0, x: t.x, z: t.z, r: t.r, dir: t.dir, i0: off + t.i0, i1: off + t.i1 });
    marks.push(xs.length - 1);
  });
  const n = xs.length;
  const cum = new Float64Array(n);
  for (let i = 1; i < n; i += 1) cum[i] = cum[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]);
  // The KOM line: where the final ramp reaches the first plateau bend (the climb's fourth bend from its end).
  const ct = parts[0].tturns;
  const komI = ct[ct.length - 4].i0 - KOM_BACK;
  for (let i = komI; i <= marks[0]; i += 1) act[i] = ACT.plateau;
  const actStart = new Int32Array(ACT_NAMES.length).fill(-1);
  for (let i = n - 1; i >= 0; i -= 1) actStart[act[i]] = i;

  // --- Structures.
  const spans: AshcrownSpan[] = [];
  const turnOf = (pi: number, name: string, marksOf: Map<string, number>) => parts[pi].tturns.find((t) => t.k === marksOf.get(name))!;
  const vAt = (s: number) => {
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (cum[m] < s) lo = m;
      else hi = m;
    }
    return hi;
  };
  {
    // Tunnel: from past the meadow's last bend to before the bend after the long curve.
    const a = turnOf(0, "tunnel-in", climb.marks);
    const b = turnOf(0, "tunnel-out", climb.marks);
    const s0 = cum[a.i1] + 40;
    const s1 = cum[b.i0] - 30;
    spans.push({ kind: "tunnel", id: "ridge-tunnel", i0: vAt(s0), i1: vAt(s1) });
  }
  // Where the climb crosses the torrent and the ravine (in road order).
  const crossings = (L: Line2, i0: number, i1: number) => {
    const out: number[] = [];
    let prev = nearestOnLine(L, xs[i0], zs[i0]);
    for (let i = i0 + 1; i <= i1; i += 1) {
      const q = nearestOnLine(L, xs[i], zs[i]);
      if (q.d < 12 && prev.d < 12 && Math.sign(q.lat) !== Math.sign(prev.lat) && q.s > 1 && q.s < L.length - 1) out.push(i);
      prev = q;
    }
    return out;
  };
  {
    // The lower crossing is the stone bridge, the upper one runs behind the Ashfall Force.
    const [lower, upper] = crossings(getTorrent(), 0, actStart[ACT.forest]);
    if (lower !== undefined) spans.push({ kind: "bridge", id: "torrent-bridge", i0: vAt(cum[lower] - BRIDGE_HALF.torrent), i1: vAt(cum[lower] + BRIDGE_HALF.torrent) });
    if (upper !== undefined) spans.push({ kind: "falls", id: "ashfall-force", i0: vAt(cum[upper] - 14), i1: vAt(cum[upper] + 14) });
  }
  {
    const [i] = crossings(getRavine(), actStart[ACT.balcony], actStart[ACT.wall]);
    if (i !== undefined) spans.push({ kind: "bridge", id: "ravine-bridge", i0: vAt(cum[i] - BRIDGE_HALF.ravine), i1: vAt(cum[i] + BRIDGE_HALF.ravine) });
  }
  // The gorge runs on past the Force to where the lava starts.
  {
    const f = spans.find((p) => p.id === "ashfall-force");
    if (f) {
      const s1 = cum[f.i1] + 160;
      for (let i = actStart[ACT.lava]; i < n && cum[i] < s1; i += 1) act[i] = ACT.gorge;
      actStart[ACT.lava] = vAt(s1);
    }
  }
  // The orchard road runs on to the torrent's gorge (the act starts 250 m short of the bridge).
  {
    const br = spans.find((p) => p.id === "torrent-bridge");
    if (br) {
      const s0 = cum[br.i0] - 250;
      for (let i = actStart[ACT.gorge]; i < n && cum[i] < s0; i += 1) act[i] = ACT.orchard;
      actStart[ACT.gorge] = vAt(s0);
    }
  }
  spans.sort((p, q) => p.i0 - q.i0);

  const flat = new Float32Array(n);
  const fade = new Float32Array(n);
  const free = new Uint8Array(n);
  const steep = new Float32Array(n);
  const L = cum[n - 1];
  for (let i = 0; i < n; i += 1) {
    const half = part[i] === PART.climb ? 4 : 3.5;
    flat[i] = half + (hp[i] ? 4.5 : 3.2);
    // The junctions at V and on the Hollowpine road belong to the other roads.
    fade[i] = clamp((cum[i] - 12) / 30, 0, 1) * clamp((L - cum[i] - 12) / 30, 0, 1);
  }
  for (const sp of spans) {
    if (sp.kind === "bridge") for (let i = sp.i0; i <= sp.i1; i += 1) free[i] = 1;
    if (sp.kind === "tunnel") {
      // Through the tunnel the mountain stays over the road (no bench; world/terrain/ashcrown.ts keeps a cover over the bore).
      for (let i = sp.i0 + 1; i < sp.i1; i += 1) free[i] = 1;
      // Portal cuttings: retained, steep and narrow.
      for (let i = 0; i < n; i += 1) {
        const u = Math.min(Math.abs(cum[i] - cum[sp.i0]), Math.abs(cum[i] - cum[sp.i1]));
        const outside = i < sp.i0 || i > sp.i1;
        if (outside && u < PORTAL_APPROACH + 20) steep[i] = Math.max(steep[i], 1 - smoothstep(PORTAL_APPROACH, PORTAL_APPROACH + 20, u));
      }
    }
  }
  for (const sp of spans) {
    if (sp.kind !== "falls") continue;
    // Under the Force: the road is cut into the foot of the rock step.
    for (let i = 0; i < n; i += 1) {
      const u = cum[i] < cum[sp.i0] ? cum[sp.i0] - cum[i] : cum[i] > cum[sp.i1] ? cum[i] - cum[sp.i1] : 0;
      if (u < 60) steep[i] = Math.max(steep[i], 1 - smoothstep(30, 60, u));
    }
  }
  for (let i = 0; i < n; i += 1) {
    // The lava cutting is blasted through the flow fronts: steep black walls.
    if (act[i] === ACT.lava) steep[i] = Math.max(steep[i], 0.85);
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < n; i += 1) {
    minX = Math.min(minX, xs[i]);
    maxX = Math.max(maxX, xs[i]);
    minZ = Math.min(minZ, zs[i]);
    maxZ = Math.max(maxZ, zs[i]);
  }
  const P0 = {
    xs: Float64Array.from(xs),
    zs: Float64Array.from(zs),
    cum,
    part: Uint8Array.from(part),
    act: Uint8Array.from(act),
    hairpin: Uint8Array.from(hp),
    flat,
    fade,
    free,
    steep,
    hairpins,
    sweepers,
    spans,
    actStart,
    kom: komI,
    summit: marks[0],
    wf: marks[1],
    bounds: { minX, maxX, minZ, maxZ },
  };
  let design: Float32Array | null = null;
  cached = {
    ...P0,
    design(base) {
      if (!design) {
        const f = fitProfile(P0, base);
        design = f.y;
        cached!.ground = f.ground;
      }
      return design;
    },
    designed: () => design,
  };
  return cached;
}

/**
 * Elevation profile: the hillside along the line (smoothed), pulled into the
 * acts' grade bands — up all the way to the KOM line, level with the plateau
 * across it (`plateauY`; the limits ease off towards it), down all the way to
 * Wf, rolling on the link — by alternating a pull towards the ground with
 * forward / backward grade clamps (the last pass is forward, so the limits
 * hold exactly). Under bridges and through the tunnel the ground doesn't
 * count: the line runs straight between the ends.
 */
function fitProfile(p: Omit<AshcrownPlan, "design" | "designed">, base: (x: number, z: number) => number) {
  const n = p.xs.length;
  const ground = new Float64Array(n);
  for (let i = 0; i < n; i += 1) ground[i] = base(p.xs[i], p.zs[i]);
  // Structures: bridge the ground between the ends.
  const g2 = Float64Array.from(ground);
  for (const sp of p.spans) {
    if (sp.kind !== "tunnel" && sp.kind !== "bridge") continue;
    const a = Math.max(0, sp.i0 - 3);
    const b = Math.min(n - 1, sp.i1 + 3);
    for (let i = a; i <= b; i += 1) g2[i] = ground[a] + ((ground[b] - ground[a]) * (p.cum[i] - p.cum[a])) / (p.cum[b] - p.cum[a]);
  }
  // Smooth the ground over ~120 m of road.
  const sm = new Float64Array(n);
  {
    const r = 15;
    const pre = new Float64Array(n + 1);
    for (let i = 0; i < n; i += 1) pre[i + 1] = pre[i] + g2[i];
    for (let i = 0; i < n; i += 1) {
      const a = Math.max(0, i - r);
      const b = Math.min(n - 1, i + r);
      sm[i] = (pre[b + 1] - pre[a]) / (b - a + 1);
    }
  }
  // Rise limits per segment i → i + 1 (per metre).
  const lo = new Float64Array(n);
  const hi = new Float64Array(n);
  for (let i = 0; i + 1 < n; i += 1) {
    const pt = p.part[i];
    const h = p.hairpin[i] || p.hairpin[i + 1];
    const band = ACT_GRADES[p.act[i]];
    if (pt === PART.climb) {
      const ease = clamp((p.cum[p.kom] - p.cum[i]) / EASE, 0, 1);
      // Out of V the road never gives height back (it rides over the orchard hump
      // on a low bank rather than dipping into a cutting and climbing out again).
      lo[i] = p.cum[i] < 900 ? 0.005 : band.lo * ease + GRADES.climb.min * (1 - ease);
      hi[i] = h ? Math.min(band.hi, band.pin ?? GRADES.climb.hairpin) : band.hi * ease + 0.035 * (1 - ease);
      lo[i] = Math.min(lo[i], hi[i] - 0.01);
      // Out of the junction at V gently (the mouth is flat).
      if (p.cum[i] < 250) hi[i] = Math.min(hi[i], 0.055);
    } else if (pt === PART.back) {
      const ease = clamp((p.cum[i] - p.cum[p.summit]) / EASE, 0, 1);
      // Descending: `lo` is the steepest drop, `hi` the gentlest.
      lo[i] = (h ? Math.max(band.lo, band.pin ?? -GRADES.back.hairpin) : band.lo) * ease - 0.02 * (1 - ease);
      hi[i] = Math.min(band.hi * ease - 0.005 * (1 - ease), -GRADES.back.min * ease);
      hi[i] = Math.max(hi[i], lo[i] + 0.01);
    } else {
      lo[i] = -GRADES.link.max;
      hi[i] = GRADES.link.max;
    }
  }
  // The balcony's dip: a short drop to the ravine bridge.
  {
    const br = p.spans.find((s) => s.id === "ravine-bridge");
    if (br) {
      const s1 = p.cum[br.i0];
      for (let i = 0; i + 1 < n; i += 1) {
        const u = s1 - p.cum[i];
        if (u > 30 && u < 300) {
          lo[i] = -0.04;
          hi[i] = -0.015;
        } else if (u >= -p.cum[br.i1] + s1 && u <= 30) {
          lo[i] = -0.01;
          hi[i] = 0.02;
        }
      }
    }
  }
  const y = Float64Array.from(sm);
  // Across the plateau the road lies on it.
  const pinned = (i: number) => i >= p.kom && i <= p.summit;
  for (let i = p.kom; i <= p.summit; i += 1) sm[i] = y[i] = plateauY(p.xs[i], p.zs[i]);
  const y0 = ground[0];
  const yN = ground[n - 1];
  const fwd = () => {
    y[0] = y0;
    for (let i = 1; i < n; i += 1) {
      const ds = p.cum[i] - p.cum[i - 1];
      if (pinned(i)) y[i] = sm[i];
      else y[i] = clamp(y[i], y[i - 1] + lo[i - 1] * ds, y[i - 1] + hi[i - 1] * ds);
    }
  };
  const bwd = () => {
    y[n - 1] = yN;
    for (let i = n - 2; i >= 0; i -= 1) {
      const ds = p.cum[i + 1] - p.cum[i];
      if (pinned(i)) y[i] = sm[i];
      else y[i] = clamp(y[i], y[i + 1] - hi[i] * ds, y[i + 1] - lo[i] * ds);
    }
  };
  for (let it = 0; it < 40; it += 1) {
    for (let i = 0; i < n; i += 1) y[i] += (sm[i] - y[i]) * 0.5;
    bwd();
    fwd();
  }
  // A light smoothing of the grade breaks, then the limits again.
  for (let pass = 0; pass < 2; pass += 1) {
    const c = Float64Array.from(y);
    for (let i = 2; i < n - 2; i += 1) y[i] = (c[i - 2] + c[i - 1] + c[i] + c[i + 1] + c[i + 2]) / 5;
    bwd();
    fwd();
  }
  return { y: Float32Array.from(y), ground: Float32Array.from(ground) };
}

/**
 * Whether a spot is on the paved inside of one of Ashcrown's hairpins, given
 * its distance from the road's edge (the apron is built by
 * render/mainland/ashcrown/road.ts). `reach`: how far round the hairpin to look.
 */
export function onHairpinApron(x: number, z: number, edgeDistance: number, reach = 16): boolean {
  if (edgeDistance >= 4.3) return false;
  return ashcrownPlan().hairpins.some((h) => Math.hypot(h.x - x, h.z - z) < h.r + reach);
}

/** The structure span (tunnel / bridge) plan vertex `i` lies in, if any. */
export function spanAt(i: number): AshcrownSpan | undefined {
  return ashcrownPlan().spans.find((s) => i >= s.i0 && i <= s.i1);
}

/**
 * Riding surface where a structure carries the road (the bridges, the
 * tunnel, ±6 m): the design profile at the nearest plan vertex, else null.
 * (The road builder's `surfaceAt`: there's no ground under / over the road to
 * follow there.) Needs the design fitted (the terrain does that first).
 */
/** Plan distance (m) at each end of the road left to the road builder (the junction mouths at V and on the Hollowpine road). */
const FREE_ENDS = 40;
/** Grid cell (m) of the design-surface lookup. */
const SURF_CELL = 32;
let surf: { gx0: number; gz0: number; gw: number; gh: number; start: Int32Array; items: Int32Array } | null = null;

function surfaceGrid() {
  if (surf) return surf;
  const P = ashcrownPlan();
  const n = P.xs.length;
  const L = P.cum[n - 1];
  const gx0 = Math.floor(P.bounds.minX / SURF_CELL) - 1;
  const gz0 = Math.floor(P.bounds.minZ / SURF_CELL) - 1;
  const gw = Math.floor(P.bounds.maxX / SURF_CELL) - gx0 + 2;
  const gh = Math.floor(P.bounds.maxZ / SURF_CELL) - gz0 + 2;
  const lists: number[][] = Array.from({ length: gw * gh }, () => []);
  for (let i = 0; i + 1 < n; i += 1) {
    if (P.cum[i] < FREE_ENDS || P.cum[i + 1] > L - FREE_ENDS) continue;
    const r = 10;
    for (let cx = Math.floor((Math.min(P.xs[i], P.xs[i + 1]) - r) / SURF_CELL) - gx0; cx <= Math.floor((Math.max(P.xs[i], P.xs[i + 1]) + r) / SURF_CELL) - gx0; cx += 1)
      for (let cz = Math.floor((Math.min(P.zs[i], P.zs[i + 1]) - r) / SURF_CELL) - gz0; cz <= Math.floor((Math.max(P.zs[i], P.zs[i + 1]) + r) / SURF_CELL) - gz0; cz += 1) lists[cx * gh + cz].push(i);
  }
  const start = new Int32Array(gw * gh + 1);
  for (let c = 0; c < gw * gh; c += 1) start[c + 1] = start[c] + lists[c].length;
  const items = new Int32Array(start[gw * gh]);
  for (let c = 0; c < gw * gh; c += 1) items.set(lists[c], start[c]);
  surf = { gx0, gz0, gw, gh, start, items };
  return surf;
}

/** Nearest plan segment within 9 m of (x, z): its index and parameter, or null. */
function nearestSegment(x: number, z: number): { i: number; t: number } | null {
  const P = ashcrownPlan();
  const G = surfaceGrid();
  const cx = Math.floor(x / SURF_CELL) - G.gx0;
  const cz = Math.floor(z / SURF_CELL) - G.gz0;
  if (cx < 0 || cz < 0 || cx >= G.gw || cz >= G.gh) return null;
  const c = cx * G.gh + cz;
  let best = 9 * 9;
  let out: { i: number; t: number } | null = null;
  for (let k = G.start[c]; k < G.start[c + 1]; k += 1) {
    const i = G.items[k];
    const ex = P.xs[i + 1] - P.xs[i];
    const ez = P.zs[i + 1] - P.zs[i];
    const l2 = ex * ex + ez * ez || 1;
    const t = clamp(((x - P.xs[i]) * ex + (z - P.zs[i]) * ez) / l2, 0, 1);
    const d = (P.xs[i] + ex * t - x) ** 2 + (P.zs[i] + ez * t - z) ** 2;
    if (d < best) {
      best = d;
      out = { i, t };
    }
  }
  return out;
}

/**
 * The design road height at (x, z) — linear along the nearest plan segment
 * within 9 m — or null off the road and near its two ends: the Ashcrown road's
 * `RouteRoadSpec.surfaceAt`. The ground is benched to the same profile
 * (world/terrain/ashcrown.ts), so the road rides its design exactly (no
 * lattice-scale wobble, and the bridges, where there is no bench, are on it too).
 */
export function spanSurface(x: number, z: number): number | null {
  const y = ashcrownPlan().designed();
  if (!y) return null;
  const n = nearestSegment(x, z);
  return n ? y[n.i] + (y[n.i + 1] - y[n.i]) * n.t : null;
}

/** Retained (narrow, steep-walled) cuttings: the tunnel, its portal approaches, the lava cutting — `RouteRoadSpec.ledgeAt`. */
export function ashcrownLedgeAt(x: number, z: number): boolean {
  const n = nearestSegment(x, z);
  return !!n && ashcrownPlan().steep[n.i] > 0.5;
}

