import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { toonColor } from "../toon";
import { curve, ink, mat, tube, v } from "./parts";
import { wordmarkDecal } from "./wordmark";

/**
 * Set-D kit: lofted carbon tube sections (aero / Kamm-tail / round), deep
 * carbon wheels, integrated cockpits and a per-material mesh merger so each
 * bike ends up as a handful of draw calls.
 */

type V3 = THREE.Vector3;
const X = new THREE.Vector3(1, 0, 0);

export const lerp = (a: V3, b: V3, t: number) => new THREE.Vector3().lerpVectors(a, b, t);
export const withX = (p: V3, x: number) => p.clone().setX(x);

/* ------------------------------------------------------------------ */
/* Lofted tubes                                                        */
/* ------------------------------------------------------------------ */

export type Station = { p: V3; w: number; d: number };

export type LoftOptions = {
  /** Ring segments (even) */
  seg?: number;
  /** Superellipse exponent of the nose half (2 = ellipse, 4+ = boxy) */
  exp?: number;
  /** Exponent of the tail half (Kamm tail: squarer than the nose) */
  tail?: number;
  /**
   * Lateral reference: the section's `w` axis is as close to `hint` as the
   * tangent allows, and `d` lies along hint × tangent. Default +X (frame
   * tubes in the YZ plane: `w` = lateral width, `d` = in-plane depth whose
   * positive side faces forward/down for rising tubes).
   */
  hint?: V3;
  caps?: boolean;
};

const pw = (c: number, e: number) => Math.sign(c) * Math.pow(Math.abs(c), 2 / e);

/** Tube swept through `stations` with a varying superellipse / Kamm section. */
export function loft(stations: Station[], material: THREE.Material, o: LoftOptions = {}) {
  const { seg = 12, exp = 2.4, tail = exp, hint = X, caps = true } = o;
  const n = stations.length;
  const pos: number[] = [];
  const idx: number[] = [];
  const frames: { u: V3; s: V3 }[] = [];
  for (let i = 0; i < n; i += 1) {
    const a = stations[Math.max(0, i - 1)].p;
    const b = stations[Math.min(n - 1, i + 1)].p;
    const t = new THREE.Vector3().subVectors(b, a).normalize();
    let s = new THREE.Vector3().crossVectors(hint, t);
    if (s.lengthSq() < 1e-8) s = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), t);
    s.normalize();
    const u = new THREE.Vector3().crossVectors(t, s).normalize();
    frames.push({ u, s });
  }
  const ring = (i: number, k: number) => {
    const th = (k / seg) * Math.PI * 2;
    const c = Math.cos(th);
    const sn = Math.sin(th);
    const { p, w, d } = stations[i];
    const { u, s } = frames[i];
    const e = sn >= 0 ? exp : tail;
    return p.clone().addScaledVector(u, (w / 2) * pw(c, e)).addScaledVector(s, (d / 2) * pw(sn, e));
  };
  for (let i = 0; i < n; i += 1) for (let k = 0; k < seg; k += 1) pos.push(...ring(i, k).toArray());
  for (let i = 0; i < n - 1; i += 1)
    for (let k = 0; k < seg; k += 1) {
      const a = i * seg + k;
      const b = i * seg + ((k + 1) % seg);
      const c = (i + 1) * seg + k;
      const d = (i + 1) * seg + ((k + 1) % seg);
      idx.push(a, c, b, b, c, d);
    }
  if (caps) {
    for (const [i, dir] of [
      [0, -1],
      [n - 1, 1],
    ] as const) {
      const base = pos.length / 3;
      for (let k = 0; k < seg; k += 1) pos.push(...ring(i, k).toArray());
      pos.push(...stations[i].p.toArray());
      const ctr = base + seg;
      for (let k = 0; k < seg; k += 1) {
        const a = base + k;
        const b = base + ((k + 1) % seg);
        if (dir < 0) idx.push(ctr, b, a);
        else idx.push(ctr, a, b);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, material);
  m.castShadow = true;
  return m;
}

type Num = number | [number, number] | ((t: number) => number);
const val = (x: Num, t: number) => (typeof x === "number" ? x : typeof x === "function" ? x(t) : x[0] + (x[1] - x[0]) * t);

/** Loft along a smooth path through `points` (straight if 2 points), section size varying with t. */
export function loftPath(points: V3[], w: Num, d: Num, material: THREE.Material, o: LoftOptions & { n?: number } = {}) {
  const n = o.n ?? (points.length > 2 ? 8 : 1);
  const ps = points.length > 2 ? new THREE.CatmullRomCurve3(points).getPoints(n) : [points[0], points[1]];
  const stations = ps.map((p, i) => {
    const t = i / (ps.length - 1);
    return { p, w: val(w, t), d: val(d, t) };
  });
  return loft(stations, material, o);
}

/** Mirrored pair: `points` are given for the right side (x >= 0); the left copy negates x. */
export function loftPair(points: V3[], w: Num, d: Num, material: THREE.Material, o: LoftOptions & { n?: number } = {}) {
  return [1, -1].map((s) => loftPath(points.map((p) => withX(p, s * Math.abs(p.x))), w, d, material, o));
}

/* ------------------------------------------------------------------ */
/* Merging                                                             */
/* ------------------------------------------------------------------ */

/**
 * Flatten every mesh under `root` into one mesh per material (positions +
 * normals only). Textured meshes (decals) are left untouched.
 */
export function mergeByMaterial(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const keep: THREE.Mesh[] = [];
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const m = mesh.material as THREE.Material & { map?: THREE.Texture | null };
    if (Array.isArray(mesh.material) || m.map) {
      keep.push(mesh);
      return;
    }
    let g = mesh.geometry.clone();
    for (const name of Object.keys(g.attributes)) if (name !== "position" && name !== "normal") g.deleteAttribute(name);
    if (!g.attributes.normal) g.computeVertexNormals();
    if (g.index) g = g.toNonIndexed();
    g.clearGroups();
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld));
    const list = buckets.get(m) ?? [];
    list.push(g);
    buckets.set(m, list);
  });
  const out = new THREE.Group();
  for (const [m, geos] of buckets) {
    const merged = new THREE.Mesh(mergeGeometries(geos), m);
    geos.forEach((g) => g.dispose());
    merged.castShadow = true;
    out.add(merged);
  }
  for (const k of keep) {
    const mw = new THREE.Matrix4().multiplyMatrices(inv, k.matrixWorld);
    k.removeFromParent();
    mw.decompose(k.position, k.quaternion, k.scale);
    out.add(k);
  }
  // free the source geometries
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && !keep.includes(mesh)) mesh.geometry.dispose();
  });
  return out;
}

