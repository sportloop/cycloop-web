import * as THREE from "three";
import { getWorld, SEA_LEVEL } from "../world/island";
import { mainlandKitFactories } from "../render/mainlandKits";
import { roadDistanceOf } from "../render/roadClearance";
import { isSteps } from "../render/mainland/steps";
import { createMainlandScatter } from "../render/workers/mainlandScatter";
import { TREE_SHAPE } from "../render/flora";

/**
 * Dev-only inspection of every built mainland kit for floating and buried
 * pieces: `await __cycloopPropAudit()` in the console of /ride (dev), or
 * `node /tmp/cycloop/propaudit.mjs` (see worldAudit.ts for the road one).
 *
 * Each kit's drawn geometry is split into pieces (connected by shared vertex
 * positions; each instance of an instanced mesh is one piece). Pieces whose
 * boxes touch are one object. An object is grounded if any of its vertices
 * comes within `FLOAT` m of the ground under it (drawn terrain, the sea, or a
 * road surface), or if it is a large surface itself (water, decks, plazas);
 * otherwise it floats. A buried object is more under the ground than above
 * it, by over `BURY` m.
 */

export type PropHit = {
  kit: string;
  kind: "floating" | "buried";
  /** Mesh name(s) of the object's pieces. */
  mesh: string;
  /** Gap to the ground (floating) or depth under it (buried), m. */
  gap: number;
  /** Object size (m). */
  size: [number, number, number];
  x: number;
  y: number;
  z: number;
  /** Nearest road edge and distance along it (for finding it on a route). */
  edge?: string;
  s?: number;
  /** World box of the object. */
  box: [number, number, number, number, number, number];
};

const FLOAT = 0.4;
const BURY = 1.5;
/** Pieces this big in plan are surfaces (water, decks, plazas), not props. */
const SURFACE_AREA = 200;
/** Boxes closer than this touch. */
const TOUCH = 0.25;
const CELL = 8;

type Piece = { mesh: string; min: THREE.Vector3; max: THREE.Vector3; gap: number; above: number; depth: number; surface: boolean };
/** Meant to be in the air or under the surface: birds, particles, falling water. */
const AIRBORNE = /gull|bird|steam|spray|mist|smoke|spark|cloud|falls-|torrent|flame|ember/;
/** Kit meshes that are a water surface. */
const WATER = /water/;

