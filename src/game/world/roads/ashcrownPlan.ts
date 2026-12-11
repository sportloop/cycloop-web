import { clamp } from "../../core/math";
import { NODE, VOLCANO, type XZ } from "../mainlandLayout";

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
export type PlanTurn =
  | { kind: "pt"; x: number; z: number }
  | { kind: "circle"; x: number; z: number; r: number; hairpin?: boolean }
  | { kind: "corner"; x: number; z: number; r: number };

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
      traced.push({ x: c.x, z: c.z, r: c.r, dir: c.dir, hairpin: c.hairpin, i0, i1: xs.length - 1, sweep: sw });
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

/** Hairpin centreline radii (inside kerb ≥ 12 m). */
export const HAIRPIN_R = { climb: 17, back: 16 };

/** Ashcrown's radial profile (fraction of the summit height) at elliptic radius `r` (world/terrain/ashcrown.ts). */
export const ASHCROWN_RIM = 260;
export const ashcrownProfile = (r: number) => (r < ASHCROWN_RIM ? 1 : Math.exp(-(((r - ASHCROWN_RIM) / 1800) ** 1.6)));

/** Smooth model of the hillside (no gullies / noise): where the plan aims each turn. */
function model(x: number, z: number) {
  const r = Math.hypot((x - VOLCANO.x) / VOLCANO.rx, (z - VOLCANO.z) / VOLCANO.rz);
  return VOLCANO.height * ashcrownProfile(r) * 0.95 + 35;
}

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
  constructor(
    start: XZ,
    private sense: 1 | -1
  ) {
    this.turns.push({ kind: "pt", x: start[0], z: start[1] });
    this.last = start;
    this.e = model(start[0], start[1]);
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
    this.turns.push({ kind: "corner", x, z, r });
    return this;
  }
  /** A corner at a fixed spot. */
  at(deg: number, d: number, r: number) {
    const [x, z] = polar(deg, d);
    this.turns.push({ kind: "corner", x, z, r });
    this.last = [x, z];
    this.e = model(x, z);
    return this;
  }
  /** A corner at a fixed offset from the summit. */
  off(dx: number, dz: number, r: number) {
    const [x, z] = offSummit(dx, dz);
    this.turns.push({ kind: "corner", x, z, r });
    this.last = [x, z];
    this.e = model(x, z);
    return this;
  }
  /**
   * A stack of `n` hairpins alternating either side of bearing `deg`, `span`
   * m out (first on side `first`: +1 = clockwise), legs at grade `g`;
   * `taper` scales the span from the first hairpin to the last.
   */
  stack(deg: number, n: number, span: number, g: number, first: 1 | -1, r: number, taper = 1) {
    for (let k = 0; k < n; k += 1) {
      const f = n > 1 ? k / (n - 1) : 0;
      // A little irregularity per hairpin, so the stack follows the ground rather than a ruler.
      const wobble = 1 + 0.12 * Math.sin(k * 2.17 + deg * 0.31);
      const side = (k % 2 ? -first : first) * span * (1 + (taper - 1) * f) * wobble;
      const [x, z] = this.solve(deg, g, side);
      this.turns.push({ kind: "circle", x, z, r, hairpin: true });
    }
    return this;
  }
  end(p: XZ) {
    this.turns.push({ kind: "pt", x: p[0], z: p[1] });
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

function climbTurns(): PlanTurn[] {
  const R = HAIRPIN_R.climb;
  return (
    new GradeLine(NODE.V, 1)
      // Out of V north-east over the foothills, then the long traverse east along the south flank (across the lava).
      .at(96, 3760, 260)
      .corner(80, 0.06, 600)
      .corner(62, 0.075, 900)
      .corner(42, 0.08, 700)
      // Stack 1: ten hairpins up the east flank.
      .stack(20, 10, 215, 0.095, -1, R, 0.9)
      // The sweep round the north side: a balcony road, long bends and straights, spiralling in.
      .corner(-2, 0.075, 380)
      .corner(-36, 0.08, 520)
      .corner(-70, 0.08, 520)
      .corner(-102, 0.08, 420)
      // Stack 2: nine hairpins up the north-west flank.
      .stack(-128, 9, 190, 0.095, 1, R, 0.85)
      // The final ramp, straight to the KOM line, then the sweep across the plateau.
      .off(...PLATEAU_ROAD.entry)
      .off(...PLATEAU_ROAD.rim)
      .off(...PLATEAU_ROAD.view)
      .off(...PLATEAU_ROAD.south)
      .end(SUMMIT)
  );
}

export function backTurns(): PlanTurn[] {
  const R = HAIRPIN_R.back;
  return (
    new GradeLine(SUMMIT, -1)
      // Off the plateau's corner and down a ladder of tight hairpins through the scree and scrub.
      .off(...PLATEAU_ROAD.exit)
      .stack(150, 9, 116, 0.115, -1, R, 1.45)
      // Into the forest: a second, wider ladder of long legs down the west flank.
      .corner(160, 0.11, 200)
      .stack(170, 9, 400, 0.11, 1, R)
      .end(WF)
  );
}

function linkTurns(): PlanTurn[] {
  return [
    { kind: "pt", x: WF[0], z: WF[1] },
    { kind: "corner", x: -1250, z: -12700, r: 400 },
    { kind: "corner", x: -1560, z: -11600, r: 500 },
    { kind: "corner", x: -1420, z: -10600, r: 500 },
    { kind: "pt", x: LINK_END[0], z: LINK_END[1] },
  ];
}

export type AshcrownHairpin = {
  /** Hairpin number as signed for riders climbing (counts down to the summit: the climb from V, the back road from Wf). */
  n: number;
  part: number;
  x: number;
  z: number;
  r: number;
  dir: 1 | -1;
  /** Plan vertex range of the arc, and its apex. */
  i0: number;
  i1: number;
  apex: number;
};

export type AshcrownPlan = {
  xs: Float64Array;
  zs: Float64Array;
  /** Arc length at each vertex. */
  cum: Float64Array;
  /** Part per vertex (PART). */
  part: Uint8Array;
  /** 1 inside a hairpin arc. */
  hairpin: Uint8Array;
  /** Flat bench half width per vertex (m from the centreline). */
  flat: Float32Array;
  /** Bench strength (0 at the junctions with other roads → 1). */
  fade: Float32Array;
  /** No segment after this vertex (unused: the chain is continuous). */
  breakAfter: Uint8Array;
  hairpins: AshcrownHairpin[];
  /** Vertex of the climb's KOM line (the plateau's start), of the summit joint (its end) and of Wf. */
  kom: number;
  summit: number;
  wf: number;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** Design elevation per vertex, fitted to the hillside `base`. */
  design(base: (x: number, z: number) => number): Float32Array;
  /** The hillside under each vertex before grading (filled by `design`). */
  ground?: Float32Array;
};

/** Plan vertices (≤ 4 m) the KOM line sits before the first plateau bend. */
const KOM_BACK = 3;
/** Distance (m) over which the grade eases off towards the plateau (either side). */
const EASE = 120;

let cached: AshcrownPlan | null = null;

/** Grade limits (rise per metre) per stretch. */
export const GRADES = {
  climb: { max: 0.12, hairpin: 0.075, min: 0.015 },
  back: { max: 0.145, hairpin: 0.09, min: 0.02 },
  link: { max: 0.08 },
};

export function ashcrownPlan(): AshcrownPlan {
  if (cached) return cached;
  const parts = [climbTurns(), backTurns(), linkTurns()].map((t) => traceTurns(t, 4));
  const xs: number[] = [];
  const zs: number[] = [];
  const part: number[] = [];
  const hp: number[] = [];
  const hairpins: AshcrownHairpin[] = [];
  const marks: number[] = [];
  // The KOM line: where the final ramp reaches the first plateau bend (the climb's fourth bend from its end).
  const kom = parts[0].turns[parts[0].turns.length - 4].i0 - KOM_BACK;
  parts.forEach((p, k) => {
    const off = xs.length ? xs.length - 1 : 0;
    p.xs.forEach((x, i) => {
      if (k > 0 && i === 0) return; // shared joint
      xs.push(x);
      zs.push(p.zs[i]);
      part.push(k);
      hp.push(0);
    });
    // Hairpins are numbered the way riders meet them climbing: counting down to the summit
    // (the climb from V; the back road from Wf, i.e. its first hairpin below the summit is no. 1).
    const hs = p.turns.filter((t) => t.hairpin);
    for (const [j, t] of hs.entries()) {
      const num = k === PART.climb ? hs.length - j : j + 1;
      for (let i = t.i0; i <= t.i1; i += 1) hp[off + i] = 1;
      const apex = Math.round((t.i0 + t.i1) / 2);
      hairpins.push({ n: num, part: k, x: t.x, z: t.z, r: t.r, dir: t.dir, i0: off + t.i0, i1: off + t.i1, apex: off + apex });
    }
    marks.push(xs.length - 1);
  });
  const n = xs.length;
  const cum = new Float64Array(n);
  for (let i = 1; i < n; i += 1) cum[i] = cum[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]);
  const flat = new Float32Array(n);
  const fade = new Float32Array(n);
  const L = cum[n - 1];
  for (let i = 0; i < n; i += 1) {
    const half = part[i] === PART.climb ? 4 : 3.5;
    flat[i] = half + (hp[i] ? 4.5 : 3.2);
    // The junctions at V and on the Hollowpine road belong to the other roads.
    fade[i] = clamp((cum[i] - 12) / 30, 0, 1) * clamp((L - cum[i] - 12) / 30, 0, 1);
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
    hairpin: Uint8Array.from(hp),
    flat,
    fade,
    breakAfter: new Uint8Array(n),
    hairpins,
    kom,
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
  };
  return cached;
}

