import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { toonColor } from "../toon";
import { ink, mat, tube, v } from "./parts";
import { lateralDisc } from "./setA-kit";
import { wordmarkDecal } from "./wordmark";

/**
 * Set-F toolkit: profiled sweeps (kammtail, squared-oval, flat-topped tubes),
 * side-view fairing plates, an economical deep-rim wheel, wordmark placement
 * and a merge-by-material pass that keeps each bike to a handful of draw calls.
 */

type V3 = THREE.Vector3;
const X = new THREE.Vector3(1, 0, 0);

/* ------------------------------------------------------------------ */
/* Cross-section profiles (unit: x lateral, y "depth" toward the hint)  */
/* ------------------------------------------------------------------ */

export type Profile = THREE.Vector2[];

/** Plain ellipse. */
export function roundProfile(n = 10): Profile {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return new THREE.Vector2(Math.cos(a), Math.sin(a));
  });
}

/** Superellipse ("squared oval"); higher `p` = squarer. */
export function squircleProfile(n = 12, p = 3.2): Profile {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 + Math.PI / n;
    const c = Math.cos(a);
    const s = Math.sin(a);
    return new THREE.Vector2(Math.sign(c) * Math.abs(c) ** (2 / p), Math.sign(s) * Math.abs(s) ** (2 / p));
  });
}

/**
 * Truncated airfoil (kammtail): round nose at +y, widest just behind it,
 * tapering to a flat cut tail at -y whose half-width is `tail`.
 */
export function kammProfile(tail = 0.55): Profile {
  const pts: [number, number][] = [];
  // nose half-circle-ish from right shoulder over the front to left shoulder
  const noseY = 0.35;
  for (let i = 0; i <= 6; i += 1) {
    const a = (i / 6) * Math.PI;
    pts.push([Math.cos(a), noseY + Math.sin(a) * 0.65]);
  }
  // left flank down to the tail
  pts.push([-0.9, -0.2], [-tail, -1], [tail, -1], [0.9, -0.2]);
  return pts.map(([x, y]) => new THREE.Vector2(x, y));
}

/** D/flat-topped section: flat face at +y, rounded belly at -y. */
export function flatTopProfile(n = 8): Profile {
  const pts: THREE.Vector2[] = [new THREE.Vector2(0.75, 1), new THREE.Vector2(-0.75, 1)];
  for (let i = 0; i <= n; i += 1) {
    const a = Math.PI * 0.95 + (i / n) * Math.PI * 1.1; // left shoulder → belly → right shoulder
    pts.push(new THREE.Vector2(Math.cos(a), 0.25 + Math.sin(a) * 1.0));
  }
  return pts.map((p) => new THREE.Vector2(p.x, Math.max(-1, p.y)));
}

/* ------------------------------------------------------------------ */
/* Sweep                                                                */
/* ------------------------------------------------------------------ */

export type Size = number | ((t: number) => number);
const at = (s: Size, t: number) => (typeof s === "number" ? s : s(t));

export type SweepOptions = {
  /** Direction the profile's +y should face (projected off the tangent). Default +Z (forward). */
  hint?: V3;
  segments?: number;
  /** Close both ends with a fan */
  caps?: boolean;
  /** Smooth path (CatmullRom) vs straight polyline for 2 points */
  tension?: number;
};

/**
 * Sweep a closed profile along a path. `width` = full lateral size (along X),
 * `depth` = full size along the in-plane normal (toward `hint`). Both may vary
 * with t ∈ [0,1] for tapers.
 */