export async function auditProps(filter = ""): Promise<{ hits: PropHit[]; failed: string[]; kits: number; pieces: number }> {
  const world = getWorld();
  const scatter = createMainlandScatter(world, TREE_SHAPE);
  const roadDistance = roadDistanceOf(world);
  /** Ground under (x, z): drawn terrain, the sea, or the road surface where there's a road. */
  const ground = (x: number, z: number, y: number) => {
    const g = Math.max(scatter.surface(x, z), SEA_LEVEL);
    if (y - g <= FLOAT) return g;
    let best = g;
    for (const r of world.traffic.roadsNear(x, z, 0.5)) {
      const L = world.roads.edge(r.id)?.line;
      if (!L) continue;
      const i = Math.min(L.count - 1, Math.max(0, Math.round(r.s / L.step)));
      if (L.ys[i] > best) best = L.ys[i];
    }
    const loop = world.route.nearest(x, z, 5);
    if (loop) best = Math.max(best, world.route.elevations[loop.index]);
    return best;
  };

  const v = new THREE.Vector3();
  const w = new THREE.Vector3();
  const u = new THREE.Vector3();
  const failed: string[] = [];
  const hits: PropHit[] = [];
  let total = 0;

  type Raw = { mesh: string; pos: THREE.BufferAttribute; verts: number[]; tris?: number[]; m: THREE.Matrix4; min: THREE.Vector3; max: THREE.Vector3 };
  // Large surfaces (water, decks, plazas, pavements, crusts) of every kit are ground for what stands on
  // them (props often stand on another kit's pavement): their tops, rasterised in a first pass.
  // Every surface height in each 1 m cell (not just the highest: a railing over a walkway mustn't hide it).
  const top = new Map<number, number[]>();
  /** Highest kit water surface (river, canal, reservoir) in each cell. */
  const wet = new Map<number, number>();
  const tkey = (x: number, z: number) => (Math.floor(x) + 40000) * 80000 + (Math.floor(z) + 40000);
  const piecesOf = (root: THREE.Object3D, pass: "surfaces" | "pieces"): Piece[] => {
    root.updateMatrixWorld(true);
    const raw: Raw[] = [];
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      // Hidden meshes too: LOD-hidden poles still hold up their (always shown) lanterns.
      if (!mesh.isMesh) return;
      const pos = mesh.geometry.attributes.position as THREE.BufferAttribute | undefined;
      if (!pos) return;
      const name = mesh.name || mesh.parent?.name || "?";
      if (AIRBORNE.test(name)) return;
      // Kits mark what they move every frame (a yacht crossing the harbour,
      // parked at the origin until then): `userData.auditSkip = "why"`.
      for (let a: THREE.Object3D | null = o; a; a = a.parent) if (a.userData.auditSkip) return;
      const box = (verts: number[], m: THREE.Matrix4) => {
        const min = new THREE.Vector3(Infinity, Infinity, Infinity);
        const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
        for (const k of verts) {
          v.fromBufferAttribute(pos, k).applyMatrix4(m);
          min.min(v);
          max.max(v);
        }
        return { min, max };
      };
      const batch = o as THREE.BatchedMesh;
      if (batch.isBatchedMesh) {
        // Each instance: its geometry's vertex range under its own matrix (the
        // packed geometry itself sits at the origin).
        const range = { vertexStart: 0, vertexCount: 0 } as ReturnType<THREE.BatchedMesh["getGeometryRangeAt"]>;
        for (let i = 0; i < batch.maxInstanceCount; i += 1) {
          let gid: number;
          try {
            gid = batch.getGeometryIdAt(i);
          } catch {
            continue;
          }
          if (gid < 0) continue;
          batch.getGeometryRangeAt(gid, range);
          const verts = Array.from({ length: range.vertexCount }, (_, k) => range.vertexStart + k);
          const m = new THREE.Matrix4();
          batch.getMatrixAt(i, m);
          m.premultiply(batch.matrixWorld);
          raw.push({ mesh: name, pos, verts, m, ...box(verts, m) });
        }
        return;
      }
      const inst = o as THREE.InstancedMesh;
      if (inst.isInstancedMesh) {
        const all = Array.from({ length: pos.count }, (_, k) => k);
        for (let i = 0; i < inst.count; i += 1) {
          const m = new THREE.Matrix4();
          inst.getMatrixAt(i, m);
          m.premultiply(inst.matrixWorld);
          raw.push({ mesh: name, pos, verts: all, m, ...box(all, m) });
        }
        return;
      }
      for (const c of components(mesh.geometry)) raw.push({ mesh: name, pos, verts: c.verts, tris: c.tris, m: mesh.matrixWorld, ...box(c.verts, mesh.matrixWorld) });
    });

    const isSurface = (r: Raw) => (r.max.x - r.min.x) * (r.max.z - r.min.z) > SURFACE_AREA;
    for (const r of raw) {
      if (pass !== "surfaces" || !isSurface(r) || !r.tris) continue;
      for (let t = 0; t + 2 < r.tris.length; t += 3) {
        v.fromBufferAttribute(r.pos, r.tris[t]).applyMatrix4(r.m);
        w.fromBufferAttribute(r.pos, r.tris[t + 1]).applyMatrix4(r.m);
        u.fromBufferAttribute(r.pos, r.tris[t + 2]).applyMatrix4(r.m);
        const size = Math.max(v.distanceTo(w), w.distanceTo(u), u.distanceTo(v));
        const k = Math.min(60, Math.max(1, Math.ceil(size / 0.8)));
        for (let i = 0; i <= k; i += 1)
          for (let j = 0; j <= k - i; j += 1) {
            const a = i / k;
            const b = j / k;
            const x = v.x + (w.x - v.x) * a + (u.x - v.x) * b;
            const y = v.y + (w.y - v.y) * a + (u.y - v.y) * b;
            const z = v.z + (w.z - v.z) * a + (u.z - v.z) * b;
            const key = tkey(x, z);
            if (WATER.test(r.mesh) && !(y <= (wet.get(key) ?? -Infinity))) wet.set(key, y);
            const hs = top.get(key);
            if (!hs) top.set(key, [y]);
            else {
              const i = hs.findIndex((h) => Math.abs(h - y) < 0.1);
              if (i < 0) hs.push(y);
              else if (y > hs[i]) hs[i] = y;
            }
          }
      }
    }
    if (pass === "surfaces") return [];
    /** Clearance to what's under (x, y, z): terrain / sea / road, or a kit surface it stands on. */
    const clearance = (x: number, y: number, z: number) => {
      let d = y - ground(x, z, y);
      if (d > FLOAT) {
        for (const h of top.get(tkey(x, z)) ?? []) if (y >= h - 0.3) d = Math.min(d, y - h);
        // Under a kit's water the gap can't be seen (reeds rooted in a river, piles).
        const wl = wet.get(tkey(x, z));
        if (wl !== undefined && y <= wl + 0.05) d = Math.min(d, 0);
      }
      return d;
    };

    const out: Piece[] = [];
    for (const r of raw) {
      const p: Piece = { mesh: r.mesh, min: r.min, max: r.max, gap: Infinity, above: -Infinity, depth: 0, surface: isSurface(r) };
      const stride = Math.max(1, Math.floor(r.verts.length / 400));
      for (let k = 0; k < r.verts.length; k += stride) {
        v.fromBufferAttribute(r.pos, r.verts[k]).applyMatrix4(r.m);
        p.gap = Math.min(p.gap, clearance(v.x, v.y, v.z));
        const t = v.y - scatter.surface(v.x, v.z);
        p.above = Math.max(p.above, t);
        p.depth = Math.max(p.depth, -t);
      }
      out.push(p);
    }
    return out;
  };

  const kits = mainlandKitFactories(world).filter((k) => k.id.includes(filter));
  const build = (f: (typeof kits)[number], seed: number) => {
    let k = f.build({ heightAt: scatter.surface, roadDistance, seed });
    if (isSteps(k)) {
      const steps = k;
      for (;;) {
        const r = steps.next();
        if (r.done) {
          k = r.value;
          break;
        }
      }
    }
    k.update?.(0, new THREE.Vector3(f.at?.x ?? 0, 100, f.at?.z ?? 0));
    return k;
  };
  // Pass 1: every kit's surfaces (all kits, so a filtered run still sees the pavements under it).
  {
    let seed = 1;
    for (const f of mainlandKitFactories(world)) {
      try {
        const k = build(f, 9000 + seed++);
        piecesOf(k.object, "surfaces");
        k.dispose();
      } catch {
        /* reported in pass 2 */
      }
      await new Promise((r) => setTimeout(r));
    }
  }
  let seed = 1;
  const seeds = new Map(mainlandKitFactories(world).map((f, i) => [f.id, 9000 + 1 + i]));
  for (const f of kits) {
    try {
      const k = build(f, seeds.get(f.id) ?? 9000 + seed++);
      const pieces = piecesOf(k.object, "pieces");
      total += pieces.length;
      for (const o of objects(pieces)) {
        const size: [number, number, number] = [o.max.x - o.min.x, o.max.y - o.min.y, o.max.z - o.min.z].map((n) => +n.toFixed(1)) as [number, number, number];
        const at = { x: Math.round((o.min.x + o.max.x) / 2), y: Math.round(o.min.y * 10) / 10, z: Math.round((o.min.z + o.max.z) / 2) };
        const big = Math.max(size[0], size[1], size[2]) > 40;
        // Buried: sunk over BURY m and barely showing (part-sunk rocks and plinths are meant to be).
        const kind = o.gap > FLOAT ? "floating" : !big && o.depth > BURY && o.above < 0.6 ? "buried" : null;
        if (!kind) continue;
        const near = world.traffic.roadsNear(at.x, at.z, 60).sort((a, b) => a.edge - b.edge)[0];
        const box = [o.min.x, o.min.y, o.min.z, o.max.x, o.max.y, o.max.z].map((n) => Math.round(n * 10) / 10) as PropHit["box"];
        hits.push({ kit: f.id, kind, mesh: o.mesh, gap: +(kind === "floating" ? o.gap : o.depth).toFixed(2), size, ...at, edge: near?.id, s: near ? Math.round(near.s) : undefined, box });
      }
      k.dispose();
    } catch (err) {
      failed.push(`${f.id}: ${(err as Error).message}`);
    }
    await new Promise((r) => setTimeout(r));
  }
  return { hits: hits.sort((a, b) => b.gap - a.gap), failed, kits: kits.length, pieces: total };
}