/**
 * Elevation profile: the hillside along the line (smoothed), pulled into the
 * grade limits — up all the way to the KOM line, level with the plateau across
 * it (`plateauY`; the limits ease off towards it), down all the way to Wf, rolling
 * on the link — by alternating a pull towards the ground with forward /
 * backward grade clamps (the last pass is forward, so the limits hold exactly).
 */
function fitProfile(p: Omit<AshcrownPlan, "design">, base: (x: number, z: number) => number) {
  const n = p.xs.length;
  const ground = new Float64Array(n);
  for (let i = 0; i < n; i += 1) ground[i] = base(p.xs[i], p.zs[i]);
  // Smooth the ground over ~120 m of road.
  const sm = new Float64Array(n);
  {
    const r = 15;
    const pre = new Float64Array(n + 1);
    for (let i = 0; i < n; i += 1) pre[i + 1] = pre[i] + ground[i];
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
    if (pt === PART.climb) {
      const ease = clamp((p.cum[p.kom] - p.cum[i]) / EASE, 0, 1);
      lo[i] = p.cum[i] < 400 ? -0.01 : GRADES.climb.min;
      // Out of the junction at V gently (the mouth is flat).
      hi[i] = h ? GRADES.climb.hairpin : p.cum[i] < 250 ? 0.055 : 0.035 + (GRADES.climb.max - 0.035) * ease;
    } else if (pt === PART.back) {
      const ease = clamp((p.cum[i] - p.cum[p.summit]) / EASE, 0, 1);
      lo[i] = -(h ? GRADES.back.hairpin : 0.02 + (GRADES.back.max - 0.02) * ease);
      hi[i] = -Math.min(GRADES.back.min, 0.005 + 0.02 * ease);
    } else {
      lo[i] = -GRADES.link.max;
      hi[i] = GRADES.link.max;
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
