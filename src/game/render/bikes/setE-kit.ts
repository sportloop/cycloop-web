import * as THREE from "three";
import { at, crank, mat, tube, v } from "./parts";
import { lateralDisc, withX } from "./setA-kit";

/**
 * Set-E helpers: swept tubes with real cross-sections (round, kammtail,
 * squoval) so the licensed-lookalike frames get their characteristic shapes,
 * plus a few bespoke parts shared by the four set-E bikes.
 */

type V3 = THREE.Vector3;
const X = new THREE.Vector3(1, 0, 0);

/** Cross-section outline in unit space: u = lateral (−0.5…0.5), w = depth (+0.5 = leading edge). */
export type Profile = [number, number][];

export function roundProfile(n = 10): Profile {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return [Math.sin(a) * 0.5, Math.cos(a) * 0.5] as [number, number];
  });
}

/** Truncated airfoil: round nose at +w, straight taper, flat chopped tail at −w. */
export function kammProfile(n = 6, tail = 0.3): Profile {
  const right: [number, number][] = [];
  for (let i = 0; i <= n; i += 1) {
    const t = i / n; // 0 = nose, 1 = tail
    const nose = 0.38;
    const h = t < nose ? 0.5 * Math.sqrt(1 - ((nose - t) / nose) ** 2) : 0.5 - ((t - nose) / (1 - nose)) * (0.5 - tail);
    right.push([Math.max(h, 0.001), 0.5 - t]);
  }
  right[0][0] = 0;
  const left = right
    .slice(1)
    .reverse()
    .map(([u, w]) => [-u, w] as [number, number]);
  return [...right, ...left];
}

/** Superellipse (squoval) — chunky boxy tubes. `p` 2 = ellipse, 4+ = boxy. */
export function squovalProfile(n = 12, p = 3.2): Profile {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 + Math.PI / n;
    const c = Math.cos(a);
    const s = Math.sin(a);
    return [0.5 * Math.sign(s) * Math.abs(s) ** (2 / p), 0.5 * Math.sign(c) * Math.abs(c) ** (2 / p)] as [number, number];
  });
}

export const ROUND = roundProfile(10);
export const KAMM = kammProfile(5);
export const SQUOVAL = squovalProfile(12);

export type SweepOptions = {
  /** Lateral (X) size per path point, or a single value */
  width: number | number[];
  /** In-plane depth per path point, or a single value */
  depth: number | number[];
  profile?: Profile;
  /** Direction the profile's leading edge (+w) should face; default forward (+Z). */
  lead?: V3;
  /** Samples along the path */
  segments?: number;
  closed?: boolean;
  /** Use straight polyline instead of a smooth Catmull-Rom path */
  straight?: boolean;
  caps?: boolean;
  /** Depth axis = in-plane normal of the path (for closed loops / bends). */
  inPlane?: boolean;
};

const sample = (arr: number | number[], t: number) => {
  if (typeof arr === "number") return arr;
  if (arr.length === 1) return arr[0];
  const f = t * (arr.length - 1);
  const i = Math.min(arr.length - 2, Math.floor(f));
  return THREE.MathUtils.lerp(arr[i], arr[i + 1], f - i);
};

/**
 * Sweep a profile along a path through `points` (frame-plane tubes). The
 * profile's lateral axis stays on world X; its depth axis is the leading
 * direction projected perpendicular to the path.
 */