export function triangles(root: THREE.Object3D) {
  let n = 0;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const g = mesh.geometry;
    n += (g.index ? g.index.count : g.attributes.position.count) / 3;
  });
  return n;
}

/* ------------------------------------------------------------------ */
/* Geometry                                                            */
/* ------------------------------------------------------------------ */

const D2R = Math.PI / 180;

export type FrameSpec = {
  R: number;
  bbDrop: number;
  chainstay: number;
  stack: number;
  reach: number;
  headAngle: number;
  headTube: number;
  offset: number;
  seatAngle: number;
  saddleHeight: number;
};

/** Solve key points from stack/reach geometry (BB at z = 0; call `centre` later). */
export function solveFrame(f: FrameSpec) {
  const bb = v(0, f.R - f.bbDrop, 0);
  const rearAxle = v(0, f.R, -Math.sqrt(f.chainstay ** 2 - f.bbDrop ** 2));
  const headTop = v(0, bb.y + f.stack, f.reach);
  const a = f.headAngle * D2R;
  const up = v(0, Math.sin(a), -Math.cos(a));
  const fwd = v(0, Math.cos(a), Math.sin(a));
  const headBottom = headTop.clone().addScaledVector(up, -f.headTube);
  const s = (headTop.y + f.offset * Math.cos(a) - f.R) / Math.sin(a);
  const frontAxle = headTop.clone().addScaledVector(up, -s).addScaledVector(fwd, f.offset);
  frontAxle.y = f.R;
  const sa = f.seatAngle * D2R;
  const seatDir = v(0, Math.sin(sa), -Math.cos(sa));
  const seatAt = (d: number) => bb.clone().addScaledVector(seatDir, d);
  /** Point `d` along the steering axis from the head-tube top (negative = below) */
  const steerAt = (d: number) => headTop.clone().addScaledVector(up, d);
  return { bb, rearAxle, frontAxle, headTop, headBottom, up, fwd, seatDir, seatAt, steerAt, saddle: seatAt(f.saddleHeight) };
}

