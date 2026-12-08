import * as THREE from "three";
import { at, blob, doubleSided, faceted, limb, mergeParts, paint, paintBy, paintGradient, seeded, type Geo } from "../../props/countryside-geo";
import { bushGeometry, hedgeSegment, lilyPads, reedClump, wildflowerPatch } from "../../props/vegetation";
import { bakeSway } from "../../flora/wind";
import { dressingMaterial } from "./materials";
import { lowerBound } from "./util";

/**
 * Bank dressing: geometry archetypes (weeping willow, reeds, lilies, rocks,
 * pebbles, hedges, bushes, wildflowers) and `Scatter`, which collects
 * placements tagged with a path distance and builds ONE BatchedMesh per
 * material class (inked / plain). Only placements inside the camera window are
 * made visible; three culls the rest per instance against the frustum.
 */

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export type DressingKind =
  | "willow"
  | "willowSmall"
  | "reeds"
  | "lily"
  | "rock"
  | "rockFlat"
  | "pebbles"
  | "hedge"
  | "bush"
  | "daisies"
  | "poppies";

/** Inked (big silhouettes) vs plain (small, dense) material per kind. */
const INKED: Record<DressingKind, boolean> = {
  willow: true,
  willowSmall: true,
  reeds: false,
  lily: false,
  rock: true,
  rockFlat: true,
  pebbles: false,
  hedge: true,
  bush: true,
  daisies: false,
  poppies: false,
};

/** Keep only position / normal / color / aSway (BatchedMesh needs identical layouts). */
function normalise(g: Geo): Geo {
  const out = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(out.attributes)) {
    if (!["position", "normal", "color", "aSway"].includes(name)) out.deleteAttribute(name);
  }
  if (!out.attributes.aSway) out.setAttribute("aSway", new THREE.BufferAttribute(new Float32Array(out.attributes.position.count), 1));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

// ---------------------------------------------------------------------------
// Archetypes

function canopyPaint(g: Geo, dark: string, light: string, y0: number, y1: number, rim: string) {
  const a = new THREE.Color(dark);
  const b = new THREE.Color(light);
  const r = new THREE.Color(rim);
  return paintBy(g, (p, n, out) => {
    const t = THREE.MathUtils.clamp((p.y - y0) / (y1 - y0), 0, 1);
    out.copy(a).lerp(b, t * t * (3 - 2 * t));
    if (n.y > 0.55) out.lerp(r, (n.y - 0.55) * 0.6 * t);
  });
}

/**
 * Weeping willow leaning over +Z (the water side): faceted trunk, soft crown
 * and a curtain of hanging fronds that reach down towards the water. ≈ 1.6k tris.
 */
