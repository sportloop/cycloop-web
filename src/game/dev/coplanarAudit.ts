import * as THREE from "three";
import { getWorld, SEA_LEVEL } from "../world/island";
import { mainlandKitFactories } from "../render/mainlandKits";
import { roadDistanceOf } from "../render/roadClearance";
import { isSteps } from "../render/mainland/steps";
import { createMainlandScatter } from "../render/workers/mainlandScatter";
import type { KitBuild } from "../render/mainland/types";
import { createRoadNetwork } from "../render/roads";
import { flushStats } from "../render/mainland/flush";
import { clusterPairs, coplanarPairs, TriSet, visibleFight, type CoplanarPair, type Side } from "./coplanar";

/**
 * Dev audit for z-fighting: `await __cycloopCoplanarAudit()` in the console
 * of /ride (dev), or `node /tmp/cycloop/zaudit.mjs [filter]`. Builds every
 * mainland kit (like the prop audit) and finds coplanar overlapping faces
 * (dev/coplanar.ts) that draw different pixels on the same depth layer:
 *
 * - inside a kit (two of its parts sharing a face: a plaque flush on a wall,
 *   a plate flush on a deck, a doubled face);
 * - between kits whose boxes overlap (a kit's slab flush on another's plaza);
 * - against the road network's meshes (passed in from the running game; a
 *   kit deck flush with the asphalt) and the drawn terrain (a decal lying on
 *   the ground within `gap`).
 *
 * Each kit is audited twice, with the camera at the kit and 3 km away, so
 * both its near and far level of detail count (but never a near part
 * against a far proxy: they're never shown together). A hit is a cluster of
 * fighting triangle pairs; `coincident` ones (planes within 5 mm) flicker
 * even with the reversed float depth buffer, `close` ones only at range or
 * on a 24-bit depth fallback. Same-look overlaps (exact duplicates, a face
 * doubled by two touching boxes) are counted, not listed: they can't be seen.
 */

export type CoplanarHit = {
  /** Kit (or "kitA × kitB", or "kit × road", "kit × terrain"). */
  kit: string;
  /** Mesh names of the two sides. */
  mesh: string;
  /** "coincident" (planes within 5 mm), else "close". */
  kind: "coincident" | "close";
  /** Overlap area (m²) and the planes' largest separation (m). */
  area: number;
  gap: number;
  /** Triangle pairs in the cluster. */
  pairs: number;
  x: number;
  y: number;
  z: number;
  /** Nearest road edge and distance along it. */
  edge?: string;
  s?: number;
  /** Distance to that edge (m). */
  d?: number;
  box: [number, number, number, number, number, number];
  /** A sample pair: both triangles' corners (debugging). */
  sample?: number[][];
};

export type CoplanarReport = {
  hits: CoplanarHit[];
  failed: string[];
  kits: number;
  triangles: number;
  /** Same-look coincident pairs (invisible) and exact duplicate triangles among them. */
  hidden: number;
  duplicates: number;
  ms: number;
  timing?: Record<string, number>;
};

/** `roads`: the road meshes to test against (default: the whole network built afresh, where it can be: not in node). */
type Opts = { gap?: number; angle?: number; minArea?: number; roads?: THREE.Object3D | null; segments?: number; terrain?: boolean; cross?: boolean; buildOnly?: boolean };

const COINCIDENT = 0.005;
/** The far camera (LOD proxies) this far from the kit. */
const FAR = 3000;

type Tagged = { set: TriSet; tags: string[]; mask: number[] };

/** Appearance / layer / sidedness keys of materials (stable for one audit). */
class Looks {
  private ids = new Map<THREE.Material, number>();
  id(m: THREE.Material) {
    let i = this.ids.get(m);
    if (i === undefined) this.ids.set(m, (i = this.ids.size + 1));
    return i;
  }
}

const colKey = (r: number, g: number, b: number) => (Math.round(r * 63) << 12) | (Math.round(g * 63) << 6) | Math.round(b * 63);

/** Meshes drawn under `root` in its current state (visible all the way up, not skipped). */
function shownMeshes(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const out = new Set<THREE.Object3D>();
  root.traverse((o) => {
    if (!(o as THREE.Mesh).isMesh) return;
    for (let a: THREE.Object3D | null = o; a; a = a.parent) {
      if (!a.visible || a.userData.auditSkip) return;
      if (a === root) break;
    }
    out.add(o);
  });
  return out;
}

