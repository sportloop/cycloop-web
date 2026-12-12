import * as THREE from "three";
import { getWorld, type World } from "../world/island";
import { mainlandKitFactories } from "../render/mainlandKits";
import { roadDistanceOf } from "../render/roadClearance";
import { isSteps } from "../render/mainland/steps";
import { createBridgeDecks } from "../render/roadBridges";
import { createMainlandScatter } from "../render/workers/mainlandScatter";
import { TREE_SHAPE } from "../render/flora";

/**
 * Dev-only inspection: builds every mainland kit for real and tests each
 * drawn triangle against the space riders ride through, so anything standing
 * in, buried under or laid across a road is found by measurement instead of
 * by riding past it. `await __cycloopAudit()` in the console of /ride (dev).
 */

export type AuditHit = { kit: string; mesh: string; edge: string; from: number; to: number; points: number; low: number; high: number; x: number; z: number };

/** Clear space over the tarmac: up to this far inside the edge, between these heights above the surface (m). */
const INSET = 0.25;
const LOW = 0.15;
const HIGH = 2.5;
const CELL = 4;
const SAMPLE = 0.6;

type Road = { id: string; s: number; x: number; y: number; z: number; tx: number; tz: number; half: number; bank: number; grade: number };

export function roadIndex(world: World, low = LOW) {
  const grid = new Map<number, Road[]>();
  const key = (i: number, j: number) => (i + 30000) * 60000 + (j + 30000);
  for (const e of world.roads.edges) {
    // Live traffic roads aren't ridden; hidden sections' surface is drawn by the kit itself.
    if (e.closed || e.hidden || /highway|ramp|slip|track$/.test(e.kind)) continue;
    const L = e.line;
    for (let i = 0; i < L.count; i += 1) {
      // Rise per metre along the road here (the surface between samples, not the nearest sample's level: steep climbs).
      const i0 = Math.max(0, i - 1);
      const i1 = Math.min(L.count - 1, i + 1);
      const grade = i1 > i0 ? (L.ys[i1] - L.ys[i0]) / ((i1 - i0) * L.step) : 0;
      const r: Road = { id: e.id, s: i * L.step, x: L.xs[i], y: L.ys[i], z: L.zs[i], tx: L.txs[i], tz: L.tzs[i], half: e.style.half, bank: e.bank ? e.bank[i] : 0, grade };
      const k = key(Math.floor(r.x / CELL), Math.floor(r.z / CELL));
      const list = grid.get(k);
      if (list) list.push(r);
      else grid.set(k, [r]);
    }
  }
  /** Cells within a road half width of any sample (cheap reject for whole triangles). */
  const near = new Set<number>();
  for (const list of grid.values())
    for (const r of list) {
      const ci = Math.floor(r.x / CELL);
      const cj = Math.floor(r.z / CELL);
      for (let i = -2; i <= 2; i += 1) for (let j = -2; j <= 2; j += 1) near.add(key(ci + i, cj + j));
    }
  const hit = (x: number, y: number, z: number): { r: Road; dy: number } | null => {
    const ci = Math.floor(x / CELL);
    const cj = Math.floor(z / CELL);
    if (!near.has(key(ci, cj))) return null;
    for (let i = -2; i <= 2; i += 1)
      for (let j = -2; j <= 2; j += 1) {
        const list = grid.get(key(ci + i, cj + j));
        if (!list) continue;
        for (const r of list) {
          const dx = x - r.x;
          const dz = z - r.z;
          const lon = dx * r.tx + dz * r.tz;
          if (Math.abs(lon) > 1.1) continue;
          const lat = dx * -r.tz + dz * r.tx;
          if (Math.abs(lat) > r.half - INSET) continue;
          const dy = y - (r.y + r.grade * lon + r.bank * lat);
          if (dy > low && dy < HIGH) return { r, dy };
        }
      }
    return null;
  };
  /** Any road cell under the box? */
  const touches = (x0: number, z0: number, x1: number, z1: number) => {
    const i0 = Math.floor(x0 / CELL);
    const i1 = Math.floor(x1 / CELL);
    const j0 = Math.floor(z0 / CELL);
    const j1 = Math.floor(z1 / CELL);
    if ((i1 - i0) * (j1 - j0) > 4000) return true;
    for (let i = i0; i <= i1; i += 1) for (let j = j0; j <= j1; j += 1) if (near.has(key(i, j))) return true;
    return false;
  };
  return { hit, touches };
}

/**
 * `filter`: kit ids containing it (string) or matching it (RegExp); "" = every
 * kit plus the generic bridge decks and route furniture. `decks`: also the
 * generic bridge decks when filtering; `low`: lowest height (m) over the
 * tarmac that counts (default 0.15; bridges.test.ts uses 0.05: no step at a deck joint).
 */
