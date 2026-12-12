import * as THREE from "three";
import { carModel, type CarKind } from "./cars";

/**
 * Parking: the one way a kit places a parked vehicle (render/props/cars.ts
 * models, campervans) and paints a lot's bay lines.
 *
 *  - `carFootprint(kind)`: the model's real plan rectangle (bounding box,
 *    mirrors included) and its tyre contact points;
 *  - `Parking`: a kit's occupancy for vehicles — cars placed through it never
 *    overlap each other (plus a gap) or the obstacles the kit blocks out
 *    (buildings, people, rails, rocks: rectangles / circles) or the points its
 *    `free` test rejects (the carriageway, kerbs); they stand with their tyres
 *    on the given `surface` (the drawn ground, a lot's tarmac), pitched and
 *    rolled to the plane through the wheels, the ground under the body clear;
 *  - `bayLine(...)`: a painted line draped on a surface (sampled every ~0.3 m,
 *    lifted 1.5 cm), and `triSurface(geometry)`: the exact height of a laid
 *    mesh (a lot's tarmac) so lines and wheels follow the mesh, not the ground
 *    under it.
 *
 * Every placement and line is logged for the dev audit (dev/carAudit.ts) and
 * the guardrail test (world/__tests__/parkedCars.test.ts) while recording.
 */

/** A vehicle's plan footprint, local space (+Z forward, X across). */
export type Footprint = {
  /** Size across (local X) and along (local Z), and the rectangle's centre in local space. */
  w: number;
  d: number;
  cx: number;
  cz: number;
  /** Tyre contact points (local x, z). */
  wheels: [number, number][];
  /** Body clearance (m): the ground under the body may rise this much over the wheels' plane. */
  clear: number;
};

const footprints = new Map<CarKind, Footprint>();

/** Plan footprint of a shared car model (render/props/cars.ts): bounding box incl. mirrors, its four tyre contacts. */
export function carFootprint(kind: CarKind): Footprint {
  let f = footprints.get(kind);
  if (f) return f;
  const m = carModel(kind);
  const bb = m.geometry.boundingBox ?? (m.geometry.computeBoundingBox(), m.geometry.boundingBox!);
  let x0 = bb.min.x;
  let x1 = bb.max.x;
  for (const [x, , , tw] of m.wheels) {
    x0 = Math.min(x0, x - tw / 2);
    x1 = Math.max(x1, x + tw / 2);
  }
  f = {
    w: x1 - x0,
    d: bb.max.z - bb.min.z,
    cx: (x0 + x1) / 2,
    cz: (bb.min.z + bb.max.z) / 2,
    wheels: m.wheels.map(([x, z]) => [x, z]),
    clear: 0.16,
  };
  footprints.set(kind, f);
  return f;
}

/** World point of local (u across, v along) in a frame at (x, z) turned by yaw (three.js Y rotation). */
export function localToWorld(x: number, z: number, yaw: number, u: number, v: number): [number, number] {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [x + u * c + v * s, z - u * s + v * c];
}

/** An oriented rectangle on the plan: centre, turn, half sizes across (local X) / along (local Z). */
export type PlanRect = { x: number; z: number; yaw: number; hw: number; hd: number };

function axes(r: PlanRect): [[number, number], [number, number]] {
  const c = Math.cos(r.yaw);
  const s = Math.sin(r.yaw);
  return [
    [c, -s],
    [s, c],
  ];
}

/** Do two plan rectangles overlap (separating axis), each grown by `gap / 2`? */
export function rectsOverlap(a: PlanRect, b: PlanRect, gap = 0): boolean {
  const A = axes(a);
  const B = axes(b);
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const ha = [a.hw + gap / 2, a.hd + gap / 2];
  const hb = [b.hw + gap / 2, b.hd + gap / 2];
  for (const [ax, az] of [...A, ...B]) {
    const ra = Math.abs(A[0][0] * ax + A[0][1] * az) * ha[0] + Math.abs(A[1][0] * ax + A[1][1] * az) * ha[1];
    const rb = Math.abs(B[0][0] * ax + B[0][1] * az) * hb[0] + Math.abs(B[1][0] * ax + B[1][1] * az) * hb[1];
    if (Math.abs(dx * ax + dz * az) > ra + rb) return false;
  }
  return true;
}

/** Distance from a point to a plan rectangle (0 inside). */
export function rectDistance(r: PlanRect, x: number, z: number): number {
  const [[ux, uz], [vx, vz]] = axes(r);
  const dx = x - r.x;
  const dz = z - r.z;
  const u = Math.max(0, Math.abs(dx * ux + dz * uz) - r.hw);
  const v = Math.max(0, Math.abs(dx * vx + dz * vz) - r.hd);
  return Math.hypot(u, v);
}

