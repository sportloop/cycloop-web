import * as THREE from "three";
import { bakedMaterial } from "../../props/kit";
import { blob, mergeParts, paint, paintGradient, type Geo } from "../../props/countryside-geo";
import { rockGeo } from "../../props/landmarks-kit";
import { floraMaterial } from "../../flora";
import { bakeSway, windDepthMaterial } from "../../flora/wind";
import type { KitBuild, PathXZ, SiteContext } from "../types";
import { distToPath, distToSegment, fbm, finish, mergeVCSteps, pointInPolygon, polygonArea, polygonBounds, rngFor, smoothstep, Soup, vnoise } from "./common";
import { runSteps, type KitSteps } from "../steps";
import { Pacer } from "../plateau/common";
import { flatNormalsSteps } from "../features/common";

/**
 * Black lava field: a faceted basalt crust draped over the terrain inside
 * `polygon` (ragged edge, ropy lumps, lichen patches, scorched rim), strewn
 * with basalt boulders and a few pinnacles, plus hardy gorse shrubs.
 * 2 draw calls.
 */
export type LavaFieldSpec = {
  polygon: PathXZ;
  /** Grid resolution (m). Default 3. */
  cell?: number;
  /** Boulders per hectare. Default 40. */
  bouldersPerHa?: number;
  /** Shrubs per hectare. Default 15. */
  shrubsPerHa?: number;
  /** Paths to keep clear (roads crossing the field) and their half-width. */
  keepClear?: PathXZ[];
  clearance?: number;
  /** Distance (m) to the nearest road's edge: crust, boulders and shrubs all stay off it. */
  roadDistance?: (x: number, z: number) => number;
};

const BASALT = ["#353230", "#45403b", "#2a2827"].map((c) => new THREE.Color(c));
const TOP = new THREE.Color("#5f5952");
const LICHEN = new THREE.Color("#8d9c78");
const OCHRE = new THREE.Color("#b8a35a");
const SCORCH = new THREE.Color("#5e4f42");
const EDGE = new THREE.Color("#8a8a5a");

function shrubGeometry(): Geo {
  const parts: Geo[] = [];
  const puffs: [number, number, number, number][] = [
    [0, 0.45, 0, 0.6],
    [0.5, 0.32, 0.25, 0.42],
    [-0.45, 0.34, -0.2, 0.45],
    [0.1, 0.3, -0.5, 0.38],
  ];
  puffs.forEach(([x, y, z, r], i) => {
    const g = blob(r, 0, 91 + i * 7, 0.22, [1.1, 0.8, 1], -y + 0.02);
    g.translate(x, y, z);
    parts.push(paintGradient(g, "#4f6a3a", "#8da462", 0, 1));
  });
  // Yellow gorse flowers.
  for (let k = 0; k < 5; k++) {
    const a = k * 2.399;
    const g = new THREE.IcosahedronGeometry(0.07, 0);
    parts.push(paint(g.translate(Math.cos(a) * 0.55, 0.55 + (k % 3) * 0.12, Math.sin(a) * 0.5), "#f2cf3a"));
  }
  return mergeParts(parts);
}

/**
 * Distance to a polyline through a uniform grid of segment buckets: exact up
 * to `cap` m, and some value ≥ `cap` beyond (the field only reads distances
 * up to its ~14 m edge band plus ~18 m of edge noise, so far values just need
 * to be "far"). Replaces a scan of every segment per grid point.
 */
