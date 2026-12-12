import { smoothstep } from "../../../core/math";
import * as THREE from "three";
import { LineIndex, type Zebra } from "../sidewalk";
import { Hardscape } from "../hardscape";
import { drawnGround } from "../drawnGround";
import { registerWalkable } from "../../walkable";
import { zebraMesh } from "../zebra";
import { runSteps, type KitSteps } from "../steps";
import { createRng } from "../../../core/math";
import { bakedMaterial, clothMaterial } from "../../props/kit";
import type { KitBuild, PathXZ, SiteContext } from "../types";
import { OTHER_SHOPS, TOWN_SHOPS, bunting, churchGeometry, houseProxy, placeWindows, townhouse, townhouseSpec } from "./buildings";
import { cobbleRoadMaterial, pavedRect } from "./cobble";
import {
  Corridors,
  KitBaker,
  Occupancy,
  keepOutSteps,
  kitLod,
  lotLevel,
  nearestOnPath,
  meshStats,
  rectHeights,
  resolvePath,
  samplePath,
  yawFacing,
  type Geo,
  type KitLamp,
  type ResolvedPath,
} from "./common";
import { bikesAgainstWall, placeLamp, prop, treeGeo, treePit } from "./furniture";
import { buildWindowGlow, type WindowQuad } from "./windows";

export type SquareEdge = "+x" | "-x" | "+z" | "-z";

export type MarketTownSpec = {
  /** Centre of the market square (world XZ, metres). */
  center: { x: number; z: number };
  /** Square size: `w` along the square's local X, `d` along local Z. Default 60 × 44. */
  size?: { w: number; d: number };
  /** Square orientation (radians about +Y). Local +X = (cos, 0, −sin), local +Z = (sin, 0, cos). Default 0. */
  yaw?: number;
  /** Roads through / out of the town. Kept clear (width + shoulders); houses line them. */
  roads: PathXZ[];
  /** Carriageway width (m). Default 8. */
  roadWidth?: number;
  /** Shoulder each side kept clear (m). Default 1.4 (matches render/road.ts). */
  shoulder?: number;
  /** Pavement between the shoulder and the house fronts (m). Default 2.6. */
  sidewalk?: number;
  /** Streets are lined with houses up to this distance from the square centre (m). Default 170. */
  radius?: number;
  /** Which side of the square gets the church (default: the freest edge). */
  churchEdge?: SquareEdge;
  /** Distance beyond which small furniture chunks are hidden (m). Default 170. */
  detailFar?: number;
  /** Beyond this, houses swap to low-poly proxies (m). Default 120. */
  lodFar?: number;
  /** Texture anisotropy for the paving. Default 8. */
  anisotropy?: number;
};

export type MarketTownBuild = KitBuild & {
  /** Street lamps to register with the night lighting (see `KitLamp`). */
  lamps: KitLamp[];
  /** Footprints (circles) of everything built, to keep other scatter out. */
  footprints: { x: number; z: number; r: number }[];
  /** Top of the church spire (landmark, world). */
  landmark: THREE.Vector3;
};

const BUNT_SETS: string[][] = [
  ["#e2483d", "#fbf6ec", "#2f7fd1"],
  ["#e2483d", "#f6c945", "#2f7fd1", "#5fae4a", "#f27ba6", "#f08a2b"],
  ["#f6c945", "#fbf6ec"],
  ["#2aa69a", "#fbf6ec", "#f08a2b"],
];

type House = { x: number; z: number; y: number; yaw: number; w: number; d: number; floors: number; edge?: SquareEdge; side?: number; road?: number; along?: number; cafe: boolean };

export function buildMarketTown(ctx: SiteContext, spec: MarketTownSpec): MarketTownBuild {
  return runSteps(marketTownSteps(ctx, spec));
}

