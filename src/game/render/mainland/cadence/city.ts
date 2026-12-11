import * as THREE from "three";
import { createRng } from "../../../core/math";
import { bakedMaterial } from "../../props/kit";
import { broadleafTree, palmTree, type TreeGeometry } from "../../props/vegetation";
import { KitBaker, kitLod, meshStats, type KitLamp } from "../castle/common";
import { buildWindowGlow, type WindowQuad } from "../castle/windows";
import type { KitSteps } from "../steps";
import type { KitBuild, SiteContext } from "../types";
import { Sink, nightFactor, nightPool, tickPlateau, trs } from "../plateau/common";
import { buildingFar, buildingNear, type LocalLit } from "./buildings";
import { cathedral, cityLamp, lampRecord, tram, tramStop } from "./landmarks";
import { Mesher, type V } from "./mesher";
import { cityPlanSteps, tileCentre, tileOf, TILE, type CityRoad, type CityPlan } from "./plan";

/**
 * One 500 m tile of Port Cadence's city fabric: the buildings on its lots
 * (near models ↔ impostor boxes swapped per tile), the paving (pavements,
 * side streets, squares), kerbed pavements along the rideable roads, street
 * trees, city lamps (registered for the night light field), the cathedral,
 * the tram line with its catenary and a couple of parked trams, and one
 * night-window overlay. A tile is ~6 draw calls (solid, near | far, detail,
 * glow, windows) so the whole city seen from street level stays well under
 * the ~60 budget.
 */

export type CityTileSpec = {
  tile: string;
  roads: CityRoad[];
  seed: number;
  /** Near ↔ impostor swap distance (m beyond the tile's bounding sphere). */
  lodFar?: number;
  detailFar?: number;
};

export type CityTileBuild = KitBuild & { lamps: KitLamp[] };

const PAVE = ["#d3ccbf", "#5b5f67", "#ddd4c2"];
const WALK = "#d6cfc2";
const KERB = "#b5aea2";
const TRACK_BED = "#9a958b";
const RAIL = "#5c5f66";

let treeCache: { plane: TreeGeometry; palm: TreeGeometry } | null = null;
const trees = () => (treeCache ??= { plane: broadleafTree(), palm: palmTree() });

let lampCache: { single: { pole: THREE.BufferGeometry; glow: THREE.BufferGeometry; heads: V[] }; double: { pole: THREE.BufferGeometry; glow: THREE.BufferGeometry; heads: V[] } } | null = null;
function lampGeo() {
  if (lampCache) return lampCache;
  const mk = (double: boolean) => {
    const m = new Mesher();
    const g = new Mesher();
    const heads = cityLamp(m, g, double);
    return { pole: m.geometry(), glow: g.geometry(), heads };
  };
  lampCache = { single: mk(false), double: mk(true) };
  return lampCache;
}