// ---------------------------------------------------------------- the dev log

/** A parked vehicle as placed (world): its footprint rectangle, tyre contacts and the surface under them. */
export type ParkedCar = {
  kit: string;
  what: string;
  rect: PlanRect;
  /** Tyre contacts as placed: world x, y, z and the surface height there. */
  wheels: { x: number; y: number; z: number; ground: number }[];
  /** Stands on a laid deck over the drawn ground (an apron's backfill): the ground under it may fall away. */
  deck?: boolean;
};

/** A painted line's centreline points (world) as laid. */
export type BayMark = { kit: string; points: [number, number, number][] };

let log: { kit: string; cars: ParkedCar[]; marks: BayMark[] } | null = null;

/** Start (kit id) / stop (null) recording placements for the audit. */
export function recordParking(kit: string | null) {
  if (kit === null) {
    log = null;
    return;
  }
  if (log) log.kit = kit;
  else log = { kit, cars: [], marks: [] };
}

/** The placements recorded since the last take. */
export function takeParking(): { cars: ParkedCar[]; marks: BayMark[] } {
  if (!log) return { cars: [], marks: [] };
  const out = { cars: log.cars, marks: log.marks };
  log.cars = [];
  log.marks = [];
  return out;
}

// ---------------------------------------------------------------- placing

export type Placement = {
  /** Model origin (world) and its rotation: Euler YXZ (yaw, pitch about local X — + lifts the front, roll about local Z — + lifts local +X). */
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  /** Footprint rectangle (world) — what other things keep clear of. */
  rect: PlanRect;
  /** Height of the wheels' plane at the footprint's four corners: (−w/2, −d/2), (w/2, −d/2), (w/2, d/2), (−w/2, d/2) round the rectangle's centre. */
  corners: number[];
  /** Highest tyre over its surface (m). */
  float: number;
};

export type ParkingOptions = {
  /** Height of what the tyres stand on (the drawn ground, a lot's tarmac). */
  surface: (x: number, z: number) => number;
  /** Is a point free for a vehicle (off the carriageway, kerbs...)? Tested over the footprint. */
  free?: (x: number, z: number) => boolean;
  /** Clear space kept between parked vehicles (m). */
  gap?: number;
  /** Largest tilt (rad) a vehicle takes up. */
  maxTilt?: number;
  /** Largest gap (m) under a tyre once the vehicle is lowered onto its surface. */
  maxFloat?: number;
  /** Stands on a laid deck (recorded for the audit). */
  deck?: boolean;
};

/**
 * A kit's vehicle occupancy. `place` checks a footprint against the parked
 * vehicles and blocked areas, fits it to the surface and records it; callers
 * then build the model at the returned origin / rotation.
 */
export class Parking {
  readonly cars: Placement[] = [];
  private rects: PlanRect[] = [];
  private circles: { x: number; z: number; r: number }[] = [];
  private o: Required<Omit<ParkingOptions, "free" | "deck">> & Pick<ParkingOptions, "free" | "deck">;

  constructor(o: ParkingOptions) {
    this.o = { gap: 0.4, maxTilt: 0.14, maxFloat: 0.1, ...o };
  }

  /** Keep vehicles off a rectangle (a building, a kiosk, a rail's run): centre, turn, size across / along. */
  block(x: number, z: number, yaw: number, w: number, d: number) {
    this.rects.push({ x, z, yaw, hw: w / 2, hd: d / 2 });
  }

  /** Keep vehicles `r` m off a point (a person, a tree, a post). */
  blockCircle(x: number, z: number, r: number) {
    this.circles.push({ x, z, r });
  }

  /** The footprint rectangle (world) of a vehicle with its origin at (x, z) turned by yaw. */
  rectOf(fp: Footprint, x: number, z: number, yaw: number): PlanRect {
    const [cx, cz] = localToWorld(x, z, yaw, fp.cx, fp.cz);
    return { x: cx, z: cz, yaw, hw: fp.w / 2, hd: fp.d / 2 };
  }

  /** Is the footprint clear of parked vehicles, blocked areas and non-free points? (`o` overrides the lot's options for this call.) */
  fits(fp: Footprint, x: number, z: number, yaw: number, o?: Partial<ParkingOptions>): boolean {
    const r = this.rectOf(fp, x, z, yaw);
    const { gap, free } = { ...this.o, ...o };
    for (const c of this.cars) if (rectsOverlap(r, c.rect, gap)) return false;
    for (const b of this.rects) if (rectsOverlap(r, b)) return false;
    for (const c of this.circles) if (rectDistance(r, c.x, c.z) < c.r) return false;
    if (free) {
      const nu = Math.max(1, Math.ceil(fp.w / 0.6));
      const nv = Math.max(1, Math.ceil(fp.d / 0.6));
      for (let i = 0; i <= nu; i += 1)
        for (let j = 0; j <= nv; j += 1) {
          const [px, pz] = localToWorld(r.x, r.z, yaw, -fp.w / 2 + (fp.w * i) / nu, -fp.d / 2 + (fp.d * j) / nv);
          if (!free(px, pz)) return false;
        }
    }
    return true;
  }