export function sweep(points: V3[], m: THREE.Material, o: SweepOptions) {
  const { profile = ROUND, segments = points.length === 2 ? 1 : 10, closed = false, caps = !closed } = o;
  const lead = o.lead ?? v(0, 0, 1);
  let path: THREE.Curve<V3>;
  if (points.length === 2 || o.straight) {
    const cp = new THREE.CurvePath<V3>();
    for (let i = 0; i < points.length - 1; i += 1) cp.add(new THREE.LineCurve3(points[i], points[i + 1]));
    path = cp;
  } else path = new THREE.CatmullRomCurve3(points, closed, "centripetal");
  const rings = closed ? segments : segments + 1;
  const np = profile.length;
  const pos: number[] = [];
  const idx: number[] = [];
  const T = new THREE.Vector3();
  const D = new THREE.Vector3();
  const L = new THREE.Vector3();
  for (let i = 0; i < rings; i += 1) {
    const t = i / segments;
    const p = path.getPointAt(Math.min(t, 1));
    path.getTangentAt(Math.min(t, 1), T);
    D.copy(lead).addScaledVector(T, -lead.dot(T));
    if (o.inPlane || D.lengthSq() < 1e-4) D.crossVectors(X, T);
    D.normalize();
    L.crossVectors(T, D).normalize();
    const w = sample(o.width, t);
    const d = sample(o.depth, t);
    for (const [u, q] of profile) {
      pos.push(p.x + L.x * u * w + D.x * q * d, p.y + L.y * u * w + D.y * q * d, p.z + L.z * u * w + D.z * q * d);
    }
  }
  for (let i = 0; i < (closed ? rings : rings - 1); i += 1) {
    const a0 = i * np;
    const b0 = ((i + 1) % rings) * np;
    for (let j = 0; j < np; j += 1) {
      const j1 = (j + 1) % np;
      idx.push(a0 + j, a0 + j1, b0 + j, a0 + j1, b0 + j1, b0 + j);
    }
  }
  if (caps) {
    for (const [ring, flip] of [
      [0, true],
      [rings - 1, false],
    ] as [number, boolean][]) {
      const c = pos.length / 3;
      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (let j = 0; j < np; j += 1) {
        cx += pos[(ring * np + j) * 3];
        cy += pos[(ring * np + j) * 3 + 1];
        cz += pos[(ring * np + j) * 3 + 2];
      }
      pos.push(cx / np, cy / np, cz / np);
      for (let j = 0; j < np; j += 1) {
        const a = ring * np + j;
        const b = ring * np + ((j + 1) % np);
        if (flip) idx.push(c, b, a);
        else idx.push(c, a, b);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, m);
  mesh.castShadow = true;
  return mesh;
}

/** Same sweep mirrored to both sides at lateral offsets `xs` (per point) — stays, fork legs. */
export function sweepPair(points: V3[], xs: number[], m: THREE.Material, o: SweepOptions) {
  return [-1, 1].map((s) =>
    sweep(
      points.map((p, i) => withX(p, s * xs[Math.min(i, xs.length - 1)])),
      m,
      o
    )
  );
}

export const along = (a: V3, b: V3, d: number) => a.clone().addScaledVector(b.clone().sub(a).normalize(), d);
export const off = (p: V3, dy: number, dz: number) => p.clone().add(v(0, dy, dz));

export const cranksAt = (bb: V3, len: number, m?: THREE.Material): [THREE.Object3D, THREE.Object3D] => [
  at(crank(len, -1, m), withX(bb, -0.075)),
  at(crank(len, 1, m), withX(bb, 0.075)),
];

/** Two-ring road crankset with a spider (static). */
export function crankset(bb: V3, big = 0.105, small = 0.088, m: THREE.Material = mat.darkAlloy()) {
  return [lateralDisc(big, 0.006, m, withX(bb, 0.055), 22), lateralDisc(small, 0.005, m, withX(bb, 0.046), 18), lateralDisc(0.035, 0.012, mat.black(), withX(bb, 0.05), 10)];
}

/**
 * Brake hoods + drops for a compact/aero road bar whose right hood sits at
 * `hands`. `flatTops` draws wing-shaped tops instead of a round bar.
 */
export function roadBar(hands: V3, bar: THREE.Material, opts: { flatTops?: boolean; reach?: number; drop?: number; flare?: number } = {}) {
  const { flatTops = false, reach = 0.08, drop = 0.125, flare = 0.012 } = opts;
  const x = hands.x;
  const c = hands;
  const g = new THREE.Group();
  const topZ = c.z - 0.06;
  if (flatTops) g.add(sweep([v(-x + 0.01, c.y, topZ), v(x - 0.01, c.y, topZ)], bar, { width: 0.018, depth: 0.045, profile: KAMM, lead: v(0, 0, 1) }));
  else g.add(tube(v(-x, c.y, topZ), v(x, c.y, topZ), 0.012, bar, 0.012, 8));
  for (const s of [-1, 1]) {
    g.add(
      sweep(
        [
          v(s * (x - 0.012), c.y, topZ),
          v(s * x, c.y + 0.006, c.z + 0.01),
          v(s * x, c.y - 0.03, c.z + reach * 0.85),
          v(s * (x + flare * 0.5), c.y - drop * 0.8, c.z + reach * 0.6),
          v(s * (x + flare), c.y - drop, c.z - 0.03),
        ],
        bar,
        { width: 0.023, depth: 0.023, segments: 10, profile: roundProfile(6) }
      )
    );
    // hood body + lever blade
    g.add(sweep([v(s * x, c.y - 0.002, c.z - 0.018), v(s * x, c.y + 0.012, c.z + 0.028), v(s * x, c.y + 0.026, c.z + 0.05)], mat.black(), { width: 0.024, depth: [0.026, 0.03, 0.014], segments: 4, profile: roundProfile(6) }));
    g.add(tube(v(s * x, c.y + 0.012, c.z + 0.045), v(s * x, c.y - 0.075, c.z + 0.07), 0.006, mat.darkAlloy(), 0.005, 4));
  }
  return g;
}

/** Rotor (outer braking band + spider) that spins with the wheel (non-drive side). */
export function rotor(wheelGroup: THREE.Object3D, r = 0.08) {
  for (const s of [-1, 1]) {
    const band = new THREE.Mesh(new THREE.RingGeometry(r - 0.016, r, 20), mat.alloy());
    band.rotation.y = (s * Math.PI) / 2;
    band.position.x = -0.058 + s * 0.0015;
    wheelGroup.add(band);
  }
  wheelGroup.add(lateralDisc(0.034, 0.004, mat.darkAlloy(), v(-0.057, 0, 0), 8));
  return wheelGroup;
}
