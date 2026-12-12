import * as THREE from "three";
import type { Route } from "../../core/route";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { createRng, wrap } from "../../core/math";
import { ROAD_WIDTH, WORLD_SEED, type World } from "../../world/island";
import { landAt } from "../../world/landscape";
import { bridgeDeckAt } from "../../world/bridgeDeck";
import { isOnOtherRoad } from "../../world/traffic";
import { createAdSurface, releaseAdSlots } from "../ads";
import { billboardFootprint, createBillboardPair, type BillboardMode } from "../ads/billboard";
import type { FrameContext, WorldSystem } from "../systems";
import { villageFootprints } from "../structures";
import { createRoadWritingAtlas } from "../textures";
import { toonMaterial, toonVertexColors } from "../toon";
import { BARRIER_LATERAL, type EventLayout } from "./layout";
import { walkableOf } from "../walkable";
import { SegmentIndex, layoutBarriers, nearGateLeg, type BarrierRun, type Gate } from "./plan";
import { addWavePatch, clean, paint, withWave } from "./shared";

/**
 * Static race-day dressing: crowd barriers wrapped in ad boards, flags on the
 * barriers, bunting across the village street, painted slogans on the climb
 * and approach billboards. Merged per area (a handful of draw calls); cloth
 * flutters in the vertex shader.
 */

const UNIT = 2.4; // barrier length
const CULL = 520;

const FLAG_SETS: [string, string, string][] = [
  ["#e63946", "#ffffff", "#e63946"],
  ["#1d4ed8", "#ffffff", "#e63946"],
  ["#2dc653", "#ffffff", "#ff7b00"],
  ["#ffd60a", "#111827", "#e63946"],
  ["#0ea5e9", "#ffd60a", "#0ea5e9"],
  ["#111827", "#ffd60a", "#e63946"],
  ["#ffffff", "#e63946", "#ffffff"],
];
const BUNTING = ["#e63946", "#ffd60a", "#1d4ed8", "#2dc653", "#ff7bac", "#ffffff", "#ff7b00"];

const basis = new THREE.Matrix4();
const vx = new THREE.Vector3();
const vy = new THREE.Vector3(0, 1, 0);
const vz = new THREE.Vector3();

/** Matrix with local X along `ax`, local Z along `az`, origin at (x,y,z). */
function frame(x: number, y: number, z: number, axx: number, axz: number, azx: number, azz: number, slope = 0) {
  // (A slope shears local X up the ground: posts stay vertical, both feet on the surface.)
  vx.set(axx, slope, axz);
  vz.set(azx, 0, azz);
  basis.makeBasis(vx, vy, vz);
  basis.setPosition(x, y, z);
  return basis;
}

function cyl(r: number, h: number, seg: number, color: string, x: number, y: number, z: number, axis: "x" | "y" | "z" = "y") {
  const g = new THREE.CylinderGeometry(r, r, h, seg, 1, true);
  if (axis === "x") g.rotateZ(Math.PI / 2);
  if (axis === "z") g.rotateX(Math.PI / 2);
  g.translate(x, y, z);
  return withWave(clean(paint(g, color)));
}

function box(w: number, h: number, d: number, color: string, x: number, y: number, z: number) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return withWave(clean(paint(g, color)));
}

let barrierUnit: THREE.BufferGeometry | null = null;
/** One Vauban-style barrier, local X along the road, +Z facing the road, feet at y=0. */
function barrierGeometry() {
  if (barrierUnit) return barrierUnit;
  const metal = "#c9d1dc";
  const parts = [
    cyl(0.035, UNIT - 0.1, 5, metal, 0, 1.08, 0, "x"),
    cyl(0.03, UNIT - 0.1, 5, metal, 0, 0.18, 0, "x"),
    cyl(0.035, 1.25, 5, metal, -UNIT / 2 + 0.06, 0.5, 0),
    cyl(0.035, 1.25, 5, metal, UNIT / 2 - 0.06, 0.5, 0),
    box(0.06, 0.05, 0.75, "#8a94a6", -UNIT / 2 + 0.2, 0.025, 0),
    box(0.06, 0.05, 0.75, "#8a94a6", UNIT / 2 - 0.2, 0.025, 0),
    // Backing board behind the ad (crowd side).
    box(UNIT - 0.14, 0.62, 0.025, "#eef1f5", 0, 0.58, -0.005),
  ];
  for (let i = 1; i < 8; i += 1) parts.push(cyl(0.012, 0.22, 3, metal, -UNIT / 2 + (i * UNIT) / 8, 0.97, 0));
  barrierUnit = mergeGeometries(parts, false)!;
  return barrierUnit;
}