export function sweep(path: V3[], profile: Profile, width: Size, depth: Size, material: THREE.Material, o: SweepOptions = {}) {
  const hint = o.hint ?? new THREE.Vector3(0, 0, 1);
  const curve = path.length === 2 ? new THREE.LineCurve3(path[0], path[1]) : new THREE.CatmullRomCurve3(path, false, "catmullrom", o.tension ?? 0.5);
  const segs = o.segments ?? (path.length === 2 ? 1 : 12);
  const n = profile.length;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const T = new THREE.Vector3();
  const L = new THREE.Vector3();
  const N = new THREE.Vector3();
  const P = new THREE.Vector3();
  for (let i = 0; i <= segs; i += 1) {
    const t = i / segs;
    curve.getPointAt(t, P);
    curve.getTangentAt(t, T).normalize();
    L.copy(X).addScaledVector(T, -X.dot(T));
    if (L.lengthSq() < 1e-6) L.set(0, 0, 1);
    L.normalize();
    N.crossVectors(T, L).normalize();
    if (N.dot(hint) < 0) N.negate();
    const w = at(width, t) / 2;
    const d = at(depth, t) / 2;
    for (let j = 0; j < n; j += 1) {
      const p = profile[j];
      pos.push(P.x + L.x * p.x * w + N.x * p.y * d, P.y + L.y * p.x * w + N.y * p.y * d, P.z + L.z * p.x * w + N.z * p.y * d);
      uv.push(j / n, t);
    }
  }
  for (let i = 0; i < segs; i += 1) {
    for (let j = 0; j < n; j += 1) {
      const a = i * n + j;
      const b = i * n + ((j + 1) % n);
      const c = a + n;
      const d = b + n;
      idx.push(a, b, d, a, d, c);
    }
  }
  if (o.caps) {
    for (const [ring, flip] of [
      [0, true],
      [segs, false],
    ] as const) {
      const base = ring * n;
      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (let j = 0; j < n; j += 1) {
        cx += pos[(base + j) * 3];
        cy += pos[(base + j) * 3 + 1];
        cz += pos[(base + j) * 3 + 2];
      }
      const c = pos.length / 3;
      pos.push(cx / n, cy / n, cz / n);
      uv.push(0.5, ring ? 1 : 0);
      for (let j = 0; j < n; j += 1) {
        const a = base + j;
        const b = base + ((j + 1) % n);
        if (flip) idx.push(c, b, a);
        else idx.push(c, a, b);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  // Winding depends on the frame handedness; make faces point outward.
  fixWinding(geo, curve);
  const m = new THREE.Mesh(geo, material);
  m.castShadow = true;
  return m;
}

/** Flip triangle order if the first ring's normals point inward. */
function fixWinding(geo: THREE.BufferGeometry, curve: THREE.Curve<V3>) {
  const pos = geo.getAttribute("position");
  const nor = geo.getAttribute("normal");
  const c = curve.getPointAt(0.5);
  const mid = Math.floor(pos.count / 2);
  const p = new THREE.Vector3().fromBufferAttribute(pos, mid);
  const n = new THREE.Vector3().fromBufferAttribute(nor, mid);
  if (n.dot(p.sub(c)) < 0) {
    const index = geo.getIndex()!;
    const a = index.array as Uint16Array | Uint32Array;
    for (let i = 0; i < a.length; i += 3) {
      const t = a[i + 1];
      a[i + 1] = a[i + 2];
      a[i + 2] = t;
    }
    index.needsUpdate = true;
    geo.computeVertexNormals();
  }
}

/** Mirrored pair of sweeps (x of each path point is used as |x|, mirrored). */
export function sweepPair(path: V3[], profile: Profile, width: Size, depth: Size, material: THREE.Material, o: SweepOptions = {}) {
  return [-1, 1].map((s) =>
    sweep(
      path.map((p) => v(s * Math.abs(p.x), p.y, p.z)),
      profile,
      width,
      depth,
      material,
      o
    )
  );
}

/* ------------------------------------------------------------------ */
/* Side plates: extruded side-view silhouettes (fairings, crowns)       */
/* ------------------------------------------------------------------ */

/**
 * Extrude a side-view outline given as [z, y] points into a plate `width`
 * thick, centred on x = `cx`, with rounded (bevelled) edges.
 */
export function sidePlate(outline: [number, number][], width: number, material: THREE.Material, bevel = 0.006, cx = 0, curveSegments = 6) {
  const shape = new THREE.Shape(outline.map(([z, y]) => new THREE.Vector2(z, y)));
  const b = Math.min(bevel, width / 2 - 0.0005);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.0005, width - 2 * b),
    bevelEnabled: b > 0,
    bevelSize: b,
    bevelThickness: b,
    bevelSegments: 2,
    curveSegments,
  });
  // shape (x, y, extrude z) -> world (z, y, -x), right-handed basis
  const m = new THREE.Matrix4().makeBasis(v(0, 0, 1), v(0, 1, 0), v(-1, 0, 0));
  m.setPosition(cx + width / 2 - b, 0, 0);
  geo.applyMatrix4(m);
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  return mesh;
}