/* ------------------------------------------------------------------ */
/* Wheels                                                              */
/* ------------------------------------------------------------------ */

export type DeepWheelOptions = {
  R: number;
  tyre: number;
  /** Rim depth (m) */
  depth: number;
  spokes: number;
  rim: THREE.Material;
  /** Rotor radius (left side), 0 = none */
  rotor?: number;
  /** Cassette radius (right side), 0 = none */
  cassette?: number;
  hubHalf?: number;
  tyreColor?: string;
  /** Tan/coloured sidewall: if given, a thin dark tread band covers the crown */
  sidewall?: string;
  /** Rim width at the tyre bed */
  rimWidth?: number;
  /** Optional wordmark on both rim faces */
  decal?: { brand: string; color: string };
};

/** Carbon wheel with a toroidal deep rim, bladed straight-pull spokes, rotor and cassette. */
export function deepWheel(o: DeepWheelOptions) {
  const { R, tyre: t, depth, spokes, rotor = 0, cassette = 0, hubHalf = 0.05, rimWidth = 0.025 } = o;
  const g = new THREE.Group();
  const rubber = toonColor(o.tyreColor ?? "#18181c", ink);
  const torus = new THREE.Mesh(new THREE.TorusGeometry(R - t, t, 6, 32), o.sidewall ? toonColor(o.sidewall, ink) : rubber);
  torus.rotation.y = Math.PI / 2;
  g.add(torus);
  if (o.sidewall) {
    const band = new THREE.Mesh(new THREE.CylinderGeometry(R - 0.0008, R - 0.0008, t * 1.05, 32, 1, true), rubber);
    band.rotation.z = Math.PI / 2;
    g.add(band);
  }
  // Toroidal rim (lathe around the axle)
  const rOut = R - t * 1.7;
  const hw = rimWidth / 2;
  const prof: [number, number][] = [
    [rOut, -hw],
    [rOut - depth * 0.35, -hw * 1.12],
    [rOut - depth * 0.82, -hw * 0.8],
    [rOut - depth, -hw * 0.3],
    [rOut - depth, hw * 0.3],
    [rOut - depth * 0.82, hw * 0.8],
    [rOut - depth * 0.35, hw * 1.12],
    [rOut, hw],
    [rOut, -hw],
  ];
  const rim = new THREE.Mesh(new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 32), o.rim);
  rim.rotation.z = Math.PI / 2;
  g.add(rim);

  // Bladed spokes: flat ribbons from the flanges to the rim, merged
  const sg: THREE.BufferGeometry[] = [];
  const rimIn = rOut - depth + 0.003;
  for (let i = 0; i < spokes; i += 1) {
    const side = i % 2 ? 1 : -1;
    const a = (i / spokes) * Math.PI * 2;
    const a0 = a + (i % 4 < 2 ? 0.2 : -0.2);
    const hub = v(side * hubHalf * 0.55, Math.cos(a0) * 0.026, Math.sin(a0) * 0.026);
    const rp = v(side * 0.003, Math.cos(a) * rimIn, Math.sin(a) * rimIn);
    const c = new THREE.CylinderGeometry(0.0018, 0.0018, hub.distanceTo(rp), 3, 1, true);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), rp.clone().sub(hub).normalize());
    c.applyMatrix4(new THREE.Matrix4().compose(lerp(hub, rp, 0.5), q, new THREE.Vector3(1, 1, 1)));
    sg.push(c);
  }
  const spokeMesh = new THREE.Mesh(mergeGeometries(sg), mat.black());
  sg.forEach((x) => x.dispose());
  g.add(spokeMesh);

  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, hubHalf * 2, 8), mat.darkAlloy());
  hub.rotation.z = Math.PI / 2;
  g.add(hub);
  if (rotor > 0) {
    // rotor: braking ring + dark spider (spokes stay visible through it)
    const faceA = new THREE.RingGeometry(rotor * 0.72, rotor, 24, 1).rotateY(Math.PI / 2).translate(0.001, 0, 0);
    const faceB = new THREE.RingGeometry(rotor * 0.72, rotor, 24, 1).rotateY(-Math.PI / 2).translate(-0.001, 0, 0);
    const disc = new THREE.Mesh(mergeGeometries([faceA, faceB]), mat.alloy());
    disc.position.x = -hubHalf + 0.006;
    const spider = new THREE.Mesh(new THREE.CylinderGeometry(rotor * 0.74, rotor * 0.74, 0.004, 6, 1, true), mat.darkAlloy());
    spider.rotation.z = Math.PI / 2;
    spider.position.x = -hubHalf + 0.006;
    const arms = new THREE.Mesh(new THREE.CylinderGeometry(rotor * 0.45, rotor * 0.45, 0.005, 6), mat.darkAlloy());
    arms.rotation.z = Math.PI / 2;
    arms.position.x = -hubHalf + 0.006;
    g.add(disc, spider, arms);
  }
  if (cassette > 0) {
    const cas = new THREE.Mesh(new THREE.CylinderGeometry(cassette * 0.45, cassette, 0.035, 14), mat.alloy());
    cas.rotation.z = Math.PI / 2;
    cas.position.x = hubHalf - 0.022;
    g.add(cas);
  }
  const merged = mergeByMaterial(g);
  if (o.decal && depth > 0.025) {
    // Wordmarks on each rim face, tangent to the rim (one top, one bottom per side)
    const len = Math.min(0.2, depth * 3.2);
    const rMid = rOut - depth * 0.45;
    for (const side of [-1, 1])
      for (const k of [0, 1]) {
        const d = wordmarkDecal(o.decal.brand, o.decal.color, len);
        const ang = k * Math.PI;
        placeDecal(d, v(side * (hw * 1.12 + 0.0012), Math.cos(ang) * rMid, Math.sin(ang) * rMid), v(0, -Math.sin(ang), Math.cos(ang)), side);
        merged.add(d);
      }
  }
  return merged;
}

