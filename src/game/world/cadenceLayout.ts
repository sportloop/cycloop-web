/**
 * Port Cadence's plan (design: docs/mountain-city-proposal.py, the city half):
 * the downtown crit course and the places it is built around — the Vieux
 * Port (inner harbour) with its lighthouse, the Old Town hill with the
 * cathedral square on top, the canal, the market hall and the business
 * district's rollers. Pure data + geometry helpers (no world access): the
 * terrain (world/terrain/cadence.ts), the roads (world/roads/cadence.ts,
 * mainlandRoads.ts) and the kits (render/mainland/cadence) all read it, so
 * they agree by construction. World metres, +z = south (north is −z).
 *
 * The lap (anticlockwise seen from above, as drawn in the design):
 *  1. Finish quay — north along the Vieux Port's west quay, flat, the line
 *     ~200 m after the flag turn;
 *  2. Lighthouse hairpin — 180° round the harbour light at the quay's end;
 *  3. Market arcade — back south, then west under the glass market hall;
 *  4. Cathedral climb — up the Old Town hill's east flank (brick, ~5 %,
 *     kicking to ~8 % into the square);
 *  5. Cathedral square — sweep round the fountain in front of the cathedral;
 *  6. Canal descent — down the south flank, chicane onto the canal bridge;
 *  7. Business rollers — east between the towers over three rises;
 *  8. Flag turn — the 135° turn back onto the quay, 200 m to the line.
 */

export type XZ = [number, number];

// ---------------------------------------------------------------------------
// Places
// ---------------------------------------------------------------------------

/** Quay level of the Vieux Port, the canal banks and the waterfront (m). */
export const PORT_QUAY_Y = 3.9;

/**
 * The Vieux Port: the inner harbour east of the finish quay. Water is the
 * union of `rects` (rounded by `round` m), opening to the marina through the
 * channel. `quayX` is the west quay's wall face (the crit runs along it).
 */
export const VIEUX_PORT = {
  quayX: 9586,
  rects: [
    // Main basin (the finish quay's water; the canal comes in at its south-west corner).
    { x0: 9586, x1: 9810, z0: -7700, z1: -7238 },
    // North arm: open water beyond the lighthouse hairpin.
    { x0: 9512, x1: 9810, z0: -7770, z1: -7630 },
  ],
  round: 10,
};

/** Channel from the Vieux Port to the marina (centreline, half width). */
export const PORT_CHANNEL = { line: [[9770, -7730], [9900, -7820], [10040, -7930], [10150, -8000]] as XZ[], half: 17 };

/** Harbour light: on the island inside the hairpin at the quay's north end. */
export const LIGHTHOUSE = { x: 9556, z: -7594, r: 4.2, h: 19 };

/** The canal: from its head basin in the west, along the Old Town's foot, into the Vieux Port (centreline, half width). */
export const CANAL = {
  line: [
    [8560, -7290],
    [8660, -7280],
    [8780, -7268],
    [8900, -7262],
    [9020, -7261],
    [9140, -7263],
    [9260, -7260],
    [9380, -7256],
    [9500, -7254],
    [9610, -7254],
  ] as XZ[],
  half: 10,
  /** Head basin at the west end. */
  head: { x: 8545, z: -7292, r: 26 },
};

/** Old Town hill: plateau centre (the cathedral square), plateau radius, height above the plain (m). */
export const OLD_TOWN = { x: 8830, z: -7672, plateau: 90, rise: 13 };
/**
 * The hill's flank length (m from the plateau edge to the plain) by bearing
 * (radians, atan2(dz, dx): 0 east, π/2 south): long and even on the east
 * (the climb), shorter to the canal on the south.
 */
export const OLD_TOWN_FLANKS: [number, number][] = [
  [0, 262],
  [Math.PI / 4, 270],
  [Math.PI / 2, 282],
  [(3 * Math.PI) / 4, 250],
  [Math.PI, 240],
  [(-3 * Math.PI) / 4, 280],
  [-Math.PI / 2, 300],
  [-Math.PI / 4, 280],
];
/** Bearing of the cathedral climb (from the plateau's centre, down the east flank): only that flank kicks up into the square. */
export const OLD_TOWN_KICK_BEARING = 0.33;

/** Cathedral (north side of the square, west front facing south over the course): centre, yaw, size. */
export const CATHEDRAL = { x: 8794, z: -7626, yaw: Math.PI / 2, w: 30, l: 64 };
/** Fountain in the square (the course sweeps round it: the sweep's arc centre). */
export const FOUNTAIN = { x: 8888, z: -7620, r: 9 };