function pathDistanceIndex(path: PathXZ, closed: boolean, cap: number, G = 24) {
  const n = path.length;
  const segs = n - (closed ? 0 : 1);
  let minI = Infinity;
  let maxI = -Infinity;
  let minJ = Infinity;
  let maxJ = -Infinity;
  for (const p of path) {
    minI = Math.min(minI, Math.floor(p.x / G));
    maxI = Math.max(maxI, Math.floor(p.x / G));
    minJ = Math.min(minJ, Math.floor(p.z / G));
    maxJ = Math.max(maxJ, Math.floor(p.z / G));
  }
  const W = maxI - minI + 1;
  const Hh = maxJ - minJ + 1;
  const cells: number[][] = Array.from({ length: Math.max(0, W * Hh) }, () => []);
  for (let s = 0; s < segs; s++) {
    const a = path[s];
    const b = path[(s + 1) % n];
    const i0 = Math.floor(Math.min(a.x, b.x) / G) - minI;
    const i1 = Math.floor(Math.max(a.x, b.x) / G) - minI;
    const j0 = Math.floor(Math.min(a.z, b.z) / G) - minJ;
    const j1 = Math.floor(Math.max(a.z, b.z) / G) - minJ;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) cells[j * W + i].push(s);
  }
  const rings = Math.ceil(cap / G) + 1;
  const scan = (i: number, j: number, x: number, z: number, d: number) => {
    if (i < 0 || j < 0 || i >= W || j >= Hh) return d;
    const l = cells[j * W + i];
    for (let q = 0; q < l.length; q++) {
      const s = l[q];
      const a = path[s];
      const b = path[(s + 1) % n];
      const v = distToSegment(x, z, a.x, a.z, b.x, b.z);
      if (v < d) d = v;
    }
    return d;
  };
  return (x: number, z: number) => {
    if (segs <= 0) return distToPath(x, z, path, closed);
    const ci = Math.floor(x / G) - minI;
    const cj = Math.floor(z / G) - minJ;
    let d = scan(ci, cj, x, z, Infinity);
    for (let r = 1; r <= rings; r++) {
      // Everything in ring r is at least (r − 1)·G away.
      if (d <= (r - 1) * G) return d;
      for (let k = -r; k <= r; k++) {
        d = scan(ci + k, cj - r, x, z, d);
        d = scan(ci + k, cj + r, x, z, d);
      }
      for (let k = -r + 1; k <= r - 1; k++) {
        d = scan(ci - r, cj + k, x, z, d);
        d = scan(ci + r, cj + k, x, z, d);
      }
    }
    return d <= rings * G ? d : Math.max(d === Infinity ? cap : d, cap);
  };
}

/** Grid points further outside the field than this (m, inset distance) are never drawn. */
const FAR_OUT = -40;

export function buildLavaField(ctx: SiteContext, spec: LavaFieldSpec): KitBuild {
  return runSteps(lavaFieldSteps(ctx, spec));
}

