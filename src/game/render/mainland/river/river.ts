import * as THREE from "three";
import { runSteps, type KitSteps } from "../steps";
import type { KitBuild, PathXZ, SiteContext } from "../types";
import { Scatter, type DressingKind } from "./dressing";
import { addKitTrees } from "../../flora";
import { bankMaterial, riverWaterMaterial, tickRiverTime, type WaterLook } from "./materials";
import { PathWindow, clamp, createRng, lerp, lowerBound, nearestOnStations, noise1, resample, sampleAt, smooth01, type Stations } from "./util";

/**
 * A flowing river: toon water ribbon along a centreline (sea-style depth
 * bands + shore foam, foam streaks riding the current, white water at weirs
 * and rapids), a pebbly waterline strip on both banks and bank dressing
 * (reeds, lilies, pebbles, boulders, weeping willows, wildflowers).
 *
 * Built for long rivers (10 km+): geometry is ordered downstream, and every
 * frame only the stretch within `viewRadius` of the camera is drawn (index
 * draw ranges + BatchedMesh visibility), so the river costs 4 draw calls
 * wherever you are, and nothing when you are far away.
 */

export type RiverWeir = {
  /** Distance along the river (m) of the weir crest. */
  s: number;
  /** Water level drop over the weir (m). */
  drop: number;
  /** Length of the sloping apron (m). Default 3.5. */
  length?: number;
};

export type RiverRapids = {
  s: number;
  length: number;
  /** 0..1 white water amount. Default 0.7. */
  strength?: number;
};

export type RiverDressing = {
  /** Willows per km (both banks). Default 12. */
  willows?: number;
  /** Fraction of bank length lined with reed beds (0..1). Default 0.35. */
  reeds?: number;
  /** Boulders per km. Default 14. */
  rocks?: number;
  /** Pebble clusters per km. Default 160. */
  pebbles?: number;
  /** Lily-pad clumps per km (calm stretches only). Default 30. */
  lilies?: number;
  /** Wildflower clumps per km. Default 40. */
  flowers?: number;
};

export type RiverSpec = {
  /** Centreline, upstream → downstream. If every point has `y`, it is the water level there. */
  path: PathXZ;
  /** Water-surface width (m), constant or by distance along the river. */
  width: number | ((s: number) => number);
  /** Water level (world y), constant or by distance; overrides path `y`. */
  level?: number | ((s: number) => number);
  /** Auto level only: how far the surface sits above the centreline bed (m). Default 1.1. */
  depth?: number;
  /** Surface speed (m/s) for the foam streaks. Default 0.9. */
  speed?: number;
  weirs?: RiverWeir[];
  rapids?: RiverRapids[];
  /** Bank dressing densities, or false for none. */
  dressing?: RiverDressing | false;
  /** Keep dressing out of these discs (bridges, mills, fords…). */
  clear?: { x: number; z: number; r: number }[];
  /** Width (m) of the pebble strip above the waterline (0 = none). Default 1.6. */
  bank?: number;
  /** Draw distance (m) from the camera. Default 900. */
  viewRadius?: number;
  /** Ring spacing along the river (m). Default 2.5. */
  step?: number;
  look?: WaterLook;
};

export type RiverSample = {
  x: number;
  z: number;
  /** Water level. */
  y: number;
  /** Flow direction (unit). */
  tx: number;
  tz: number;
  /** Right bank normal (unit) — (−tz, tx). */
  rx: number;
  rz: number;
  width: number;
  /** atan2(tx, tz): heading for kit builders. */
  heading: number;
};

export type WeirPlacement = {
  position: { x: number; z: number };
  heading: number;
  width: number;
  crestY: number;
  drop: number;
  length: number;
};

export type RiverInfo = {
  length: number;
  sample(s: number): RiverSample;
  levelAt(s: number): number;
  widthAt(s: number): number;
  /** Nearest point on the centreline: distance along, signed lateral offset (+ right). */
  nearest(x: number, z: number): { s: number; lateral: number; distance: number };
  /** Water level at a world point (level of the nearest centreline station). */
  levelAtXZ(x: number, z: number): number;
  /** Ready-made `buildWeir` specs for `spec.weirs`. */
  weirPlacements(): WeirPlacement[];
};