/** Points on a circle arc in the side view (around `c`), degrees measured from +Z toward +Y. */
export function arcZY(c: V3, r: number, deg0: number, deg1: number, n: number): [number, number][] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = ((deg0 + ((deg1 - deg0) * i) / n) * Math.PI) / 180;
    return [c.z + Math.cos(a) * r, c.y + Math.sin(a) * r] as [number, number];
  });
}

/* ------------------------------------------------------------------ */
/* Wheels                                                               */
/* ------------------------------------------------------------------ */

export type DeepWheelOptions = {
  radius: number;
  tyre: number;
  /** Rim depth (0.03 shallow … 0.065 deep) */
  depth: number;
  spokes: number;
  rim: THREE.Material;
  /** Optional rim-decal band on both faces */
  decal?: THREE.Material;
  rotor?: number;
  front?: boolean;
};

/** Economical carbon wheel: lathe aero rim, merged spokes, centre-lock rotor. */
export function deepWheel(o: DeepWheelOptions) {
  const { radius: R, tyre: t, depth } = o;
  const g = new THREE.Group();
  const tyre = new THREE.Mesh(new THREE.TorusGeometry(R - t, t, 6, 36), toonColor("#18181c", ink));
  tyre.rotation.y = Math.PI / 2;
  tyre.castShadow = true;
  g.add(tyre);

  // Aero rim: wide at the bead, blunt-rounded toward the spoke bed.
  const rOut = R - t * 1.7;
  const rIn = rOut - depth;
  const hw = 0.0135;
  const prof = [
    [rIn, 0],
    [rIn + depth * 0.12, hw * 0.75],
    [rIn + depth * 0.45, hw],
    [rOut, hw * 0.85],
    [rOut, -hw * 0.85],
    [rIn + depth * 0.45, -hw],
    [rIn + depth * 0.12, -hw * 0.75],
    [rIn, 0],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const rim = new THREE.Mesh(new THREE.LatheGeometry(prof, 36), o.rim);
  rim.rotation.z = Math.PI / 2;
  g.add(rim);
  if (o.decal) {
    for (const s of [-1, 1]) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(rIn + depth * 0.4, rIn + depth * 0.62, 36, 1), o.decal);
      ring.rotation.y = (s * Math.PI) / 2;
      ring.position.x = s * (hw + 0.0006);
      g.add(ring);
    }
  }

  // Spokes (merged), straight-pull radial-ish front, 2-cross-ish rear
  const sg: THREE.BufferGeometry[] = [];
  const Yv = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < o.spokes; i += 1) {
    const side = i % 2 ? 1 : -1;
    const a0 = (i / o.spokes) * Math.PI * 2;
    const a1 = a0 + (o.front ? 0 : i % 4 < 2 ? 0.28 : -0.28);
    const hub = v(side * 0.03, Math.cos(a0) * 0.022, Math.sin(a0) * 0.022);
    const rp = v(0, Math.cos(a1) * (rIn + 0.002), Math.sin(a1) * (rIn + 0.002));
    const dir = rp.clone().sub(hub);
    const c = new THREE.CylinderGeometry(0.0016, 0.0016, dir.length(), 3, 1, true);
    c.applyMatrix4(new THREE.Matrix4().compose(hub.clone().add(rp).multiplyScalar(0.5), new THREE.Quaternion().setFromUnitVectors(Yv, dir.normalize()), v(1, 1, 1)));
    sg.push(c);
  }
  const spokes = new THREE.Mesh(mergeGeometries(sg), mat.darkAlloy());
  sg.forEach((s) => s.dispose());
  g.add(spokes);

  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.026, 0.09, 10), mat.black());
  hub.rotation.z = Math.PI / 2;
  g.add(hub);
  if (o.rotor) {
    // Rotor as an annulus (braking track) + dark centre-lock spider
    const r = o.rotor;
    const track = new THREE.Mesh(
      new THREE.LatheGeometry([new THREE.Vector2(r * 0.72, -0.0015), new THREE.Vector2(r, -0.0015), new THREE.Vector2(r, 0.0015), new THREE.Vector2(r * 0.72, 0.0015), new THREE.Vector2(r * 0.72, -0.0015)], 20),
      mat.alloy()
    );
    track.rotation.z = Math.PI / 2;
    track.position.x = -0.056;
    g.add(track, lateralDisc(r * 0.45, 0.004, mat.darkAlloy(), v(-0.055, 0, 0), 6));
  }
  return mergeByMaterial(g);
}

