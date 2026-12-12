import * as THREE from "three";
import { addShaderPatch, toonVertexColors } from "../../toon";
import { addKitTrees, floraMaterial } from "../../flora";
import { bakeSway, floraCamUniform, windDepthMaterial } from "../../flora/wind";
import { oliveTree, vineRow, ROW_SEGMENT } from "../../props/vegetation";
import { pbox, pcyl, rbox } from "../../props/kit";
import { paint } from "../../props/countryside-geo";
import type { KitBuild, PathXZ, SiteContext } from "../types";
import {
  distToPath,
  finish,
  masonry,
  masonryGroundMaterial,
  masonryMaterial,
  mergeVC,
  pointInPolygon,
  polygonArea,
  polygonBounds,
  rngFor,
  Soup,
  yawAt,
  type XZ,
} from "./common";

/**
 * Vineyard terraces: the slope inside `polygon` is quantised into flat
 * benches (`terraceStep` metres apart vertically) held up by dry-stone
 * retaining walls that follow the contours. Vine rows run along the contours
 * on every bench (posts + wires + canopy), with three LODs:
 *   near  (< hiRange)   instanced full vine segments (wind sway),
 *   mid   (< stripRange) one merged mesh of low-poly canopy strips,
 *   far                 striped bench surface only (rows painted in the shader).
 * Plus the odd olive tree and a small stone hut. 5 draw calls.
 */
export type VineyardSpec = {
  /** Outline (world XZ). */
  polygon: PathXZ;
  /** Distance between vine rows (m). Default 2.6. */
  rowSpacing?: number;
  /** Vertical step between terrace levels (m). Default 1.5. */
  terraceStep?: number;
  /** Paths to keep clear (roads / tracks through the vineyard). */
  keepClear?: PathXZ[];
  /** Half-width of the cleared corridor around `keepClear` (m). Default 5. */
  clearance?: number;
  /** Grid resolution of the terrace surface (m). Default 2. */
  cell?: number;
  /** Olive trees per hectare. Default 1.5. */
  olivesPerHa?: number;
  /** Small stone hut (default true; or pin its position). */
  hut?: boolean | XZ;
  /** Full-detail vine radius around the camera (m). Default 60. */
  hiRange?: number;
  /** Canopy strips drawn out to here; beyond only the striped ground (m). Default 650. */
  stripRange?: number;
};

const SOIL = new THREE.Color("#c4a676");
const GRASS = new THREE.Color("#a7c75e");
const CANOPY_FAR = new THREE.Color("#5e9a3a");