export function* cityTileSteps(ctx: SiteContext, spec: CityTileSpec): KitSteps<CityTileBuild> {
  const plan = yield* cityPlanSteps(spec.roads, ctx.heightAt, spec.seed);
  yield;
  const rng = createRng(spec.seed ^ hashKey(spec.tile));
  const baker = new KitBaker(TILE, TILE);
  const windows: WindowQuad[] = [];
  const lamps: KitLamp[] = [];
  const inTile = (x: number, z: number) => tileOf(x, z) === spec.tile;
  const m4 = new THREE.Matrix4();

  // --- Buildings.
  const lots = plan.lots.filter((l) => l.tile === spec.tile);
  const mesh = new Mesher();
  let n = 0;
  for (const l of lots) {
    const lit: LocalLit[] = [];
    const brng = createRng(l.spec.seed);
    buildingNear(mesh, l.spec, brng, lit);
    trs(l.x, l.y, l.z, l.yaw, 0, 0, 1, m4);
    baker.geo(mesh.geometry(m4), undefined, "near");
    buildingFar(mesh, l.spec, createRng(l.spec.seed + 1));
    baker.geo(mesh.geometry(m4), undefined, "far", bakedMaterial(), false);
    const c = Math.cos(l.yaw);
    const s = Math.sin(l.yaw);
    const seed = (l.spec.seed % 1000) / 1000;
    for (const w of lit) {
      windows.push({ x: l.x + w.x * c + w.z * s, y: l.y + w.y, z: l.z - w.x * s + w.z * c, yaw: l.yaw + w.yaw, w: w.w, h: w.h, kind: w.kind, seed });
    }
    if (++n % 24 === 0) yield;
  }
  yield;

  // --- Paving (pavement / side streets / squares) on the plan's 4 m runs.
  const pave = new Mesher();
  const H = ctx.heightAt;
  for (const p of plan.paving) {
    if (p.tile !== spec.tile) continue;
    const lift = p.kind === 1 ? 0.05 : 0.08;
    const c = PAVE[p.kind];
    pave.quad([p.x0, H(p.x0, p.z1) + lift, p.z1], [p.x1, H(p.x1, p.z1) + lift, p.z1], [p.x1, H(p.x1, p.z0) + lift, p.z0], [p.x0, H(p.x0, p.z0) + lift, p.z0], c);
  }
  // Side-street centre dashes are skipped (narrow, visual only); kerbed pavements along the real roads.
  for (const r of plan.roads) walkRibbons(pave, r, plan, H, inTile);
  // Paving goes into both LOD layers (one draw call per tile instead of a separate "solid" mesh).
  const both = (g: THREE.BufferGeometry) => {
    baker.geo(g.clone(), undefined, "near", bakedMaterial(), false);
    baker.geo(g, undefined, "far", bakedMaterial(), false);
  };
  if (!pave.isEmpty()) both(pave.geometry());
  yield;

  // --- Street trees (near: mid model; far: impostor).
  const T = trees();
  for (const t of plan.trees) {
    if (t.tile !== spec.tile) continue;
    const g = t.kind === "palm" ? T.palm : T.plane;
    const yaw = rng() * Math.PI * 2;
    trs(t.x, t.y - 0.05, t.z, yaw, 0, 0, t.s, m4);
    baker.geo((g.mid ?? g.lo).clone(), m4, "near");
    baker.geo(g.lo.clone(), m4, "far", bakedMaterial(), false);
    // Tree grate.
    pave.box(t.x - 0.9, t.x + 0.9, t.y + 0.02, t.y + 0.16, t.z - 0.9, t.z + 0.9, "#6d6a62", 0b000100);
  }
  if (!pave.isEmpty()) baker.geo(pave.geometry(), undefined, "near", bakedMaterial(), false);

  // --- Lamps (+ a warm pool of light under each, night only).
  const L = lampGeo();
  const pools = new Sink();
  for (const l of plan.lamps) {
    if (l.tile !== spec.tile) continue;
    pools.night(nightPool(l.x + Math.sin(l.yaw) * 2.2, l.y - 0.02, l.z + Math.cos(l.yaw) * 2.2, 8.5, "#7a5a32", 0.12));
    const g = l.double ? L.double : L.single;
    trs(l.x, l.y, l.z, l.yaw, 0, 0, 1, m4);
    baker.geo(g.pole.clone(), m4, "near");
    baker.geo(g.glow.clone(), m4, "near", bakedMaterial(), false);
    for (const h of g.heads) {
      const rec = lampRecord(l.x, l.y, l.z, l.yaw, h);
      lamps.push(rec);
      // Lantern glow at night: two crossed quads through the glass (window overlay, night only).
      for (const yy of [l.yaw, l.yaw + Math.PI / 2, l.yaw + Math.PI, l.yaw - Math.PI / 2]) windows.push({ x: rec.head.x + Math.sin(yy) * 0.1, y: rec.head.y - 0.2, z: rec.head.z + Math.cos(yy) * 0.1, yaw: yy, w: 0.36, h: 0.46, kind: "lantern", seed: 0.5 });
    }
  }
  yield;

  // --- Landmarks in this tile.
  const glow = new Mesher();
  const solid = new Mesher();
  const cat = plan.cathedral;
  if (inTile(cat.x, cat.z)) {
    const y = Math.min(H(cat.x + 20, cat.z), H(cat.x, cat.z), H(cat.x - 25, cat.z)) + 0.1;
    const out = cathedral(solid, glow);
    trs(cat.x, y, cat.z, cat.yaw, 0, 0, 1, m4);
    both(solid.geometry(m4));
    both(glow.geometry(m4));
    const c = Math.cos(cat.yaw);
    const s = Math.sin(cat.yaw);
    for (const w of out.windows) windows.push({ ...w, x: cat.x + w.x * c + w.z * s, y: y + w.y, z: cat.z - w.x * s + w.z * c, yaw: cat.yaw + w.yaw, seed: 0.5 });
    // Floodlights on the front at night (pools on the square).
    lamps.push({ id: "cadence-floodlight", x: cat.x + 40, y: y, z: cat.z, yaw: 0, head: { x: cat.x + 36, y: y + 14, z: cat.z }, range: 46, intensity: 2.4 });
    lamps.push({ id: "cadence-floodlight", x: cat.x - 19, y: y, z: cat.z - 18, yaw: 0, head: { x: cat.x - 14, y: y + 44, z: cat.z - 12 }, range: 40, intensity: 2.0 });
  }
  yield* tramLines(plan, H, inTile, baker, rng);
  yield;

  // --- Assemble.
  const built = yield* baker.buildSteps(`cadence-city:${spec.tile}`);
  const root = built.root;
  const win = buildWindowGlow(windows, `cadence-windows:${spec.tile}`);
  if (win) root.add(win);
  const poolMeshes = pools.isEmpty() ? [] : pools.build(root, false);
  const lod = kitLod(built, spec.detailFar ?? 340, spec.lodFar ?? 130);
  const centre = tileCentre(spec.tile);
  const stats = meshStats(root);
  const ownWin = win ? (win.material as THREE.Material) : null;
  return {
    object: root,
    update: (t, camera) => {
      lod(camera);
      tickPlateau(t);
      // Lit windows: night only (the overlay is a draw call even when collapsed), and not for far tiles.
      const night = nightFactor() > 0.02;
      if (win) win.visible = night && Math.hypot(camera.x - centre.x, camera.z - centre.z) < 1500;
      for (const p of poolMeshes) p.visible = night && Math.hypot(camera.x - centre.x, camera.z - centre.z) < 750;
    },
    dispose() {
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.geometry.dispose();
      });
      ownWin?.dispose();
    },
    stats,
    lamps,
  };
}