/** Market hall: a glass-roofed hall straddling the course (end centres on the course, width). */
export const MARKET_HALL = { a: [9494, -7530] as XZ, b: [9392, -7526] as XZ, w: 26, h: 11 };

/** Business district rollers: three rises (centre on the course, height, length along it). */
export const ROLLERS = [
  { x: 8972, z: -7168, h: 3.0, len: 74 },
  { x: 9176, z: -7166, h: 3.4, len: 84 },
  { x: 9330, z: -7160, h: 3.0, len: 74 },
];

// ---------------------------------------------------------------------------
// The course
// ---------------------------------------------------------------------------

/**
 * Corner polygon of the lap, in riding order from the flag turn: [x, z,
 * corner radius]. The loop between corners is straight; each corner is a
 * circular arc of the given radius (`filletLoop`).
 */
export const CRIT_COURSE: [number, number, number][] = [
  // 8 → 1: the flag turn, then due north along the quay.
  [9570, -7150, 11],
  // 2: lighthouse hairpin (two quarter turns round the light).
  [9570, -7608, 14],
  [9542, -7608, 14],
  // 3: market arcade — back south, then west through the hall.
  [9542, -7532, 26],
  [9300, -7522, 160],
  // 4 → 5: the climb runs straight up to the square; sweep round the fountain.
  [8846, -7676, 40],
  // 6: canal descent with the chicane onto the bridge.
  [8840, -7470, 160],
  [8862, -7345, 22],
  [8898, -7318, 22],
  [8902, -7165, 36],
  // 7: business rollers, a kink right into the flag turn.
  [9110, -7172, 260],
  [9300, -7150, 220],
  [9500, -7214, 36],
];

/** Course corner kinds (by index in `CRIT_COURSE`): drives barriers / hay bales / signage. */
export const CRIT_CORNER_NAMES = ["Flag Turn", "Lighthouse", "Lighthouse", "Market", "Market", "Fountain", "Descent", "Chicane", "Chicane", "Canal Bridge", "Rollers", "Rollers", "Flag Turn"];

export type Fillet = {
  /** Corner (polygon vertex). */
  x: number;
  z: number;
  r: number;
  /** Turn angle (radians, + left / − right seen from above with north up). */
  turn: number;
  /** Arc centre and tangent points. */
  cx: number;
  cz: number;
  inX: number;
  inZ: number;
  outX: number;
  outZ: number;
};

/** Turn of `a` → `b` (unit vectors): + left, − right in this world (x east, z south; north up). */
const turnOf = (ax: number, az: number, bx: number, bz: number) => -Math.atan2(ax * bz - az * bx, ax * bx + az * bz);

/** The fillets of a corner polygon (closed). */
export function fillets(corners: [number, number, number][]): Fillet[] {
  const n = corners.length;
  return corners.map(([x, z, r], k) => {
    const [px, pz] = corners[(k - 1 + n) % n];
    const [qx, qz] = corners[(k + 1) % n];
    const li = Math.hypot(x - px, z - pz);
    const lo = Math.hypot(qx - x, qz - z);
    const ix = (x - px) / li;
    const iz = (z - pz) / li;
    const ox = (qx - x) / lo;
    const oz = (qz - z) / lo;
    const turn = turnOf(ix, iz, ox, oz);
    const t = r * Math.tan(Math.abs(turn) / 2);
    const bx = ox - ix;
    const bz = oz - iz;
    const bl = Math.hypot(bx, bz) || 1;
    const m = r / Math.cos(Math.abs(turn) / 2);
    return { x, z, r, turn, cx: x + (bx / bl) * m, cz: z + (bz / bl) * m, inX: x - ix * t, inZ: z - iz * t, outX: x + ox * t, outZ: z + oz * t };
  });
}

/**
 * Corner polygon → dense closed polyline: arcs every ~`arcStep` m, straights
 * every ~`lineStep` m (so the road's spline follows the geometry exactly).
 */
export function filletLoop(corners: [number, number, number][], arcStep = 3, lineStep = 16): XZ[] {
  const F = fillets(corners);
  const out: XZ[] = [];
  F.forEach((f, k) => {
    // Arc from the in tangent point to the out one round the centre.
    const a0 = Math.atan2(f.inZ - f.cz, f.inX - f.cx);
    let a1 = Math.atan2(f.outZ - f.cz, f.outX - f.cx);
    // Sweep the short way (the arc's angle equals the turn).
    let d = a1 - a0;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    if (Math.abs(Math.abs(d) - Math.abs(f.turn)) > 1e-3) d = d > 0 ? d - 2 * Math.PI : d + 2 * Math.PI;
    a1 = a0 + d;
    const n = Math.max(2, Math.ceil((Math.abs(d) * f.r) / arcStep));
    for (let i = 0; i <= n; i += 1) {
      const a = a0 + ((a1 - a0) * i) / n;
      out.push([f.cx + Math.cos(a) * f.r, f.cz + Math.sin(a) * f.r]);
    }
    const g = F[(k + 1) % F.length];
    const L = Math.hypot(g.inX - f.outX, g.inZ - f.outZ);
    const m = Math.floor(L / lineStep);
    for (let j = 1; j <= m; j += 1) {
      const t = j / (m + 1);
      out.push([f.outX + (g.inX - f.outX) * t, f.outZ + (g.inZ - f.outZ) * t]);
    }
  });
  return out;
}