  /**
   * Fit a footprint to the surface: the plane through its tyre contacts (least
   * squares, tilt clamped), lowered until no tyre is under its surface. Null
   * when a tyre would hang more than `maxFloat` or the ground would rise into
   * the body.
   */
  fit(fp: Footprint, x: number, z: number, yaw: number, o?: Partial<ParkingOptions>): Omit<Placement, "rect"> | null {
    const { surface, maxTilt, maxFloat } = { ...this.o, ...o };
    const g = fp.wheels.map(([u, v]) => surface(...localToWorld(x, z, yaw, u, v)));
    // Least-squares slopes along local X / Z through the contacts (they form a rectangle: centred sums).
    const n = fp.wheels.length;
    const mu = fp.wheels.reduce((a, [u]) => a + u, 0) / n;
    const mv = fp.wheels.reduce((a, [, v]) => a + v, 0) / n;
    const mg = g.reduce((a, b) => a + b, 0) / n;
    let suu = 0;
    let svv = 0;
    let sug = 0;
    let svg = 0;
    fp.wheels.forEach(([u, v], k) => {
      suu += (u - mu) ** 2;
      svv += (v - mv) ** 2;
      sug += (u - mu) * (g[k] - mg);
      svg += (v - mv) * (g[k] - mg);
    });
    const t = Math.tan(maxTilt);
    const su = Math.max(-t, Math.min(t, suu > 0 ? sug / suu : 0));
    const sv = Math.max(-t, Math.min(t, svv > 0 ? svg / svv : 0));
    let y0 = -Infinity;
    fp.wheels.forEach(([u, v], k) => (y0 = Math.max(y0, g[k] - su * u - sv * v)));
    const plane = (u: number, v: number) => y0 + su * u + sv * v;
    let float = 0;
    fp.wheels.forEach(([u, v], k) => (float = Math.max(float, plane(u, v) - g[k])));
    if (float > maxFloat) return null;
    // The ground under the body (a grid over the footprint) stays under the body's floor.
    for (let i = 0; i <= 3; i += 1)
      for (let j = 0; j <= 5; j += 1) {
        const u = fp.cx - fp.w / 2 + 0.15 + ((fp.w - 0.3) * i) / 3;
        const v = fp.cz - fp.d / 2 + 0.1 + ((fp.d - 0.2) * j) / 5;
        if (surface(...localToWorld(x, z, yaw, u, v)) - plane(u, v) > fp.clear) return null;
      }
    const corners = [
      [-fp.w / 2, -fp.d / 2],
      [fp.w / 2, -fp.d / 2],
      [fp.w / 2, fp.d / 2],
      [-fp.w / 2, fp.d / 2],
    ].map(([u, v]) => plane(fp.cx + u, fp.cz + v));
    return { x, y: y0, z, yaw, pitch: -Math.atan(sv), roll: Math.atan(su), corners, float };
  }

  /**
   * Park a vehicle with its origin at (x, z) turned by yaw, if it fits (clear
   * of everything placed / blocked so far, on the surface): records and
   * returns the placement, else null (nothing recorded).
   */
  place(fp: Footprint, x: number, z: number, yaw: number, what: string, o?: Partial<ParkingOptions>): Placement | null {
    if (!this.fits(fp, x, z, yaw, o)) return null;
    const f = this.fit(fp, x, z, yaw, o);
    if (!f) return null;
    const p: Placement = { ...f, rect: this.rectOf(fp, x, z, yaw) };
    this.cars.push(p);
    if (log) {
      const { surface, deck } = { ...this.o, ...o };
      const plane = (u: number, v: number) => {
        // Height of the placed plane at local (u, v): pitch / roll back to slopes.
        return p.y + Math.tan(p.roll) * u - Math.tan(p.pitch) * v;
      };
      log.cars.push({
        kit: log.kit,
        what,
        rect: p.rect,
        wheels: fp.wheels.map(([u, v]) => {
          const [wx, wz] = localToWorld(x, z, yaw, u, v);
          return { x: wx, y: plane(u, v), z: wz, ground: surface(wx, wz) };
        }),
        deck,
      });
    }
    return p;
  }

  /**
   * Try candidate spots (origin x, z, yaw) in order and park at the first that fits, or null.
   */
  placeFirst(fp: Footprint, spots: Iterable<[number, number, number]>, what: string, o?: Partial<ParkingOptions>): Placement | null {
    for (const [x, z, yaw] of spots) {
      const p = this.place(fp, x, z, yaw, what, o);
      if (p) return p;
    }
    return null;
  }
}