/** Vertex index lists of a geometry's connected pieces (vertices joined by triangles or a shared position). */
function components(g: THREE.BufferGeometry): { verts: number[]; tris: number[] }[] {
  const pos = g.attributes.position;
  const n = pos.count;
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i += 1) parent[i] = i;
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const join = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  const seen = new Map<string, number>();
  for (let i = 0; i < n; i += 1) {
    const key = `${Math.round(pos.getX(i) * 100)},${Math.round(pos.getY(i) * 100)},${Math.round(pos.getZ(i) * 100)}`;
    const j = seen.get(key);
    if (j === undefined) seen.set(key, i);
    else join(i, j);
  }
  const idx = g.index;
  const range = g.drawRange;
  const count = Math.min(idx ? idx.count : n, range.start + range.count);
  const used = new Uint8Array(n);
  const tris: number[] = [];
  for (let t = range.start; t + 2 < count; t += 3) {
    const a = idx ? idx.getX(t) : t;
    const b = idx ? idx.getX(t + 1) : t + 1;
    const c = idx ? idx.getX(t + 2) : t + 2;
    join(a, b);
    join(b, c);
    used[a] = used[b] = used[c] = 1;
    tris.push(a, b, c);
  }
  const groups = new Map<number, { verts: number[]; tris: number[] }>();
  for (let i = 0; i < n; i += 1) {
    if (!used[i]) continue;
    const r = find(i);
    const e = groups.get(r);
    if (e) e.verts.push(i);
    else groups.set(r, { verts: [i], tris: [] });
  }
  for (let t = 0; t < tris.length; t += 3) groups.get(find(tris[t]))!.tris.push(tris[t], tris[t + 1], tris[t + 2]);
  return [...groups.values()];
}