/* ------------------------------------------------------------------ */
/* Wordmarks                                                            */
/* ------------------------------------------------------------------ */

/**
 * Brand wordmark on both sides of a tube from `a` to `b` (decal centred at
 * `t` along it), standing off the centre plane by `x`. `lift` nudges it
 * perpendicular to the tube in the side view (+ = toward the upper side).
 * Reads head→BB on the drive side and BB→head on the other, like real decals.
 */
export function tubeWordmark(brand: string, color: string, a: V3, b: V3, x: number, length: number, t = 0.5, lift = 0) {
  const d = b.clone().sub(a).normalize();
  const up = v(0, d.z, -d.y);
  if (up.y < 0) up.negate();
  const mid = a.clone().lerp(b, t).addScaledVector(up, lift);
  const out: THREE.Mesh[] = [];
  for (const s of [-1, 1]) {
    const m = wordmarkDecal(brand, color, length);
    m.position.copy(mid).setX(s * x);
    // reading direction: right side reads "downhill" along -Z, left side along +Z
    let dir = d.clone();
    if ((s > 0 && dir.z > 0) || (s < 0 && dir.z < 0)) dir = dir.negate();
    m.rotation.set(0, (s * Math.PI) / 2, 0);
    m.rotateZ(s > 0 ? Math.atan2(dir.y, -dir.z) : Math.atan2(dir.y, dir.z));
    out.push(m);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Merge                                                                */
/* ------------------------------------------------------------------ */

/**
 * Bake all toon meshes under `root` into one mesh per material (decals and
 * per-instance materials stay separate). Returns `root` with the merged
 * children (local transforms baked).
 */
export function mergeByMaterial<T extends THREE.Object3D>(root: T): T {
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert();
  const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const keep: THREE.Object3D[] = [];
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && m !== (root as unknown)) meshes.push(m);
  });
  for (const m of meshes) {
    const material = m.material as THREE.Material;
    if (Array.isArray(m.material) || material.userData.perInstance) {
      const clone = m.clone();
      clone.matrix.multiplyMatrices(inv, m.matrixWorld).decompose(clone.position, clone.quaternion, clone.scale);
      keep.push(clone);
      continue;
    }
    let g = m.geometry.clone();
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
    if (g.index) g = g.toNonIndexed();
    for (const k of Object.keys(g.attributes)) if (k !== "position" && k !== "normal" && k !== "uv") g.deleteAttribute(k);
    if (!g.getAttribute("uv")) g.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(g.getAttribute("position").count * 2), 2));
    if (!g.getAttribute("normal")) g.computeVertexNormals();
    g.clearGroups();
    // Negative-determinant transforms flip winding.
    if (m.matrixWorld.determinant() < 0) {
      const p = g.getAttribute("position");
      for (let i = 0; i < p.count; i += 3) for (const attr of [g.getAttribute("position"), g.getAttribute("normal"), g.getAttribute("uv")]) {
        const s = attr.itemSize;
        const arr = attr.array as Float32Array;
        for (let k = 0; k < s; k += 1) {
          const tmp = arr[(i + 1) * s + k];
          arr[(i + 1) * s + k] = arr[(i + 2) * s + k];
          arr[(i + 2) * s + k] = tmp;
        }
      }
    }
    const list = buckets.get(material) ?? [];
    list.push(g);
    buckets.set(material, list);
  }
  for (const m of meshes) m.geometry.dispose();
  for (const c of [...root.children]) root.remove(c);
  for (const [material, geos] of buckets) {
    const merged = mergeGeometries(geos);
    geos.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = true;
    root.add(mesh);
  }
  for (const k of keep) root.add(k);
  return root;
}