/** `buildLavaField`, sliced (mainland/steps.ts): yields every ~1 ms of work. */
export function* lavaFieldSteps(ctx: SiteContext, spec: LavaFieldSpec): KitSteps<KitBuild> {
  const pace = new Pacer(1);
  const poly = spec.polygon;
  const cell = spec.cell ?? 3;
  const rng = rngFor(ctx.seed, 71);
  const seed = (ctx.seed % 97) + 3;
  const clear = spec.keepClear ?? [];
  const clearance = spec.clearance ?? 5;
  const root = new THREE.Group();
  root.name = "lava-field";
  const b = polygonBounds(poly);
  const pad = 20;
  const nx = Math.ceil((b.maxX - b.minX + pad * 2) / cell) + 1;
  const nz = Math.ceil((b.maxZ - b.minZ + pad * 2) / cell) + 1;
  const X = (i: number) => b.minX - pad + i * cell;
  const Z = (j: number) => b.minZ - pad + j * cell;

  // Signed inset distance with a ragged edge (lobes of lava).
  const polyDist = pathDistanceIndex(poly, true, 120);
  const inset = (x: number, z: number) => {
    const d = polyDist(x, z) * (pointInPolygon(x, z, poly) ? 1 : -1);
    let c = Infinity;
    for (const p of clear) c = Math.min(c, distToPath(x, z, p) - clearance);
    if (spec.roadDistance) c = Math.min(c, spec.roadDistance(x, z) - clearance);
    return Math.min(d + (fbm(x / 38, z / 38, seed) - 0.5) * 36, c);
  };
  const D = new Float32Array(nx * nz);
  const Y = new Float32Array(nx * nz);
  /** Terrain height at the grid points (sampled once). */
  const H = new Float64Array(nx * nz);
  for (let j = 0; j < nz; j++) {
    yield* pace.tick();
    for (let i = 0; i < nx; i++) {
      const x = X(i);
      const z = Z(j);
      const d = inset(x, z);
      D[j * nx + i] = d;
      // Far outside the field nothing reads this point's height or colour
      // (only triangles with a corner at d ≥ 0 are drawn; neighbours differ by < FAR_OUT).
      if (d < FAR_OUT) continue;
      const edge = Math.min(1, Math.max(0, d / 14));
      const rope = 1 - Math.abs(2 * vnoise(x / 9 + z / 31, z / 7, seed) - 1);
      const swell = fbm(x / 26, z / 26, seed + 5);
      H[j * nx + i] = ctx.heightAt(x, z);
      Y[j * nx + i] = H[j * nx + i] + 0.12 + edge * (rope * 0.7 + swell * 2.2);
    }
  }

  // Per-vertex colours (smooth patches) on faceted geometry.
  const VC = new Float32Array(nx * nz * 3);
  const c = new THREE.Color();
  for (let j = 0; j < nz; j++) {
    yield* pace.tick();
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      const x = X(i);
      const z = Z(j);
      const d = D[k];
      if (d < FAR_OUT) continue;
      const n = vnoise(x / 11, z / 11, seed + 9);
      c.copy(BASALT[0]).lerp(BASALT[1], smoothstep(0.35, 0.65, n));
      c.lerp(BASALT[2], smoothstep(0.55, 0.8, vnoise(x / 23 + 4, z / 23, seed + 4)) * 0.8);
      const crest = Y[k] - H[k];
      c.lerp(TOP, smoothstep(0.9, 1.7, crest) * 0.55);
      const lich = fbm(x / 16, z / 16, seed + 2);
      if (lich > 0.66) c.lerp(vnoise(x / 7, z / 7, seed) > 0.7 ? OCHRE : LICHEN, smoothstep(0.66, 0.74, lich) * 0.7);
      if (d < 7) c.lerp(SCORCH, (1 - Math.max(0, d) / 7) * 0.7);
      if (d < 0) c.lerp(EDGE, Math.min(1, -d / 4));
      VC.set([c.r, c.g, c.b], k * 3);
      if (d < 0) Y[k] = H[k] + 0.04;
    }
  }
  const soup = new Soup();
  type CV = { p: THREE.Vector3; c: THREE.Color; d: number };
  const cv = (idx: number): CV => ({
    p: new THREE.Vector3(X(idx % nx), Y[idx], Z(Math.floor(idx / nx))),
    c: new THREE.Color().fromArray(VC, idx * 3),
    d: D[idx],
  });
  for (let j = 0; j < nz - 1; j++) {
    yield* pace.tick();
    for (let i = 0; i < nx - 1; i++) {
      const k = j * nx + i;
      const quads: [number, number, number][] = (i + j) % 2 ? [[k, k + nx, k + 1], [k + 1, k + nx, k + nx + 1]] : [[k, k + nx, k + nx + 1], [k, k + nx + 1, k + 1]];
      for (const t of quads) {
        const dmax = Math.max(D[t[0]], D[t[1]], D[t[2]]);
        if (dmax < 0) continue;
        const tri = t.map(cv);
        if (Math.min(D[t[0]], D[t[1]], D[t[2]]) >= 0) {
          soup.tri(tri[0].p, tri[1].p, tri[2].p, 0, tri[0].c, tri[1].c, tri[2].c);
          continue;
        }
        // Clip to the d >= 0 side for a smooth, organic outline.
        const out: CV[] = [];
        for (let e = 0; e < 3; e++) {
          const a0 = tri[e];
          const b0 = tri[(e + 1) % 3];
          if (a0.d >= 0) out.push(a0);
          if (a0.d >= 0 !== b0.d >= 0) {
            const f = a0.d / (a0.d - b0.d);
            const pp = a0.p.clone().lerp(b0.p, f);
            pp.y = ctx.heightAt(pp.x, pp.z) + 0.04;
            out.push({ p: pp, c: a0.c.clone().lerp(b0.c, f), d: 0 });
          }
        }
        for (let q = 1; q < out.length - 1; q++) soup.tri(out[0].p, out[q].p, out[q + 1].p, 0, out[0].c, out[q].c, out[q + 1].c);
      }
    }
  }
  yield;
  // Soup.geometry(), with the flat normals worked out in slices.
  const crust = new THREE.BufferGeometry();
  const cpos = new Float32Array(soup.pos);
  yield;
  crust.setAttribute("position", new THREE.BufferAttribute(cpos, 3));
  crust.setAttribute("color", new THREE.Float32BufferAttribute(soup.col, 3));
  crust.setAttribute("aMortar", new THREE.Float32BufferAttribute(soup.mor, 1));
  yield;
  const cnrm = new Float32Array(cpos.length);
  yield* flatNormalsSteps(cpos, cnrm);
  crust.setAttribute("normal", new THREE.BufferAttribute(cnrm, 3));
  const parts: Geo[] = [crust];
  yield;

  // Boulders + pinnacles.
  const area = polygonArea(poly);
  const nB = Math.round((area / 10000) * (spec.bouldersPerHa ?? 40));
  const protos = Array.from({ length: 6 }, (_, i) => rockGeo(rngFor(ctx.seed, 300 + i), 1, 0.65 + i * 0.05));
  const dark = new THREE.Color("#2e2b29");
  const light = new THREE.Color("#68615a");
  const tintRock = (g: Geo, y0: number, y1: number) => {
    const p = g.attributes.position;
    const col = new Float32Array(p.count * 3);
    for (let f = 0; f < p.count; f += 3) {
      const yy = (p.getY(f) + p.getY(f + 1) + p.getY(f + 2)) / 3;
      const t = Math.min(1, Math.max(0, (yy - y0) / (y1 - y0)));
      c.copy(dark).lerp(light, t * t * 0.9);
      for (let q = 0; q < 3; q++) col.set([c.r, c.g, c.b], (f + q) * 3);
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    return g;
  };
  /**
   * The drawn crust's height at (x, z) (the triangle it falls in, same split
   * as the soup above). Placing at the nearest grid point's height left
   * boulders and shrubs up to ~2.5 m in the air on the swells (dev/propAudit.ts).
   */
  const crustAt = (x: number, z: number) => {
    const gx = (x - X(0)) / cell;
    const gz = (z - Z(0)) / cell;
    const i = Math.min(nx - 2, Math.max(0, Math.floor(gx)));
    const j = Math.min(nz - 2, Math.max(0, Math.floor(gz)));
    const fx = gx - i;
    const fz = gz - j;
    const k = j * nx + i;
    const y00 = Y[k];
    const y10 = Y[k + 1];
    const y01 = Y[k + nx];
    const y11 = Y[k + nx + 1];
    if ((i + j) % 2) return fx + fz <= 1 ? y00 + (y10 - y00) * fx + (y01 - y00) * fz : y11 + (y01 - y11) * (1 - fx) + (y10 - y11) * (1 - fz);
    return fz >= fx ? y00 + (y11 - y01) * fx + (y01 - y00) * fz : y00 + (y10 - y00) * fx + (y11 - y10) * fz;
  };
  const place = function* (count: number, fn: (x: number, z: number, y: number, k: number) => void, minD: number): KitSteps<void> {
    let placed = 0;
    for (let t = 0; t < count * 8 && placed < count; t++) {
      yield* pace.tick();
      const x = b.minX + rng() * (b.maxX - b.minX);
      const z = b.minZ + rng() * (b.maxZ - b.minZ);
      const i = Math.round((x - X(0)) / cell);
      const j = Math.round((z - Z(0)) / cell);
      if (i < 0 || j < 0 || i >= nx || j >= nz) continue;
      const d = D[j * nx + i];
      if (d < minD) continue;
      fn(x, z, crustAt(x, z), placed);
      placed++;
    }
  }
  yield* place(
    nB,
    (x, z, y) => {
      const s = 0.5 + Math.pow(rng(), 2.2) * 2.6;
      const g = protos[Math.floor(rng() * protos.length)].clone();
      g.scale(s * (0.8 + rng() * 0.5), s * (0.7 + rng() * 0.6), s * (0.8 + rng() * 0.5));
      g.rotateY(rng() * Math.PI * 2);
      g.computeBoundingBox();
      tintRock(g, g.boundingBox!.min.y, g.boundingBox!.max.y);
      parts.push(g.translate(x, y - 0.25, z));
    },
    3
  );
  yield* place(
    Math.max(2, Math.round(nB / 40)),
    (x, z, y) => {
      const h = 4 + rng() * 5;
      const r = 1.4 + rng();
      const g = new THREE.ConeGeometry(r, h, 6, 3).toNonIndexed();
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const k = 1 + (vnoise(p.getX(i) * 2 + 9, p.getY(i) * 1.7, seed) - 0.5) * 0.6;
        p.setXYZ(i, p.getX(i) * k, p.getY(i), p.getZ(i) * k);
      }
      g.deleteAttribute("uv");
      g.computeVertexNormals();
      g.rotateZ((rng() - 0.5) * 0.25);
      tintRock(g, -h / 2, h / 2);
      // Rooted in the terrain, not just the crust: the crust swells up to ~2.5 m over the ground,
      // and a pinnacle based in it would leave its base ring in the air between them (dev/propAudit.ts).
      let lo = y - 1.4;
      for (let q = 0; q < 8; q++) lo = Math.min(lo, ctx.heightAt(x + Math.cos(q * 0.785) * r * 1.3, z + Math.sin(q * 0.785) * r * 1.3) - 0.3);
      // Not on ground falling away more than that under it (it would be half buried uphill).
      if (y - 1.4 - lo > 1.2) {
        g.dispose();
        return;
      }
      parts.push(g.translate(x, lo + h / 2, z));
    },
    14
  );
  for (const p of protos) p.dispose();
  yield;
  const mesh = new THREE.Mesh(yield* mergeVCSteps(parts), bakedMaterial());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = "lava-crust";
  root.add(mesh);

  // Shrubs (instanced, swaying a little).
  const nS = Math.round((area / 10000) * (spec.shrubsPerHa ?? 15));
  const spots: THREE.Matrix4[] = [];
  yield* place(
    nS,
    (x, z, y) => {
      const s = 0.7 + rng() * 0.8;
      spots.push(new THREE.Matrix4().compose(new THREE.Vector3(x, y - 0.1, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng() * 6.28), new THREE.Vector3(s, s * (0.8 + rng() * 0.4), s)));
    },
    4
  );
  if (spots.length) {
    const sg = bakeSway(shrubGeometry(), 0.1, 1, 0.06);
    const im = new THREE.InstancedMesh(sg, floraMaterial("tree"), spots.length);
    spots.forEach((m, i) => im.setMatrixAt(i, m));
    im.castShadow = true;
    im.receiveShadow = true;
    im.customDepthMaterial = windDepthMaterial();
    im.computeBoundingSphere();
    im.name = "lava-shrubs";
    root.add(im);
  }
  return finish(root);
}