/** Pieces whose boxes touch, merged into objects (grounded if any piece is). */
function objects(pieces: Piece[]) {
  const n = pieces.length;
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i += 1) parent[i] = i;
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const grid = new Map<number, number[]>();
  const key = (i: number, j: number) => (i + 30000) * 60000 + (j + 30000);
  for (let p = 0; p < n; p += 1) {
    const { min, max } = pieces[p];
    const i0 = Math.floor((min.x - TOUCH) / CELL);
    const i1 = Math.floor((max.x + TOUCH) / CELL);
    const j0 = Math.floor((min.z - TOUCH) / CELL);
    const j1 = Math.floor((max.z + TOUCH) / CELL);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 2500) continue; // huge (terrain-scale) pieces: no contacts
    const near = new Set<number>();
    for (let i = i0; i <= i1; i += 1)
      for (let j = j0; j <= j1; j += 1) {
        const k = key(i, j);
        const list = grid.get(k);
        if (list) for (const q of list) near.add(q);
        if (list) list.push(p);
        else grid.set(k, [p]);
      }
    for (const q of near) {
      const a = pieces[p];
      const b = pieces[q];
      if (a.min.x - TOUCH > b.max.x || b.min.x - TOUCH > a.max.x) continue;
      if (a.min.y - TOUCH > b.max.y || b.min.y - TOUCH > a.max.y) continue;
      if (a.min.z - TOUCH > b.max.z || b.min.z - TOUCH > a.max.z) continue;
      const ra = find(p);
      const rb = find(q);
      if (ra !== rb) parent[ra] = rb;
    }
  }
  const out = new Map<number, { mesh: Set<string>; min: THREE.Vector3; max: THREE.Vector3; gap: number; above: number; depth: number }>();
  for (let p = 0; p < n; p += 1) {
    const a = pieces[p];
    const r = find(p);
    const surface = a.surface;
    let o = out.get(r);
    if (!o) out.set(r, (o = { mesh: new Set(), min: a.min.clone(), max: a.max.clone(), gap: Infinity, above: -Infinity, depth: 0 }));
    o.mesh.add(a.mesh);
    o.min.min(a.min);
    o.max.max(a.max);
    o.gap = Math.min(o.gap, surface ? 0 : a.gap);
    o.above = Math.max(o.above, a.above);
    o.depth = Math.max(o.depth, a.depth);
  }
  return [...out.values()].map((o) => ({ ...o, mesh: [...o.mesh].slice(0, 4).join("+") }));
}

/** Dev: outline boxes in the scene (magenta), to find audit hits on screen. Returns a remover. */
export function markBoxes(scene: THREE.Object3D, boxes: [number, number, number, number, number, number][]) {
  const group = new THREE.Group();
  group.name = "prop-audit-marks";
  const mat = new THREE.LineBasicMaterial({ color: 0xff00ff, depthTest: false });
  for (const [x0, y0, z0, x1, y1, z1] of boxes) {
    const g = new THREE.EdgesGeometry(new THREE.BoxGeometry(Math.max(0.05, x1 - x0) + 0.1, Math.max(0.05, y1 - y0) + 0.1, Math.max(0.05, z1 - z0) + 0.1));
    const l = new THREE.LineSegments(g, mat);
    l.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    l.renderOrder = 999;
    group.add(l);
  }
  group.updateMatrixWorld(true);
  scene.add(group);
  return () => scene.remove(group);
}
