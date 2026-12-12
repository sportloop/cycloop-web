import * as THREE from "three";
import { createRng } from "../../../core/math";
import { bakedGlowMaterial, bakedMaterial } from "../../props/kit";
import { broadleafTree, palmTree, type TreeGeometry } from "../../props/vegetation";
import { addKitTrees } from "../../flora";
import { CROWN } from "../../flora/spacing";
import { KitBaker, kitLod, meshStats, type KitLamp } from "../castle/common";
import { buildWindowGlow, type WindowQuad } from "../castle/windows";
import type { KitSteps } from "../steps";
import type { KitBuild, SiteContext } from "../types";
import { Sink, nightFactor, nightPool, tickPlateau, trs } from "../plateau/common";
import { CATHEDRAL, FOUNTAIN, MARKET_HALL, cityWaterSD } from "../../../world/cadenceLayout";
import { buildingFar, buildingNear, type LocalLit, type ScreenQuad } from "./buildings";
import { cathedral, cityLamp, fountain, lampRecord, marketHall, tram, tramStop } from "./landmarks";
import { Mesher, type V } from "./mesher";
import { CITY_ZONE, cityPlanSteps, tileCentre, tileOf, TILE, type CityRoad, type CityPlan, type Street } from "./plan";
import { emitZebra, type QuadSink } from "../sidewalk";
import { screenMaterial, screenGeometry } from "./screens";