/** Compose a placement's world matrix (Euler YXZ). */
export function placementMatrix(p: Placement, out = new THREE.Matrix4()) {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(p.pitch, p.yaw, p.roll, "YXZ"));
  return out.compose(new THREE.Vector3(p.x, p.y, p.z), q, new THREE.Vector3(1, 1, 1));
}

// ---------------------------------------------------------------- lot surfaces and markings

/**
 * Exact height of a laid mesh (non-indexed triangles, +Y up) — a lot's tarmac
 * — at (x, z), or `fallback` off it. Triangles are bucketed on a 2 m grid.
 */
export function triSurface(g: THREE.BufferGeometry, fallback: (x: number, z: number) => number): (x: number, z: number) => number {
  const p = g.attributes.position as THREE.BufferAttribute;
  const idx = g.index;
  const tri = (k: number) => (idx ? idx.getX(k) : k);
  const count = idx ? idx.count : p.count;
  const CELL = 2;
  const cells = new Map<string, number[]>();
  for (let t = 0; t + 2 < count; t += 3) {
    let x0 = Infinity;
    let x1 = -Infinity;
    let z0 = Infinity;
    let z1 = -Infinity;
    for (let k = 0; k < 3; k += 1) {
      const i = tri(t + k);
      x0 = Math.min(x0, p.getX(i));
      x1 = Math.max(x1, p.getX(i));
      z0 = Math.min(z0, p.getZ(i));
      z1 = Math.max(z1, p.getZ(i));
    }
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i += 1)
      for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j += 1) {
        const key = `${i},${j}`;
        const l = cells.get(key);
        if (l) l.push(t);
        else cells.set(key, [t]);
      }
  }
  return (x, z) => {
    const l = cells.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`);
    if (l)
      for (const t of l) {
        const a = tri(t);
        const b = tri(t + 1);
        const c = tri(t + 2);
        const ax = p.getX(a), az = p.getZ(a);
        const bx = p.getX(b), bz = p.getZ(b);
        const cx = p.getX(c), cz = p.getZ(c);
        const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
        if (Math.abs(det) < 1e-9) continue;
        const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det;
        const l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det;
        const l3 = 1 - l1 - l2;
        if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
        return l1 * p.getY(a) + l2 * p.getY(b) + l3 * p.getY(c);
      }
    return fallback(x, z);
  };
}

const LINE_LIFT = 0.015;

/**
 * A painted line from (x0, z0) to (x1, z1), `width` m wide, draped on
 * `surface` (sampled every ≤ 0.3 m, lifted 1.5 cm): flat quads with
 * position / normal / color. Logged for the audit.
 */
export function bayLine(surface: (x: number, z: number) => number, x0: number, z0: number, x1: number, z1: number, width = 0.12, hex = "#f2f0ea"): THREE.BufferGeometry {
  const len = Math.hypot(x1 - x0, z1 - z0) || 1;
  const n = Math.max(1, Math.ceil(len / 0.3));
  // Across the line (unit, to its left).
  const ax = (-(z1 - z0) / len) * (width / 2);
  const az = ((x1 - x0) / len) * (width / 2);
  const pos: number[] = [];
  const mid: [number, number, number][] = [];
  const rail = (k: number) => {
    const x = x0 + ((x1 - x0) * k) / n;
    const z = z0 + ((z1 - z0) * k) / n;
    mid.push([x, surface(x, z) + LINE_LIFT, z]);
    return [
      [x - ax, surface(x - ax, z - az) + LINE_LIFT, z - az],
      [x + ax, surface(x + ax, z + az) + LINE_LIFT, z + az],
    ];
  };
  let prev = rail(0);
  for (let k = 1; k <= n; k += 1) {
    const cur = rail(k);
    const [a, b] = prev;
    const [c, d] = cur;
    pos.push(...a, ...b, ...c, ...b, ...d, ...c);
    prev = cur;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  // Face up whichever way the frame winds.
  const nrm = g.attributes.normal as THREE.BufferAttribute;
  if (nrm.getY(0) < 0) {
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let k = 0; k < p.count; k += 3) {
      const x = p.getX(k + 1), y = p.getY(k + 1), z = p.getZ(k + 1);
      p.setXYZ(k + 1, p.getX(k + 2), p.getY(k + 2), p.getZ(k + 2));
      p.setXYZ(k + 2, x, y, z);
    }
    g.computeVertexNormals();
  }
  const c = new THREE.Color(hex);
  const col = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < col.length; i += 3) col.set([c.r, c.g, c.b], i);
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  log?.marks.push({ kit: log.kit, points: mid });
  return g;
}