/* ------------------------------------------------------------------ */
/* Cockpits                                                            */
/* ------------------------------------------------------------------ */

/**
 * One-piece aero bar: flat wing tops that sweep forward to the hoods, compact
 * flared drops. `hands` = right hood; tops centre sits `back` behind it.
 */
export function aeroBar(hands: V3, material: THREE.Material, o: { back?: number; chord?: number; flare?: number; drop?: number } = {}) {
  const { back = 0.07, chord = 0.042, flare = 0.012, drop = 0.125 } = o;
  const g = new THREE.Group();
  const { x, y, z } = hands;
  const cz = z - back;
  // wing tops (thin vertically, deep fore-aft)
  g.add(
    loftPath(
      [v(-x, y - 0.002, z - 0.006), v(-(x - 0.03), y + 0.002, cz + 0.022), v(-0.09, y + 0.004, cz), v(0.09, y + 0.004, cz), v(x - 0.03, y + 0.002, cz + 0.022), v(x, y - 0.002, z - 0.006)],
      0.013,
      (t) => chord * (0.55 + 0.45 * Math.sin(Math.PI * Math.min(1, Math.max(0, (t - 0.05) / 0.9)))),
      material,
      { hint: v(0, 1, 0), n: 14, seg: 10, exp: 2.2, tail: 3.5 }
    )
  );
  for (const s of [-1, 1]) {
    g.add(
      curve(
        [
          v(s * x, y - 0.002, z - 0.012),
          v(s * x, y - 0.004, z + 0.045),
          v(s * (x + flare * 0.4), y - drop * 0.45, z + 0.07),
          v(s * (x + flare), y - drop * 0.95, z + 0.035),
          v(s * (x + flare), y - drop, z - 0.045),
        ],
        0.0115,
        material,
        10
      ),
      // hood body + lever blade
      tube(v(s * x, y - 0.004, z - 0.008), v(s * x, y + 0.03, z + 0.048), 0.0155, mat.black(), 0.0125, 6),
      tube(v(s * x, y + 0.022, z + 0.05), v(s * (x + flare * 0.6), y - drop * 0.6, z + 0.08), 0.0055, mat.black(), 0.0045, 4)
    );
  }
  return g;
}

/**
 * Double-decker "hover" gravel bar: a flat upper tops section floating above a
 * lower drop bar, the two fused at the hoods. `hands` = right hood.
 */