export async function auditWorld(filter: string | RegExp = "", opts: { decks?: boolean; low?: number } = {}): Promise<{ hits: AuditHit[]; failed: string[]; kits: number }> {
  const world = getWorld();
  const index = roadIndex(world, opts.low);
  const raw = new Map<string, AuditHit>();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const tested = { n: 0 };

  const triangles = (kit: string, mesh: THREE.Mesh, m: THREE.Matrix4) => {
    const pos = mesh.geometry.attributes.position;
    if (!pos) return;
    const idx = mesh.geometry.index;
    const range = mesh.geometry.drawRange;
    const n = Math.min(idx ? idx.count : pos.count, range.start + range.count);
    for (let t = range.start; t + 2 < n; t += 3) {
      const v = (o: THREE.Vector3, k: number) => o.fromBufferAttribute(pos as THREE.BufferAttribute, idx ? idx.getX(k) : k).applyMatrix4(m);
      v(a, t);
      v(b, t + 1);
      v(c, t + 2);
      if (!index.touches(Math.min(a.x, b.x, c.x), Math.min(a.z, b.z, c.z), Math.max(a.x, b.x, c.x), Math.max(a.z, b.z, c.z))) continue;
      tested.n += 1;
      const size = Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
      const k = Math.min(80, Math.max(1, Math.ceil(size / SAMPLE)));
      for (let i = 0; i <= k; i += 1)
        for (let j = 0; j <= k - i; j += 1) {
          const u = i / k;
          const w = j / k;
          const x = a.x + (b.x - a.x) * u + (c.x - a.x) * w;
          const y = a.y + (b.y - a.y) * u + (c.y - a.y) * w;
          const z = a.z + (b.z - a.z) * u + (c.z - a.z) * w;
          const h = index.hit(x, y, z);
          if (!h) continue;
          const bucket = Math.floor(h.r.s / 60);
          const id = `${kit}|${mesh.name || mesh.parent?.name}|${h.r.id}|${bucket}`;
          const e = raw.get(id);
          if (!e) raw.set(id, { kit, mesh: mesh.name || mesh.parent?.name || "?", edge: h.r.id, from: h.r.s, to: h.r.s, points: 1, low: h.dy, high: h.dy, x: Math.round(x), z: Math.round(z) });
          else {
            e.points += 1;
            e.from = Math.min(e.from, h.r.s);
            e.to = Math.max(e.to, h.r.s);
            e.low = Math.min(e.low, h.dy);
            e.high = Math.max(e.high, h.dy);
          }
        }
    }
  };
  const inspect = (kit: string, root: THREE.Object3D) => {
    root.updateMatrixWorld(true);
    const im4 = new THREE.Matrix4();
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const inst = o as THREE.InstancedMesh;
      if (inst.isInstancedMesh) {
        for (let i = 0; i < inst.count; i += 1) {
          inst.getMatrixAt(i, im4);
          triangles(kit, mesh, im4.premultiply(inst.matrixWorld));
        }
      } else triangles(kit, mesh, mesh.matrixWorld);
    });
  };

  const failed: string[] = [];
  const scatter = createMainlandScatter(world, TREE_SHAPE);
  const roadDistance = roadDistanceOf(world);
  let seed = 1;
  const kits = mainlandKitFactories(world).filter((k) => (typeof filter === "string" ? k.id.includes(filter) : filter.test(k.id)));
  const hidden = new Set<string>();
  for (const f of kits) {
    try {
      let k = f.build({ heightAt: scatter.surface, roadDistance, seed: 9000 + seed++ });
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
      inspect(f.id, k.object);
      k.dispose();
      for (const h of f.hides ?? []) hidden.add(h);
    } catch (err) {
      failed.push(`${f.id}: ${(err as Error).message}`);
    }
    await new Promise((r) => setTimeout(r));
  }
  if (!filter || opts.decks) {
    const decks = createBridgeDecks(world);
    for (const d of [...decks.children]) if (hidden.has(d.name)) decks.remove(d);
    // Decks hidden by a kit that wasn't built here (filtered out) aren't drawn either.
    if (filter) for (const k of mainlandKitFactories(world)) for (const h of k.hides ?? []) decks.getObjectByName(h)?.removeFromParent();
    for (const d of decks.children) inspect(`bridge-decks:${d.name}`, d);
  }
  // Segment furniture (countdown boards) is in the kit list (mainlandKits.ts `segmentFurnitureKits`).
  return { hits: [...raw.values()].filter((h) => h.points > 2).sort((p, q) => q.points - p.points), failed, kits: kits.length };
}