export type RiverBuild = KitBuild & { river: RiverInfo };

export function buildRiver(ctx: SiteContext, spec: RiverSpec): RiverBuild {
  return runSteps(riverSteps(ctx, spec));
}

/** `buildRiver`, sliced (see mainland/steps.ts): water rings / bank stations a batch per step. */
export function* riverSteps(ctx: SiteContext, spec: RiverSpec): KitSteps<RiverBuild> {
  const step = spec.step ?? 2.5;
  const st = resample(spec.path, step);
  const L = st.length;
  const widthFn = typeof spec.width === "number" ? (() => spec.width as number) : spec.width;
  const weirs = [...(spec.weirs ?? [])].sort((a, b) => a.s - b.s);
  const rapids = spec.rapids ?? [];

  // ------------------------------------------------------------------ levels
  const levels = computeLevels(ctx, spec, st, widthFn, weirs);
  yield;
  const levelAt = (s: number) => {
    const f = clamp(s / st.step, 0, st.count - 1);
    const i = Math.min(st.count - 2, Math.floor(f));
    return lerp(levels[i], levels[i + 1], f - i);
  };
  const roughAt = (s: number) => {
    let r = 0;
    for (const w of weirs) {
      const len = w.length ?? 3.5;
      if (s >= w.s - 0.3 && s <= w.s + len) r = 1;
      else if (s > w.s + len) r = Math.max(r, Math.exp(-(s - w.s - len) / 9) * 0.95);
    }
    for (const rp of rapids) {
      const k = Math.min(smooth01((s - rp.s) / (rp.length * 0.25)), smooth01((rp.s + rp.length - s) / (rp.length * 0.25)));
      r = Math.max(r, k * (rp.strength ?? 0.7));
    }
    return r;
  };

  // Ring positions: regular grid + exact weir break points (so the apron slope is crisp).
  const ringSet = new Set<number>();
  for (let k = 0; k < st.count; k += 1) ringSet.add(+(k * st.step).toFixed(3));
  for (const w of weirs) {
    const len = w.length ?? 3.5;
    for (const t of [-0.6, -0.15, 0, 0.25, 0.5, 0.75, 1, 1.15]) ringSet.add(+clamp(w.s + t * len, 0, L).toFixed(3));
  }
  const rings = [...ringSet].sort((a, b) => a - b);
  const ringS = Float32Array.from(rings);

  // ------------------------------------------------------------------ water
  let maxW = 0;
  for (let k = 0; k < st.count; k += 1) maxW = Math.max(maxW, widthFn(k * st.step));
  const overlap = 2.5;
  const cols = Math.max(7, Math.ceil((maxW + overlap * 2) / 1.5) + 1);
  const R = rings.length;
  const wPos = new Float32Array(R * cols * 3);
  const wAttr = new Float32Array(R * cols * 4);
  for (let r = 0; r < R; r += 1) {
    if (r % 40 === 39) yield;
    const s = rings[r];
    const p = sampleAt(st, s);
    const hw = widthFn(s) / 2 + overlap;
    const y = levelAt(s);
    const rough = roughAt(s);
    for (let c = 0; c < cols; c += 1) {
      const a = -hw + (2 * hw * c) / (cols - 1);
      const x = p.x + p.rx * a;
      const z = p.z + p.rz * a;
      const i = r * cols + c;
      wPos[i * 3] = x;
      wPos[i * 3 + 1] = y;
      wPos[i * 3 + 2] = z;
      wAttr[i * 4] = s;
      wAttr[i * 4 + 1] = a;
      wAttr[i * 4 + 2] = y - ctx.heightAt(x, z);
      wAttr[i * 4 + 3] = rough;
    }
  }
  const wIdx = new Uint32Array((R - 1) * (cols - 1) * 6);
  let q = 0;
  for (let r = 0; r < R - 1; r += 1) {
    for (let c = 0; c < cols - 1; c += 1) {
      const a = r * cols + c;
      const b = a + 1;
      const d = a + cols;
      const e = d + 1;
      // Faces up for a right-handed (rx, rz) = (−tz, tx) frame.
      wIdx.set([a, d, b, b, d, e], q);
      q += 6;
    }
  }
  const waterGeo = new THREE.BufferGeometry();
  waterGeo.setAttribute("position", new THREE.BufferAttribute(wPos, 3));
  waterGeo.setAttribute("aRiver", new THREE.BufferAttribute(wAttr, 4));
  waterGeo.setIndex(new THREE.BufferAttribute(wIdx, 1));
  waterGeo.computeBoundingSphere();
  fixWinding(waterGeo);
  const water = new THREE.Mesh(waterGeo, riverWaterMaterial({ speed: spec.speed ?? 0.9, ...spec.look }));
  water.name = "river-water";
  water.frustumCulled = false; // windowed by draw range instead
  water.renderOrder = 1;
  const waterQuadsPerRing = (cols - 1) * 6;

  // ------------------------------------------------------------------ banks
  const bankW = spec.bank ?? 1.6;
  let bank: THREE.Mesh | null = null;
  let bankIdxPerRing = 0;
  if (bankW > 0) {
    // 4 vertices across per side: underwater, waterline, mid, outer (irregular).
    const across = 4;
    const bPos = new Float32Array(st.count * 2 * across * 3);
    const bCol = new Float32Array(st.count * 2 * across * 3);
    const bUv = new Float32Array(st.count * 2 * across * 2);
    const wet = new THREE.Color("#7a6c58");
    const damp = new THREE.Color("#b3a27f");
    const dry = new THREE.Color("#d9cba8");
    const grassy = new THREE.Color("#a9bf72");
    const tmp = new THREE.Color();
    for (let k = 0; k < st.count; k += 1) {
      if (k % 120 === 119) yield;
      const s = k * st.step;
      const p = sampleAt(st, s);
      const hw = widthFn(s) / 2;
      const lvl = levels[k];
      for (let side = 0; side < 2; side += 1) {
        const sg = side === 0 ? -1 : 1;
        const outer = bankW * (0.55 + 0.9 * noise1(s / 11, side * 7 + 1));
        const offs = [hw - 1.4, hw - 0.15, hw + outer * 0.45, hw + outer];
        for (let j = 0; j < across; j += 1) {
          const a = sg * offs[j];
          const x = p.x + p.rx * a;
          const z = p.z + p.rz * a;
          const h = ctx.heightAt(x, z);
          const i = (k * 2 + side) * across + j;
          bPos[i * 3] = x;
          bPos[i * 3 + 1] = h + 0.04;
          bPos[i * 3 + 2] = z;
          bUv[i * 2] = a;
          bUv[i * 2 + 1] = s;
          const above = h - lvl;
          if (j === 3) tmp.copy(grassy);
          else if (above < 0.12) tmp.copy(wet);
          else tmp.copy(damp).lerp(dry, clamp((above - 0.12) / 0.5, 0, 1));
          bCol[i * 3] = tmp.r;
          bCol[i * 3 + 1] = tmp.g;
          bCol[i * 3 + 2] = tmp.b;
        }
      }
    }
    const per = 2 * (across - 1) * 6;
    bankIdxPerRing = per;
    const bIdx = new Uint32Array((st.count - 1) * per);
    let o = 0;
    for (let k = 0; k < st.count - 1; k += 1) {
      for (let side = 0; side < 2; side += 1) {
        for (let j = 0; j < across - 1; j += 1) {
          const a = (k * 2 + side) * across + j;
          const b = a + 1;
          const d = ((k + 1) * 2 + side) * across + j;
          const e = d + 1;
          bIdx.set([a, d, b, b, d, e], o);
          o += 6;
        }
      }
    }
    const bankGeo = new THREE.BufferGeometry();
    bankGeo.setAttribute("position", new THREE.BufferAttribute(bPos, 3));
    bankGeo.setAttribute("color", new THREE.BufferAttribute(bCol, 3));
    bankGeo.setAttribute("uv", new THREE.BufferAttribute(bUv, 2));
    bankGeo.setIndex(new THREE.BufferAttribute(bIdx, 1));
    fixWinding(bankGeo);
    bankGeo.computeVertexNormals();
    bankGeo.computeBoundingSphere();
    bank = new THREE.Mesh(bankGeo, bankMaterial());
    bank.name = "river-banks";
    bank.receiveShadow = true;
    bank.frustumCulled = false;
  }

  // ------------------------------------------------------------------ dressing
  yield;
  const scatter = new Scatter();
  if (spec.dressing !== false) dressRiver(ctx, spec, st, widthFn, levels, roughAt, scatter);
  yield;
  const dressing = scatter.build("river-dressing");
  yield;

  const group = new THREE.Group();
  group.name = "river";
  group.add(water);
  if (bank) group.add(bank);
  group.add(dressing.object);

  // ------------------------------------------------------------------ windowing
  const win = new PathWindow(st, spec.viewRadius ?? 900, 50);
  const applyWindow = () => {
    const { s0, s1 } = win;
    if (s1 < s0) {
      water.visible = false;
      if (bank) bank.visible = false;
      dressing.setWindow(1, 0);
      return;
    }
    water.visible = true;
    const r0 = Math.max(0, lowerBound(ringS, s0) - 1);
    const r1 = Math.min(R - 1, lowerBound(ringS, s1));
    waterGeo.setDrawRange(r0 * waterQuadsPerRing, Math.max(0, r1 - r0) * waterQuadsPerRing);
    if (bank) {
      bank.visible = true;
      const k0 = Math.max(0, Math.floor(s0 / st.step));
      const k1 = Math.min(st.count - 1, Math.ceil(s1 / st.step));
      bank.geometry.setDrawRange(k0 * bankIdxPerRing, Math.max(0, k1 - k0) * bankIdxPerRing);
    }
    dressing.setWindow(s0, s1);
  };
  water.visible = false;
  if (bank) bank.visible = false;

  const sample = (s: number): RiverSample => {
    const p = sampleAt(st, s);
    return { x: p.x, z: p.z, y: levelAt(s), tx: p.tx, tz: p.tz, rx: p.rx, rz: p.rz, width: widthFn(clamp(s, 0, L)), heading: Math.atan2(p.tx, p.tz) };
  };
  const info: RiverInfo = {
    length: L,
    sample,
    levelAt,
    widthAt: (s) => widthFn(clamp(s, 0, L)),
    nearest: (x, z) => {
      const n = nearestOnStations(st, x, z);
      return { s: n.s, lateral: n.lateral, distance: n.distance };
    },
    levelAtXZ: (x, z) => levelAt(nearestOnStations(st, x, z).s),
    weirPlacements: () =>
      weirs.map((w) => {
        const p = sample(w.s);
        const len = w.length ?? 3.5;
        return {
          position: { x: p.x, z: p.z },
          heading: p.heading,
          width: p.width,
          crestY: levelAt(w.s) - 0.12,
          drop: levelAt(w.s) - levelAt(w.s + len),
          length: len,
        };
      }),
  };

  const tris = (waterGeo.index!.count + (bank ? bank.geometry.index!.count : 0)) / 3 + dressing.triangles;
  return {
    object: group,
    river: info,
    update(time, camera) {
      tickRiverTime(time);
      if (win.update(camera)) applyWindow();
    },
    dispose() {
      waterGeo.dispose();
      bank?.geometry.dispose();
      dressing.dispose();
    },
    stats: { drawCalls: 1 + (bank ? 1 : 0) + dressing.object.children.length, triangles: Math.round(tris) },
  };
}