function hashKey(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Kerbed pavements both sides of a real road (gaps where another carriageway crosses). */
function walkRibbons(m: Mesher, r: CityRoad, plan: CityPlan, H: (x: number, z: number) => number, inTile: (x: number, z: number) => boolean) {
  const n = r.xs.length;
  const a = r.half + 0.25;
  const b = r.half + r.walk;
  const step = 2;
  for (let k = 0; k + step < n; k += step) {
    const k1 = Math.min(n - 1, k + step);
    const mx = (r.xs[k] + r.xs[k1]) / 2;
    const mz = (r.zs[k] + r.zs[k1]) / 2;
    if (!inTile(mx, mz)) continue;
    const t0 = tangent(r, k);
    const t1 = tangent(r, k1);
    for (const side of [1, -1]) {
      const n0x = -t0[1] * side;
      const n0z = t0[0] * side;
      const n1x = -t1[1] * side;
      const n1z = t1[0] * side;
      // Another carriageway here (junction mouth)? Leave the gap.
      const probe = (o: number) => plan.isRoad(mx + ((n0x + n1x) / 2) * o, mz + ((n0z + n1z) / 2) * o);
      if (probe(r.half + 1.6) || probe(b - 0.4)) continue;
      const y0 = r.ys[k];
      const y1 = r.ys[k1];
      const ia: V = [r.xs[k] + n0x * a, y0 + 0.16, r.zs[k] + n0z * a];
      const ib: V = [r.xs[k1] + n1x * a, y1 + 0.16, r.zs[k1] + n1z * a];
      const ox0 = r.xs[k] + n0x * b;
      const oz0 = r.zs[k] + n0z * b;
      const ox1 = r.xs[k1] + n1x * b;
      const oz1 = r.zs[k1] + n1z * b;
      const oa: V = [ox0, Math.max(y0 + 0.02, H(ox0, oz0) + 0.1), oz0];
      const ob: V = [ox1, Math.max(y1 + 0.02, H(ox1, oz1) + 0.1), oz1];
      const ka: V = [ia[0], y0 + 0.03, ia[2]];
      const kb: V = [ib[0], y1 + 0.03, ib[2]];
      if (side > 0) {
        // Right of travel: inner → outer is +normal.
        m.quad(ib, ia, oa, ob, WALK);
        m.quad(kb, ka, ia, ib, KERB);
      } else {
        m.quad(ia, ib, ob, oa, WALK);
        m.quad(ka, kb, ib, ia, KERB);
      }
    }
  }
}

function tangent(r: CityRoad, k: number): [number, number] {
  const n = r.xs.length;
  const a = Math.max(0, k - 1);
  const b = Math.min(n - 1, k + 1);
  const dx = r.xs[b] - r.xs[a];
  const dz = r.zs[b] - r.zs[a];
  const l = Math.hypot(dx, dz) || 1;
  return [dx / l, dz / l];
}

/**
 * Tram line: track bed + rails beside the carriageway (boulevard east side,
 * stadium boulevard north side), catenary poles + wire, a stop and a parked tram.
 */
function* tramLines(plan: CityPlan, H: (x: number, z: number) => number, inTile: (x: number, z: number) => boolean, baker: KitBaker, _rng: () => number): KitSteps<void> {
  const lines: { id: string; side: 1 | -1; tramAt: number; stopAt: number }[] = [
    { id: "cadence-boulevard", side: -1, tramAt: 0.42, stopAt: 0.5 },
    { id: "cadence-stadium-boulevard", side: 1, tramAt: 0.55, stopAt: 0.62 },
  ];
  const m = new Mesher();
  const glow = new Mesher();
  const m4 = new THREE.Matrix4();
  for (const line of lines) {
    const r = plan.roads.find((q) => q.id === line.id);
    if (!r) continue;
    const off = r.half + 2.6;
    const n = r.xs.length;
    let acc = 0;
    let len = 0;
    for (let k = 1; k < n; k++) len += Math.hypot(r.xs[k] - r.xs[k - 1], r.zs[k] - r.zs[k - 1]);
    let s = 0;
    for (let k = 0; k + 2 < n; k += 2) {
      const k1 = k + 2;
      const seg = Math.hypot(r.xs[k1] - r.xs[k], r.zs[k1] - r.zs[k]);
      s += seg;
      const t0 = tangent(r, k);
      const t1 = tangent(r, k1);
      const p = (kk: number, t: [number, number], o: number): [number, number] => [r.xs[kk] - t[1] * line.side * o, r.zs[kk] + t[0] * line.side * o];
      const mid = p(k + 1, tangent(r, k + 1), off);
      if (!inTile(mid[0], mid[1])) continue;
      // Skip where the track would cross another carriageway.
      if (plan.isRoad(mid[0], mid[1])) continue;
      const y0 = r.ys[k] + 0.17;
      const y1 = r.ys[k1] + 0.17;
      const strip = (o0: number, o1: number, dy: number, c: string) => {
        const a0 = p(k, t0, off + o0);
        const a1 = p(k, t0, off + o1);
        const b0 = p(k1, t1, off + o0);
        const b1 = p(k1, t1, off + o1);
        const q = (xz: [number, number], y: number): V => [xz[0], y + dy, xz[1]];
        if (line.side > 0) m.quad(q(b0, y1), q(a0, y0), q(a1, y0), q(b1, y1), c);
        else m.quad(q(a0, y0), q(b0, y1), q(b1, y1), q(a1, y0), c);
      };
      strip(-1.5, 1.5, 0, TRACK_BED);
      strip(-0.79, -0.67, 0.03, RAIL);
      strip(0.67, 0.79, 0.03, RAIL);
      // Catenary: pole every ~32 m, wire over the track.
      acc += seg;
      if (acc > 32) {
        acc = 0;
        const pp = p(k, t0, off + 2.6);
        const top = y0 + 6.4;
        m.prism(pp[0], y0 - 0.1, pp[1], 0.13, 6.6, 6, "#4a5560");
        const arm = p(k, t0, off - 0.2);
        m.bar([pp[0], top - 0.2, pp[1]], [arm[0], top - 0.2, arm[1]], 0.08, "#4a5560");
      }
      const w0 = p(k, t0, off);
      const w1 = p(k1, t1, off);
      m.bar([w0[0], y0 + 5.95, w0[1]], [w1[0], y1 + 5.95, w1[1]], 0.03, "#2a2d33");
    }
    // Parked tram + stop at fixed fractions of the line.
    const at = (f: number) => {
      let target = f * len;
      for (let k = 1; k < n; k++) {
        const seg = Math.hypot(r.xs[k] - r.xs[k - 1], r.zs[k] - r.zs[k - 1]);
        if (target <= seg) return k;
        target -= seg;
      }
      return n - 1;
    };
    for (const [f, kind] of [
      [line.tramAt, "tram"],
      [line.stopAt, "stop"],
    ] as const) {
      const k = at(f);
      const t = tangent(r, k);
      const o = kind === "tram" ? off : off + 3.4;
      const x = r.xs[k] - t[1] * line.side * o;
      const z = r.zs[k] + t[0] * line.side * o;
      if (!inTile(x, z)) continue;
      const yaw = Math.atan2(t[0], t[1]);
      const veh = new Mesher();
      if (kind === "tram") tram(veh, glow);
      else tramStop(veh, glow);
      // The stop's shelter back (−X) faces away from the track.
      const ry = kind === "stop" ? yaw + (line.side < 0 ? Math.PI : 0) : yaw;
      trs(x, Math.max(r.ys[k] + 0.17, H(x, z) + 0.05), z, ry, 0, 0, 1, m4);
      baker.geo(veh.geometry(m4), undefined, "near");
      if (!glow.isEmpty()) baker.geo(glow.geometry(m4), undefined, "near", bakedMaterial(), false);
    }
    if (!m.isEmpty()) baker.geo(m.geometry(), undefined, "near");
    yield;
  }
}

export { tileCentre };