/**
 * One 500 m tile of Port Cadence's city fabric: the buildings on its lots
 * (near models ↔ impostor boxes swapped per tile), the paving (pavements,
 * squares, quays), the side streets (ribbons with kerbed pavements), kerbed
 * pavements along the rideable roads, street trees, city lamps (registered
 * for the night light field), the landmarks in the tile (cathedral, the
 * square's fountain, the market hall), the tram lines with their catenary,
 * the business district's big screens and one night-window overlay. A tile is ~6 draw calls (solid, near | far, detail,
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

/** Paving by plan kind: 0 pavement, 1 (unused), 2 plaza, 3 quay stone, 4 Old Town paving, 5 a road's pavement. */
const PAVE = ["#d3ccbf", "#5b5f67", "#ddd4c2", "#d8ccb4", "#dfcdb0", "#d6cfc2"];
const STREET = "#62666d";
const LANE = "#a2978a";
const KERB = "#b5aea2";
const TACTILE = "#cdb48a";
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
  const screens: ScreenQuad[] = [];
  const screenWorld: { q: [V, V, V, V]; panel: number }[] = [];
  let n = 0;
  for (const l of lots) {
    const lit: LocalLit[] = [];
    const brng = createRng(l.spec.seed);
    screens.length = 0;
    buildingNear(mesh, l.spec, brng, lit, screens);
    trs(l.x, l.y, l.z, l.yaw, 0, 0, 1, m4);
    for (const sq of screens) {
      const w = sq.q.map((p) => {
        const v = new THREE.Vector3(...p).applyMatrix4(m4);
        return [v.x, v.y, v.z] as V;
      }) as [V, V, V, V];
      screenWorld.push({ q: w, panel: sq.panel });
    }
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

  // --- The hardscape (one surface: pavements, squares, quays, courtyards; plan.hard), the side
  // streets' carriageways (ribbons in the holes it leaves) and the zebras across the mouths.
  const pave = new Mesher();
  const H = ctx.heightAt;
  {
    const [tx, tz] = spec.tile.split(",").map(Number);
    const q = (v: number, up: boolean) => (up ? Math.ceil(v / 4) : Math.floor(v / 4)) * 4;
    const x0 = Math.max(tx * TILE, q(CITY_ZONE.x0, false));
    const x1 = Math.min((tx + 1) * TILE, q(CITY_ZONE.x1, true));
    const z0 = Math.max(tz * TILE, q(CITY_ZONE.z0, false));
    const z1 = Math.min((tz + 1) * TILE, q(CITY_ZONE.z1, true));
    if (x1 > x0 && z1 > z0)
      yield* plan.hard.meshSteps(x0, z0, x1, z1, (a, b, c, colour) => pave.tri(a, b, c, colour), {
        top: (x, z) => PAVE[plan.pavingAt(x, z)],
        kerb: KERB,
        face: KERB,
        tactile: TACTILE,
        skirt: KERB,
      });
  }
  yield;
  for (const st of plan.streets) streetRibbon(pave, st, plan, inTile);
  const sink: QuadSink = (a, b, c, d, colour) => pave.quad(a, b, c, d, colour);
  for (const z of plan.zebras) if (z.tile === spec.tile) emitZebra(z, sink, plan.surfaceAt);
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
    addKitTrees("cadence-city", [{ x: t.x, z: t.z, r: (t.kind === "palm" ? CROWN.palm! : CROWN.broadleaf!) * t.s }]);
    // Tree grate.
    pave.box(t.x - 0.9, t.x + 0.9, t.y - 0.12, t.y + 0.03, t.z - 0.9, t.z + 0.9, "#6d6a62", 0b110111);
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
  const cat = CATHEDRAL;
  if (inTile(cat.x, cat.z)) {
    const y = Math.min(H(cat.x + 28, cat.z), H(cat.x, cat.z), H(cat.x - 30, cat.z), H(cat.x, cat.z - 18), H(cat.x, cat.z + 18)) + 0.1;
    const out = cathedral(solid, glow);
    trs(cat.x, y, cat.z, cat.yaw, 0, 0, 1, m4);
    both(solid.geometry(m4));
    both(glow.geometry(m4));
    const c = Math.cos(cat.yaw);
    const s = Math.sin(cat.yaw);
    for (const w of out.windows) windows.push({ ...w, x: cat.x + w.x * c + w.z * s, y: y + w.y, z: cat.z - w.x * s + w.z * c, yaw: cat.yaw + w.yaw, seed: 0.5 });
    // Floodlights on the front at night (pools on the square).
    const fx = cat.x + Math.sin(cat.yaw) * 40;
    const fz = cat.z + Math.cos(cat.yaw) * 40;
    lamps.push({ id: "cadence-floodlight", x: fx, y: y, z: fz, yaw: 0, head: { x: cat.x + Math.sin(cat.yaw) * 36, y: y + 14, z: cat.z + Math.cos(cat.yaw) * 36 }, range: 46, intensity: 2.4 });
  }
  if (inTile(FOUNTAIN.x, FOUNTAIN.z)) {
    const y = plan.hard.top(FOUNTAIN.x, FOUNTAIN.z) + 0.03;
    fountain(solid, glow, FOUNTAIN.r);
    trs(FOUNTAIN.x, y, FOUNTAIN.z, 0, 0, 0, 1, m4);
    both(solid.geometry(m4));
    baker.geo(glow.geometry(m4), undefined, "near", bakedGlowMaterial(), false);
    lamps.push({ id: "cadence-floodlight", x: FOUNTAIN.x, y, z: FOUNTAIN.z, yaw: 0, head: { x: FOUNTAIN.x, y: y + 6, z: FOUNTAIN.z }, range: 22, intensity: 1.6 });
  }
  {
    const [a, b] = [MARKET_HALL.a, MARKET_HALL.b];
    const cx = (a[0] + b[0]) / 2;
    const cz = (a[1] + b[1]) / 2;
    if (inTile(cx, cz)) {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      // Floor level: the course's level along the hall (the street runs through the middle).
      const crit = plan.roads.find((r) => r.id === "cadence-crit");
      let y = H(cx, cz);
      if (crit) {
        let best = Infinity;
        for (let i = 0; i < crit.xs.length; i++) {
          const d = (crit.xs[i] - cx) ** 2 + (crit.zs[i] - cz) ** 2;
          if (d < best) {
            best = d;
            y = crit.ys[i];
          }
        }
      }
      marketHall(solid, glow, len, MARKET_HALL.w, MARKET_HALL.h, rng);
      trs(cx, y + 0.12, cz, Math.atan2(b[0] - a[0], b[1] - a[1]), 0, 0, 1, m4);
      both(solid.geometry(m4));
      baker.geo(glow.geometry(m4), undefined, "near", bakedGlowMaterial(), false);
      for (let k = -1; k <= 1; k++) {
        const x = cx + ((b[0] - a[0]) / len) * k * len * 0.3;
        const z = cz + ((b[1] - a[1]) / len) * k * len * 0.3;
        lamps.push({ id: "cadence-floodlight", x, y, z, yaw: 0, head: { x, y: y + 7, z }, range: 20, intensity: 1.8 });
      }
    }
  }
  yield* tramLines(plan, H, inTile, baker, rng);
  yield;

  // --- Assemble.
  const built = yield* baker.buildSteps(`cadence-city:${spec.tile}`);
  const root = built.root;
  // Big screens (one textured draw call per tile that has any).
  if (screenWorld.length) {
    const sm = new THREE.Mesh(screenGeometry(screenWorld), screenMaterial());
    sm.name = "cadence-screens";
    root.add(sm);
  }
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
      // (The screen material is shared: never disposed here.)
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


/**
 * A side street's carriageway (asphalt; Old Town lanes in setts), following
 * the ground; at a mouth it runs on through the road's pavement to the road's
 * edge at the road's level (a touch wider there, tucked under the pavements'
 * dropped ends). Its pavements are planned with the rest (plan.walks).
 */
function streetRibbon(m: Mesher, st: Street, plan: CityPlan, inTile: (x: number, z: number) => boolean) {
  const P = st.pts;
  const n = P.length;
  if (n < 2) return;
  const tan = (k: number): [number, number] => {
    const a = P[Math.max(0, k - 1)];
    const b = P[Math.min(n - 1, k + 1)];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  };
  const col = st.district === "old" ? LANE : STREET;
  /** Half-width at point k: widened by 0.35 m near a mouth. */
  const halfAt = (k: number) => {
    let w = 0;
    for (const mo of st.mouths) if (mo) w = Math.max(w, 1 - Math.min(1, Math.max(0, (Math.hypot(P[k][0] - mo.x, P[k][1] - mo.z) - 9) / 3)));
    // Tucked under the hardscape's kerb (its line is STREET_KERB past the half width).
    return st.half + 0.25 + 0.35 * w;
  };
  for (let k = 0; k + 1 < n; k++) {
    const [ax, az] = P[k];
    const [bx, bz] = P[k + 1];
    if (!inTile((ax + bx) / 2, (az + bz) / 2)) continue;
    const ta = tan(k);
    const tb = tan(k + 1);
    const pt = (x: number, z: number, t: [number, number], o: number): V => {
      const px = x - t[1] * o;
      const pz = z + t[0] * o;
      return [px, plan.streetY(st, px, pz), pz];
    };
    const ha = halfAt(k);
    const hb = halfAt(k + 1);
    // Carriageway (right of travel is +o).
    m.quad(pt(ax, az, ta, ha), pt(bx, bz, tb, hb), pt(bx, bz, tb, -hb), pt(ax, az, ta, -ha), col);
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
      // Skip where the track would cross another carriageway or run over water (bridges carry the road only).
      if (plan.isRoad(mid[0], mid[1]) || cityWaterSD(mid[0], mid[1]) < 6) continue;
      const y0 = r.ys[k] + 0.17;
      const y1 = r.ys[k1] + 0.17;
      const strip = (o0: number, o1: number, dy: number, c: string) => {
        const a0 = p(k, t0, off + o0);
        const a1 = p(k, t0, off + o1);
        const b0 = p(k1, t1, off + o0);
        const b1 = p(k1, t1, off + o1);
        // On the pavement's top (the hardscape), a touch over it.
        const q = (xz: [number, number], _y: number): V => [xz[0], plan.hard.top(xz[0], xz[1]) + 0.02 + dy, xz[1]];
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
      trs(x, plan.hard.top(x, z) + 0.02, z, ry, 0, 0, 1, m4);
      baker.geo(veh.geometry(m4), undefined, "near");
      if (!glow.isEmpty()) baker.geo(glow.geometry(m4), undefined, "near", bakedMaterial(), false);
    }
    if (!m.isEmpty()) baker.geo(m.geometry(), undefined, "near");
    yield;
  }
}

export { tileCentre };