/** Make every triangle of an indexed XZ-ish surface face upwards. */
export function fixWinding(g: THREE.BufferGeometry) {
  const idx = g.index!.array as Uint32Array;
  const p = g.attributes.position.array as Float32Array;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3;
    const b = idx[t + 1] * 3;
    const c = idx[t + 2] * 3;
    const cross = (p[b + 2] - p[a + 2]) * (p[c] - p[a]) - (p[b] - p[a]) * (p[c + 2] - p[a + 2]);
    if (cross < 0) {
      const tmp = idx[t + 1];
      idx[t + 1] = idx[t + 2];
      idx[t + 2] = tmp;
    }
  }
}

function computeLevels(ctx: SiteContext, spec: RiverSpec, st: Stations, widthFn: (s: number) => number, weirs: RiverWeir[]) {
  const n = st.count;
  const out = new Float32Array(n);
  const hasPathY = spec.path.every((p) => p.y !== undefined);
  if (spec.level !== undefined) {
    for (let k = 0; k < n; k += 1) out[k] = typeof spec.level === "number" ? spec.level : spec.level(k * st.step);
  } else if (hasPathY) {
    for (let k = 0; k < n; k += 1) out[k] = st.ys[k];
  } else {
    // Auto: bed + depth, never rising downstream; weirs hold back a pool.
    const depth = spec.depth ?? 1.1;
    let prev = Infinity;
    for (let k = 0; k < n; k += 1) {
      const bed = ctx.heightAt(st.xs[k], st.zs[k]);
      prev = Math.min(prev, bed + depth);
      out[k] = prev;
    }
    for (const w of weirs) {
      const len = w.length ?? 3.5;
      const kd = Math.min(n - 1, Math.ceil((w.s + len) / st.step));
      const pool = out[kd] + w.drop;
      for (let k = Math.floor(w.s / st.step); k >= 0 && out[k] < pool; k -= 1) out[k] = pool;
    }
    // Keep the surface a little below the lower bank.
    for (let k = 0; k < n; k += 1) {
      const hw = widthFn(k * st.step) / 2 + 1.5;
      const rx = -st.tzs[k];
      const rz = st.txs[k];
      const lo = Math.min(ctx.heightAt(st.xs[k] + rx * hw, st.zs[k] + rz * hw), ctx.heightAt(st.xs[k] - rx * hw, st.zs[k] - rz * hw));
      out[k] = Math.min(out[k], lo - 0.15);
    }
  }
  // Weir aprons: linear slope from crest to tail water.
  for (const w of weirs) {
    const len = w.length ?? 3.5;
    const k0 = Math.floor(w.s / st.step);
    const k1 = Math.min(n - 1, Math.ceil((w.s + len) / st.step));
    const y0 = out[Math.max(0, k0)];
    const y1 = out[k1];
    for (let k = k0 + 1; k < k1; k += 1) {
      const s = k * st.step;
      out[k] = lerp(y0, y1, clamp((s - w.s) / len, 0, 1));
    }
  }
  return out;
}