export function hoverBar(hands: V3, material: THREE.Material, tape: THREE.Material, o: { back?: number; gap?: number; flare?: number; drop?: number } = {}) {
  const { back = 0.075, gap = 0.045, flare = 0.035, drop = 0.115 } = o;
  const g = new THREE.Group();
  const { x, y, z } = hands;
  const cz = z - back;
  const Yh = v(0, 1, 0);
  // upper "hover" tops: flattened oval, slight forward sweep at the ends
  g.add(
    loftPath(
      [v(-x, y - 0.004, z - 0.012), v(-(x - 0.03), y + 0.008, cz + 0.022), v(-0.075, y + 0.014, cz), v(0.075, y + 0.014, cz), v(x - 0.03, y + 0.008, cz + 0.022), v(x, y - 0.004, z - 0.012)],
      0.017,
      0.032,
      material,
      { hint: Yh, n: 14, seg: 10, exp: 2.6 }
    )
  );
  // lower bar: dips under the tops and rises into the hood corners
  g.add(
    loftPath(
      [v(-x, y - 0.008, z - 0.018), v(-(x - 0.03), y - gap + 0.004, cz + 0.026), v(-0.06, y - gap, cz + 0.012), v(0.06, y - gap, cz + 0.012), v(x - 0.03, y - gap + 0.004, cz + 0.026), v(x, y - 0.008, z - 0.018)],
      0.022,
      0.022,
      material,
      { hint: Yh, n: 14, seg: 8 }
    )
  );
  for (const s of [-1, 1]) {
    // corner node where the decks fuse
    g.add(loftPath([v(s * x, y + 0.004, z - 0.03), v(s * x, y - 0.03, z - 0.022)], 0.026, 0.03, material, { seg: 8 }));
    g.add(
      curve(
        [
          v(s * x, y - 0.006, z - 0.018),
          v(s * (x + 0.002), y - 0.006, z + 0.04),
          v(s * (x + flare * 0.35), y - drop * 0.42, z + 0.07),
          v(s * (x + flare * 0.85), y - drop * 0.95, z + 0.035),
          v(s * (x + flare), y - drop, z - 0.045),
        ],
        0.0125,
        tape,
        10
      ),
      tube(v(s * x, y - 0.005, z - 0.01), v(s * (x + 0.004), y + 0.03, z + 0.046), 0.0155, mat.black(), 0.0125, 6),
      tube(v(s * (x + 0.004), y + 0.022, z + 0.048), v(s * (x + flare * 0.5), y - drop * 0.62, z + 0.075), 0.0055, mat.black(), 0.0045, 4)
    );
  }
  return g;
}

/** Split leaf-spring seatpost: two thin carbon leaves with a gap, joined at the clamp head and the collar. */
export function splitPost(seatTop: V3, saddleTop: V3, seatDir: V3, material: THREE.Material) {
  const fwd = v(0, seatDir.z, -seatDir.y).normalize();
  if (fwd.z < 0) fwd.negate();
  const end = saddleTop.clone().addScaledVector(seatDir, -0.045);
  const out: THREE.Object3D[] = [];
  for (const s of [-1, 1]) {
    out.push(
      loftPath(
        [seatTop.clone().addScaledVector(seatDir, -0.02).addScaledVector(fwd, s * 0.0085), end.clone().addScaledVector(fwd, s * 0.0085)],
        0.024,
        0.009,
        material,
        { seg: 8, exp: 3 }
      )
    );
  }
  out.push(
    loftPath([end.clone().addScaledVector(seatDir, -0.012), end.clone().addScaledVector(seatDir, 0.01)], 0.026, 0.032, material, { seg: 8, exp: 3 }),
    tube(end.clone().add(v(0, 0.004, -0.03)), end.clone().add(v(0, 0.012, 0.03)), 0.009, mat.darkAlloy(), 0.009, 6)
  );
  return out;
}

/** Aero stem from the steerer top to the bar centre (+ aero top cap / spacer). */
export function aeroStem(steerTop: V3, headTop: V3, clamp: V3, material: THREE.Material, o: { w?: number; d?: number; capD?: number } = {}) {
  const { w = 0.034, d = 0.03, capD = 0.06 } = o;
  const dir = steerTop.clone().sub(headTop).normalize();
  const fwd = clamp.clone().sub(steerTop).setX(0).normalize();
  return [
    loftPath([headTop.clone().addScaledVector(dir, -0.005), steerTop.clone().addScaledVector(dir, 0.006)], w + 0.004, capD, material, { seg: 10, tail: 4 }),
    loftPath([steerTop.clone().addScaledVector(fwd, -capD * 0.4), clamp.clone().addScaledVector(fwd, 0.01)], [w + 0.004, w * 0.9], [d * 1.1, d * 0.85], material, {
      seg: 10,
      exp: 3,
    }),
  ];
}