/** Triangles of the meshes under `root` with a non-zero `maskOf` (instances included) into `t`. */
function collect(root: THREE.Object3D, label: string, t: Tagged, looks: Looks, maskOf: (o: THREE.Object3D) => number, filter?: (box: THREE.Box3) => boolean) {
  root.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  const tri = new Float64Array(9);
  const m4 = new THREE.Matrix4();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    const mask = mesh.isMesh ? maskOf(o) : 0;
    if (!mask) return;
    const g = mesh.geometry;
    const pos = g.attributes.position as THREE.BufferAttribute | undefined;
    if (!pos) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const mat = mats[0];
    if (!mat || !mat.visible || !mat.colorWrite) return;
    // Blended without depth writes (steam, glow sprites): drawn over whatever is there, never a depth fight.
    if (mat.transparent && !mat.depthWrite) return;
    const name = (mesh.name || mesh.parent?.name || "?");
    const col = g.attributes.color as THREE.BufferAttribute | undefined;
    const mor = g.attributes.aMortar as THREE.BufferAttribute | undefined;
    const base = looks.id(mat) * 4096 * 64;
    const plain = (mat as THREE.MeshToonMaterial).color ? colKey((mat as THREE.MeshToonMaterial).color.r, (mat as THREE.MeshToonMaterial).color.g, (mat as THREE.MeshToonMaterial).color.b) : 0;
    const layer = mat.polygonOffset ? Math.round(mat.polygonOffsetFactor * 1000 + mat.polygonOffsetUnits) : 0;
    const side: Side = mat.side === THREE.DoubleSide ? 2 : mat.side === THREE.BackSide ? 1 : 0;
    const tag = t.tags.length;
    t.tags.push(`${label}|${name}`);
    t.mask.push(mask);
    const idx = g.index;
    const range = g.drawRange;
    const count = Math.min(idx ? idx.count : pos.count, range.start + range.count);
    const matrices: THREE.Matrix4[] = [];
    const inst = o as THREE.InstancedMesh;
    if (inst.isInstancedMesh) {
      // Big instanced crowds (flora, spectators) are organic shapes, never flush faces: skipped.
      if (inst.count * (count / 3) > 60_000) return;
      for (let i = 0; i < inst.count; i += 1) matrices.push(inst.getMatrixAt(i, new THREE.Matrix4()).premultiply(inst.matrixWorld));
    } else if ((o as THREE.BatchedMesh).isBatchedMesh) return;
    else matrices.push(mesh.matrixWorld);
    const box = new THREE.Box3();
    for (const m of matrices) {
      if (filter) {
        if (!g.boundingBox) g.computeBoundingBox();
        if (!filter(box.copy(g.boundingBox!).applyMatrix4(m))) continue;
      }
      const flip = m.determinant() < 0;
      m4.copy(m);
      for (let k = range.start; k + 2 < count; k += 3) {
        let ck = 0;
        let mo = 0;
        for (let c = 0; c < 3; c += 1) {
          const vi = idx ? idx.getX(k + (flip && c ? 3 - c : c)) : k + (flip && c ? 3 - c : c);
          v.fromBufferAttribute(pos, vi).applyMatrix4(m4);
          tri[c * 3] = v.x;
          tri[c * 3 + 1] = v.y;
          tri[c * 3 + 2] = v.z;
          if (c === 0) {
            ck = col ? colKey(col.getX(vi), col.getY(vi), col.getZ(vi)) : plain;
            mo = mor ? Math.round(mor.getX(vi) * 4) : 0;
          }
        }
        t.set.add(tri, 0, tag, base + ck * 8 + mo, layer, side);
      }
    }
  });
}

/** Build a kit to completion with the camera at `cam` (LOD state). */
function buildKit(f: ReturnType<typeof mainlandKitFactories>[number], heightAt: (x: number, z: number) => number, roadDistance: (x: number, z: number) => number, seed: number): KitBuild {
  let k = f.build({ heightAt, roadDistance, seed });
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
  return k as KitBuild;
}