export function willowGeometry(scale = 1, seed = 7): Geo {
  const rnd = seeded(seed);
  const parts: Geo[] = [];
  const bark = ["#5e4630", "#8a6a48"] as const;
  const trunkSegs: [THREE.Vector3, THREE.Vector3, number, number][] = [
    [v3(0, -0.3, 0), v3(0.15, 1.6, 0.45), 0.42, 0.34],
    [v3(0.15, 1.6, 0.45), v3(0.1, 3.0, 1.15), 0.34, 0.26],
    [v3(0.12, 2.6, 0.9), v3(-1.2, 4.0, 0.6), 0.2, 0.12],
    [v3(0.12, 2.8, 1.0), v3(1.3, 4.3, 2.0), 0.2, 0.12],
    [v3(0.1, 3.0, 1.15), v3(0.2, 4.6, 2.6), 0.18, 0.1],
  ];
  for (const [a, b, ra, rb] of trunkSegs) parts.push(paintGradient(faceted(limb(a, b, ra, rb, 7)), bark[0], bark[1], 0, 4));
  // Crown: a few flattened puffs.
  const cx = 0.1;
  const cz = 1.5;
  const puffs: [number, number, number, number][] = [
    [cx, 4.7, cz, 2.1],
    [cx - 1.4, 4.3, cz - 0.6, 1.5],
    [cx + 1.5, 4.4, cz + 0.4, 1.55],
    [cx + 0.2, 4.2, cz + 1.7, 1.5],
    [cx - 0.3, 5.3, cz + 0.3, 1.3],
  ];
  puffs.forEach(([x, y, z, r], i) => {
    const g = at(blob(r, 2, 61 + i * 7 + seed, 0.14, [1.15, 0.62, 1.1]), x, y, z);
    parts.push(canopyPaint(g, "#5f9a3a", "#b5dc6a", 3.4, 5.9, "#e0f08a"));
  });
  // Curtain of fronds around an ellipse (longer, lower on the water side).
  const fronds: Geo[] = [];
  const N = 46;
  for (let k = 0; k < N; k += 1) {
    const a = (k / N) * Math.PI * 2 + rnd() * 0.12;
    const waterSide = Math.max(0, Math.sin(a)); // +z side
    const R = 2.3 + rnd() * 0.5 + waterSide * 0.7;
    const x = cx + Math.cos(a) * R;
    const z = cz + Math.sin(a) * R * 1.05;
    const top = 4.55 - rnd() * 0.4 - waterSide * 0.25;
    const len = 2.4 + rnd() * 0.9 + waterSide * 1.0;
    const w = 0.5 + rnd() * 0.25;
    const out = v3(Math.cos(a), 0, Math.sin(a));
    const side = v3(-Math.sin(a), 0, Math.cos(a)).multiplyScalar(w / 2);
    // Strip of 3 quads, slight outward belly then hanging straight down, tapering.
    const pts: THREE.Vector3[] = [];
    const segs = 3;
    for (let j = 0; j <= segs; j += 1) {
      const t = j / segs;
      const belly = Math.sin(t * Math.PI) * 0.3;
      pts.push(v3(x + out.x * belly, top - len * t, z + out.z * belly));
    }
    const pos: number[] = [];
    const col: number[] = [];
    const sw: number[] = [];
    const cTop = new THREE.Color("#6ea845");
    const cTip = new THREE.Color(rnd() < 0.3 ? "#d4e98a" : "#a9d466");
    for (let j = 0; j < segs; j += 1) {
      const t0 = j / segs;
      const t1 = (j + 1) / segs;
      const w0 = 1 - t0 * 0.55;
      const w1 = 1 - t1 * 0.55;
      const a0 = pts[j].clone().addScaledVector(side, -w0);
      const b0 = pts[j].clone().addScaledVector(side, w0);
      const a1 = pts[j + 1].clone().addScaledVector(side, -w1);
      const b1 = pts[j + 1].clone().addScaledVector(side, w1);
      const tri = (p: THREE.Vector3[], ts: number[]) => {
        for (let q = 0; q < 3; q += 1) {
          pos.push(p[q].x, p[q].y, p[q].z);
          const c = cTop.clone().lerp(cTip, ts[q]);
          col.push(c.r, c.g, c.b);
          sw.push(0.55 * scale * Math.pow(ts[q], 1.2));
        }
      };
      tri([a0, b0, b1], [t0, t0, t1]);
      tri([a0, b1, a1], [t0, t1, t1]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    // Normals face outwards from the crown (so the toon ramp lights the sunny side).
    const nrm = g.attributes.normal as THREE.BufferAttribute;
    for (let i = 0; i < nrm.count; i += 1) nrm.setXYZ(i, out.x * 0.8, 0.45, out.z * 0.8);
    const ds = doubleSided(g, false);
    // doubleSided drops custom attrs: rebuild aSway for both copies.
    const swArr = new Float32Array(sw.length * 2);
    swArr.set(sw);
    swArr.set(sw, sw.length);
    ds.setAttribute("aSway", new THREE.BufferAttribute(swArr, 1));
    fronds.push(ds);
  }
  const solid = bakeSway(mergeParts(parts), 3.2, 6, 0.12 * scale);
  const all = [solid, ...fronds].map((g) => {
    for (const n of Object.keys(g.attributes)) if (!["position", "normal", "color", "aSway"].includes(n)) g.deleteAttribute(n);
    return g;
  });
  const merged = mergeGeoms(all);
  if (scale !== 1) merged.scale(scale, scale, scale);
  return merged;
}

function mergeGeoms(list: Geo[]): Geo {
  // Manual merge (keeps aSway, which mergeParts strips).
  let n = 0;
  for (const g of list) n += g.attributes.position.count;
  const P = new Float32Array(n * 3);
  const N = new Float32Array(n * 3);
  const C = new Float32Array(n * 3);
  const S = new Float32Array(n);
  let o = 0;
  for (const g of list) {
    const c = g.attributes.position.count;
    P.set(g.attributes.position.array as Float32Array, o * 3);
    N.set(g.attributes.normal.array as Float32Array, o * 3);
    C.set(g.attributes.color.array as Float32Array, o * 3);
    if (g.attributes.aSway) S.set(g.attributes.aSway.array as Float32Array, o);
    o += c;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(P, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(N, 3));
  out.setAttribute("color", new THREE.BufferAttribute(C, 3));
  out.setAttribute("aSway", new THREE.BufferAttribute(S, 1));
  return out;
}

/** Faceted boulder with a mossy top; `wet` = darker waterline band below y=wetLine. */
export function boulderGeometry(seed: number, r: number, squash = 0.7): Geo {
  const rnd = seeded(seed);
  const g = new THREE.IcosahedronGeometry(r, 1);
  const p = g.attributes.position as THREE.BufferAttribute;
  const offsets = new Map<string, number>();
  for (let i = 0; i < p.count; i += 1) {
    const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    let k = offsets.get(key);
    if (k === undefined) {
      k = 0.8 + rnd() * 0.35;
      offsets.set(key, k);
    }
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * squash, p.getZ(i) * k);
  }
  g.computeVertexNormals();
  g.computeBoundingBox();
  g.translate(0, -g.boundingBox!.min.y - r * 0.25, 0);
  const dark = new THREE.Color("#7f776c");
  const light = new THREE.Color("#c4b9a6");
  const moss = new THREE.Color("#86ad4c");
  const top = g.boundingBox!.max.y - g.boundingBox!.min.y;
  return paintBy(g, (pp, n, out) => {
    out.copy(dark).lerp(light, THREE.MathUtils.clamp(pp.y / (top * 0.9), 0, 1));
    if (n.y > 0.75) out.lerp(moss, 0.55);
  });
}

function pebbleCluster(): Geo {
  const rnd = seeded(91);
  const parts: Geo[] = [];
  const tones = ["#d9d2c4", "#b3a998", "#9a9185", "#e8dfcc", "#a6a49c"];
  for (let k = 0; k < 7; k += 1) {
    const r = 0.07 + rnd() * 0.13;
    const g = new THREE.IcosahedronGeometry(r, 0);
    g.scale(1.2, 0.55, 1);
    g.rotateY(rnd() * 3);
    const a = rnd() * Math.PI * 2;
    const d = rnd() * 0.7;
    parts.push(paint(faceted(at(g, Math.cos(a) * d, r * 0.25, Math.sin(a) * d)), tones[k % tones.length]));
  }
  return mergeParts(parts);
}

const cache = new Map<DressingKind, Geo>();

export function dressingGeometry(kind: DressingKind): Geo {
  let g = cache.get(kind);
  if (g) return g;
  switch (kind) {
    case "willow":
      g = willowGeometry(1, 7);
      break;
    case "willowSmall":
      g = willowGeometry(0.72, 19);
      break;
    case "reeds":
      g = bakeSway(reedClump(), 0, 2.1, 0.4, 1.3);
      break;
    case "lily":
      g = lilyPads();
      break;
    case "rock":
      g = boulderGeometry(5, 1, 0.75);
      break;
    case "rockFlat":
      g = boulderGeometry(11, 0.8, 0.45);
      break;
    case "pebbles":
      g = pebbleCluster();
      break;
    case "hedge": {
      const h = hedgeSegment();
      g = bakeSway(h.hi, h.canopyBase, h.height, 0.08);
      break;
    }
    case "bush":
      g = bakeSway(bushGeometry(), 0.3, 1.5, 0.1);
      break;
    case "daisies":
      g = bakeSway(wildflowerPatch("daisy"), 0, 0.55, 0.14, 1.3);
      break;
    case "poppies":
      g = bakeSway(wildflowerPatch("poppy"), 0, 0.55, 0.14, 1.3);
      break;
  }
  g = normalise(g!);
  g.userData.shared = true;
  cache.set(kind, g);
  return g;
}

// ---------------------------------------------------------------------------
// Scatter → BatchedMesh

export type Placement = {
  kind: DressingKind;
  /** Distance along the owning path (for windowing). */
  s: number;
  x: number;
  y: number;
  z: number;
  /** Yaw (radians). */
  ry?: number;
  scale?: number;
  /** Lean (radians about local X / Z). */
  lx?: number;
  lz?: number;
  /** Per-instance brightness tint (1 = none). */
  tint?: number;
};

type Batch = {
  mesh: THREE.BatchedMesh;
  ids: number[];
  ss: Float32Array;
  lo: number;
  hi: number;
};

const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpE = new THREE.Euler();
const tmpP = new THREE.Vector3();
const tmpS = new THREE.Vector3();
const tmpC = new THREE.Color();

/** Collects placements and emits ≤ 2 BatchedMeshes (inked + plain). */
export class Scatter {
  list: Placement[] = [];
  add(p: Placement) {
    this.list.push(p);
  }
  build(name: string): { object: THREE.Group; setWindow: (s0: number, s1: number) => void; dispose: () => void; triangles: number } {
    const group = new THREE.Group();
    group.name = name;
    const batches: Batch[] = [];
    let triangles = 0;
    for (const ink of [true, false]) {
      const items = this.list.filter((p) => INKED[p.kind] === ink).sort((a, b) => a.s - b.s);
      if (!items.length) continue;
      const kinds = [...new Set(items.map((p) => p.kind))];
      let verts = 0;
      for (const k of kinds) verts += dressingGeometry(k).attributes.position.count;
      const mesh = new THREE.BatchedMesh(items.length, verts, 0, dressingMaterial(ink));
      mesh.name = `${name}:${ink ? "ink" : "plain"}`;
      mesh.sortObjects = false;
      mesh.perObjectFrustumCulled = true;
      mesh.castShadow = ink;
      mesh.receiveShadow = true;
      const geoIds = new Map<DressingKind, number>();
      for (const k of kinds) geoIds.set(k, mesh.addGeometry(dressingGeometry(k)));
      const ids: number[] = [];
      const ss = new Float32Array(items.length);
      items.forEach((p, i) => {
        const id = mesh.addInstance(geoIds.get(p.kind)!);
        tmpE.set(p.lx ?? 0, p.ry ?? 0, p.lz ?? 0, "YXZ");
        tmpQ.setFromEuler(tmpE);
        tmpM.compose(tmpP.set(p.x, p.y, p.z), tmpQ, tmpS.setScalar(p.scale ?? 1));
        mesh.setMatrixAt(id, tmpM);
        const t = p.tint ?? 1;
        mesh.setColorAt(id, tmpC.setRGB(t, t, t));
        mesh.setVisibleAt(id, false);
        ids.push(id);
        ss[i] = p.s;
        triangles += dressingGeometry(p.kind).attributes.position.count / 3;
      });
      mesh.computeBoundingSphere();
      group.add(mesh);
      batches.push({ mesh, ids, ss, lo: 0, hi: 0 });
    }
    const setWindow = (s0: number, s1: number) => {
      for (const b of batches) {
        const lo = s1 < s0 ? 0 : lowerBound(b.ss, s0);
        const hi = s1 < s0 ? 0 : lowerBound(b.ss, s1);
        // Hide what left the window, show what entered.
        for (let i = b.lo; i < b.hi; i += 1) if (i < lo || i >= hi) b.mesh.setVisibleAt(b.ids[i], false);
        for (let i = lo; i < hi; i += 1) if (i < b.lo || i >= b.hi) b.mesh.setVisibleAt(b.ids[i], true);
        b.lo = lo;
        b.hi = hi;
        b.mesh.visible = hi > lo;
      }
    };
    return {
      object: group,
      setWindow,
      dispose: () => batches.forEach((b) => b.mesh.dispose()),
      triangles,
    };
  }
}