/** Disc caliper (left side) on the rotor edge in direction `dir` from the axle. */
export function caliper(axle: V3, dir: V3, rotorR: number, hubHalf = 0.05) {
  const d = dir.clone().setX(0).normalize();
  const p = axle.clone().addScaledVector(d, rotorR - 0.006);
  p.x = -hubHalf + 0.002;
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.024, 0.052), mat.darkAlloy());
  m.position.copy(p);
  m.rotation.x = Math.atan2(d.z, d.y);
  return m;
}

export function lateralDisc(r: number, len: number, m: THREE.Material, p: V3, seg = 16) {
  const c = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, seg), m);
  c.rotation.z = Math.PI / 2;
  c.position.copy(p);
  return c;
}

export function box(w: number, h: number, d: number, m: THREE.Material, p: V3, rotX = 0) {
  const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  b.position.copy(p);
  b.rotation.x = rotX;
  return b;
}

/** Double chainring + chain + cassette-side rear derailleur + front derailleur. */
export function drivetrain(bb: V3, rearAxle: V3, fdAt: V3 | null, rings: [number, number] | [number] = [0.105, 0.088], material: THREE.Material = mat.darkAlloy()) {
  const g: THREE.Object3D[] = [];
  g.push(lateralDisc(rings[0], 0.006, material, withX(bb, 0.056), 24));
  if (rings[1]) g.push(lateralDisc(rings[1], 0.005, material, withX(bb, 0.047), 18));
  g.push(lateralDisc(0.03, 0.03, material, withX(bb, 0.05), 8)); // spider
  const ringR = rings[0];
  const cogR = 0.036;
  const cx = 0.052;
  g.push(
    tube(v(cx, bb.y + ringR, bb.z), v(cx, rearAxle.y + cogR, rearAxle.z), 0.0035, mat.darkAlloy(), 0.0035, 4),
    tube(v(cx, bb.y - ringR, bb.z), v(cx, rearAxle.y - 0.09, rearAxle.z + 0.03), 0.0035, mat.darkAlloy(), 0.0035, 4)
  );
  // rear derailleur cage
  const rd = mat.darkAlloy();
  g.push(box(0.014, 0.07, 0.026, rd, v(0.07, rearAxle.y - 0.055, rearAxle.z + 0.012), 0.25));
  g.push(lateralDisc(0.012, 0.01, mat.black(), v(0.07, rearAxle.y - 0.09, rearAxle.z + 0.03), 8));
  if (fdAt) g.push(box(0.012, 0.028, 0.055, rd, withX(fdAt, 0.046)));
  return g;
}

/** Orient a wordmark decal: text runs along ±`dir` (reading left-to-right from the side it faces), facing `side`·X. */
export function placeDecal(d: THREE.Mesh, p: V3, dir: V3, side: number) {
  const D = dir.clone().setX(0).normalize();
  if (D.z < 0 || (Math.abs(D.z) < 1e-6 && D.y < 0)) D.negate();
  const T = side > 0 ? D.clone().negate() : D;
  const N = v(side > 0 ? 1 : -1, 0, 0);
  const Yv = new THREE.Vector3().crossVectors(N, T);
  d.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(T, Yv, N));
  d.position.copy(p);
  // one-sided: the far-side decal must not show through thin rims/tubes
  (d.material as THREE.Material).side = THREE.FrontSide;
  return d;
}

/** Wordmark decals on both sides of the tube a→b, centred at fraction `t`, `halfWidth` off the centre plane. */
export function tubeDecals(brand: string, color: string, a: V3, b: V3, length: number, halfWidth: number, t = 0.5, lift = 0) {
  const dir = b.clone().sub(a);
  const n = v(0, dir.z, -dir.y).normalize(); // in-plane normal
  if (n.y < 0) n.negate();
  const mid = lerp(a, b, t).addScaledVector(n, lift);
  return [1, -1].map((s) => placeDecal(wordmarkDecal(brand, color, length), withX(mid, s * (halfWidth + 0.0012)), dir, s));
}

export { curve, mat, tube, v };