/** Triangle count of an object tree (for budget checks). */
export function triangles(o: THREE.Object3D) {
  let n = 0;
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (!m.isMesh) return;
    const g = m.geometry;
    n += (g.index ? g.index.count : g.getAttribute("position").count) / 3;
  });
  return n;
}

/* ------------------------------------------------------------------ */
/* Small shared parts                                                   */
/* ------------------------------------------------------------------ */

/** Drop bar from the clamp to the hoods/drops with flat aero tops. `hands` = right hood. */
export function aeroDrops(hands: V3, material: THREE.Material, topDepth = 0.045, sweepBack = 0) {
  const x = hands.x;
  const c = hands;
  const g = new THREE.Group();
  const cz = c.z - 0.06;
  // flat aero tops (wing), slightly swept forward to the hoods
  g.add(
    sweep(
      [v(-x, c.y, cz + sweepBack), v(-0.06, c.y, cz), v(0.06, c.y, cz), v(x, c.y, cz + sweepBack)],
      roundProfile(8),
      0.016,
      topDepth,
      material,
      { segments: 6, hint: v(0, 0, 1) }
    )
  );
  for (const s of [-1, 1]) {
    g.add(
      sweep(
        [v(s * x, c.y, cz + sweepBack), v(s * x, c.y + 0.008, c.z + 0.03), v(s * x, c.y - 0.06, c.z + 0.085), v(s * x, c.y - 0.135, c.z + 0.045), v(s * x, c.y - 0.145, c.z - 0.035)],
        roundProfile(6),
        0.024,
        0.024,
        material,
        { segments: 12, caps: true }
      ),
      // brake/shift hood
      tube(v(s * x, c.y - 0.004, c.z - 0.008), v(s * x, c.y + 0.028, c.z + 0.05), 0.016, mat.black(), 0.014, 6)
    );
  }
  return g;
}

/**
 * Side-view fill behind a seat tube whose trailing edge blends from the tube
 * (at `yTop`) down into an arc concentric with the rear wheel (radius
 * `rBack`), giving the wheel-hugging cut-out look. Front edge runs along the
 * seat-tube centre line so it hides inside the tube.
 */
export function hugFairing(bb: V3, seatDir: V3, rearAxle: V3, rBack: number, halfDepth: number, yTop: number, width: number, material: THREE.Material, bevel = 0.008) {
  const lineZ = (y: number) => bb.z + ((y - bb.y) / seatDir.y) * seatDir.z;
  // ExtrudeGeometry's bevel grows the outline by `bevel`; keep the fill inside the tube.
  const off = (halfDepth - bevel - 0.002) / seatDir.y;
  const n = 9;
  const yLow = bb.y + 0.005;
  const back: [number, number][] = [];
  for (let i = 0; i <= n; i += 1) {
    const y = yTop - ((yTop - yLow) * i) / n;
    const dy = y - rearAxle.y;
    const arcZ = rearAxle.z + Math.sqrt(Math.max(0, (rBack + bevel) ** 2 - dy * dy));
    const s = Math.min(1, Math.max(0, (yTop - y) / (yTop - yLow) / 0.55));
    const w = s * s * (3 - 2 * s);
    back.push([THREE.MathUtils.lerp(lineZ(y) - off, Math.min(arcZ, lineZ(y) - off), w), y]);
  }
  return sidePlate([[lineZ(yTop), yTop], ...back, [lineZ(yLow), yLow]], width, material, bevel);
}