function dressRiver(
  ctx: SiteContext,
  spec: RiverSpec,
  st: Stations,
  widthFn: (s: number) => number,
  levels: Float32Array,
  roughAt: (s: number) => number,
  scatter: Scatter
) {
  const d = (spec.dressing || {}) as RiverDressing;
  const rng = createRng(ctx.seed * 7919 + 13);
  const clear = spec.clear ?? [];
  const blocked = (x: number, z: number, pad = 0) => clear.some((c) => (c.x - x) ** 2 + (c.z - z) ** 2 < (c.r + pad) ** 2);
  const L = st.length;
  const lvl = (s: number) => levels[Math.min(st.count - 1, Math.round(s / st.step))];
  const put = (kind: DressingKind, s: number, side: number, off: number, opts: { y?: number; ry?: number; scale?: number; tint?: number; lx?: number; lz?: number; pad?: number } = {}) => {
    const p = sampleAt(st, s);
    const a = side * (widthFn(s) / 2 + off);
    const x = p.x + p.rx * a;
    const z = p.z + p.rz * a;
    if (blocked(x, z, opts.pad ?? 0)) return null;
    const y = opts.y ?? ctx.heightAt(x, z);
    scatter.add({ kind, s, x, y, z, ry: opts.ry ?? rng() * Math.PI * 2, scale: opts.scale, tint: opts.tint, lx: opts.lx, lz: opts.lz });
    return { x, z, y, p };
  };

  // Willows: lean out over the water.
  const willows: { x: number; z: number; r: number }[] = [];
  const willowGap = 1000 / Math.max(0.1, d.willows ?? 12);
  for (let s = rng() * willowGap; s < L; s += willowGap * (0.5 + rng())) {
    const side = rng() < 0.5 ? -1 : 1;
    const p = sampleAt(st, s);
    // +Z of the model must point at the water: towards −side·r.
    const ry = Math.atan2(-side * p.rx, -side * p.rz);
    const big = rng() < 0.65;
    const scale = 0.85 + rng() * 0.35;
    const w = put(big ? "willow" : "willowSmall", s, side, 1.6 + rng() * 2.2, { ry: ry + (rng() - 0.5) * 0.5, scale, tint: 0.9 + rng() * 0.2, pad: 6 });
    if (w) willows.push({ x: w.x, z: w.z, r: 3 * scale * (big ? 1 : 0.72) });
  }
  // Scattered flora keeps its crowns off the willows (flora/spacing.ts).
  addKitTrees("river-willows", willows);

  // Reed beds in patches along both banks, a few stems standing in the shallows.
  const reedShare = d.reeds ?? 0.35;
  for (const side of [-1, 1]) {
    for (let s = 0; s < L; s += 1.8 + rng() * 1.2) {
      if (noise1(s / 26, side * 3 + 11) < 1 - reedShare * 1.4) continue;
      if (roughAt(s) > 0.3) continue;
      const off = -0.9 + rng() * 1.5;
      const level = lvl(s);
      const p = sampleAt(st, s);
      const a = side * (widthFn(s) / 2 + off);
      const h = ctx.heightAt(p.x + p.rx * a, p.z + p.rz * a);
      put("reeds", s, side, off, { y: Math.max(h, level - 0.35), scale: 0.75 + rng() * 0.6, tint: 0.85 + rng() * 0.3 });
    }
  }

  // Lily pads on calm, shallow water.
  const lilyGap = 1000 / Math.max(0.1, d.lilies ?? 30);
  for (let s = rng() * lilyGap; s < L; s += lilyGap * (0.4 + rng() * 1.2)) {
    if (roughAt(s) > 0.02 || (spec.speed ?? 0.9) > 1.6) continue;
    const side = rng() < 0.5 ? -1 : 1;
    const off = -(1.6 + rng() * 2.5);
    const p = sampleAt(st, s);
    const a = side * (widthFn(s) / 2 + off);
    const depth = lvl(s) - ctx.heightAt(p.x + p.rx * a, p.z + p.rz * a);
    if (depth < 0.25 || depth > 1.8) continue;
    put("lily", s, side, off, { y: lvl(s) + 0.005, scale: 0.7 + rng() * 0.6 });
  }

  // Boulders: on the banks, in the shallows, more in rapids / below weirs.
  const rockGap = 1000 / Math.max(0.1, d.rocks ?? 14);
  for (let s = rng() * rockGap; s < L; s += rockGap * (0.3 + rng() * 1.4)) {
    const side = rng() < 0.5 ? -1 : 1;
    const off = -1.2 + rng() * 2.6;
    put(rng() < 0.5 ? "rock" : "rockFlat", s, side, off, { scale: 0.45 + rng() * 0.8, tint: 0.85 + rng() * 0.25, pad: 2 });
  }
  for (const rp of spec.rapids ?? []) {
    for (let k = 0; k < rp.length / 3; k += 1) {
      const s = rp.s + rng() * rp.length;
      const p = sampleAt(st, s);
      const a = (rng() - 0.5) * widthFn(s) * 0.9;
      const x = p.x + p.rx * a;
      const z = p.z + p.rz * a;
      if (blocked(x, z)) continue;
      scatter.add({ kind: rng() < 0.5 ? "rock" : "rockFlat", s, x, y: Math.max(ctx.heightAt(x, z), lvl(s) - 0.9), z, ry: rng() * 6.28, scale: 0.4 + rng() * 0.6, tint: 0.8 + rng() * 0.2 });
    }
  }

  // Pebble clusters along the waterline.
  const pebGap = 1000 / Math.max(0.1, d.pebbles ?? 160);
  for (let s = rng() * pebGap; s < L; s += pebGap * (0.4 + rng() * 1.2)) {
    const side = rng() < 0.5 ? -1 : 1;
    put("pebbles", s, side, -0.4 + rng() * 1.6, { scale: 0.7 + rng() * 0.8 });
  }

  // Wildflowers on the dry bank.
  const flowerGap = 1000 / Math.max(0.1, d.flowers ?? 40);
  for (let s = rng() * flowerGap; s < L; s += flowerGap * (0.3 + rng() * 1.4)) {
    const side = rng() < 0.5 ? -1 : 1;
    put(rng() < 0.6 ? "daisies" : "poppies", s, side, 2 + rng() * 3.5, { scale: 0.9 + rng() * 0.6, pad: 2 });
  }
}