/** `buildMarketTown`, sliced (see mainland/steps.ts). */
export function* marketTownSteps(ctx: SiteContext, spec: MarketTownSpec): KitSteps<MarketTownBuild> {
  const rng = createRng(ctx.seed ^ 0x6d61726b);
  const W = spec.size?.w ?? 60;
  const D = spec.size?.d ?? 44;
  const yaw = spec.yaw ?? 0;
  const rw = spec.roadWidth ?? 8;
  const shoulder = spec.shoulder ?? 1.4;
  const walk = spec.sidewalk ?? 2.6;
  const radius = spec.radius ?? 170;
  const half = rw / 2 + shoulder;
  const { x: cx, z: cz } = spec.center;
  const cs = Math.cos(yaw);
  const sn = Math.sin(yaw);
  const toW = (u: number, v: number) => ({ x: cx + u * cs + v * sn, z: cz - u * sn + v * cs });
  const toL = (x: number, z: number) => {
    const dx = x - cx;
    const dz = z - cz;
    return { u: dx * cs - dz * sn, v: dx * sn + dz * cs };
  };
  const inSquare = (x: number, z: number, pad = 0) => {
    const l = toL(x, z);
    return Math.abs(l.u) < W / 2 + pad && Math.abs(l.v) < D / 2 + pad;
  };

  const roads: ResolvedPath[] = [];
  const corr = new Corridors();
  for (const r of spec.roads) {
    roads.push(resolvePath(r, ctx));
    corr.add(roads[roads.length - 1], half);
    yield;
  }
  // The town's walkable hardscape (render/mainland/hardscape.ts): ONE surface along every street in
  // town — kerbed against every carriageway (the town's streets and any other road running in, known
  // by distance), ending in a skirt at the house fronts / the square / the town's edge, with a zebra
  // and dished kerbs wherever a walking line crosses a mouth. Built first: house floors and street
  // furniture stand on it.
  const KERB = rw / 2 + 0.15;
  const BACK = half + walk;
  const townIdx = new LineIndex(16);
  roads.forEach((r, i) => townIdx.add(i, r.xs, r.zs));
  const squareOut = (x: number, z: number) => {
    const l = toL(x, z);
    return Math.max(Math.abs(l.u) - W / 2, Math.abs(l.v) - D / 2);
  };
  const outer = (x: number, z: number) => {
    let band = -Infinity;
    townIdx.near(x, z, BACK + 12, (_i, d) => {
      band = Math.max(band, BACK - d);
    });
    if (band === -Infinity) band = -12;
    return Math.min(band, radius + 4 - Math.hypot(x - cx, z - cz), squareOut(x, z));
  };
  const preHard = new Hardscape({
    lines: roads.map((r) => ({ xs: r.xs, zs: r.zs, ys: r.ys, kerb: KERB, walk: BACK - KERB })),
    ground: drawnGround(ctx.heightAt),
    outer,
    carriage: ctx.roadDistance ? (x, z) => ({ c: ctx.roadDistance!(x, z) - 0.15, level: ctx.roadSurface?.(x, z) ?? null }) : undefined,
    rise: 0.15,
    blend: 2,
    // Flush with the square where the pavement runs into it (a 2.5 m ramp down to the plaza's level).
    meet: (x, z) => {
      const d = squareOut(x, z);
      return d > 2.5 ? null : { y: ctx.heightAt(x, z) + 0.04, w: 1 - smoothstep(0, 2.5, d) };
    },
  });
  const townZebras: Zebra[] = [];
  for (const r of roads) {
    yield;
    const pts: { x: number; z: number }[] = [];
    for (let d = 0; d <= r.length; d += 2) {
      const s = samplePath(r, d);
      if (Math.hypot(s.x - cx, s.z - cz) < radius) pts.push(s);
    }
    for (const z of preHard.crossingsAlong(pts, KERB + (BACK - KERB) / 2, [-1, 1], 30)) {
      const mx = (z.ax + z.bx) / 2;
      const mz = (z.az + z.bz) / 2;
      // Both ends on the town's pavement (not into the square or past the town's edge).
      if (outer(z.ax, z.az) < 0.3 || outer(z.bx, z.bz) < 0.3 || inSquare(mx, mz, 1)) continue;
      if (townZebras.some((q) => Math.hypot((q.ax + q.bx) / 2 - mx, (q.az + q.bz) / 2 - mz) < 4)) continue;
      townZebras.push(z);
    }
  }
  const hard = preHard.withCrossings(townZebras);
  registerWalkable({
    id: "market-town",
    x0: cx - radius - 12,
    x1: cx + radius + 12,
    z0: cz - radius - 12,
    z1: cz + radius + 12,
    // The square is paved at the ground (+4 cm, the plaza mesh); the streets' pavements are the hardscape.
    top: (x, z) => (inSquare(x, z, 0) ? ctx.heightAt(x, z) + 0.04 : hard.walkTop(x, z)),
    hard,
  });

  const occ = new Occupancy();
  const baker = new KitBaker(200);
  const windows: WindowQuad[] = [];
  const lamps: KitLamp[] = [];
  const houses: House[] = [];
  const m4 = new THREE.Matrix4();

  // ------------------------------------------------------------ square edges
  const edges: { id: SquareEdge; n: [number, number]; t: [number, number]; ext: number; len: number }[] = [
    { id: "+z", n: [0, 1], t: [1, 0], ext: D / 2, len: W },
    { id: "-z", n: [0, -1], t: [-1, 0], ext: D / 2, len: W },
    { id: "+x", n: [1, 0], t: [0, -1], ext: W / 2, len: D },
    { id: "-x", n: [-1, 0], t: [0, 1], ext: W / 2, len: D },
  ];
  /** World point on an edge at tangent param `a`, `out` metres outward. */
  const edgePt = (e: (typeof edges)[number], a: number, out: number) =>
    toW(e.n[0] * (e.ext + out) + e.t[0] * a, e.n[1] * (e.ext + out) + e.t[1] * a);
  /** Yaw for something on an edge facing into the square. */
  const edgeYaw = (e: (typeof edges)[number]) => {
    const f = toW(-e.n[0], -e.n[1]);
    return yawFacing(f.x - cx, f.z - cz);
  };

  // ------------------------------------------------------------ church
  const CH_W = 20;
  const CH_D = 32;
  let landmark = new THREE.Vector3(cx, ctx.heightAt(cx, cz) + 40, cz);
  {
    const order = spec.churchEdge ? edges.filter((e) => e.id === spec.churchEdge) : [...edges].sort((a, b) => b.len - a.len);
    let placed = false;
    for (const e of order) {
      if (placed) break;
      yield;
      const lim = Math.max(0, e.len / 2 - CH_W / 2 + 4);
      const cands: number[] = [0];
      for (let a = 2; a <= lim; a += 2) cands.push(a, -a);
      for (const a of cands) {
        const c = edgePt(e, a, CH_D / 2);
        const ry = edgeYaw(e);
        if (!corr.rectClear(c.x, c.z, ry, CH_W, CH_D, walk)) continue;
        const { lo, hi } = rectHeights(ctx, c.x, c.z, ry, CH_W, CH_D);
        if (hi - lo > 6) continue;
        const o = edgePt(e, a, 2.9); // nave front origin (tower front ≈ on the edge line)
        const y = hi + 0.3;
        const ch = churchGeometry(y - lo + 0.6);
        m4.makeRotationY(ry).setPosition(o.x, y, o.z);
        baker.geo(ch.geo, m4, "solid");
        placeWindows(ch.windows, m4, ry, 0.5, windows);
        landmark = ch.top.clone().applyMatrix4(m4);
        occ.addRect(c.x, c.z, ry, CH_W, CH_D);
        placed = true;
        break;
      }
    }
  }

  yield;
  // ------------------------------------------------------------ houses
  let cafeCount = 0;
  const addHouse = (x: number, z: number, ry: number, w: number, d: number, shopChance: number, extra: Partial<House>, tight = false) => {
    if (!occ.rectFree(x, z, ry, w, d, 0.9)) return false;
    if (!corr.rectClear(x, z, ry, w, d, walk - 0.2)) return false;
    // Floor at the pavement / square in front of the door; skip lots the hill would bury.
    const fx = x + Math.sin(ry) * (d / 2 + 0.6);
    const fzz = z + Math.cos(ry) * (d / 2 + 0.6);
    let frontGround = ctx.heightAt(fx, fzz) + 0.04;
    if (extra.edge === undefined) {
      let best = Infinity;
      let roadY = frontGround;
      for (const c of corr.list) {
        const n = nearestOnPath(c.path, fx, fzz);
        if (n.dist < best) {
          best = n.dist;
          roadY = n.y;
        }
      }
      frontGround = hard.walkTop(fx, fzz) ?? Math.max(roadY, ctx.heightAt(fx, fzz)) + 0.15;
    }
    const lot = lotLevel(ctx, x, z, ry, w, d, frontGround);
    if (!lot) return false;
    let shop = null;
    if (rng() < shopChance) {
      const wantCafe = extra.edge !== undefined && cafeCount < 6 && rng() < 0.7;
      shop = wantCafe ? TOWN_SHOPS[cafeCount++ % TOWN_SHOPS.length] : OTHER_SHOPS[Math.floor(rng() * OTHER_SHOPS.length)];
    }
    const hs = townhouseSpec(rng, w - 0.02, d, { shop, minFloors: tight ? 2 : 2, maxFloors: tight ? 3 : 4, tight });
    const { y, lo, frontStep } = lot;
    const { geo, windows: wl } = townhouse(hs, y - lo + 0.3, frontStep);
    m4.makeRotationY(ry).setPosition(x, y, z);
    baker.geo(geo, m4, "near");
    baker.geo(houseProxy(hs, y - lo + 0.3), m4, "far");
    placeWindows(wl, m4, ry, (hs.seed % 1000) / 1000, windows);
    occ.addRect(x, z, ry, w, d);
    const cafe = !!shop && TOWN_SHOPS.includes(shop);
    houses.push({ x, z, y, yaw: ry, w, d, floors: hs.floors, cafe, ...extra });
    return true;
  };

  for (const e of edges) {
    const ry = edgeYaw(e);
    let a = -e.len / 2 - 4;
    while (a < e.len / 2 + 4) {
      yield;
      const w = 5.4 + rng() * 2.2;
      const d = 9 + rng() * 2;
      const c = edgePt(e, a + w / 2, d / 2);
      addHouse(c.x, c.z, ry, w, d, 0.65, { edge: e.id });
      a += w;
    }
  }

  for (let ri = 0; ri < roads.length; ri++) {
    const road = roads[ri];
    for (const side of [-1, 1]) {
      let d = 0;
      while (d < road.length) {
        const s0 = samplePath(road, d);
        if (Math.hypot(s0.x - cx, s0.z - cz) > radius + 10 || inSquare(s0.x, s0.z, 6)) {
          d += 4;
          continue;
        }
        if (rng() < 0.06) {
          d += 6 + rng() * 6;
          continue;
        }
        const n = 2 + Math.floor(rng() * 4);
        const widths: number[] = [];
        for (let i = 0; i < n; i++) widths.push(5 + rng() * 2.2);
        const total = widths.reduce((p, q) => p + q, 0);
        const s = samplePath(road, d + total / 2);
        const nx = -s.tz * side;
        const nz = s.tx * side;
        const ry = yawFacing(-nx, -nz);
        const lx = Math.cos(ry);
        const lz = -Math.sin(ry);
        let u = -total / 2;
        const dep = 8 + rng() * 2;
        for (let i = 0; i < widths.length; i++) {
          const w = widths[i];
          const cu = u + w / 2;
          u += w;
          const hd = dep + (i % 2) * 0.4;
          const off = half + walk + hd / 2 + (i % 2) * 0.1;
          const x = s.x + nx * off + lx * cu;
          const z = s.z + nz * off + lz * cu;
          if (Math.hypot(x - cx, z - cz) > radius || inSquare(x, z, 1)) continue;
          yield;
          addHouse(x, z, ry, w, hd, 0.22, { side, road: ri, along: d + total / 2 + cu * side });
        }
        d += total + 1.5 + rng() * 5;
      }
    }
  }

  yield;
  // ------------------------------------------------------------ square paving
  const plaza = pavedRect(ctx, cx, cz, yaw, W, D, cobbleRoadMaterial({ anisotropy: spec.anisotropy, style: "plaza" }), 0.04);
  plaza.name = "town-plaza";
  yield;

  // Is a point on the square, clear of roads and other stuff?
  const squareSpot = (x: number, z: number, r: number, margin = 0.6) => inSquare(x, z, -r) && corr.clear(x, z, r, margin) && occ.free(x, z, r, 0.2);
  const yAt = (x: number, z: number) => ctx.heightAt(x, z) + 0.04;

  // Fountain nearest the centre.
  let fountain: { x: number; z: number } | null = null;
  for (let r = 0; r < Math.min(W, D) / 2 && !fountain; r += 2) {
    const steps = r === 0 ? 1 : Math.ceil((2 * Math.PI * r) / 3);
    for (let k = 0; k < steps; k++) {
      const a = (k / steps) * Math.PI * 2;
      const p = toW(Math.cos(a) * r, Math.sin(a) * r);
      if (squareSpot(p.x, p.z, 4.5, 1)) {
        fountain = p;
        break;
      }
    }
  }
  yield;
  if (fountain) {
    baker.object(prop("harbour-fountain", rng), fountain.x, yAt(fountain.x, fountain.z) - 0.05, fountain.z, yaw, "solid", 1.9);
    occ.add(fountain.x, fountain.z, 4.2);
    yield;
    // Plane trees + benches around it.
    for (let k = 0; k < 4; k++) {
      const a = yaw + Math.PI / 4 + (k * Math.PI) / 2;
      const x = fountain.x + Math.cos(a) * 10.5;
      const z = fountain.z + Math.sin(a) * 10.5;
      if (!squareSpot(x, z, 1.6)) continue;
      yield;
      const g = treeGeo();
      g.rotateY(k * 1.7);
      baker.geo(g, m4.makeTranslation(x, yAt(x, z) - 0.1, z), "solid");
      baker.geo(treePit(), m4.makeTranslation(x, yAt(x, z), z), "detail");
      occ.add(x, z, 1.6);
    }
    for (let k = 0; k < 4; k++) {
      const a = yaw + (k * Math.PI) / 2;
      const x = fountain.x + Math.cos(a) * 6.4;
      const z = fountain.z + Math.sin(a) * 6.4;
      if (!squareSpot(x, z, 1)) continue;
      baker.object(prop("harbour-bench", rng), x, yAt(x, z), z, yawFacing(fountain.x - x, fountain.z - z) + Math.PI);
      occ.add(x, z, 1);
    }
  }

  // Café terraces, bike racks and parked road bikes in front of cafés / shops.
  yield;
  for (const h of houses) {
    if (!h.cafe && !(h.edge && rng() < 0.3)) continue;
    yield;
    const fx = Math.sin(h.yaw);
    const fz = Math.cos(h.yaw);
    const rx = Math.cos(h.yaw);
    const rz = -Math.sin(h.yaw);
    const front = (k: number, lat: number) => ({ x: h.x + fx * (h.d / 2 + k) + rx * lat, z: h.z + fz * (h.d / 2 + k) + rz * lat });
    const ok = (x: number, z: number, r: number) => (h.edge ? inSquare(x, z, -0.3) : true) && corr.clear(x, z, r, 0.3) && occ.free(x, z, r, 0.1);
    if (h.cafe) {
      if (h.edge && h.w > 6.2 && rng() < 0.5) {
        const p = front(2.6, 0);
        if (ok(p.x, p.z, 2.4)) {
          baker.object(prop("village-cafe-terrace", rng), p.x, yAt(p.x, p.z), p.z, h.yaw);
          occ.add(p.x, p.z, 2.4);
        }
      } else {
        for (const lat of [-h.w / 4, h.w / 4]) {
          const p = front(h.edge ? 2.6 : 1.5, lat);
          if (!ok(p.x, p.z, 1.2)) continue;
          baker.object(prop("harbour-cafe-set", rng), p.x, yAt(p.x, p.z), p.z, h.yaw + (rng() - 0.5) * 0.5);
          occ.add(p.x, p.z, 1.2);
        }
      }
      // Road bikes leaning on the café wall.
      const nb = 2 + Math.floor(rng() * 3);
      const lat = (rng() < 0.5 ? -1 : 1) * (h.w / 2 - 0.4 - nb * 0.4);
      const wp = front(0, lat);
      baker.geo(bikesAgainstWall(rng, nb), m4.makeRotationY(h.yaw).setPosition(wp.x, yAt(wp.x, wp.z), wp.z), "detail");
    }
    if (rng() < 0.55) {
      const p = front(h.edge ? 5.2 : 1.4, (rng() < 0.5 ? -1 : 1) * (h.w / 2 - 0.6));
      if (ok(p.x, p.z, 1.1)) {
        baker.object(prop("harbour-bike-rack", rng), p.x, yAt(p.x, p.z), p.z, h.yaw + Math.PI / 2);
        occ.add(p.x, p.z, 1.1);
      }
    } else if (rng() < 0.6) {
      const p = front(0.7, (rng() < 0.5 ? -1 : 1) * (h.w / 2 - 0.8));
      if (ok(p.x, p.z, 0.6)) baker.object(prop("harbour-planters", rng), p.x, yAt(p.x, p.z), p.z, h.yaw);
    }
  }

  // Market stalls: rows across the free part of the square, facing each other.
  {
    let count = 0;
    for (const vRow of [-D / 2 + 9, D / 2 - 9, -D / 2 + 14.5, D / 2 - 14.5]) {
      yield;
      for (let u = -W / 2 + 7; u <= W / 2 - 7 && count < 10; u += 3.3) {
        const p = toW(u, vRow);
        if (!squareSpot(p.x, p.z, 1.6, 0.8)) continue;
        if (fountain && Math.hypot(p.x - fountain.x, p.z - fountain.z) < 8) continue;
        const f = toW(u, vRow > 0 ? vRow - 5 : vRow + 5);
        const ry = yawFacing(f.x - p.x, f.z - p.z);
        baker.object(prop("harbour-market-stall", rng), p.x, yAt(p.x, p.z), p.z, ry);
        occ.add(p.x, p.z, 1.6);
        count += 1;
        if (rng() < 0.35) {
          const q = { x: p.x + Math.sin(ry) * -1.4 + Math.cos(ry) * 1.6, z: p.z + Math.cos(ry) * -1.4 - Math.sin(ry) * 1.6 };
          if (occ.free(q.x, q.z, 0.7)) baker.object(prop("harbour-crates", rng), q.x, yAt(q.x, q.z), q.z, rng() * 6);
        }
      }
    }
  }

  // Lamps: banner lamps round the square, wrought-iron lamps along the streets.
  yield;
  for (const e of edges) {
    for (const a of [-e.len / 2 + 2.5, 0, e.len / 2 - 2.5]) {
      const p = edgePt(e, a, -2.2);
      if (!squareSpot(p.x, p.z, 0.6, 0.4)) continue;
      lamps.push(placeLamp(baker, "village-banner-lamp", rng, p.x, yAt(p.x, p.z), p.z, edgeYaw(e) + Math.PI / 2));
      occ.add(p.x, p.z, 0.6);
      yield;
    }
  }
  for (const road of roads) {
    let side = 1;
    for (let d = 6; d < road.length; d += 24) {
      const s = samplePath(road, d);
      if (Math.hypot(s.x - cx, s.z - cz) > radius || inSquare(s.x, s.z, 3)) continue;
      side = -side;
      const off = half + 0.55;
      const x = s.x - s.tz * side * off;
      const z = s.z + s.tx * side * off;
      if (!corr.clear(x, z, 0.3, 0.2) || !occ.free(x, z, 0.4)) continue;
      // Arm (+Z of the prop) reaches over the road.
      if (hard.kerbDistance(x, z) < 0.3) continue;
      lamps.push(placeLamp(baker, "harbour-street-lamp", rng, x, hard.walkTop(x, z) ?? Math.max(s.y, ctx.heightAt(x, z)) + 0.14, z, yawFacing(s.tz * side, -s.tx * side)));
      occ.add(x, z, 0.4);
      yield;
    }
  }

  // Pavements along the streets in town (kerbed, pale stone): the hardscape built above, meshed once.
  yield;
  {
    const pos: number[] = [];
    const cols: number[] = [];
    const c = new THREE.Color();
    const tris = hard.meshSteps(cx - radius - 12, cz - radius - 12, cx + radius + 12, cz + radius + 12, (a, b, cc, hex) => {
      c.set(hex);
      for (const p of [a, b, cc]) {
        pos.push(p[0], p[1], p[2]);
        cols.push(c.r, c.g, c.b);
      }
    }, { top: () => "#ddd1bb", kerb: "#b9ab93", face: "#b9ab93", tactile: "#c9a86e", skirt: "#b9ab93" });
    yield* tris;
    if (pos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
      g.computeVertexNormals();
      baker.geo(g, undefined, "solid", bakedMaterial(), false);
    }
  }
  yield;

  // Bunting across the streets and over the square.
  {
    const lines: Geo[] = [];
    const flags: Geo[] = [];
    let phase = 0;
    const anchor = (h: House) => {
      const fx = Math.sin(h.yaw);
      const fz = Math.cos(h.yaw);
      return new THREE.Vector3(h.x + fx * (h.d / 2 + 0.1), h.y + Math.min(h.floors, 2) * 2.8 + 0.9, h.z + fz * (h.d / 2 + 0.1));
    };
    // Pairs first (cheap), then one string of bunting per step.
    const pairs: [House, House][] = [];
    const link = (a: House, b: House) => pairs.push([a, b]);
    // Streets: pair houses across the road with similar along-distance.
    roads.forEach((_r, ri) => {
      const L = houses.filter((h) => h.road === ri && h.side === -1);
      const R = houses.filter((h) => h.road === ri && h.side === 1);
      L.forEach((h, i) => {
        if (i % 2) return;
        let best: House | null = null;
        let bd = 9;
        for (const o of R) {
          const dd = Math.abs((o.along ?? 0) - (h.along ?? 0));
          const span = Math.hypot(o.x - h.x, o.z - h.z);
          if (dd < bd && span < 40) {
            bd = dd;
            best = o;
          }
        }
        if (best) link(h, best);
      });
    });
    // Square: zig-zag between facing edges.
    for (const [ea, eb] of [
      ["+z", "-z"],
      ["+x", "-x"],
    ] as const) {
      const A = houses.filter((h) => h.edge === ea);
      const B = houses.filter((h) => h.edge === eb);
      A.forEach((h, i) => {
        if (!B.length || i % 2) return;
        const lh = toL(h.x, h.z);
        let best = B[0];
        let bd = Infinity;
        for (const o of B) {
          const lo = toL(o.x, o.z);
          const dd = ea === "+z" ? Math.abs(lo.u - lh.u + 8) : Math.abs(lo.v - lh.v + 8);
          if (dd < bd) {
            bd = dd;
            best = o;
          }
        }
        link(h, best);
      });
    }
    for (const [a, b] of pairs) {
      yield;
      const r = bunting(anchor(a), anchor(b), BUNT_SETS[phase % BUNT_SETS.length], phase * 0.7);
      phase += 1;
      if (!r) continue;
      lines.push(r.line);
      flags.push(r.flags);
    }
    for (const l of lines) baker.geo(l, undefined, "detail");
    yield;
    for (const f of flags) baker.geo(f, undefined, "solid", clothMaterial(), false);
  }

  // ------------------------------------------------------------ assemble
  yield;
  const built = yield* baker.buildSteps("market-town");
  const root = built.root;
  const zm = zebraMesh(townZebras, ctx.roadSurface);
  if (zm) root.add(zm);
  root.add(plaza);
  yield;
  const win = buildWindowGlow(windows, "market-town-windows");
  if (win) root.add(win);
  yield;
  const lod = kitLod(built, spec.detailFar ?? 170, spec.lodFar ?? 120);
  const stats = meshStats(root);
  yield;
  // Keep ground cover off the square, the house lots and the furniture.
  yield* keepOutSteps([...occ.items, { x: spec.center.x, z: spec.center.z, r: Math.hypot(W, D) / 2 }]);
  return {
    object: root,
    update: (_t, camera) => lod(camera),
    dispose() {
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.geometry.dispose();
      });
      if (win) (win.material as THREE.Material).dispose();
    },
    stats,
    lamps,
    footprints: occ.items.slice(),
    landmark,
  };
}