type Built = { mesh: THREE.Object3D; center: THREE.Vector3; radius: number };

function sphereOf(g: THREE.BufferGeometry) {
  g.computeBoundingSphere();
  return g.boundingSphere!;
}

export type DressingOptions = {
  /** Barrier runs already laid out (event/plan.ts `siteBarriers`); else laid out here, clear of `gates`. */
  runs?: BarrierRun[];
  gates?: Gate[];
  /** Extra test for props beside the road (world-space clashes with other sites). */
  clear?: (x: number, z: number) => boolean;
};

export function createDressingSystem(world: World, layout: EventLayout, opts: DressingOptions = {}): WorldSystem {
  const route = layout.route;
  const pre = layout.idPrefix;
  const L = route.length;
  const root = new THREE.Group();
  root.name = "event-dressing";
  const built: Built[] = [];
  const staticMat = toonVertexColors({ thickness: 0.003 });
  const clothMat = toonMaterial({ vertexColors: true, side: THREE.DoubleSide }, { thickness: 0.002 });
  addWavePatch(clothMat, 5);
  const m4 = new THREE.Matrix4();
  const rng = createRng(WORLD_SEED + 4242);
  const nearArch = (d: number, r: number) => layout.arches.some((a) => Math.abs(wrap(d - a + L / 2, L) - L / 2) < r);
  // Feet on the walkable surface (render/walkable.ts): pavement, road or drawn ground; a deck's footway on a bridge.
  const W = walkableOf(world);
  const footY = (r: Route, x: number, z: number, d: number) => {
    const deck = bridgeDeckAt(world, r.id, d);
    return deck?.footway ? r.sample(d).y + deck.footway.top : W.topAt(x, z);
  };
  let slot = 0;
  const ownTextures: THREE.Texture[] = [];

  const addMesh = (geos: THREE.BufferGeometry[], material: THREE.Material, name: string, shadow = true) => {
    if (!geos.length) return;
    const g = mergeGeometries(geos, false)!;
    const s = sphereOf(g);
    const mesh = new THREE.Mesh(g, material);
    mesh.name = name;
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    root.add(mesh);
    built.push({ mesh, center: s.center.clone(), radius: s.radius });
  };

  /** Small tricolour flag: pole along +Y from (0,0,0), cloth flies along +Z (away from the road). */
  const flagCloth = (out: THREE.BufferGeometry[], m: THREE.Matrix4, poleH: number, w: number, h: number, colors: [string, string, string], phase: number) => {
    for (let b = 0; b < 3; b += 1) {
      const g = new THREE.PlaneGeometry(w / 3, h, 2, 1);
      g.rotateY(Math.PI / 2); // plane spans Z/Y, normal along X
      g.translate(0, poleH - h / 2 - 0.05, -(w / 6 + (b * w) / 3));
      const c = clean(paint(g, colors[b]));
      withWave(c, (_x, _y, z) => {
        const k = Math.min(1, -z / w);
        return [0.18 * k, 0.02 * k, 0, phase - k * 3.5];
      });
      c.applyMatrix4(m);
      // Wave direction must follow the flag's orientation.
      const wave = c.attributes.aWave as THREE.BufferAttribute;
      const dir = new THREE.Vector3();
      for (let i = 0; i < wave.count; i += 1) {
        dir.set(wave.getX(i), 0, 0).transformDirection(m).multiplyScalar(wave.getX(i));
        wave.setXYZ(i, dir.x, wave.getY(i), dir.z);
      }
      out.push(c);
    }
  };

  // --- Barriers with ad boards ------------------------------------------------
  // Units laid out in world space along the road-edge offset curve and clipped
  // (event/plan.ts `layoutBarriers`): none on tarmac, across a gantry or another run.
  const runs = opts.runs ?? layoutBarriers(world, layout, opts.gates ?? [], new SegmentIndex());
  const runsByArea = new Map<string, BarrierRun[]>();
  for (const r of runs) runsByArea.set(r.area, [...(runsByArea.get(r.area) ?? []), r]);
  for (const [area, list] of runsByArea) {
    const frames: THREE.BufferGeometry[] = [];
    const cloth: THREE.BufferGeometry[] = [];
    for (const run of list) {
      const side = run.side;
      let unitIdx = 0;
      let board: { pos: number[]; uv: number[]; idx: number[] } = { pos: [], uv: [], idx: [] };
      const flush = () => {
        if (!board.pos.length) return;
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(board.pos, 3));
        g.setAttribute("uv", new THREE.Float32BufferAttribute(board.uv, 2));
        g.setIndex(board.idx);
        g.userData.ribbon = true;
        slot += 1;
        const ad = createAdSurface({ id: `${pre}${area}-barrier-${side < 0 ? "left" : "right"}-${String(slot).padStart(2, "0")}`, format: "barrier", width: UNIT, area }, { geometry: g });
        root.add(ad);
        built.push({ mesh: ad, center: g.boundingSphere!.center.clone(), radius: g.boundingSphere!.radius });
        board = { pos: [], uv: [], idx: [] };
      };
      for (const u of run.units) {
        if (u.gap) flush();
        const dx = (u.bx - u.ax) / UNIT;
        const dz = (u.bz - u.az) / UNIT;
        // local X = -side * along, local Z = towards the road (-side * right of the unit's direction).
        // Each foot (±(UNIT/2 − 0.2) along local X) on the surface under it.
        const mx = (u.ax + u.bx) / 2;
        const mz = (u.az + u.bz) / 2;
        const fo = UNIT / 2 - 0.2;
        const yA = footY(run.route, mx - side * dx * fo, mz - side * dz * fo, u.d);
        const yB = footY(run.route, mx + side * dx * fo, mz + side * dz * fo, u.d);
        m4.copy(frame(mx, (yA + yB) / 2, mz, -side * dx, -side * dz, -side * -dz, -side * dx, (yA - yB) / (2 * fo)));
        frames.push(barrierGeometry().clone().applyMatrix4(m4));
        // Ad board quad on the road side of this unit.
        const base = board.pos.length / 3;
        for (const [lx, ly, uu, v] of [
          [-UNIT / 2 + 0.07, 0.27, 0, 0],
          [UNIT / 2 - 0.07, 0.27, 1, 0],
          [-UNIT / 2 + 0.07, 0.89, 0, 1],
          [UNIT / 2 - 0.07, 0.89, 1, 1],
        ]) {
          const p = new THREE.Vector3(lx, ly, 0.03).applyMatrix4(m4);
          board.pos.push(p.x, p.y, p.z);
          board.uv.push(uu, v);
        }
        board.idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
        unitIdx += 1;
        if (unitIdx % 8 === 0) flush();
        // A flag on every 4th barrier post.
        if (unitIdx % 4 === 2) {
          const pole = m4.clone().multiply(new THREE.Matrix4().makeTranslation(UNIT / 2 - 0.06, 0, -0.06));
          frames.push(cyl(0.025, 2.4, 5, "#e5e7eb", 0, 1.2, 0).applyMatrix4(pole));
          flagCloth(cloth, pole, 2.4, 0.9, 0.6, FLAG_SETS[Math.floor(rng() * FLAG_SETS.length)], rng() * 6);
        }
      }
      flush();
    }
    addMesh(frames, staticMat, `${area}-barriers`, false);
    addMesh(cloth, clothMat, `${area}-barrier-flags`, false);
  }
  for (const run of layout.barriers) {
    // Tall vertical sponsor flags behind the crowd near the line.
    const line = run.to - 30;
    let f = 0;
    for (const off of [-70, -25, 15]) {
      for (const side of [-1, 1] as const) {
        const d = wrap(line + off + side * 4, L);
        if (nearArch(d, 3)) continue;
        const s = route.sample(d);
        let lat = BARRIER_LATERAL + route.halfWidthAt(d) - 4 + 4.2;
        // On a bridge: at the back of its footway, else none (no ground beside a deck).
        const deck = bridgeDeckAt(world, route.id, d);
        if (deck && !deck.footway) continue;
        if (deck?.footway) lat = deck.footway.outer - 0.45;
        const x = s.x - s.tz * lat * side;
        const z = s.z + s.tx * lat * side;
        if (isOnOtherRoad(x, z, 2, route.id)) continue;
        if (opts.gates && nearGateLeg(opts.gates, x, z, 2)) continue;
        if (opts.clear && !opts.clear(x, z)) continue;
        const y = deck?.footway ? s.y + deck.footway.top : W.floorAt(x, z, 0.1);
        f += 1;
        const pole = new THREE.Mesh(
          mergeGeometries([cyl(0.05, 4.4, 6, "#e5e7eb", 0, 2.1, 0), box(0.06, 0.06, 0.95, "#e5e7eb", 0, 4.25, 0.45)], false)!,
          staticMat
        );
        const holder = new THREE.Group();
        holder.position.set(x, y, z);
        // Face oncoming riders.
        holder.rotation.y = Math.atan2(-s.tx, -s.tz) + side * 0.5;
        pole.rotation.y = Math.PI / 2;
        holder.add(pole);
        const ad = createAdSurface(
          { id: `${pre}${run.area}-flag-${side < 0 ? "left" : "right"}-${String(f).padStart(2, "0")}`, format: "vertical", width: 0.9, area: run.area },
          { side: THREE.DoubleSide }
        );
        ad.position.set(0.5, 2.4, 0);
        holder.add(ad);
        root.add(holder);
        built.push({ mesh: holder, center: holder.position.clone(), radius: 5 });
      }
    }
  }

  // --- Bunting across the village street -------------------------------------
  {
    const statics: THREE.BufferGeometry[] = [];
    const cloth: THREE.BufferGeometry[] = [];
    const half = ROAD_WIDTH / 2 + 2.8;
    layout.bunting.forEach((d, bi) => {
      const s = route.sample(d);
      const rx = -s.tz;
      const rz = s.tx;
      const ends: THREE.Vector3[] = [];
      for (const side of [-1, 1]) {
        const x = s.x + rx * half * side;
        const z = s.z + rz * half * side;
        const gy = W.topAt(x, z);
        const top = s.y + 6.2;
        const h = top - gy + 0.4;
        statics.push(cyl(0.07, h, 6, "#f1f5f9", x, gy - 0.4 + h / 2, z));
        statics.push(withWave(clean(paint(new THREE.SphereGeometry(0.13, 6, 4).translate(x, top + 0.05, z), "#ffd60a"))));
        ends.push(new THREE.Vector3(x, top - 0.1, z));
      }
      // Two strings per crossing, slightly offset, with a catenary sag.
      for (const [dz, sag] of [[0, 1.0], [0.6, 1.5]] as const) {
        const a = ends[0].clone().addScaledVector(new THREE.Vector3(s.tx, 0, s.tz), dz);
        const b = ends[1].clone().addScaledVector(new THREE.Vector3(s.tx, 0, s.tz), dz);
        const n = Math.floor(a.distanceTo(b) / 0.5);
        const at = (u: number) => new THREE.Vector3().lerpVectors(a, b, u).add(new THREE.Vector3(0, -sag * 4 * u * (1 - u), 0));
        for (let i = 0; i < n; i += 1) {
          const p0 = at(i / n);
          const p1 = at((i + 1) / n);
          // string segment
          const seg = new THREE.BoxGeometry(0.025, 0.025, p0.distanceTo(p1));
          seg.lookAt(new THREE.Vector3().subVectors(p1, p0));
          seg.translate((p0.x + p1.x) / 2, (p0.y + p1.y) / 2, (p0.z + p1.z) / 2);
          statics.push(withWave(clean(paint(seg, "#3b3f4c"))));
          if (i === 0 || i === n - 1) continue;
          // pennant hanging below the segment
          const tri = new THREE.BufferGeometry();
          const mid = new THREE.Vector3().lerpVectors(p0, p1, 0.5).add(new THREE.Vector3(0, -0.42, 0));
          const q0 = p0.clone().lerp(p1, 0.08);
          const q1 = p1.clone().lerp(p0, 0.08);
          tri.setAttribute("position", new THREE.Float32BufferAttribute([q0.x, q0.y, q0.z, q1.x, q1.y, q1.z, mid.x, mid.y, mid.z], 3));
          tri.computeVertexNormals();
          paint(tri, BUNTING[(i + bi) % BUNTING.length]);
          const amp = 0.12;
          withWave(tri, (_x, _y, _z, vi) => (vi === 2 ? [s.tx * amp, 0, s.tz * amp, i * 0.6 + bi] : [0, 0, 0, 0]));
          cloth.push(tri);
        }
      }
    });
    addMesh(statics, staticMat, "village-bunting-poles", false);
    addMesh(cloth, clothMat, "village-bunting", false);
  }

  // --- Approach billboards ------------------------------------------------------
  // V-shaped pairs (one board per direction of travel, the V's point towards
  // the road); back-to-back square to the road where the V's arms don't fit.
  // Never near another road's mouth (keeps junction sightlines clear).
  const houses = layout.billboards.length ? villageFootprints(world) : [];
  layout.billboards.forEach((b, i) => {
    const d = wrap(b.d, L);
    // Not beside a bridge deck (the "ground" there is the water below).
    if (bridgeDeckAt(world, route.id, d)) return;
    const s = route.sample(d);
    // Unit vector from the verge towards the road on this side.
    const rx = s.tz * b.side;
    const rz = -s.tx * b.side;
    const siteAt = (lat: number) => ({ x: s.x - rx * lat, z: s.z - rz * lat, tx: s.tx, tz: s.tz, rx, rz });
    const fits = (mode: BillboardMode, site: ReturnType<typeof siteAt>) => {
      const feet = billboardFootprint(site, mode);
      let lo = Infinity;
      let hi = -Infinity;
      for (const [fx, fz] of feet) {
        if (isOnOtherRoad(fx, fz, 4, route.id) || landAt(fx, fz).id) return false; // not on a junction arm or in a field
        if (route.nearest(fx, fz, ROAD_WIDTH / 2 + 3)) return false; // inside of a bend: keep off the tarmac
        if (houses.some((h) => (h.x - fx) ** 2 + (h.z - fz) ** 2 < (h.r + 1) ** 2)) return false;
        const h = world.heightAt(fx, fz);
        lo = Math.min(lo, h);
        hi = Math.max(hi, h);
      }
      return hi - lo < 1.6;
    };
    const near = siteAt(ROAD_WIDTH / 2 + 7);
    if (isOnOtherRoad(near.x, near.z, 20, route.id)) return;
    // Closest fitting spot: a V first (stepping back from the verge), then back-to-back.
    const candidates: [BillboardMode, number][] = [
      ["v", 5.5],
      ["v", 8],
      ["v", 11],
      ["back-to-back", 7],
      ["back-to-back", 10],
    ];
    const pick = candidates.find(([mode, off]) => fits(mode, siteAt(ROAD_WIDTH / 2 + off)));
    if (!pick) return;
    const [mode, off] = pick;
    const holder = createBillboardPair(siteAt(ROAD_WIDTH / 2 + off), {
      id: `${pre}approach-billboard-${String(i + 1).padStart(2, "0")}`,
      area: "village",
      mode,
      heightAt: (x, z) => W.floorAt(x, z, 0.1),
    });
    root.add(holder);
    built.push({ mesh: holder, center: holder.position.clone(), radius: 9 });
  });

  // --- Painted road writing on the climb -----------------------------------------
  if (layout.roadWriting.to > layout.roadWriting.from && typeof document !== "undefined") {
    const phrases = ["ALLEZ!", "ANA ♥", "GO YUI GO", "KOFI!!", "VAMOS MARÍA", "HUP LARS", "ALLEZ TOM", "SUGOI!"];
    const atlas = createRoadWritingAtlas(phrases);
    ownTextures.push(atlas.texture);
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    let k = 0;
    const rows = 6;
    const len = 2.6;
    for (let d = layout.roadWriting.from; d < layout.roadWriting.to; d += 34 + ((k * 13) % 11)) {
      const row = k % phrases.length;
      const wide = k % 3 !== 1;
      const width = wide ? ROAD_WIDTH - 1.4 : ROAD_WIDTH / 2 - 0.6;
      const offset = wide ? 0 : (k % 2 ? 1 : -1) * (ROAD_WIDTH / 4);
      const v0 = 1 - (row + 1) / phrases.length;
      const v1 = 1 - row / phrases.length;
      const base = pos.length / 3;
      for (let r = 0; r <= rows; r += 1) {
        const s = route.sample(wrap(d + (r / rows) * len, L));
        const rx = -s.tz;
        const rz = s.tx;
        for (const u of [0, 1]) {
          const lat = offset - width / 2 + u * width;
          pos.push(s.x + rx * lat, s.y + 0.085, s.z + rz * lat);
          uv.push(u, v0 + (v1 - v0) * (r / rows));
        }
      }
      for (let r = 0; r < rows; r += 1) {
        const a = base + r * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
      k += 1;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const mat = toonMaterial(
      { map: atlas.texture, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 },
      { thickness: 0 }
    );
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = "kom-road-writing";
    mesh.receiveShadow = true;
    mesh.renderOrder = 1;
    root.add(mesh);
    const s = sphereOf(g);
    built.push({ mesh, center: s.center.clone(), radius: s.radius });
  }

  return {
    name: "event-dressing",
    object: root,
    update(ctx: FrameContext) {
      const cam = ctx.cameraPosition;
      for (const b of built) b.mesh.visible = cam.distanceTo(b.center) - b.radius < CULL;
    },
    /** Free everything built here (all of it is this system's own) and drop its ad slots. */
    dispose() {
      root.removeFromParent();
      releaseAdSlots(root);
      const mats = new Set<THREE.Material>();
      root.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        o.geometry.dispose();
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) mats.add(m);
      });
      for (const m of mats) m.dispose();
      for (const t of ownTextures) t.dispose();
    },
  };
}