export function buildVineyardTerraces(ctx: SiteContext, spec: VineyardSpec): KitBuild {
  const poly = spec.polygon;
  const step = spec.terraceStep ?? 1.5;
  const rowSpacing = spec.rowSpacing ?? 2.6;
  const cell = spec.cell ?? 2;
  const clearance = spec.clearance ?? 5;
  const hiRange = spec.hiRange ?? 60;
  const stripRange = spec.stripRange ?? 650;
  const rng = rngFor(ctx.seed, 11);
  const root = new THREE.Group();
  root.name = "vineyard";

  // ------------------------------------------------------------------ grid
  const b = polygonBounds(poly);
  const nx = Math.max(2, Math.ceil((b.maxX - b.minX) / cell) + 1);
  const nz = Math.max(2, Math.ceil((b.maxZ - b.minZ) / cell) + 1);
  const gx = (i: number) => b.minX + i * cell;
  const gz = (j: number) => b.minZ + j * cell;
  const H = new Float32Array(nx * nz);
  const IN = new Uint8Array(nx * nz);
  const clear = spec.keepClear ?? [];
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = gx(i);
      const z = gz(j);
      H[j * nx + i] = ctx.heightAt(x, z);
      let ok = pointInPolygon(x, z, poly);
      if (ok) for (const p of clear) if (distToPath(x, z, p) < clearance) ok = false;
      IN[j * nx + i] = ok ? 1 : 0;
    }
  }

  // Average gradient → rows per bench.
  let gradSum = 0;
  let gradN = 0;
  for (let j = 0; j < nz - 1; j++)
    for (let i = 0; i < nx - 1; i++) {
      const k = j * nx + i;
      if (!IN[k] || !IN[k + 1] || !IN[k + nx]) continue;
      gradSum += Math.hypot(H[k + 1] - H[k], H[k + nx] - H[k]) / cell;
      gradN++;
    }
  const grad = Math.max(0.03, gradN ? gradSum / gradN : 0.1);
  const benchDepth = step / grad;
  const rowsPerBench = Math.max(1, Math.round(benchDepth / rowSpacing));
  const level = (h: number) => Math.ceil(h / step) * step;
  const LIFT = 0.06;

  // Triangles of the included set: each cell → 2 tris (vertex indices).
  const tris: [number, number, number][] = [];
  for (let j = 0; j < nz - 1; j++)
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      const bq = a + 1;
      const c = a + nx;
      const d = c + 1;
      const flip = (i + j) % 2 === 0;
      const t1: [number, number, number] = flip ? [a, c, bq] : [a, c, d];
      const t2: [number, number, number] = flip ? [bq, c, d] : [a, d, bq];
      for (const t of [t1, t2]) if (IN[t[0]] && IN[t[1]] && IN[t[2]]) tris.push(t);
    }
  const vx = (k: number) => gx(k % nx);
  const vz = (k: number) => gz(Math.floor(k / nx));

  // ------------------------------------------------------------- surfaces
  const surf = new Soup();
  const walls = new Soup();
  const wallStone = ["#b7a585", "#c4b394", "#a99a7c"].map((c) => new THREE.Color(c));
  const surfRow: number[] = [];
  type V = { x: number; z: number; h: number };
  const clip = (pts: V[], val: number, keepAbove: boolean): V[] => {
    const out: V[] = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const q = pts[(i + 1) % pts.length];
      const pin = keepAbove ? p.h >= val : p.h <= val;
      const qin = keepAbove ? q.h >= val : q.h <= val;
      if (pin) out.push(p);
      if (pin !== qin) {
        const t = (val - p.h) / (q.h - p.h);
        out.push({ x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t, h: val });
      }
    }
    return out;
  };
  const up = new THREE.Vector3();
  const pa = new THREE.Vector3();
  const pb = new THREE.Vector3();
  const pc = new THREE.Vector3();
  const pd = new THREE.Vector3();

  for (const t of tris) {
    const vs: V[] = t.map((k) => ({ x: vx(k), z: vz(k), h: H[k] }));
    const hmin = Math.min(vs[0].h, vs[1].h, vs[2].h);
    const hmax = Math.max(vs[0].h, vs[1].h, vs[2].h);
    const k0 = Math.ceil(hmin / step);
    const k1 = Math.ceil(hmax / step);
    for (let k = k0; k <= k1; k++) {
      const top = k * step;
      const bot = top - step;
      let piece = clip(vs, bot, true);
      if (piece.length >= 3) piece = clip(piece, top, false);
      if (piece.length < 3) continue;
      const y = top + LIFT;
      for (let i = 1; i < piece.length - 1; i++) {
        const tri = [piece[0], piece[i + 1], piece[i]];
        // Winding: ensure upward normal.
        pa.set(tri[0].x, y, tri[0].z);
        pb.set(tri[1].x, y, tri[1].z);
        pc.set(tri[2].x, y, tri[2].z);
        up.subVectors(pb, pa).cross(pd.subVectors(pc, pa));
        if (up.y < 0) {
          surf.tri(pa, pc, pb);
          for (const v of [tri[0], tri[2], tri[1]]) surfRow.push(((v.h - bot) / step) * rowsPerBench);
        } else {
          surf.tri(pa, pb, pc);
          for (const v of tri) surfRow.push(((v.h - bot) / step) * rowsPerBench);
        }
      }
    }
    // Retaining walls along each contour crossing this triangle.
    for (let k = Math.floor(hmin / step) + 1; k * step < hmax; k++) {
      const L = k * step;
      const cross: V[] = [];
      for (let e = 0; e < 3; e++) {
        const p = vs[e];
        const q = vs[(e + 1) % 3];
        if ((p.h < L) !== (q.h < L)) {
          const f = (L - p.h) / (q.h - p.h);
          cross.push({ x: p.x + (q.x - p.x) * f, z: p.z + (q.z - p.z) * f, h: L });
        }
      }
      if (cross.length !== 2) continue;
      // Uphill direction from the triangle gradient.
      const [A, B, Cc] = vs;
      const e1x = B.x - A.x, e1z = B.z - A.z, e1h = B.h - A.h;
      const e2x = Cc.x - A.x, e2z = Cc.z - A.z, e2h = Cc.h - A.h;
      const det = e1x * e2z - e2x * e1z;
      if (Math.abs(det) < 1e-9) continue;
      const gxv = (e1h * e2z - e2h * e1z) / det;
      const gzv = (e2h * e1x - e1h * e2x) / det;
      const gl = Math.hypot(gxv, gzv) || 1;
      const ux = gxv / gl;
      const uz = gzv / gl;
      let [p, q] = cross;
      // Order so the face normal points downhill: (q - p) × up should point to -uphill.
      if ((q.x - p.x) * -uz - (q.z - p.z) * -ux > 0) [p, q] = [q, p];
      const y0 = L - 0.6;
      const y1 = L + step + LIFT + 0.14;
      walls.color(wallStone[(((k + Math.floor(p.x * 0.05)) % 3) + 3) % 3]);
      const o = 0.12; // front face slightly proud of the contour
      pa.set(p.x - ux * o, y0, p.z - uz * o);
      pb.set(q.x - ux * o, y0, q.z - uz * o);
      pc.set(q.x - ux * o, y1, q.z - uz * o);
      pd.set(p.x - ux * o, y1, p.z - uz * o);
      walls.quad(pa, pd, pc, pb, 1);
      // Coping on top.
      walls.color("#d8ccb0");
      const back = 0.45;
      const a2 = new THREE.Vector3(p.x + ux * back, y1, p.z + uz * back);
      const b2 = new THREE.Vector3(q.x + ux * back, y1, q.z + uz * back);
      walls.quad(pd, a2, b2, pc, 0);
    }
  }

  // Boundary skirts: drop the edge of the terraced area down to the terrain.
  const edgeCount = new Map<string, number>();
  const ekey = (a: number, c: number) => (a < c ? `${a}_${c}` : `${c}_${a}`);
  for (const t of tris) for (let e = 0; e < 3; e++) {
    const k = ekey(t[e], t[(e + 1) % 3]);
    edgeCount.set(k, (edgeCount.get(k) ?? 0) + 1);
  }
  for (const t of tris) {
    // Triangle centroid tells us which side is "inside".
    const cx = (vx(t[0]) + vx(t[1]) + vx(t[2])) / 3;
    const cz = (vz(t[0]) + vz(t[1]) + vz(t[2])) / 3;
    for (let e = 0; e < 3; e++) {
      const ia = t[e];
      const ib = t[(e + 1) % 3];
      if (edgeCount.get(ekey(ia, ib)) !== 1) continue;
      const A = { x: vx(ia), z: vz(ia), h: H[ia] };
      const B = { x: vx(ib), z: vz(ib), h: H[ib] };
      // Split at contour crossings so each piece has one bench level.
      const ts = [0, 1];
      const lo = Math.min(A.h, B.h);
      const hi = Math.max(A.h, B.h);
      for (let k = Math.floor(lo / step) + 1; k * step < hi; k++) ts.push((k * step - A.h) / (B.h - A.h));
      ts.sort((m, n) => m - n);
      // Outward normal check: inside = centroid side.
      const nxv = -(B.z - A.z);
      const nzv = B.x - A.x;
      const inwardPositive = (cx - A.x) * nxv + (cz - A.z) * nzv > 0;
      for (let s = 0; s < ts.length - 1; s++) {
        const t0 = ts[s];
        const t1 = ts[s + 1];
        if (t1 - t0 < 1e-4) continue;
        const hm = A.h + (B.h - A.h) * ((t0 + t1) / 2);
        const top = level(hm) + LIFT + 0.14;
        const P = (f: number) => ({ x: A.x + (B.x - A.x) * f, z: A.z + (B.z - A.z) * f, h: A.h + (B.h - A.h) * f });
        const p0 = P(t0);
        const p1 = P(t1);
        walls.color(wallStone[1]);
        pa.set(p0.x, p0.h - 0.5, p0.z);
        pb.set(p1.x, p1.h - 0.5, p1.z);
        pc.set(p1.x, top, p1.z);
        pd.set(p0.x, top, p0.z);
        if (inwardPositive) walls.quad(pa, pd, pc, pb, 1);
        else walls.quad(pa, pb, pc, pd, 1);
      }
    }
  }

  // Surface mesh: stripes (rows) painted in the shader from `aRow`.
  const surfGeo = surf.geometry();
  surfGeo.setAttribute("aRow", new THREE.Float32BufferAttribute(surfRow, 1));
  const surfMat = toonVertexColors({ thickness: 0 });
  surfMat.polygonOffset = true;
  surfMat.polygonOffsetFactor = -1;
  surfMat.polygonOffsetUnits = -2;
  addShaderPatch(surfMat, {
    key: "fh-vine-stripes",
    apply(shader) {
      shader.uniforms.uFhSoil = { value: SOIL };
      shader.uniforms.uFhGrass = { value: GRASS };
      shader.uniforms.uFhCanopy = { value: CANOPY_FAR };
      shader.uniforms.uFhFar = { value: new THREE.Vector2(stripRange * 0.75, stripRange) };
      shader.vertexShader = shader.vertexShader
        .replace("void main() {", "attribute float aRow;\nvarying float vFhRow;\nvarying vec3 vFhW;\nvoid main() {")
        .replace("#include <project_vertex>", "#include <project_vertex>\nvFhRow = aRow;\nvFhW = (modelMatrix * vec4(transformed, 1.0)).xyz;");
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "void main() {",
          "uniform vec3 uFhSoil;\nuniform vec3 uFhGrass;\nuniform vec3 uFhCanopy;\nuniform vec2 uFhFar;\nvarying float vFhRow;\nvarying vec3 vFhW;\nvoid main() {"
        )
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
{
  float f = abs(fract(vFhRow) - 0.5);
  float w = max(fwidth(vFhRow), 1e-4);
  float row = 1.0 - smoothstep(0.2 - w, 0.2 + w, f);
  float far = smoothstep(uFhFar.x, uFhFar.y, distance(cameraPosition, vFhW));
  vec3 rowCol = mix(uFhSoil, uFhCanopy, far);
  float wob = sin(vFhW.x * 0.37 + vFhW.z * 0.23) * 0.04;
  diffuseColor.rgb = mix(uFhGrass * (1.0 + wob), rowCol, row);
}`
        );
    },
  });
  root.add(Object.assign(new THREE.Mesh(surfGeo, surfMat), { receiveShadow: true, name: "vineyard-ground" }));

  // ------------------------------------------------------------- vine rows
  type Seg = { x: number; z: number; y: number; yaw: number };
  const segs: Seg[] = [];
  const kMin = Math.floor(Math.min(...Array.from(H)) / step);
  const kMax = Math.ceil(Math.max(...Array.from(H)) / step);
  const hasNb = (x: number, z: number) => {
    // Keep rows a little inside the boundary.
    for (const [dx, dz] of [[1.6, 0], [-1.6, 0], [0, 1.6], [0, -1.6]]) {
      if (!pointInPolygon(x + dx, z + dz, poly)) return false;
      for (const p of clear) if (distToPath(x + dx, z + dz, p) < clearance + 1) return false;
    }
    return true;
  };
  for (let k = kMin; k <= kMax; k++) {
    for (let r = 0; r < rowsPerBench; r++) {
      const iso = (k - 1) * step + ((r + 0.5) / rowsPerBench) * step;
      const yb = k * step + LIFT;
      // Marching triangles → segments keyed by grid edge.
      const links = new Map<string, string[]>();
      const pts = new Map<string, XZ>();
      for (const t of tris) {
        const ends: string[] = [];
        for (let e = 0; e < 3; e++) {
          const ia = t[e];
          const ib = t[(e + 1) % 3];
          const ha = H[ia];
          const hb = H[ib];
          if ((ha < iso) !== (hb < iso)) {
            const key = ekey(ia, ib);
            if (!pts.has(key)) {
              const f = (iso - ha) / (hb - ha);
              pts.set(key, { x: vx(ia) + (vx(ib) - vx(ia)) * f, z: vz(ia) + (vz(ib) - vz(ia)) * f });
            }
            ends.push(key);
          }
        }
        if (ends.length === 2) {
          (links.get(ends[0]) ?? links.set(ends[0], []).get(ends[0])!).push(ends[1]);
          (links.get(ends[1]) ?? links.set(ends[1], []).get(ends[1])!).push(ends[0]);
        }
      }
      const seen = new Set<string>();
      const walk = (start: string) => {
        const chain: XZ[] = [];
        let cur: string | undefined = start;
        let prev: string | undefined;
        while (cur && !seen.has(cur)) {
          seen.add(cur);
          chain.push(pts.get(cur)!);
          const nb: string[] = links.get(cur) ?? [];
          const next: string | undefined = nb.find((n) => n !== prev && !seen.has(n));
          prev = cur;
          cur = next;
        }
        return chain;
      };
      // Start from chain ends first, then loops.
      const starts = [...links.keys()].filter((key) => links.get(key)!.length === 1).concat([...links.keys()]);
      for (const s of starts) {
        if (seen.has(s)) continue;
        const chain = walk(s);
        if (chain.length < 2) continue;
        let acc = 0;
        let next = ROW_SEGMENT * 0.5 + 0.4;
        for (let i = 1; i < chain.length; i++) {
          const a = chain[i - 1];
          const c = chain[i];
          const l = Math.hypot(c.x - a.x, c.z - a.z);
          while (next <= acc + l) {
            const f = (next - acc) / l;
            const x = a.x + (c.x - a.x) * f;
            const z = a.z + (c.z - a.z) * f;
            if (hasNb(x, z)) segs.push({ x, z, y: yb, yaw: Math.atan2(-(c.z - a.z), c.x - a.x) });
            next += ROW_SEGMENT;
          }
          acc += l;
        }
      }
    }
  }

  // ------------------------------------------------------------- olives + hut
  const area = polygonArea(poly);
  const olives: { x: number; z: number; y: number; s: number; r: number }[] = [];
  const nOlive = Math.round((area / 10000) * (spec.olivesPerHa ?? 1.5));
  for (let i = 0, tries = 0; olives.length < nOlive && tries < nOlive * 30; tries++) {
    const s = segs[Math.floor(rng() * segs.length)];
    if (!s) break;
    if (olives.some((o) => Math.hypot(o.x - s.x, o.z - s.z) < 25)) continue;
    olives.push({ x: s.x, z: s.z, y: s.y - 0.05, s: 0.9 + rng() * 0.35, r: rng() * Math.PI * 2 });
    i++;
  }
  let hut: { x: number; z: number; y: number; yaw: number } | null = null;
  if (spec.hut !== false && segs.length) {
    let s: { x: number; z: number; y: number; yaw: number } = segs[Math.floor(segs.length * 0.37)];
    if (typeof spec.hut === "object") {
      const hx = spec.hut.x;
      const hz = spec.hut.z;
      s = { x: hx, z: hz, y: level(ctx.heightAt(hx, hz)) + LIFT, yaw: 0 };
      let best = Infinity;
      for (const g of segs) {
        const d = Math.hypot(g.x - hx, g.z - hz);
        if (d < best) {
          best = d;
          s.yaw = g.yaw;
        }
      }
    }
    hut = s;
  }
  const keep = segs.filter(
    (s) => !olives.some((o) => Math.hypot(o.x - s.x, o.z - s.z) < 3.2) && !(hut && Math.hypot(hut.x - s.x, hut.z - s.z) < 6)
  );

  // Hut (stone, terracotta roof) — merged into the wall mesh.
  const hutParts: THREE.BufferGeometry[] = [];
  if (hut) {
    const ry = level(ctx.heightAt(hut.x, hut.z));
    const parts = [
      masonry(pbox(3.6, 3.2, 3, "#c8b693", 0, -1, 0), 1),
      paint(new THREE.BoxGeometry(0.9, 1.7, 0.1).translate(0, 0.85 + 0, 1.51), "#7a4b2a"),
      pbox(0.5, 0.45, 0.08, "#2c2a30", 1.1, 1.2, 1.51),
      pbox(0.62, 0.08, 0.14, "#e2d6bc", 1.1, 1.17, 1.53),
      rbox(4.2, 0.18, 3.6, "#b8503a", 0, 2.2, 0, 0.04),
    ];
    const roof = new THREE.ConeGeometry(2.9, 1.3, 4).rotateY(Math.PI / 4);
    roof.scale(1, 1, 0.86);
    parts.push(paint(roof.translate(0, 2.38 + 0.65, 0), "#d0583c"));
    parts.push(pbox(0.5, 0.5, 0.5, "#c8b693", 1.2, 2.6, -0.6));
    for (const p of parts) hutParts.push(yawAt(p, hut.x, ry + LIFT, hut.z, hut.yaw + Math.PI / 2));
    // Barrel by the door.
    hutParts.push(yawAt(pcyl(0.35, 0.35, 0.8, "#8a5a34", 1.3, 0, 1.9, 10), hut.x, ry + LIFT, hut.z, hut.yaw + Math.PI / 2));
  }
  const wallGeo = mergeVC([walls.geometry(), ...hutParts]);
  root.add(Object.assign(new THREE.Mesh(wallGeo, masonryMaterial()), { castShadow: true, receiveShadow: true, name: "vineyard-walls" }));

  // Near vines: instanced full segments, rebuilt around the camera.
  const vr = vineRow();
  const vineGeo = bakeSway(vr.hi, 0.7, 1.5, 0.08);
  const vineMat = floraMaterial("ground", { range: hiRange, mode: "hi" });
  const vines = new THREE.InstancedMesh(vineGeo, vineMat, Math.max(1, Math.min(keep.length, 4000)));
  vines.count = 0;
  vines.castShadow = true;
  vines.receiveShadow = true;
  vines.customDepthMaterial = windDepthMaterial();
  vines.frustumCulled = false;
  vines.name = "vineyard-vines";
  root.add(vines);
  const mats = keep.map((s) => new THREE.Matrix4().compose(new THREE.Vector3(s.x, s.y, s.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), s.yaw), new THREE.Vector3(1, 1, 1)));
  vr.lo.dispose();

  // Mid LOD: canopy strips (one merged mesh), hidden per segment inside hiRange.
  const strips = new Soup();
  const seg = new Float32Array(keep.length * 18 * 2);
  const half = ROW_SEGMENT / 2;
  const cA = new THREE.Color("#3f8a2e");
  const cB = new THREE.Color("#7fbf48");
  let si = 0;
  for (const s of keep) {
    const cx = Math.cos(s.yaw);
    const cz = -Math.sin(s.yaw);
    const px = -cz; // across-row
    const pz = cx;
    const P = (al: number, ac: number, y: number) => new THREE.Vector3(s.x + cx * al + px * ac, s.y + y, s.z + cz * al + pz * ac);
    const a0 = P(-half, -0.32, 0.65), a1 = P(half, -0.32, 0.65), a2 = P(half, 0.32, 0.65), a3 = P(-half, 0.32, 0.65);
    const t0 = P(-half, -0.22, 1.45), t1 = P(half, -0.22, 1.45), t2 = P(half, 0.22, 1.45), t3 = P(-half, 0.22, 1.45);
    strips.tri(a0, t1, a1, 0, cA, cB, cA);
    strips.tri(a0, t0, t1, 0, cA, cB, cB);
    strips.tri(a2, t3, a3, 0, cA, cB, cA);
    strips.tri(a2, t2, t3, 0, cA, cB, cB);
    strips.tri(t0, t3, t2, 0, cB, cB, cB);
    strips.tri(t0, t2, t1, 0, cB, cB, cB);
    for (let v = 0; v < 18; v++) {
      seg[si++] = s.x;
      seg[si++] = s.z;
    }
  }
  const stripGeo = strips.geometry();
  stripGeo.setAttribute("aSeg", new THREE.BufferAttribute(seg, 2));
  const stripMat = toonVertexColors({ thickness: 0 });
  addShaderPatch(stripMat, {
    key: "fh-vine-strips",
    apply(shader) {
      shader.uniforms.uFloraCam = floraCamUniform;
      shader.uniforms.uFhRange = { value: new THREE.Vector2(hiRange, stripRange) };
      shader.vertexShader = shader.vertexShader
        .replace("void main() {", "attribute vec2 aSeg;\nuniform vec2 uFloraCam;\nuniform vec2 uFhRange;\nvoid main() {")
        .replace(
          "#include <project_vertex>",
          "#include <project_vertex>\n{ float d = distance(aSeg, uFloraCam); if (d < uFhRange.x || d > uFhRange.y) gl_Position = vec4(0.0, 0.0, 2.0, 1.0); }"
        );
    },
  });
  const stripMesh = new THREE.Mesh(stripGeo, stripMat);
  stripMesh.name = "vineyard-strips";
  stripMesh.receiveShadow = true;
  root.add(stripMesh);

  // Olives (instanced, swaying).
  if (olives.length) {
    addKitTrees("vineyard", olives.map((o) => ({ x: o.x, z: o.z, r: 2.4 * o.s })));
    const ot = oliveTree();
    const og = bakeSway(ot.hi, ot.canopyBase, ot.height, 0.22);
    ot.lo.dispose();
    const om = new THREE.InstancedMesh(og, floraMaterial("tree"), olives.length);
    olives.forEach((o, i) =>
      om.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(o.x, o.y, o.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), o.r), new THREE.Vector3(o.s, o.s, o.s)))
    );
    om.castShadow = true;
    om.receiveShadow = true;
    om.customDepthMaterial = windDepthMaterial();
    om.name = "vineyard-olives";
    om.computeBoundingSphere();
    root.add(om);
  }

  // ------------------------------------------------------------- update
  const last = new THREE.Vector2(Infinity, Infinity);
  const cellSize = 32;
  const buckets = new Map<string, number[]>();
  keep.forEach((s, i) => {
    const key = `${Math.floor(s.x / cellSize)},${Math.floor(s.z / cellSize)}`;
    (buckets.get(key) ?? buckets.set(key, []).get(key)!).push(i);
  });
  const reach = hiRange + 24;
  const refill = (cx: number, cz: number) => {
    let n = 0;
    const r = Math.ceil(reach / cellSize);
    const bx = Math.floor(cx / cellSize);
    const bz = Math.floor(cz / cellSize);
    for (let dz = -r; dz <= r; dz++)
      for (let dx = -r; dx <= r; dx++) {
        const list = buckets.get(`${bx + dx},${bz + dz}`);
        if (!list) continue;
        for (const i of list) {
          if (n >= vines.instanceMatrix.count) break;
          const s = keep[i];
          if (Math.hypot(s.x - cx, s.z - cz) > reach) continue;
          vines.setMatrixAt(n++, mats[i]);
        }
      }
    vines.count = n;
    vines.instanceMatrix.needsUpdate = true;
  };
  const update = (_time: number, camera: THREE.Vector3) => {
    floraCamUniform.value.set(camera.x, camera.z);
    if (Math.hypot(camera.x - last.x, camera.z - last.y) > 12) {
      last.set(camera.x, camera.z);
      refill(camera.x, camera.z);
    }
  };

  const build = finish(root, update, [surfMat, stripMat]);
  build.stats = {
    drawCalls: build.stats!.drawCalls,
    // Near vines are budgeted at their cap (only a camera-sized patch is ever drawn).
    triangles: build.stats!.triangles + Math.min(keep.length, 600) * (vineGeo.attributes.position.count / 3),
  };
  root.userData.vineSegments = keep.length;
  root.userData.rowsPerBench = rowsPerBench;
  return build;
}