export async function auditCoplanar(filter = "", opts: Opts = {}): Promise<CoplanarReport> {
  const t0 = performance.now();
  const world = getWorld();
  const gap = opts.gap ?? 0.03;
  const scatter = createMainlandScatter(world, {});
  const roadDistance = roadDistanceOf(world);
  const looks = new Looks();
  const kits = mainlandKitFactories(world).filter((k) => k.id.includes(filter));
  const hits: CoplanarHit[] = [];
  const failed: string[] = [];
  let triangles = 0;
  let hidden = 0;
  let duplicates = 0;
  const timing = { build: 0, collect: 0, pairs: 0, terrain: 0, cross: 0 };
  const flushTiming = () => ({ flushMs: flushStats.ms, flushGrown: flushStats.grown, flushTris: flushStats.triangles, flushStep: flushStats.step, flushPrep: flushStats.phase[0], flushBroad: flushStats.phase[1], flushScan: flushStats.phase[2], flushLift: flushStats.phase[3] });
  if (opts.buildOnly) {
    // Build cost only (the merges' flush resolution included): no detection.
    for (const f of kits) {
      const tb = performance.now();
      try {
        buildKit(f, scatter.surface, roadDistance, 9000).dispose();
      } catch {
        failed.push(f.id);
      }
      timing.build += performance.now() - tb;
      await new Promise((r) => setTimeout(r));
    }
    return { hits, failed, kits: kits.length, triangles, hidden, duplicates, ms: Math.round(performance.now() - t0), timing: { ...timing, ...flushTiming() } };
  }

  // The road network's triangles, binned by 64 m cell (added to each kit's set where they meet it).
  const ROAD_CELL = 64;
  const roadTris = new Map<number, { t: Tagged; i: number }[]>();
  const roadSet: Tagged = { set: new TriSet(), tags: [], mask: [] };
  let roads = opts.roads;
  if (roads === undefined) {
    try {
      roads = createRoadNetwork(world, 1, opts.segments ?? 360);
    } catch {
      roads = null;
    }
  }
  if (roads) {
    // Generic bridge decks a kit replaces are hidden in the game (mainlandScene: a factory's `hides`).
    const hidden = new Set(mainlandKitFactories(world).flatMap((f) => f.hides ?? []));
    roads.traverse((o) => {
      if (hidden.has(o.name)) o.visible = false;
    });
    const shownOf = shownMeshes(roads);
    collect(roads, "road", roadSet, looks, (o) => (shownOf.has(o) ? 3 : 0));
    const S = roadSet.set;
    for (let i = 0; i < S.n; i += 1) {
      const o = i * 9;
      const x0 = Math.floor(Math.min(S.pos[o], S.pos[o + 3], S.pos[o + 6]) / ROAD_CELL), x1 = Math.floor(Math.max(S.pos[o], S.pos[o + 3], S.pos[o + 6]) / ROAD_CELL);
      const z0 = Math.floor(Math.min(S.pos[o + 2], S.pos[o + 5], S.pos[o + 8]) / ROAD_CELL), z1 = Math.floor(Math.max(S.pos[o + 2], S.pos[o + 5], S.pos[o + 8]) / ROAD_CELL);
      for (let x = x0; x <= x1; x += 1)
        for (let z = z0; z <= z1; z += 1) {
          const k = x * 100003 + z;
          const l = roadTris.get(k);
          if (l) l.push({ t: roadSet, i });
          else roadTris.set(k, [{ t: roadSet, i }]);
        }
    }
  }

  // Cross-kit: every kit's box first (one build each), then the parts of each kit inside another's box.
  type KitBox = { id: string; box: THREE.Box3 };
  const boxes: KitBox[] = [];
  const seeds = new Map(mainlandKitFactories(world).map((f, i) => [f.id, 9000 + 1 + i]));
  if (opts.cross !== false) {
    for (const f of kits) {
      try {
        const k = buildKit(f, scatter.surface, roadDistance, seeds.get(f.id) ?? 9000);
        const box = new THREE.Box3();
        k.object.updateMatrixWorld(true);
        k.object.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh || m.userData.auditSkip) return;
          if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
          box.union(new THREE.Box3().copy(m.geometry.boundingBox!).applyMatrix4(m.matrixWorld));
        });
        boxes.push({ id: f.id, box });
        k.dispose();
      } catch {
        /* reported below */
      }
      await new Promise((r) => setTimeout(r));
    }
  }
  const partners = new Map<string, { id: string; box: THREE.Box3 }[]>();
  for (let a = 0; a < boxes.length; a += 1)
    for (let b = a + 1; b < boxes.length; b += 1) {
      const A = boxes[a].box.clone().expandByScalar(gap);
      if (!A.intersectsBox(boxes[b].box)) continue;
      const box = A.intersect(boxes[b].box.clone().expandByScalar(gap));
      for (const [x, y] of [
        [boxes[a].id, boxes[b].id],
        [boxes[b].id, boxes[a].id],
      ]) {
        const l = partners.get(x);
        if (l) l.push({ id: y, box });
        else partners.set(x, [{ id: y, box }]);
      }
    }
  /** Each kit's parts inside an overlap box (both LOD states), kept for the cross-kit pass. */
  const kept = new Map<string, Tagged>();

  const nearestRoad = (x: number, z: number) => {
    const near = world.traffic.roadsNear(x, z, 80).sort((a, b) => a.edge - b.edge)[0];
    return near ? { edge: near.id, s: Math.round(near.s), d: Math.round(near.edge * 10) / 10 } : {};
  };
  const report = (label: string, t: Tagged, pairs: CoplanarPair[]) => {
    const fights = pairs.filter((p) => {
      if ((t.mask[t.set.tag[p.a]] & t.mask[t.set.tag[p.b]]) === 0) return false;
      if (visibleFight(t.set, p)) return true;
      if (p.gap < COINCIDENT) {
        hidden += 1;
        if (p.exact && p.same) duplicates += 1;
      }
      return false;
    });
    for (const c of clusterPairs(fights)) {
      const S = t.set;
      const box = new THREE.Box3();
      let area = 0;
      let g = 0;
      const names = new Set<string>();
      for (const p of c) {
        area += p.area;
        g = Math.max(g, p.gap);
        for (const i of [p.a, p.b]) {
          for (let k = 0; k < 3; k += 1) box.expandByPoint(new THREE.Vector3(S.pos[i * 9 + k * 3], S.pos[i * 9 + k * 3 + 1], S.pos[i * 9 + k * 3 + 2]));
          names.add(t.tags[S.tag[i]]);
        }
      }
      if (area < (opts.minArea ?? 0.01)) continue;
      const kitsIn = [...new Set([...names].map((n) => n.split("|")[0]))];
      const meshes = [...new Set([...names].map((n) => n.split("|")[1]))];
      const cx = (box.min.x + box.max.x) / 2;
      const cz = (box.min.z + box.max.z) / 2;
      hits.push({
        kit: kitsIn.length > 1 ? kitsIn.join(" × ") : label,
        mesh: meshes.slice(0, 4).join(" + "),
        kind: g < COINCIDENT ? "coincident" : "close",
        area: Math.round(area * 100) / 100,
        gap: Math.round(g * 1000) / 1000,
        pairs: c.length,
        x: Math.round(cx),
        y: Math.round(box.min.y * 10) / 10,
        z: Math.round(cz),
        ...nearestRoad(cx, cz),
        box: [box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z].map((n) => Math.round(n * 10) / 10) as CoplanarHit["box"],
        sample: [c[0].a, c[0].b].map((i) => Array.from(S.pos.subarray(i * 9, i * 9 + 9), (n) => Math.round(n * 1000) / 1000)),
      });
    }
  };

  /** Kit triangles lying on the drawn terrain within `gap` (up-facing ones: decals, plates, slabs). */
  const onTerrain = (label: string, t: Tagged, from: number) => {
    const S = t.set;
    const groups = new Map<number, { area: number; box: THREE.Box3; n: number; gap: number }>();
    for (let i = from; i < S.n; i += 1) {
      const o = i * 9;
      const ux = S.pos[o + 3] - S.pos[o], uy = S.pos[o + 4] - S.pos[o + 1], uz = S.pos[o + 5] - S.pos[o + 2];
      const vx = S.pos[o + 6] - S.pos[o], vy = S.pos[o + 7] - S.pos[o + 1], vz = S.pos[o + 8] - S.pos[o + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz);
      if (l < 1e-6 || ny / l < 0.3) continue;
      const a = l / 2;
      // Quick reject on the corners: all over or all under the ground by more than `gap`.
      let lo = Infinity;
      let hi = -Infinity;
      for (let c = 0; c < 3; c += 1) {
        const x = S.pos[o + c * 3], y = S.pos[o + c * 3 + 1], z = S.pos[o + c * 3 + 2];
        const d = y - Math.max(scatter.surface(x, z), SEA_LEVEL - 50);
        lo = Math.min(lo, d);
        hi = Math.max(hi, d);
      }
      if (lo > gap || hi < -gap) continue;
      // Sample the triangle: the share of it lying within `gap` of the ground.
      const size = Math.max(Math.hypot(ux, uy, uz), Math.hypot(vx, vy, vz));
      const k = Math.min(12, Math.max(2, Math.ceil(size / 0.5)));
      let inside = 0;
      let all = 0;
      let worst = 0;
      for (let p = 0; p <= k; p += 1)
        for (let q = 0; q <= k - p; q += 1) {
          const x = S.pos[o] + (ux * p) / k + (vx * q) / k;
          const y = S.pos[o + 1] + (uy * p) / k + (vy * q) / k;
          const z = S.pos[o + 2] + (uz * p) / k + (vz * q) / k;
          const d = Math.abs(y - scatter.surface(x, z));
          all += 1;
          if (d < gap) {
            inside += 1;
            worst = Math.max(worst, d);
          }
        }
      const share = (a * inside) / all;
      if (share < 0.0025) continue;
      const tag = S.tag[i];
      let g = groups.get(tag);
      if (!g) groups.set(tag, (g = { area: 0, box: new THREE.Box3(), n: 0, gap: 0 }));
      g.area += share;
      g.n += 1;
      g.gap = Math.max(g.gap, worst);
      for (let c = 0; c < 3; c += 1) g.box.expandByPoint(new THREE.Vector3(S.pos[o + c * 3], S.pos[o + c * 3 + 1], S.pos[o + c * 3 + 2]));
    }
    for (const [tag, g] of groups) {
      if (g.area < (opts.minArea ?? 0.01)) continue;
      const cx = (g.box.min.x + g.box.max.x) / 2;
      const cz = (g.box.min.z + g.box.max.z) / 2;
      hits.push({
        kit: `${label} × terrain`,
        mesh: t.tags[tag].split("|")[1],
        kind: g.gap < COINCIDENT ? "coincident" : "close",
        area: Math.round(g.area * 100) / 100,
        gap: Math.round(g.gap * 1000) / 1000,
        pairs: g.n,
        x: Math.round(cx),
        y: Math.round(g.box.min.y * 10) / 10,
        z: Math.round(cz),
        ...nearestRoad(cx, cz),
        box: [g.box.min.x, g.box.min.y, g.box.min.z, g.box.max.x, g.box.max.y, g.box.max.z].map((n) => Math.round(n * 10) / 10) as CoplanarHit["box"],
      });
    }
  };

  for (const f of kits) {
    try {
      let tb = performance.now();
      const k = buildKit(f, scatter.surface, roadDistance, seeds.get(f.id) ?? 9000);
      timing.build += performance.now() - tb;
      const t: Tagged = { set: new TriSet(), tags: [], mask: [] };
      const at = f.at ?? { x: 0, z: 0 };
      const ground = scatter.surface(at.x, at.z);
      const mine = partners.get(f.id) ?? [];
      const keep: Tagged = { set: new TriSet(), tags: [], mask: [] };
      // Drawn near (bit 1) and / or far (bit 2): parts never drawn together never fight.
      const masks = new Map<THREE.Object3D, number>();
      for (const [bit, cam] of [
        [1, new THREE.Vector3(at.x, ground + 3, at.z)],
        [2, new THREE.Vector3(at.x + FAR, ground + 60, at.z)],
      ] as const) {
        k.update?.(0, cam);
        for (const o of shownMeshes(k.object)) masks.set(o, (masks.get(o) ?? 0) | bit);
      }
      const maskOf = (o: THREE.Object3D) => masks.get(o) ?? 0;
      tb = performance.now();
      collect(k.object, f.id, t, looks, maskOf);
      if (mine.length) collect(k.object, f.id, keep, looks, maskOf, (b) => mine.some((p) => p.box.intersectsBox(b)));
      k.dispose();
      timing.collect += performance.now() - tb;
      if (keep.set.n) kept.set(f.id, keep);
      const own = t.set.n;
      triangles += own;
      // The road's triangles around the kit (their own tags: never paired with each other).
      if (roadTris.size) {
        const box = new THREE.Box3();
        for (let i = 0; i < own; i += 1) box.expandByPoint(new THREE.Vector3(t.set.pos[i * 9], t.set.pos[i * 9 + 1], t.set.pos[i * 9 + 2]));
        const seen = new Set<number>();
        const tagOf = new Map<number, number>();
        for (let x = Math.floor(box.min.x / ROAD_CELL); x <= Math.floor(box.max.x / ROAD_CELL); x += 1)
          for (let z = Math.floor(box.min.z / ROAD_CELL); z <= Math.floor(box.max.z / ROAD_CELL); z += 1)
            for (const r of roadTris.get(x * 100003 + z) ?? []) {
              if (seen.has(r.i)) continue;
              seen.add(r.i);
              const rt = r.t.set.tag[r.i];
              let tag = tagOf.get(rt);
              if (tag === undefined) {
                tagOf.set(rt, (tag = t.tags.length));
                t.tags.push(r.t.tags[rt]);
                t.mask.push(3);
              }
              t.set.add(r.t.set.pos, r.i * 9, tag, r.t.set.look[r.i], r.t.set.layer[r.i], r.t.set.side[r.i] as Side);
            }
      }
      tb = performance.now();
      const pairs = coplanarPairs(t.set, { gap, angle: opts.angle, minArea: 0.0005, skip: (a, b) => a >= own && b >= own });
      report(f.id, t, pairs);
      timing.pairs += performance.now() - tb;
      tb = performance.now();
      if (opts.terrain !== false) {
        const sub: Tagged = { set: t.set, tags: t.tags, mask: t.mask };
        const n = t.set.n;
        t.set.n = own;
        onTerrain(f.id, sub, 0);
        t.set.n = n;
      }
      timing.terrain += performance.now() - tb;
    } catch (err) {
      failed.push(`${f.id}: ${(err as Error).message}`);
    }
    await new Promise((r) => setTimeout(r));
  }

  // Cross-kit pairs, inside each overlap box.
  const tc = performance.now();
  const done = new Set<string>();
  for (const [a, list] of partners) {
    for (const { id: b, box } of list) {
      const key = a < b ? `${a}\n${b}` : `${b}\n${a}`;
      if (done.has(key)) continue;
      done.add(key);
      const A = kept.get(a);
      const B = kept.get(b);
      if (!A || !B) continue;
      const t: Tagged = { set: new TriSet(), tags: [], mask: [] };
      const add = (src: Tagged) => {
        const base = t.tags.length;
        t.tags.push(...src.tags);
        t.mask.push(...src.mask);
        const S = src.set;
        for (let i = 0; i < S.n; i += 1) {
          const o = i * 9;
          if (Math.max(S.pos[o], S.pos[o + 3], S.pos[o + 6]) < box.min.x || Math.min(S.pos[o], S.pos[o + 3], S.pos[o + 6]) > box.max.x) continue;
          if (Math.max(S.pos[o + 1], S.pos[o + 4], S.pos[o + 7]) < box.min.y || Math.min(S.pos[o + 1], S.pos[o + 4], S.pos[o + 7]) > box.max.y) continue;
          if (Math.max(S.pos[o + 2], S.pos[o + 5], S.pos[o + 8]) < box.min.z || Math.min(S.pos[o + 2], S.pos[o + 5], S.pos[o + 8]) > box.max.z) continue;
          t.set.add(S.pos, o, base + S.tag[i], S.look[i], S.layer[i], S.side[i] as Side);
        }
        return t.set.n;
      };
      const na = add(A);
      add(B);
      if (na === 0 || t.set.n === na) continue;
      const pairs = coplanarPairs(t.set, { gap, angle: opts.angle, minArea: 0.0005, skip: (i, j) => i < na === j < na });
      report(`${a} × ${b}`, t, pairs);
      await new Promise((r) => setTimeout(r));
    }
  }

  timing.cross = performance.now() - tc;
  hits.sort((p, q) => (p.kind === q.kind ? q.area - p.area : p.kind === "coincident" ? -1 : 1));
  return { hits, failed, kits: kits.length, triangles, hidden, duplicates, ms: Math.round(performance.now() - t0), timing: { ...timing, ...flushTiming() } };
}