/** The crit's centreline control points (closed, riding order from the flag turn). */
export const CRIT_LOOP: XZ[] = filletLoop(CRIT_COURSE);

/** Point on the straight from corner `a` to corner `b` of `CRIT_COURSE`, `t` (0..1) of the way. */
const onLeg = (a: number, b: number, t: number): XZ => {
  const p = CRIT_COURSE[a];
  const q = CRIT_COURSE[b];
  return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
};

/**
 * Where the rest of the network meets the lap (each a crossroads: one road
 * outside the lap, one inside):
 *  - north: top of the climb at the square — the West Road out (north), Cathedral Boulevard in (south);
 *  - hill: market square at the climb's foot — the Harbour Road out (north), Rue du Port in (south);
 *  - south: on the rollers — the Coast Road out (south), Cathedral Boulevard in (north);
 *  - stadium: before the flag turn — Stadium Boulevard out (south), Rue du Port in (north).
 */
export const CRIT_JUNCTIONS = {
  north: onLeg(4, 5, 0.82),
  hill: onLeg(4, 5, 0.05),
  south: onLeg(9, 10, 0.7),
  stadium: onLeg(11, 12, 0.42),
  /** The finish line on the quay (~200 m after the flag turn). */
  finish: [CRIT_COURSE[0][0], -7352] as XZ,
};

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

/** Signed distance outside a rounded rect (negative inside). */
export function roundRectSD(x: number, z: number, r: { x0: number; x1: number; z0: number; z1: number }, round = 0) {
  const cx = (r.x0 + r.x1) / 2;
  const cz = (r.z0 + r.z1) / 2;
  const hx = (r.x1 - r.x0) / 2 - round;
  const hz = (r.z1 - r.z0) / 2 - round;
  const qx = Math.abs(x - cx) - hx;
  const qz = Math.abs(z - cz) - hz;
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - round;
}

/** Distance from (x, z) to a polyline (open). */
export function polylineDistance(x: number, z: number, line: XZ[]) {
  let best = Infinity;
  for (let i = 0; i + 1 < line.length; i += 1) {
    const [ax, az] = line[i];
    const [bx, bz] = line[i + 1];
    const dx = bx - ax;
    const dz = bz - az;
    const L2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return best;
}

/** Signed distance outside the city's water (Vieux Port, its channel, the canal and its head basin); negative in the water. */
export function cityWaterSD(x: number, z: number) {
  let d = Infinity;
  for (const r of VIEUX_PORT.rects) d = Math.min(d, roundRectSD(x, z, r, VIEUX_PORT.round));
  if (x > 9700 && z < -7650) d = Math.min(d, polylineDistance(x, z, PORT_CHANNEL.line) - PORT_CHANNEL.half);
  if (z > -7320 && z < -7200 && x < 9640) d = Math.min(d, polylineDistance(x, z, CANAL.line) - CANAL.half);
  const h = CANAL.head;
  d = Math.min(d, Math.hypot(x - h.x, z - h.z) - h.r);
  return d;
}

/** Old Town hill's flank length towards (x, z) (bearing-interpolated `OLD_TOWN_FLANKS`). */
export function oldTownFlank(x: number, z: number) {
  const a = Math.atan2(z - OLD_TOWN.z, x - OLD_TOWN.x);
  const F = OLD_TOWN_FLANKS;
  const n = F.length;
  for (let k = 0; k < n; k += 1) {
    const [a0, l0] = F[k];
    const [a1r, l1] = F[(k + 1) % n];
    let a1 = a1r;
    let aa = a;
    if (a1 <= a0) a1 += 2 * Math.PI;
    if (aa < a0) aa += 2 * Math.PI;
    if (aa >= a0 && aa <= a1) {
      const t = (aa - a0) / (a1 - a0);
      const s = t * t * (3 - 2 * t);
      return l0 + (l1 - l0) * s;
    }
  }
  return F[0][1];
}
