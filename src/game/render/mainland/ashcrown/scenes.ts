import * as THREE from "three";
import { createRng } from "../../../core/math";
import type { World } from "../../../world/island";
import { ACT, ashcrownPlan } from "../../../world/roads/ashcrownPlan";
import type { MainlandKitFactory } from "../../mainlandKits";
import { FARM_PROPS } from "../../props/countryside-farm";
import { mergeParts, mesh as vcMeshOf, paint, type Geo } from "../../props/countryside-geo";
import { bakedGlowMaterial, bakedMaterial, pball, pbox, pcyl } from "../../props/kit";
import { KitBaker, Occupancy, keepOutSteps, kitLod, meshStats, type BakeLayer } from "../castle/common";
import { masonryMaterial, mergeVCSteps } from "../foothills/common";
import { Pacer, type KitSteps } from "../steps";
import type { KitBuild, SiteContext } from "../types";
import { actRange, nearestAsh, sampleAsh, type AshHairpin, type AshPath, type AshSample } from "./path";
import { laneGeometry } from "./lane";
import { ashcrownLiftPad, LIFT_PAD, type LiftPad } from "../../../world/terrain/ashcrown";
import { mainlandPadded } from "../../../world/mainland";
import { createFolk, type FolkSpec } from "../../event/folk";
import { CrowdAnim } from "../../event/people";
import { Item } from "../../event/person";
import { carGeometry, type CarKind } from "../plateau/vehicles";
import { bayLine, carFootprint, localToWorld, Parking, rectsOverlap, triSurface } from "../../props/parking";
import { dressFor } from "./props";
import { KIOSK, kiosk } from "./buildings";
import { bench, telescope } from "./buildings";
import { addKitTrees } from "../../flora";
import { noteParked, noteSeat, SEAT_RANGE, seatGround, type Seat, type SeatKind } from "./seat";
import {
  CHAPEL,
  CHURCH,
  basaltBoulder,
  basaltColumns,
  cableCabin,
  cablePylon,
  cableStation,
  campfireRing,
  chalet,
  cowBell,
  createSteam,
  domeTent,
  fence,
  flameGeo,
  fountain,
  fumarole,
  infoBoard,
  logLoader,
  logStack,
  lookoutTower,
  mountainChapel,
  moveParts,
  oliveTree,
  parkSign,
  picnicTable,
  ridgeTent,
  sawhorse,
  stoneHouse,
  troughShelter,
  villageChurch,
  viewDeck,
  zebra,
  waymarker,
  wayShrine,
  type Parts,
} from "./scenesProps";

/**
 * The climb's act set pieces (the road dressing is road.ts, the summit
 * summit.ts):
 *  - Orchard road: olive groves on low dry-stone terraces in a few blocks
 *    either side, a stone village with a church and a fountain near the
 *    start, a wayside shrine;
 *  - Lava cutting: fumaroles with sulphur crusts and steam, black basalt
 *    boulders and columnar-basalt clusters on the cut flow fronts, a sign;
 *  - Forest hairpins: a different set piece in (or just outside) each of the
 *    six hairpins — log yard, chapel, campsite, falls viewpoint, fire
 *    lookout, trough with the Ashcrown waymarker (11 → 6);
 *  - Alpine meadow: chalets, cows with bells, fences and hay, a cable car up
 *    towards the summit, a sign.
 *
 * Everything is placed by search on the drawn ground (`ctx.heightAt`) and
 * kept off every road (`world.traffic.edgeDistance`) over its footprint;
 * buildings stand on a stone plinth down to the lowest ground under them.
 * Each kit bakes into a few merged meshes (masonry, vertex colour, glow) plus
 * a steam / flame / cabin draw where it has one.
 */

type Clear = (x: number, z: number) => number;
type Ground = (x: number, z: number) => number;
type Foot = { lo: number; hi: number };
type Site = { x: number; z: number; yaw: number; lo: number; hi: number };

const UP = new THREE.Vector3(0, 1, 0);

let decalMat: THREE.Material | null = null;
/** Vertex-coloured paint on the road (zebra crossings): drawn in front of the asphalt it lies a hair over. */
function decalMaterial() {
  if (!decalMat) {
    const base = bakedMaterial();
    decalMat = base.clone();
    // userData holds shader patches (functions): clone() would JSON-copy them away.
    decalMat.userData = base.userData;
    decalMat.polygonOffset = true;
    decalMat.polygonOffsetFactor = -4;
    decalMat.polygonOffsetUnits = -4;
  }
  return decalMat;
}

/** World point of local (u, v) in a frame at (x, z) turned by yaw (local +Z → (sin yaw, cos yaw)). */
function local(x: number, z: number, yaw: number, u: number, v: number): [number, number] {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [x + u * c + v * s, z - u * s + v * c];
}

/** Sample points over an oriented rectangle (edges included, ≤ `step` m apart). */
function rectPoints(x: number, z: number, yaw: number, w: number, d: number, step = 2): [number, number][] {
  const nu = Math.max(1, Math.ceil(w / step));
  const nv = Math.max(1, Math.ceil(d / step));
  const out: [number, number][] = [];
  for (let i = 0; i <= nu; i += 1) for (let j = 0; j <= nv; j += 1) out.push(local(x, z, yaw, -w / 2 + (w * i) / nu, -d / 2 + (d * j) / nv));
  return out;
}

/** Lowest / highest drawn ground under a footprint (the same sampling as the seat guardrail, seat.ts). */
function footprint(H: Ground, x: number, z: number, yaw: number, w: number, d: number): Foot {
  return seatGround(H, x, z, yaw, w, d);
}

function rectClear(clear: Clear, x: number, z: number, yaw: number, w: number, d: number, min: number) {
  if (clear(x, z) < min) return false;
  for (const [px, pz] of rectPoints(x, z, yaw, w, d)) if (clear(px, pz) < min) return false;
  return true;
}

function slopeAt(H: Ground, x: number, z: number) {
  return Math.hypot(H(x + 2, z) - H(x - 2, z), H(x, z + 2) - H(x, z - 2)) / 4;
}

/** Downhill unit vector at (x, z). */
function downhill(H: Ground, x: number, z: number): [number, number] {
  const gx = H(x + 2, z) - H(x - 2, z);
  const gz = H(x, z + 2) - H(x, z - 2);
  const l = Math.hypot(gx, gz) || 1;
  return [-gx / l, -gz / l];
}

/**
 * Height to set a boulder of radius r at (x, z): bedded half in the ground across
 * its width. Null where the ground falls away more than the boulder is tall over
 * it (it would be buried uphill or float downhill).
 */
function bedded(H: Ground, x: number, z: number, r: number) {
  let lo = H(x, z);
  let hi = lo;
  for (let q = 0; q < 8; q += 1) {
    const h = H(x + Math.cos(q * 0.785) * r, z + Math.sin(q * 0.785) * r);
    lo = Math.min(lo, h);
    hi = Math.max(hi, h);
  }
  return hi - lo > 0.8 * r ? null : (lo + hi) / 2 - 0.1;
}

const yawFacing = (fx: number, fz: number) => Math.atan2(fx, fz);

/**
 * Best site among candidates: footprint clear of roads by `minClear`, the
 * ground's range under it at most `maxRange`, free in `occ`; lowest score
 * (ground range + the caller's preference) wins.
 */
function findSite(
  H: Ground,
  clear: Clear,
  cands: Iterable<[number, number, number]>,
  w: number,
  d: number,
  minClear: number,
  maxRange: number,
  pref: (x: number, z: number, yaw: number, f: Foot) => number,
  occ?: Occupancy,
  pad = 0.6
): Site | null {
  let best: Site | null = null;
  let bestScore = Infinity;
  for (const [x, z, yaw] of cands) {
    if (occ && !occ.rectFree(x, z, yaw, w + pad * 2, d + pad * 2, 1)) continue;
    const f = footprint(H, x, z, yaw, w, d);
    if (f.hi - f.lo > maxRange) continue;
    const score = f.hi - f.lo + pref(x, z, yaw, f);
    if (score >= bestScore) continue;
    if (!rectClear(clear, x, z, yaw, w, d, minClear)) continue;
    best = { x, z, yaw, lo: f.lo, hi: f.hi };
    bestScore = score;
  }
  return best;
}

/** One kit's bake: masonry walls, vertex-colour solids / details, glow; plus animated extras. */
class Scene {
  readonly baker = new KitBaker(160, 64);
  readonly stone: Geo[] = [];
  readonly root = new THREE.Group();
  readonly anims: ((t: number, cam: THREE.Vector3) => void)[] = [];
  readonly owned: { dispose(): void }[] = [];
  readonly keep: { x: number; z: number; r: number }[] = [];
  /** The kit's own trees (crown radius r): registered with the flora (addKitTrees) so the scatter keeps clear. */
  readonly trees: { x: number; z: number; r: number }[] = [];
  readonly occ = new Occupancy();
  readonly H: Ground;
  private m4 = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private sc = new THREE.Vector3();
  private pv = new THREE.Vector3();
  constructor(
    readonly ctx: SiteContext,
    readonly clear: Clear,
    readonly name: string
  ) {
    this.H = (x, z) => ctx.heightAt(x, z);
    this.root.name = name;
    this.root.userData.spots = [];
  }

  /** Record a set piece's position (root.userData.spots: dev views / tests). */
  note(what: string, x: number, y: number, z: number) {
    (this.root.userData.spots as { what: string; x: number; y: number; z: number }[]).push({ what, x: Math.round(x), y: Math.round(y), z: Math.round(z) });
  }

  /** Record a building's / station's footprint and its lowest point (root.userData.seats: the seat guardrail test). */
  seat(what: string, kind: SeatKind, x: number, z: number, yaw: number, w: number, d: number, base: number, more: Pick<Seat, "floor" | "access" | "terraced"> = {}) {
    noteSeat(this.root, { what, kind, x, z, yaw, w, d, base, ...more });
  }

  put(g: Geo, x: number, y: number, z: number, yaw = 0, layer: BakeLayer = "solid", scale = 1, pitch = 0, roll = 0) {
    this.e.set(pitch, yaw, roll, "YXZ");
    this.m4.compose(this.pv.set(x, y, z), this.q.setFromEuler(this.e), this.sc.setScalar(scale));
    this.baker.geo(g, this.m4, layer);
  }

  glow(g: Geo) {
    this.baker.geo(g, undefined, "solid", bakedGlowMaterial(), false);
  }

  parts(p: Parts, x: number, y: number, z: number, yaw: number) {
    moveParts(p, yaw, x, y, z);
    this.stone.push(...p.stone);
    for (const g of p.solid) this.baker.geo(g, undefined, "solid");
    for (const g of p.detail) this.baker.geo(g, undefined, "detail");
    for (const g of p.glow) this.glow(g);
  }

  /** Bake a prop object (toon meshes), tilted by pitch / roll. */
  object(obj: THREE.Object3D, x: number, y: number, z: number, yaw: number, pitch = 0, roll = 0, layer: BakeLayer = "detail") {
    obj.rotation.set(pitch, 0, roll);
    this.baker.object(obj, x, y, z, yaw, layer);
  }

  /** Pitch / roll (radians, clamped) that align a prop's local frame (turned by yaw) with the ground. */
  tilt(x: number, z: number, yaw: number, max = 0.3): [number, number] {
    const H = this.H;
    const [fx, fz] = local(0, 0, yaw, 0, 1);
    const [rx, rz] = local(0, 0, yaw, 1, 0);
    const along = (H(x + fx, z + fz) - H(x - fx, z - fz)) / 2;
    const across = (H(x + rx, z + rz) - H(x - rx, z - rz)) / 2;
    const cl = (a: number) => Math.max(-max, Math.min(max, a));
    // Pitch about local X (+ lifts the front), roll about local Z (+ lifts the left).
    return [cl(-Math.atan(along)), cl(Math.atan(across))];
  }

  *finish(detailFar = 520): KitSteps<KitBuild> {
    if (this.stone.length) {
      const g = yield* mergeVCSteps(this.stone);
      const m = new THREE.Mesh(g, masonryMaterial());
      m.castShadow = true;
      m.receiveShadow = true;
      m.name = `${this.name}:stone`;
      this.root.add(m);
      this.stone.length = 0;
    }
    const built = yield* this.baker.buildSteps(this.name);
    this.root.add(built.root);
    const lod = kitLod(built, detailFar, 1e9);
    if (this.trees.length) addKitTrees(this.name, this.trees);
    if (this.keep.length) {
      BUILT.set(this.name, this.keep.slice());
      yield* keepOutSteps(this.keep);
    }
    const anims = this.anims;
    const owned = this.owned;
    const root = this.root;
    return {
      object: root,
      update(t, cam) {
        lod(cam);
        for (const a of anims) a(t, cam);
      },
      dispose() {
        root.removeFromParent();
        root.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.isMesh && !m.geometry.userData.shared) m.geometry.dispose();
        });
        for (const d of owned) d.dispose();
      },
      stats: meshStats(root),
    };
  }
}

/** Lateral point at chain distance s: `side` +1 right of the climb, -1 left; `off` from the centreline. */
function lateral(P: AshPath, s: number, side: number, off: number, S: AshSample = sampleAsh(P, s)): [number, number] {
  sampleAsh(P, s, S);
  return [S.x - S.tz * side * off, S.z + S.tx * side * off];
}

/** Distance (m) from a point to samples of the chain over [s0, s1]. */
function chainDistance(P: AshPath, s0: number, s1: number, step = 16) {
  const xs: number[] = [];
  const zs: number[] = [];
  for (let s = s0; s <= s1; s += step) {
    const p = sampleAsh(P, s);
    xs.push(p.x);
    zs.push(p.z);
  }
  return (x: number, z: number) => {
    let best = Infinity;
    for (let i = 0; i < xs.length; i += 1) best = Math.min(best, (xs[i] - x) ** 2 + (zs[i] - z) ** 2);
    return Math.sqrt(best);
  };
}

// ---------------------------------------------------------------------------
// Keep-out for other dressing
// ---------------------------------------------------------------------------

/** Footprints (discs) of the scene kits built so far. */
const BUILT = new Map<string, { x: number; z: number; r: number }[]>();

/**
 * Where the set pieces stand, for the rest of the Ashcrown dressing (road.ts
 * cover) to keep trees and rocks out of: the olive groves, the forest
 * hairpins' insides (and the viewpoint's spot outside hairpin 8), the lava
 * flow fronts — all from the plan alone, so they hold whichever kit builds
 * first — plus the footprints of every scene kit built so far (village,
 * chalets, cable-car stations, pylons…).
 */
export function ashcrownSceneKeepOut(P: AshPath, hairpins: AshHairpin[]): (x: number, z: number) => boolean {
  const CELL = 32;
  const grid = new Map<number, { x: number; z: number; r: number }[]>();
  const key = (i: number, j: number) => (i + 5000) * 10000 + (j + 5000);
  const add = (x: number, z: number, r: number) => {
    for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i += 1)
      for (let j = Math.floor((z - r) / CELL); j <= Math.floor((z + r) / CELL); j += 1) {
        const k = key(i, j);
        const list = grid.get(k);
        if (list) list.push({ x, z, r });
        else grid.set(k, [{ x, z, r }]);
      }
  };
  const S = sampleAsh(P, 0);
  const orchard = actRange(P, ACT.orchard);
  if (orchard)
    for (const g of GROVES) {
      const s0 = Math.max(orchard[0] + 20, g.s0);
      const s1 = Math.min(orchard[1] - 20, g.s1);
      if (s1 - s0 < 40) continue;
      const L0 = sampleAsh(P, (s0 + s1) / 2).half + 9;
      for (let s = s0 - 4; s <= s1 + 4; s += 8)
        for (let off = L0 - 4; off <= L0 + g.depth + 4; off += 8) {
          const [x, z] = lateral(P, s, g.side, off, S);
          add(x, z, 6.5);
        }
    }
  for (const h of hairpins) {
    if (h.part !== 0 || h.act !== ACT.forest || !HAIRPIN_PIECES[h.n]) continue;
    add(h.cx, h.cz, 30);
    if (HAIRPIN_PIECES[h.n] === "viewpoint") {
      sampleAsh(P, h.s, S);
      const l = Math.hypot(S.x - h.cx, S.z - h.cz) || 1;
      const o = h.r + S.half + 6;
      add(h.cx + ((S.x - h.cx) / l) * o, h.cz + ((S.z - h.cz) / l) * o, 12);
    }
  }
  for (const f of lavaFronts()) for (let a = -66; a <= 66; a += 12) add(f.x - f.tz * a, f.z + f.tx * a, 16);
  // The cable car's yard (its pad and drive).
  {
    const pad = ashcrownLiftPad(mainlandPadded);
    if (pad)
      for (let u = -LIFT_PAD.along / 2 - 2; u <= LIFT_PAD.along / 2 + 2; u += 6)
        for (let v = LIFT_PAD.half + 2; v <= LIFT_PAD.half + LIFT_PAD.set + LIFT_PAD.depth + 2; v += 6) add(pad.rx + pad.tx * u + pad.nx * v, pad.rz + pad.tz * u + pad.nz * v, 5);
  }
  return (x, z) => {
    for (const d of grid.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? []) if ((d.x - x) ** 2 + (d.z - z) ** 2 < d.r * d.r) return true;
    for (const list of BUILT.values()) for (const d of list) if ((d.x - x) ** 2 + (d.z - z) ** 2 < (d.r + 1) * (d.r + 1)) return true;
    return false;
  };
}

// ---------------------------------------------------------------------------
// Factories
// ---------------------------------------------------------------------------

export function ashcrownSceneFactories(world: World, P: AshPath, hairpins: AshHairpin[]): MainlandKitFactory[] {
  const out: MainlandKitFactory[] = [];
  const clear: Clear = (x, z) => world.traffic.edgeDistance(x, z, 30);

  const orchard = actRange(P, ACT.orchard);
  if (orchard) {
    const near = chainDistance(P, 0, Math.min(orchard[1], VILLAGE_S1 + 120));
    out.push({ id: "ashcrown-scenes:village", dist: (x, z) => near(x, z) - 160, view: 1500, build: (ctx) => villageSteps(ctx, P, clear) });
    const along = chainDistance(P, orchard[0], orchard[1]);
    out.push({ id: "ashcrown-scenes:orchard", dist: (x, z) => along(x, z) - 70, view: 950, build: (ctx) => orchardSteps(ctx, P, clear, orchard) });
  }
  const lava = actRange(P, ACT.lava);
  if (lava) {
    const along = chainDistance(P, lava[0], lava[1]);
    out.push({ id: "ashcrown-scenes:lava", dist: (x, z) => along(x, z) - 140, view: 1100, build: (ctx) => lavaSteps(ctx, P, clear, lava) });
  }
  for (const h of hairpins) {
    if (h.part !== 0 || h.act !== ACT.forest) continue;
    const piece = HAIRPIN_PIECES[h.n];
    if (!piece) continue;
    out.push({ id: `ashcrown-scenes:hairpin:${h.n}`, at: { x: h.cx, z: h.cz }, reach: 55, view: 950, build: (ctx) => hairpinSteps(ctx, P, clear, h, piece) });
  }
  const meadow = actRange(P, ACT.meadow);
  if (meadow) {
    const along = chainDistance(P, meadow[0], meadow[1]);
    // The cable car climbs up to ~800 m towards the summit from the meadow.
    const mid = sampleAsh(P, (meadow[0] + meadow[1]) / 2);
    out.push({
      id: "ashcrown-scenes:meadow",
      dist: (x, z) => Math.min(along(x, z) - 130, Math.hypot(x - mid.x, z - mid.z) - 900),
      view: 1700,
      build: (ctx) => meadowSteps(ctx, P, clear, meadow),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Orchard road: village, olive groves, shrine
// ---------------------------------------------------------------------------

const VILLAGE_S0 = 220;
const VILLAGE_S1 = 800;
const VILLAGE_R = 40;

/** The village's piazza centre: the flattest spot set back 50–110 m from the road in its first 800 m. */
function villageSite(H: Ground, clear: Clear, P: AshPath): { x: number; z: number; back: [number, number] } | null {
  let best: { x: number; z: number; back: [number, number] } | null = null;
  let bestScore = Infinity;
  const S = sampleAsh(P, 0);
  for (let s = VILLAGE_S0; s <= VILLAGE_S1; s += 20) {
    for (const side of [1, -1]) {
      for (const off of [50, 62, 74, 86, 98, 110]) {
        const [x, z] = lateral(P, s, side, off, S);
        if (clear(x, z) < 29) continue;
        let lo = Infinity;
        let hi = -Infinity;
        let ok = true;
        for (let i = -2; i <= 2 && ok; i += 1)
          for (let j = -2; j <= 2; j += 1) {
            const px = x + i * 15;
            const pz = z + j * 15;
            if (clear(px, pz) < 8) {
              ok = false;
              break;
            }
            const h = H(px, pz);
            lo = Math.min(lo, h);
            hi = Math.max(hi, h);
          }
        if (!ok) continue;
        const score = hi - lo + Math.abs(s - 480) * 0.004 + off * 0.01;
        if (score < bestScore) {
          bestScore = score;
          best = { x, z, back: [-S.tz * side, S.tx * side] };
        }
      }
    }
  }
  return best && bestScore < 9 ? best : null;
}

function* villageSteps(ctx: SiteContext, P: AshPath, clear: Clear): KitSteps<KitBuild> {
  const K = new Scene(ctx, clear, "ashcrown-village");
  const H = K.H;
  const rng = createRng(ctx.seed * 7 + 11);
  const pace = new Pacer(2);
  const v = villageSite(H, clear, P);
  if (v) {
    const { x: cx, z: cz } = v;
    const [bx, bz] = v.back;
    // Fountain in the piazza.
    {
      const f = footprint(H, cx, cz, 0, 3.8, 3.8);
      K.parts(fountain(f.hi - f.lo + 0.1), cx, f.hi, cz, 0.3);
      K.note("fountain", cx, f.hi, cz);
      K.occ.add(cx, cz, 3.2);
      // Benches round it.
      for (let k = 0; k < 3; k += 1) {
        const a = (k / 3) * Math.PI * 2 + 0.6;
        const x = cx + Math.cos(a) * 4.4;
        const z = cz + Math.sin(a) * 4.4;
        const yaw = yawFacing(cx - x, cz - z);
        const bf = footprint(H, x, z, yaw, 1.9, 0.6);
        K.put(bench(), x, bf.lo, z, yaw, "detail");
        K.occ.add(x, z, 1.1);
      }
    }
    // The lane in from the road (the village is set back from it), kept clear of houses.
    {
      const n = nearestAsh(P, cx, cz, 0, Math.ceil(VILLAGE_S1 / P.step) + 40);
      const R = sampleAsh(P, n.s);
      const side = Math.sign((cx - R.x) * -R.tz + (cz - R.z) * R.tx) || 1;
      const end: [number, number] = [cx - bx * 6, cz - bz * 6];
      const mid: [number, number] = [(R.x + end[0]) / 2 + bz * 4, (R.z + end[1]) / 2 - bx * 4];
      const lane = laneGeometry(H, R, side, [mid, end], 4.2, "#b3a68e");
      K.baker.geo(lane.geo, undefined, "solid", undefined, false);
      ((K.root.userData.lanes ??= []) as [number, number][][]).push(lane.line);
      for (const [x, z] of lane.line) K.occ.add(x, z, 3.4);
      K.keep.push(...lane.line.filter((_, i) => i % 3 === 0).map(([x, z]) => ({ x, z, r: 3.5 })));
    }
    // Church across the piazza from the road, facing it.
    {
      const cands: [number, number, number][] = [];
      for (const da of [0, 0.3, -0.3, 0.6, -0.6, 0.9, -0.9])
        for (const r of [14, 16, 18, 20, 23]) {
          const a = Math.atan2(bz, bx) + da;
          const x = cx + Math.cos(a) * r;
          const z = cz + Math.sin(a) * r;
          cands.push([x, z, yawFacing(cx - x, cz - z)]);
        }
      const site = findSite(H, clear, cands, CHURCH.w + 0.5, CHURCH.d + 0.5, 10, SEAT_RANGE.building, (x, z) => Math.hypot(x - cx, z - cz) * 0.05, K.occ);
      if (site) {
        const y = site.hi + 0.1;
        K.parts(villageChurch(rng, y - site.lo), site.x, y, site.z, site.yaw);
        K.note("church", site.x, y, site.z);
        K.seat("church", "building", site.x, site.z, site.yaw, CHURCH.w, CHURCH.d, site.lo - 0.2, { floor: y, access: "the village lane to the piazza" });
        K.occ.addRect(site.x, site.z, site.yaw, CHURCH.w + 1, CHURCH.d + 1);
        K.keep.push({ x: site.x, z: site.z, r: 9 });
        // Two cypresses flanking the church.
        for (const s of [-1, 1]) {
          const [x, z] = local(site.x, site.z, site.yaw, s * (CHURCH.w / 2 + 2.2), CHURCH.d / 2 - 1);
          if (clear(x, z) > 5 && K.occ.free(x, z, 1)) {
            K.put(cypress(rng), x, H(x, z) - 0.2, z, rng() * 6);
            K.occ.add(x, z, 1);
            K.trees.push({ x, z, r: 1.3 });
          }
        }
      }
    }
    yield* pace.tick();
    // Houses ring the piazza, fronts to the fountain.
    const slots: [number, number][] = [];
    for (const r of [13, 18, 23, 28, 33]) for (let k = 0; k < 16; k += 1) slots.push([r, (k / 16) * Math.PI * 2 + r * 0.13]);
    for (let i = slots.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      [slots[i], slots[j]] = [slots[j], slots[i]];
    }
    slots.sort((a, b) => a[0] - b[0]);
    let houses = 0;
    for (const [r, a] of slots) {
      if (houses >= 9) break;
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      const w = 6 + Math.floor(rng() * 4);
      const d = 5 + Math.floor(rng() * 3);
      const yaw = yawFacing(cx - x, cz - z) + (rng() - 0.5) * 0.2;
      if (!K.occ.rectFree(x, z, yaw, w + 1.6, d + 1.6, 1)) continue;
      const f = footprint(H, x, z, yaw, w, d);
      if (f.hi - f.lo > SEAT_RANGE.building) continue;
      if (!rectClear(clear, x, z, yaw, w + 1, d + 1, 6)) continue;
      const y = f.hi + 0.08;
      K.parts(stoneHouse(rng, w, d, rng() < 0.55 ? 2 : 1, y - f.lo), x, y, z, yaw);
      K.seat("house", "building", x, z, yaw, w, d, f.lo - 0.3, { floor: y, access: "the village lane to the piazza" });
      K.occ.addRect(x, z, yaw, w + 0.6, d + 0.6);
      K.keep.push({ x, z, r: Math.hypot(w, d) / 2 + 1.5 });
      houses += 1;
      K.note("house", x, y, z);
      yield* pace.tick();
    }
    K.keep.push({ x: cx, z: cz, r: 8 });
    // Terracotta pots and a couple of olive trees in the piazza's corners.
    for (let k = 0; k < 6; k += 1) {
      const a = rng() * Math.PI * 2;
      const r = 6 + rng() * 5;
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      if (!K.occ.free(x, z, 0.8) || clear(x, z) < 4) continue;
      const y = Math.min(H(x, z), H(x + 0.4, z), H(x - 0.4, z), H(x, z + 0.4), H(x, z - 0.4));
      K.put(pcyl(0.38, 0.28, 0.6, "#b5583a", 0, -0.1, 0, 8), x, y, z, 0, "detail");
      K.put(pball(0.45, k % 2 ? "#d9363f" : "#5f8a3a", 0, 0.75, 0, 0.8, 7), x, y, z, 0, "detail");
      K.occ.add(x, z, 0.6);
    }
  }
  return yield* K.finish(600);
}

/** A slim Mediterranean cypress (~9 m). */
function cypress(rng: () => number): Geo {
  const g = new THREE.SphereGeometry(1, 8, 7);
  g.scale(1.1, 4.6, 1.1);
  g.translate(0, 4.9, 0);
  const t = pcyl(0.18, 0.24, 1.2, "#5a4432", 0, -0.3, 0, 5);
  const c = paint(g, rng() < 0.5 ? "#2f5a3a" : "#365f3f");
  return mergeParts([t, c]);
}

/** Olive grove blocks (chain distance, side: +1 right of the climb, -1 left). */
const GROVES: { s0: number; s1: number; side: number; depth: number }[] = [
  { s0: 900, s1: 1080, side: 1, depth: 44 },
  { s0: 980, s1: 1180, side: -1, depth: 40 },
  { s0: 1290, s1: 1470, side: 1, depth: 48 },
  { s0: 1520, s1: 1720, side: -1, depth: 44 },
  { s0: 1760, s1: 1940, side: 1, depth: 40 },
];

/** Low dry-stone wall quads (masonry) along a run of ground points. */
class WallSoup {
  pos: number[] = [];
  col: number[] = [];
  mor: number[] = [];
  private c = new THREE.Color();
  private tri(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) {
    this.pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    for (let k = 0; k < 3; k += 1) this.col.push(this.c.r, this.c.g, this.c.b);
    this.mor.push(1, 1, 1);
  }
  /** Quad a-b-c-d facing `out`. */
  quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, out: THREE.Vector3, hex: string) {
    this.c.set(hex);
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(d, a));
    if (n.dot(out) < 0) {
      this.tri(a, d, c);
      this.tri(a, c, b);
    } else {
      this.tri(a, b, c);
      this.tri(a, c, d);
    }
  }
  /** A wall along points (x, z, ground y): base `below` under the ground, top `h` over it, `t` thick. */
  run(pts: [number, number, number][], h: number, t: number, hex: string, rng: () => number) {
    if (pts.length < 2) return;
    const tops = pts.map(() => h * (0.85 + rng() * 0.3));
    const sec = (i: number) => {
      const [x, z, y] = pts[i];
      const a = pts[Math.max(0, i - 1)];
      const b = pts[Math.min(pts.length - 1, i + 1)];
      let dx = b[0] - a[0];
      let dz = b[1] - a[1];
      const l = Math.hypot(dx, dz) || 1;
      dx /= l;
      dz /= l;
      const nx = -dz;
      const nz = dx;
      const bot = y - 0.35;
      const top = y + tops[i];
      return {
        bl: new THREE.Vector3(x + nx * t * 0.55, bot, z + nz * t * 0.55),
        br: new THREE.Vector3(x - nx * t * 0.55, bot, z - nz * t * 0.55),
        tl: new THREE.Vector3(x + nx * t * 0.4, top, z + nz * t * 0.4),
        tr: new THREE.Vector3(x - nx * t * 0.4, top, z - nz * t * 0.4),
        n: new THREE.Vector3(nx, 0, nz),
        d: new THREE.Vector3(dx, 0, dz),
      };
    };
    let prev = sec(0);
    const first = prev;
    for (let i = 1; i < pts.length; i += 1) {
      const cur = sec(i);
      const tone = i % 3 === 0 ? "#a99b82" : "#b9ab92";
      this.quad(prev.bl, cur.bl, cur.tl, prev.tl, prev.n, tone);
      this.quad(prev.br, cur.br, cur.tr, prev.tr, prev.n.clone().negate(), tone);
      this.quad(prev.tl, cur.tl, cur.tr, prev.tr, UP, "#c9bca4");
      prev = cur;
    }
    this.quad(first.bl, first.br, first.tr, first.tl, first.d.clone().negate(), "#a99b82");
    this.quad(prev.bl, prev.br, prev.tr, prev.tl, prev.d, "#a99b82");
  }
  geometry(): Geo | null {
    if (!this.pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute("aMortar", new THREE.Float32BufferAttribute(this.mor, 1));
    g.computeVertexNormals();
    return g;
  }
}

function* orchardSteps(ctx: SiteContext, P: AshPath, clear: Clear, range: [number, number]): KitSteps<KitBuild> {
  const K = new Scene(ctx, clear, "ashcrown-orchard");
  const H = K.H;
  const rng = createRng(ctx.seed * 17 + 3);
  const pace = new Pacer(2);
  const village = villageSite(H, clear, P);
  const nearVillage = (x: number, z: number) => !!village && Math.hypot(x - village.x, z - village.z) < VILLAGE_R + 30;
  const variants = Array.from({ length: 8 }, () => oliveTree(rng));
  const walls = new WallSoup();
  const S = sampleAsh(P, 0);
  for (const g of GROVES) {
    const s0 = Math.max(range[0] + 20, g.s0);
    const s1 = Math.min(range[1] - 20, g.s1);
    if (s1 - s0 < 40) continue;
    const half = sampleAsh(P, (s0 + s1) / 2).half;
    const L0 = half + 9;
    const rows = Math.floor(g.depth / 7.5) + 1;
    // Terrace walls: one along the front, one between each pair of rows.
    for (let r = 0; r < rows; r += 1) {
      const off = L0 - 3 + r * 7.5;
      let run: [number, number, number][] = [];
      const flush = () => {
        if (run.length >= 3) walls.run(run, 0.65, 0.55, "#b9ab92", rng);
        run = [];
      };
      for (let s = s0; s <= s1; s += 3) {
        const [x, z] = lateral(P, s, g.side, off, S);
        if (clear(x, z) < 5 || slopeAt(H, x, z) > 0.4 || nearVillage(x, z)) {
          flush();
          continue;
        }
        run.push([x, z, H(x, z)]);
      }
      flush();
    }
    // Trees: rows parallel to the road, staggered.
    for (let r = 0; r < rows; r += 1) {
      const off = L0 + r * 7.5 + 0.8;
      for (let s = s0 + (r % 2) * 3.5; s <= s1; s += 7) {
        const [x0, z0] = lateral(P, s + (rng() - 0.5) * 1.2, g.side, off + (rng() - 0.5) * 1.2, S);
        if (clear(x0, z0) < 8 || slopeAt(H, x0, z0) > 0.35 || nearVillage(x0, z0)) continue;
        const y = Math.min(H(x0, z0), H(x0 + 0.5, z0), H(x0 - 0.5, z0), H(x0, z0 + 0.5), H(x0, z0 - 0.5));
        const sc = 0.85 + rng() * 0.35;
        K.put(variants[Math.floor(rng() * variants.length)].clone(), x0, y - 0.1, z0, rng() * 6.3, "solid", sc);
        K.keep.push({ x: x0, z: z0, r: 2.6 });
        K.trees.push({ x: x0, z: z0, r: 2.6 * sc });
      }
      yield* pace.tick();
    }
  }
  const wg = walls.geometry();
  if (wg) K.stone.push(wg);
  // A wayside shrine on the verge, mid-way through the groves.
  {
    const cands: [number, number, number][] = [];
    for (let s = 1180; s <= 1420; s += 6)
      for (const side of [1, -1]) {
        sampleAsh(P, s, S);
        const [x, z] = lateral(P, s, side, S.half + 2.9, S);
        cands.push([x, z, yawFacing(S.tz * side, -S.tx * side)]);
      }
    const site = findSite(H, clear, cands, 1.4, 1.4, 2.0, 0.6, () => 0);
    if (site) {
      K.parts(wayShrine(site.hi - site.lo + 0.15), site.x, site.hi, site.z, site.yaw);
      K.note("shrine", site.x, site.hi, site.z);
    }
  }
  return yield* K.finish(600);
}

// ---------------------------------------------------------------------------
// Lava cutting
// ---------------------------------------------------------------------------

/** The flow fronts the terrain raises across the cutting (as world/terrain/ashcrown.ts does: fractions of the act). */
function lavaFronts() {
  const plan = ashcrownPlan();
  const a0 = plan.actStart[ACT.lava];
  const a1 = plan.actStart[ACT.forest];
  const out: { x: number; z: number; tx: number; tz: number }[] = [];
  if (!(a0 > 0 && a1 > a0)) return out;
  for (const f of [0.22, 0.5, 0.78]) {
    const s = plan.cum[a0] + (plan.cum[a1] - plan.cum[a0]) * f;
    let i = a0;
    while (i < a1 && plan.cum[i] < s) i += 1;
    const tx = plan.xs[i + 1] - plan.xs[i - 1];
    const tz = plan.zs[i + 1] - plan.zs[i - 1];
    const l = Math.hypot(tx, tz) || 1;
    out.push({ x: plan.xs[i], z: plan.zs[i], tx: tx / l, tz: tz / l });
  }
  return out;
}

function* lavaSteps(ctx: SiteContext, P: AshPath, clear: Clear, range: [number, number]): KitSteps<KitBuild> {
  const K = new Scene(ctx, clear, "ashcrown-lava");
  const H = K.H;
  const rng = createRng(ctx.seed * 23 + 9);
  const pace = new Pacer(2);
  const steamAt: number[] = [];
  const steamSeed: number[] = [];
  const vent = (x: number, y: number, z: number, n: number, scale: number) => {
    for (let k = 0; k < n; k += 1) {
      steamAt.push(x + (rng() - 0.5) * 0.6, y, z + (rng() - 0.5) * 0.6);
      steamSeed.push(rng(), scale * (0.8 + rng() * 0.4));
    }
  };
  const fronts = lavaFronts();
  fronts.forEach((f, fi) => {
    const roadY = H(f.x, f.z);
    // Cross-road direction (right of travel) and a frame helper.
    const rx = -f.tz;
    const rz = f.tx;
    const pt = (along: number, across: number): [number, number] => [f.x + f.tx * along + rx * across, f.z + f.tz * along + rz * across];
    // Columnar basalt on the cut tops: the first spot each side where the front stands ≥ 5 m over the road.
    for (const side of [1, -1]) {
      for (const along of fi % 2 ? [-7, 8] : [4]) {
        for (let a = 6; a < 40; a += 1.5) {
          const [x, z] = pt(along, side * a);
          if (clear(x, z) < 4.5) continue;
          if (H(x, z) - roadY < 5) continue;
          const [x2, z2] = pt(along, side * (a + 3));
          if (clear(x2, z2) < 6) break;
          const f2 = footprint(H, x2, z2, 0, 3, 3);
          K.put(basaltColumns(rng, 2.2 + rng() * 2, f2.hi - f2.lo + 0.4), x2, f2.hi, z2, rng() * 6);
          K.note("columns", x2, f2.hi, z2);
          break;
        }
      }
    }
    // Boulders over the front, both sides.
    for (let k = 0; k < 14; k += 1) {
      const across = (rng() < 0.5 ? -1 : 1) * (10 + rng() * 100);
      const [x, z] = pt((rng() - 0.5) * 50, across);
      const r = 0.5 + rng() * 1.3;
      if (clear(x, z) < 3 + r * 1.6) continue;
      const y = bedded(H, x, z, r);
      if (y === null) continue;
      K.put(basaltBoulder(rng, r, rng() < 0.2), x, y, z, rng() * 6, r > 1 ? "solid" : "detail");
    }
    // Fumaroles: crusted cones with steam, sulphur-stained rocks round them.
    for (let k = 0; k < 2; k += 1) {
      const side = (fi + k) % 2 ? 1 : -1;
      for (let tries = 0; tries < 8; tries += 1) {
        const [x, z] = pt((rng() - 0.5) * 20, side * (14 + rng() * 45));
        if (clear(x, z) < 6) continue;
        const f2 = footprint(H, x, z, 0, 2.6, 2.6);
        if (f2.hi - f2.lo > 1.6) continue;
        K.put(fumarole(rng, f2.hi - f2.lo + 0.3), x, f2.hi - 0.15, z, rng() * 6);
        vent(x, f2.hi + 0.5, z, 10, 1.1);
        K.note("fumarole", x, f2.hi, z);
        for (let j = 0; j < 4; j += 1) {
          const a = rng() * Math.PI * 2;
          const d = 2 + rng() * 2.5;
          const bx = x + Math.cos(a) * d;
          const bz = z + Math.sin(a) * d;
          const r = 0.3 + rng() * 0.5;
          const y = bedded(H, bx, bz, r);
          if (clear(bx, bz) < 3 || y === null) continue;
          K.put(basaltBoulder(rng, r, true), bx, y, bz, rng() * 6, "detail");
        }
        K.keep.push({ x, z, r: 4 });
        break;
      }
    }
    // A vent in the cut face itself, steaming over the road.
    {
      const side = fi % 2 ? -1 : 1;
      for (let a = 5; a < 20; a += 0.5) {
        const [x, z] = pt(2, side * a);
        if (clear(x, z) < 3) continue;
        if (H(x, z) - roadY > 2.5) {
          vent(x, H(x, z) - 0.6, z, 7, 0.8);
          break;
        }
      }
    }
  });
  yield* pace.tick();
  // "Lava Cutting" sign at the start of the act, on the right.
  {
    const S = sampleAsh(P, range[0] + 30);
    const cands: [number, number, number][] = [];
    for (let s = range[0] + 20; s < range[0] + 90; s += 5) {
      sampleAsh(P, s, S);
      for (const off of [2.4, 3.0, 3.6]) {
        const [x, z] = lateral(P, s, 1, S.half + off, S);
        cands.push([x, z, yawFacing(-S.tx, -S.tz)]);
      }
    }
    const site = findSite(H, clear, cands, 3.4, 0.6, 1.6, 1.2, (x, z) => -clear(x, z) * 0.01);
    if (site) {
      K.put(parkSign(["LAVA CUTTING"], site.hi - site.lo + 0.3), site.x, site.hi, site.z, site.yaw);
      K.note("sign", site.x, site.hi, site.z);
    }
  }
  if (steamAt.length) {
    const steam = createSteam(steamAt, steamSeed, { tint: 0xf4f1e8, opacity: 0.36, rise: 11 });
    K.root.add(steam.mesh);
    K.anims.push((t) => steam.update(t));
    K.owned.push(steam);
  }
  return yield* K.finish(600);
}

// ---------------------------------------------------------------------------
// Forest hairpins
// ---------------------------------------------------------------------------

type Piece = "logyard" | "chapel" | "campsite" | "viewpoint" | "lookout" | "trough";

/** Hairpin number (as signed, counting down to the summit) → set piece. 11 is the lowest. */
const HAIRPIN_PIECES: Record<number, Piece> = { 11: "logyard", 10: "chapel", 9: "campsite", 8: "viewpoint", 7: "lookout", 6: "trough" };

/** Off every road and the hairpin's inside apron (inner edge + 3.8 m), with a margin. */
const APRON_CLEAR = 4.6;

function* hairpinSteps(ctx: SiteContext, P: AshPath, clear: Clear, h: AshHairpin, piece: Piece): KitSteps<KitBuild> {
  const K = new Scene(ctx, clear, `ashcrown-hairpin-${h.n}`);
  const H = K.H;
  const rng = createRng(ctx.seed * 31 + h.n);
  const S = sampleAsh(P, h.s);
  const roadY = S.y;
  // Apex direction from the circle centre.
  let ax = S.x - h.cx;
  let az = S.z - h.cz;
  const al = Math.hypot(ax, az) || 1;
  ax /= al;
  az /= al;
  const cx = h.cx;
  const cz = h.cz;
  /** Inside candidates: a grid round the centre, between the legs, not out past the apex; fronts to the apex. */
  const inside = (rMax: number, step = 1.5, yaws?: (x: number, z: number) => number[]) => {
    const list: [number, number, number][] = [];
    for (let i = -rMax; i <= rMax; i += step)
      for (let j = -rMax; j <= rMax; j += step) {
        if (i * i + j * j > rMax * rMax) continue;
        const x = cx + i;
        const z = cz + j;
        const along = i * ax + j * az;
        if (along > 6) continue;
        for (const yaw of yaws ? yaws(x, z) : [yawFacing(S.x - x, S.z - z)]) list.push([x, z, yaw]);
      }
    return list;
  };
  /** Prefer near the centre and between the legs. */
  const between = (x: number, z: number) => {
    const dx = x - cx;
    const dz = z - cz;
    const lat = Math.abs(-dx * az + dz * ax);
    return Math.hypot(dx, dz) * 0.06 + Math.max(0, lat - 11) * 0.3;
  };
  const contourYaws = (x: number, z: number) => {
    const [dx, dz] = downhill(H, x, z);
    // Local X along the contour: front (+Z) downhill or uphill.
    return [yawFacing(dx, dz), yawFacing(-dx, -dz)];
  };

  if (piece === "chapel") {
    const w = CHAPEL.w + 1.4;
    const d = CHAPEL.d + 2.2;
    const site = findSite(
      H,
      clear,
      // Facing the hairpin, or square to the slope (flatter, less terrace).
      inside(34, 1.5, (x, z) => [yawFacing(S.x - x, S.z - z), ...contourYaws(x, z)]),
      w,
      d,
      APRON_CLEAR + 0.8,
      SEAT_RANGE.mountain,
      between,
      K.occ,
    );
    if (site) {
      const y = site.hi + 0.05;
      // The terrace is centred 0.4 m in front of the chapel's middle.
      const [x, z] = local(site.x, site.z, site.yaw, 0, -0.4);
      K.parts(mountainChapel(y - site.lo + 0.1), x, y, z, site.yaw);
      K.note("chapel", x, y, z);
      K.seat("chapel", "mountain", site.x, site.z, site.yaw, w, d, site.lo - 0.35, {
        floor: y,
        terraced: site.hi - site.lo > SEAT_RANGE.building ? "stone terrace built out from the slope" : undefined,
      });
      K.keep.push({ x: site.x, z: site.z, r: 7.5 });
      yield* chapelGarden(K, H, clear, rng, x, y, z, site.yaw);
    }
  } else if (piece === "logyard") {
    const loader = findSite(H, clear, inside(28, 1.5, contourYaws), 2.6, 5.4, APRON_CLEAR, 1.6, between, K.occ);
    if (loader) {
      const [p, r] = K.tilt(loader.x, loader.z, loader.yaw, 0.25);
      K.put(logLoader(), loader.x, (loader.lo + loader.hi) / 2 - 0.05, loader.z, loader.yaw, "solid", 1, p, r);
      K.occ.addRect(loader.x, loader.z, loader.yaw, 2.6, 5.4);
      K.note("loader", loader.x, loader.hi, loader.z);
      K.keep.push({ x: loader.x, z: loader.z, r: 3.5 });
    }
    for (let k = 0; k < 3; k += 1) {
      const len = 6 + rng() * 1.5;
      const cands = inside(30, 1.5, (x, z) => {
        const [dx, dz] = downhill(H, x, z);
        return [yawFacing(dx, dz) + Math.PI / 2];
      });
      const site = findSite(H, clear, cands, len + 0.6, 4.4, APRON_CLEAR, 2.0, (x, z) => between(x, z) + (loader ? Math.hypot(x - loader.x, z - loader.z) * 0.05 : 0), K.occ, 0.8);
      if (!site) break;
      K.put(logStack(rng, len, 6 - (k % 2), 4 - (k % 2), site.hi - site.lo + 0.3), site.x, site.hi, site.z, site.yaw);
      K.note("logs", site.x, site.hi, site.z);
      K.occ.addRect(site.x, site.z, site.yaw, len + 0.6, 4.4);
      K.keep.push({ x: site.x, z: site.z, r: len / 2 + 1 });
      yield;
    }
    const saw = findSite(H, clear, inside(32, 1.5, contourYaws), 3.4, 1.6, APRON_CLEAR, 1.1, between, K.occ);
    if (saw) {
      const [p, r] = K.tilt(saw.x, saw.z, saw.yaw, 0.25);
      K.put(sawhorse(), saw.x, (saw.lo + saw.hi) / 2, saw.z, saw.yaw, "detail", 1, p, r);
      K.note("sawhorse", saw.x, saw.lo, saw.z);
      K.occ.addRect(saw.x, saw.z, saw.yaw, 3.6, 1.8);
    }
    // Stumps.
    for (let k = 0; k < 5; k += 1) {
      const a = rng() * Math.PI * 2;
      const r = 6 + rng() * 14;
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      if (clear(x, z) < APRON_CLEAR || !K.occ.free(x, z, 0.6)) continue;
      const y = Math.min(H(x, z), H(x + 0.4, z), H(x - 0.4, z), H(x, z + 0.4), H(x, z - 0.4));
      K.put(stump(0.3 + rng() * 0.15, 0.5 + rng() * 0.3), x, y, z, rng() * 6, "detail");
    }
  } else if (piece === "campsite") {
    const fire = findSite(H, clear, inside(26), 2.2, 2.2, APRON_CLEAR + 1, 0.7, between, K.occ);
    if (fire) {
      const y = (fire.lo + fire.hi) / 2;
      K.put(campfireRing(rng), fire.x, y, fire.z, rng() * 6, "detail");
      K.occ.add(fire.x, fire.z, 2.4);
      K.note("campfire", fire.x, y, fire.z);
      // Flame (animated) + a thin smoke column.
      const flame = new THREE.Mesh(flameGeo(), bakedGlowMaterial());
      flame.position.set(fire.x, y, fire.z);
      flame.name = "ashcrown-campfire";
      K.root.add(flame);
      K.owned.push(flame.geometry);
      K.anims.push((t) => {
        flame.scale.set(1 + Math.sin(t * 9.1) * 0.08, 0.85 + Math.sin(t * 13.7) * 0.12 + Math.sin(t * 5.3) * 0.08, 1 + Math.cos(t * 8.3) * 0.08);
        flame.rotation.y = t * 0.7;
      });
      const seeds: number[] = [];
      const at: number[] = [];
      for (let k = 0; k < 6; k += 1) {
        at.push(fire.x, y + 0.9, fire.z);
        seeds.push(k / 6, 0.45);
      }
      const smoke = createSteam(at, seeds, { tint: 0xb9b4ad, opacity: 0.3, rise: 14 });
      K.root.add(smoke.mesh);
      K.anims.push((t) => smoke.update(t));
      K.owned.push(smoke);
      K.keep.push({ x: fire.x, z: fire.z, r: 4 });
      // Tents round the fire.
      const colours: [string, string][] = [
        ["#e86a2a", "#f2c84b"],
        ["#2f7fd1", "#9fd3e0"],
        ["#3f9a4a", "#d8e7a0"],
        ["#d9302c", "#f6f3ec"],
      ];
      for (let k = 0; k < 4; k += 1) {
        const cands: [number, number, number][] = [];
        for (let r = 4.5; r <= 13; r += 1)
          for (let a = 0; a < 24; a += 1) {
            const x = fire.x + Math.cos((a / 24) * Math.PI * 2) * r;
            const z = fire.z + Math.sin((a / 24) * Math.PI * 2) * r;
            cands.push([x, z, yawFacing(fire.x - x, fire.z - z)]);
          }
        const site = findSite(H, clear, cands, 2.6, 3.0, APRON_CLEAR, 0.9, (x, z) => Math.hypot(x - fire.x, z - fire.z) * 0.05, K.occ, 0.8);
        if (!site) break;
        const [p, r] = K.tilt(site.x, site.z, site.yaw, 0.3);
        const [c0, c1] = colours[k];
        K.put(k % 2 ? domeTent(c0, c1) : ridgeTent(c0), site.x, (site.lo + site.hi) / 2, site.z, site.yaw, "solid", 1, p, r);
        K.occ.addRect(site.x, site.z, site.yaw, 2.6, 3.0);
        K.note("tent", site.x, site.hi, site.z);
        K.keep.push({ x: site.x, z: site.z, r: 2.2 });
      }
      // Picnic table.
      {
        const cands: [number, number, number][] = [];
        for (let r = 3.5; r <= 10; r += 1)
          for (let a = 0; a < 16; a += 1) {
            const x = fire.x + Math.cos((a / 16) * Math.PI * 2) * r;
            const z = fire.z + Math.sin((a / 16) * Math.PI * 2) * r;
            cands.push([x, z, (a / 16) * Math.PI]);
          }
        const site = findSite(H, clear, cands, 2.2, 2.0, APRON_CLEAR, 0.9, (x, z) => Math.hypot(x - fire.x, z - fire.z) * 0.04, K.occ);
        if (site) {
          K.put(picnicTable(site.hi - site.lo + 0.2), site.x, site.hi, site.z, site.yaw, "detail");
          K.occ.addRect(site.x, site.z, site.yaw, 2.2, 2.0);
        }
      }
    }
  } else if (piece === "viewpoint") {
    // A low deck just outside the bend's Armco, looking downhill: its back (the road side) a step up
    // from the ground, on a dry-stone terrace down the slope in front (no stilts). Walkers reach it on
    // a gravel footpath behind the Armco from a zebra crossing just past the Armco's nearer end.
    const W = 8;
    const D = 3.6;
    const inner = Math.sign((cx - S.x) * -S.tz + (cz - S.z) * S.tx) || 1;
    let best: (Site & { back: number }) | null = null;
    let bestScore = -Infinity;
    for (let a = -1.2; a <= 1.2; a += 0.1) {
      const c = Math.cos(a);
      const s = Math.sin(a);
      const ux = ax * c - az * s;
      const uz = ax * s + az * c;
      for (let extra = 3.8; extra <= 8; extra += 0.4) {
        const r = h.r + S.half + extra + D / 2;
        const x = cx + ux * r;
        const z = cz + uz * r;
        const yaw = yawFacing(ux, uz);
        if (!rectClear(clear, x, z, yaw, W, D, 3)) continue;
        const f = footprint(H, x, z, yaw, W, D);
        // The back edge's highest ground: the deck stands a step over it.
        let back = -Infinity;
        for (let u = -W / 2; u <= W / 2 + 0.01; u += 1) back = Math.max(back, H(...local(x, z, yaw, u, -D / 2)));
        const tall = back + 0.32 - f.lo;
        if (tall > 3.2) continue;
        const [dx, dz] = downhill(H, x, z);
        // Prefer looking downhill, a low terrace, close to the road.
        const score = (dx * ux + dz * uz) * 3 - tall * 1.5 - extra * 0.3;
        if (score > bestScore) {
          bestScore = score;
          best = { x, z, yaw, lo: f.lo, hi: f.hi, back };
        }
      }
    }
    if (best) {
      const b = best;
      const deckY = b.back + 0.32;
      const [sx, sz] = local(b.x, b.z, b.yaw, 0, -D / 2 - 0.25);
      K.put(
        viewDeck(
          W,
          D,
          (u, v) => {
            const [x, z] = local(b.x, b.z, b.yaw, u, v);
            return deckY - H(x, z) + 0.3;
          },
          deckY - H(sx, sz) + 0.2,
          true,
        ),
        b.x,
        deckY,
        b.z,
        b.yaw
      );
      // Bench + coin telescope looking out, the info board at the front rail facing back to the road.
      {
        const [x, z] = local(b.x, b.z, b.yaw, -1.6, 0.2);
        K.put(bench(), x, deckY, z, b.yaw, "detail");
      }
      {
        const [x, z] = local(b.x, b.z, b.yaw, 2.2, D / 2 - 0.7);
        K.put(telescope(), x, deckY, z, b.yaw, "detail");
      }
      {
        const [x, z] = local(b.x, b.z, b.yaw, -W / 2 + 1.0, D / 2 - 0.55);
        K.put(infoBoard("ASHFALL FORCE"), x, deckY, z, b.yaw + Math.PI * 0.85, "detail");
      }
      K.keep.push({ x: b.x, z: b.z, r: 5 });
      K.note("deck", b.x, deckY, b.z);
      // The footpath: from the road just past the Armco's nearer end (road.ts armcoLine: h.s ± (halfArc + 18)),
      // along behind the rail, to the deck's step.
      const i0 = Math.max(0, Math.floor((h.s - h.halfArc - 60) / P.step));
      const i1 = Math.min(P.count, Math.ceil((h.s + h.halfArc + 60) / P.step));
      const sDeck = nearestAsh(P, b.x, b.z, i0, i1).s;
      const dir = sDeck < h.s ? -1 : 1;
      const sMouth = h.s + dir * (h.halfArc + 18 + 3.5);
      const pts: [number, number][] = [];
      const R = sampleAsh(P, sMouth);
      for (let s = sMouth - dir * 5; dir * (s - sDeck) > 4; s -= dir * 4) {
        const Q = sampleAsh(P, s);
        const o = Q.half + 2.7;
        pts.push([Q.x + Q.tz * inner * o, Q.z - Q.tx * inner * o]);
      }
      pts.push(local(b.x, b.z, b.yaw, 0, -D / 2 - 1.2));
      const lane = laneGeometry(H, R, -inner, pts, 1.6, "#b3a78f");
      K.baker.geo(lane.geo, undefined, "solid", undefined, false);
      for (const [lx, lz] of lane.line) K.occ.add(lx, lz, 1.4);
      K.keep.push(...lane.line.filter((_, i) => i % 2 === 0).map(([lx, lz]) => ({ x: lx, z: lz, r: 1.8 })));
      // The zebra crossing over the road at the path's mouth: white bars along the road, across its width.
      {
        // A road decal: just over the drawn asphalt (~0.067 m over the centreline), pulled forward in depth.
        const g = zebra(R.half);
        const e = new THREE.Euler(-Math.atan(R.grade ?? 0), yawFacing(R.tx, R.tz), Math.atan(R.bank ?? 0), "YXZ");
        g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(R.x, R.y + 0.072, R.z), new THREE.Quaternion().setFromEuler(e), new THREE.Vector3(1, 1, 1)));
        const m = new THREE.Mesh(g, decalMaterial());
        m.name = "zebra-crossing";
        m.receiveShadow = true;
        K.root.add(m);
      }
      K.note("crossing", R.x, R.y, R.z);
    }
  } else if (piece === "lookout") {
    const TW = 4.8;
    const site = findSite(H, clear, inside(32, 1.5, (x, z) => contourYaws(x, z).slice(0, 1)), TW, TW, APRON_CLEAR + 0.6, 7, (x, z) => between(x, z) * 0.5, K.occ);
    if (site) {
      const legs: [number, number][] = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ];
      const lg = legs.map(([sx, sz]) => {
        const [x, z] = local(site.x, site.z, site.yaw, sx * 2.3, sz * 2.3);
        return H(x, z);
      });
      const y = Math.max(...lg) + 0.25;
      K.parts(
        lookoutTower(14, (i) => y - lg[i] + 0.3),
        site.x,
        y,
        site.z,
        site.yaw
      );
      K.keep.push({ x: site.x, z: site.z, r: 4.5 });
      K.note("lookout", site.x, y, site.z);
      // A small warning sign by the foot.
      const [sx, sz] = local(site.x, site.z, site.yaw, 3.6, 2.6);
      if (clear(sx, sz) > APRON_CLEAR) {
        const f = footprint(H, sx, sz, site.yaw, 2.6, 0.4);
        K.put(parkSign(["FIRE LOOKOUT"], f.hi - f.lo + 0.3, 0.22), sx, f.hi, sz, site.yaw, "detail");
      }
    }
  } else if (piece === "trough") {
    const site = findSite(H, clear, inside(26), 3.8, 3.0, APRON_CLEAR + 0.4, 1.6, between, K.occ);
    if (site) {
      const y = site.hi + 0.03;
      const corners: [number, number][] = [
        [-1.6, -1.0],
        [1.6, -1.0],
        [1.6, 1.4],
        [-1.6, 1.4],
      ];
      // The shelter's local frame is centred 0.2 m behind the footprint centre.
      const [ox, oz] = local(site.x, site.z, site.yaw, 0, -0.2);
      K.parts(
        troughShelter(
          (i) => {
            const [x, z] = local(ox, oz, site.yaw, corners[i][0], corners[i][1]);
            return y - H(x, z) + 0.3;
          },
          y - site.lo + 0.2
        ),
        ox,
        y,
        oz,
        site.yaw
      );
      K.occ.addRect(site.x, site.z, site.yaw, 4.4, 3.6);
      K.keep.push({ x: site.x, z: site.z, r: 3.5 });
      K.note("trough", site.x, y, site.z);
      // The waymarker between the trough and the road, facing riders.
      const kmLeft = Math.max(1, Math.round((P.komS - h.s) / 1000));
      const cands: [number, number, number][] = [];
      for (let r = 3; r <= 9; r += 0.5)
        for (let a = -1; a <= 1; a += 0.25) {
          const dx = S.x - site.x;
          const dz = S.z - site.z;
          const l = Math.hypot(dx, dz) || 1;
          const c = Math.cos(a);
          const s = Math.sin(a);
          const ux = (dx / l) * c - (dz / l) * s;
          const uz = (dx / l) * s + (dz / l) * c;
          const x = site.x + ux * r;
          const z = site.z + uz * r;
          cands.push([x, z, yawFacing(S.x - x, S.z - z)]);
        }
      const wm = findSite(H, clear, cands, 1.0, 1.0, APRON_CLEAR, 1.2, (x, z) => clear(x, z) * 0.05, K.occ);
      if (wm) {
        K.put(waymarker(wm.hi - wm.lo + 0.3, kmLeft), wm.x, wm.hi, wm.z, wm.yaw);
        K.note("waymarker", wm.x, wm.hi, wm.z);
      }
    }
  }
  return yield* K.finish(420);
}

/** A cut stump with a pale top. */
function stump(r: number, hgt: number): Geo {
  const g = new THREE.CylinderGeometry(r * 0.9, r * 1.15, hgt + 0.2, 7);
  g.translate(0, hgt / 2 - 0.1, 0);
  const p = paint(g, "#6a4a30");
  const pos = p.attributes.position;
  const col = p.attributes.color;
  const c = new THREE.Color("#dcb57c");
  for (let i = 0; i < pos.count; i += 1) if (pos.getY(i) > hgt - 0.12) col.setXYZ(i, c.r, c.g, c.b);
  return p;
}

// ---------------------------------------------------------------------------
// Alpine meadow
// ---------------------------------------------------------------------------

const COW = FARM_PROPS.find((p) => p.id === "cow");
const HAY = FARM_PROPS.find((p) => p.id === "hay-bales");

function* meadowSteps(ctx: SiteContext, P: AshPath, clear: Clear, range: [number, number]): KitSteps<KitBuild> {
  const K = new Scene(ctx, clear, "ashcrown-meadow");
  const H = K.H;
  const rng = createRng(ctx.seed * 41 + 5);
  const pace = new Pacer(2);
  const S = sampleAsh(P, range[0]);
  const [m0, m1] = range;
  // The cable car's yard (built last, below): keep the chalets, hay, cows and trees off its pad.
  {
    const pad = ashcrownLiftPad(mainlandPadded);
    if (pad) {
      const v = LIFT_PAD.half + LIFT_PAD.set + LIFT_PAD.depth / 2;
      const [x, z] = [pad.rx + pad.nx * v, pad.rz + pad.nz * v];
      K.occ.addRect(x, z, yawFacing(pad.nx, pad.nz), LIFT_PAD.along + 8, LIFT_PAD.depth + 8);
      for (let u = -LIFT_PAD.along / 2; u <= LIFT_PAD.along / 2; u += 12) K.keep.push({ x: x + pad.tx * u, z: z + pad.tz * u, r: LIFT_PAD.depth / 2 + 6 });
    }
  }
  // Which side is uphill along the meadow (+1 right of the climb, -1 left).
  let upSide = 1;
  {
    let acc = 0;
    for (let s = m0 + 50; s < m1 - 50; s += 50) {
      const [xa, za] = lateral(P, s, 1, 40, S);
      const [xb, zb] = lateral(P, s, -1, 40, S);
      acc += H(xa, za) - H(xb, zb);
    }
    upSide = acc >= 0 ? 1 : -1;
  }

  // --- Sign at the start of the meadow --------------------------------------------
  {
    const S0 = sampleAsh(P, m0 + 30);
    const sideOf = (x: number, z: number) => Math.sign((x - S0.x) * -S0.tz + (z - S0.z) * S0.tx) || 1;
    const cands: [number, number, number][] = [];
    for (let s = m0 + 30; s < m0 + 180; s += 5) {
      sampleAsh(P, s, S);
      for (const side of [1, -1])
        for (const off of [2.4, 3.0, 3.6, 4.4]) {
          const [x, z] = lateral(P, s, side, S.half + off, S);
          cands.push([x, z, yawFacing(-S.tx, -S.tz) + (side < 0 ? 0.25 : -0.25)]);
        }
    }
    // Early and on the right preferred; the posts reach down a steep verge.
    const site = findSite(H, clear, cands, 4.2, 0.6, 1.6, 2.6, (x, z) => Math.hypot(x - S0.x, z - S0.z) * 0.004 + (sideOf(x, z) < 0 ? 0.4 : 0));
    if (site) {
      K.put(parkSign(["ALPINE MEADOW", "700 M"], site.hi - site.lo + 0.3, 0.3), site.x, site.hi, site.z, site.yaw);
      K.note("sign", site.x, site.hi, site.z);
    }
  }

  // --- Chalets: flattest spots either side, facing downhill, ≥ 70 m apart ---------
  const chalets: Site[] = [];
  {
    const W = 7.5;
    const D = 8.5;
    type C = Site & { score: number };
    const cand: C[] = [];
    for (let s = m0 + 60; s <= m1 - 60; s += 15)
      for (const side of [1, -1])
        // Near the road (they're reached from it), on flat-enough ground (no stilts down a slope).
        for (let off = 16; off <= 58; off += 6) {
          const [x, z] = lateral(P, s, side, off, S);
          if (clear(x, z) < 10) continue;
          const [dx, dz] = downhill(H, x, z);
          const yaw = yawFacing(dx, dz);
          const f = footprint(H, x, z, yaw, W + 0.6, D + 2.6);
          const rgn = f.hi - f.lo;
          if (rgn > SEAT_RANGE.mountain) continue;
          if (!rectClear(clear, x, z, yaw, W + 1, D + 3, 8)) continue;
          // Off the cable car's yard (reserved above).
          if (!K.occ.rectFree(x, z, yaw, W + 1, D + 3, 1)) continue;
          cand.push({ x, z, yaw, lo: f.lo, hi: f.hi, score: rgn + off * 0.02 });
        }
    cand.sort((a, b) => a.score - b.score);
    for (const c of cand) {
      if (chalets.length >= 3) break;
      if (chalets.some((o) => Math.hypot(o.x - c.x, o.z - c.z) < 70)) continue;
      chalets.push(c);
    }
    for (const c of chalets) {
      const y = c.hi + 0.05;
      // Footprint centre → chalet origin (the balcony juts 1.3 m out the front).
      const [x, z] = local(c.x, c.z, c.yaw, 0, -0.65);
      K.parts(chalet(rng, W, D, y - c.lo + 0.3), x, y, z, c.yaw);
      K.note("chalet", x, y, z);
      K.seat("chalet", "mountain", c.x, c.z, c.yaw, W + 0.6, D + 2.6, c.lo - 0.3, { floor: y, access: "its gravel drive", terraced: c.hi - c.lo > SEAT_RANGE.building ? "stone base storey built into the slope" : undefined });
      K.occ.addRect(c.x, c.z, c.yaw, W + 1.5, D + 3);
      K.keep.push({ x: c.x, z: c.z, r: 8 });
      // A gravel drive from the road to the chalet's side nearest it.
      {
        const n = nearestAsh(P, c.x, c.z, Math.max(0, Math.floor((m0 - 100) / P.step)), Math.min(P.count, Math.ceil((m1 + 100) / P.step)));
        const R = sampleAsh(P, n.s);
        const ends = [
          local(c.x, c.z, c.yaw, W / 2 + 2.2, 0),
          local(c.x, c.z, c.yaw, -W / 2 - 2.2, 0),
          local(c.x, c.z, c.yaw, 0, (D + 2.6) / 2 + 2),
          local(c.x, c.z, c.yaw, 0, -(D + 2.6) / 2 - 2),
        ];
        const end = ends.reduce((a, b) => (Math.hypot(b[0] - R.x, b[1] - R.z) < Math.hypot(a[0] - R.x, a[1] - R.z) ? b : a));
        const side = Math.sign((end[0] - R.x) * -R.tz + (end[1] - R.z) * R.tx) || 1;
        const lane = laneGeometry(H, R, side, [end], 3.2, "#a89c88");
        K.baker.geo(lane.geo, undefined, "solid", undefined, false);
        ((K.root.userData.lanes ??= []) as [number, number][][]).push(lane.line);
        for (const [lx, lz] of lane.line) K.occ.add(lx, lz, 2.2);
        K.keep.push(...lane.line.filter((_, i) => i % 3 === 0).map(([lx, lz]) => ({ x: lx, z: lz, r: 2.6 })));
      }
      yield* pace.tick();
    }
  }

  // --- Hay bales by the chalets, cows grazing round them ------------------------------
  for (const c of chalets) {
    if (!HAY) break;
    for (let k = 0; k < 2; k += 1) {
      const a = rng() * Math.PI * 2;
      const r = 9 + rng() * 6;
      const x = c.x + Math.cos(a) * r;
      const z = c.z + Math.sin(a) * r;
      if (clear(x, z) < 4 || !K.occ.free(x, z, 2.2) || slopeAt(H, x, z) > 0.45) continue;
      const yaw = rng() * 6.3;
      const [p, ro] = K.tilt(x, z, yaw, 0.3);
      K.object(HAY.build(rng), x, H(x, z) - 0.1, z, yaw, p, ro, "detail");
      K.occ.add(x, z, 2);
    }
  }
  if (COW) {
    let cows = 0;
    for (let tries = 0; tries < 400 && cows < 10; tries += 1) {
      // Round a chalet, or anywhere along the meadow.
      let x: number;
      let z: number;
      if (chalets.length && rng() < 0.6) {
        const c = chalets[Math.floor(rng() * chalets.length)];
        const a = rng() * Math.PI * 2;
        const r = 12 + rng() * 22;
        x = c.x + Math.cos(a) * r;
        z = c.z + Math.sin(a) * r;
      } else {
        const s = m0 + 40 + rng() * (m1 - m0 - 80);
        [x, z] = lateral(P, s, rng() < 0.5 ? 1 : -1, 12 + rng() * 60, S);
      }
      if (clear(x, z) < 5 || !K.occ.free(x, z, 2.5) || slopeAt(H, x, z) > 0.42) continue;
      // Grazing along the contour.
      const [dx, dz] = downhill(H, x, z);
      const yaw = yawFacing(-dz, dx) + (rng() < 0.5 ? Math.PI : 0) + (rng() - 0.5) * 0.6;
      const [p, ro] = K.tilt(x, z, yaw, 0.35);
      const cow = COW.build(rng);
      const bell = vcMeshOf(cowBell());
      cow.add(bell);
      K.object(cow, x, H(x, z) - 0.04, z, yaw, p, ro, "detail");
      K.occ.add(x, z, 1.6);
      K.note("cow", x, H(x, z), z);
      cows += 1;
    }
  }
  yield* pace.tick();

  // --- Fences along the pasture side of the road -----------------------------------
  for (const [a, b] of [
    [m0 + 140, m0 + 260],
    [m1 - 320, m1 - 180],
  ]) {
    for (const side of [upSide, -upSide]) {
      let run: THREE.Vector3[] = [];
      const flush = () => {
        if (run.length >= 3) K.put(fence(run), 0, 0, 0, 0, "detail");
        run = [];
      };
      for (let s = a; s <= b; s += 3) {
        sampleAsh(P, s, S);
        const [x, z] = lateral(P, s, side, S.half + 6, S);
        if (clear(x, z) < 3.5 || !K.occ.free(x, z, 0.5)) {
          flush();
          continue;
        }
        run.push(new THREE.Vector3(x, H(x, z), z));
      }
      flush();
    }
  }

  // --- Cable car: a valley station on the uphill side, pylons up towards the summit, a top station ----
  {
    const [SX, SZ] = [2883, -13987];
    let station: (Site & { ux: number; uz: number }) | null = null;
    const SW = 10.5;
    const SD = 9.5;
    /** The top station is a smaller copy (horizontally). */
    const TOP = 0.72;
    // On the level pad the terrain cuts beside the meadow road (world/terrain/ashcrown.ts LIFT_PAD):
    // the station at its back, on the side towards the summit; car park, ticket office and café in front.
    const pad = ashcrownLiftPad(mainlandPadded);
    const PA = LIFT_PAD.along;
    const PV0 = LIFT_PAD.half + LIFT_PAD.set;
    const PD = LIFT_PAD.depth;
    /** World point of pad (u along the road, v out from the road's centreline). */
    const padAt = (u: number, v: number): [number, number] => (pad ? [pad.rx + pad.tx * u + pad.nx * v, pad.rz + pad.tz * u + pad.nz * v] : [0, 0]);
    if (pad) {
      const [bx, bz] = padAt(0, PV0 + PD - 8);
      const tu = (SX - bx) * pad.tx + (SZ - bz) * pad.tz;
      const su = tu >= 0 ? 1 : -1;
      const [x, z] = padAt(su * (PA / 2 - 9), PV0 + PD - 8.5);
      let ux = SX - x;
      let uz = SZ - z;
      const l = Math.hypot(ux, uz) || 1;
      ux /= l;
      uz /= l;
      const yaw = yawFacing(ux, uz);
      const f = footprint(H, x, z, yaw, SW, SD);
      station = { x, z, yaw, lo: f.lo, hi: Math.max(f.hi, pad.y), ux, uz };
    }
    if (station) {
      const st = station;
      const LAT = 2.6;
      const y0 = st.hi + 0.1;
      K.parts(cableStation(y0 - st.lo + 0.3, false), st.x, y0, st.z, st.yaw);
      K.note("station", st.x, y0, st.z);
      K.seat("station", "station", st.x, st.z, st.yaw, SW, SD, st.lo - 0.2, { floor: y0, terraced: "cable-car valley station on a stone podium, its line fixed" });
      K.occ.addRect(st.x, st.z, st.yaw, SW, SD);
      K.keep.push({ x: st.x, z: st.z, r: 8 });
      if (pad) yield* liftYard(K, H, rng, P, pad, padAt, st);
      // Heads along the line (distance from the station centre, height).
      const heads: { d: number; y: number }[] = [{ d: 2.4, y: y0 + 6.6 }];
      const ptAt = (d: number): [number, number] => [st.x + st.ux * d, st.z + st.uz * d];
      /** Does a straight span from head a to (d, y) clear the ground (and any road by 9 m)? */
      const spanClear = (a: { d: number; y: number }, d: number, y: number) => {
        for (let t = a.d; t <= d; t += 4) {
          const f = (t - a.d) / Math.max(1e-6, d - a.d);
          const ly = a.y + (y - a.y) * f - Math.sin(f * Math.PI) * 1.2;
          const [x, z] = ptAt(t);
          for (const s of [-1, 1]) {
            const px = x - st.uz * s * LAT;
            const pz = z + st.ux * s * LAT;
            const g = H(px, pz);
            const need = clear(px, pz) < 3 ? 9 : t - a.d < 30 || d - t < 30 ? 3 : 5;
            if (ly - g < need) return false;
          }
        }
        return true;
      };
      const pylons: { d: number; g: number; h: number }[] = [];
      let last = heads[0];
      for (let k = 0; k < 4; k += 1) {
        let pick: { d: number; g: number; h: number } | null = null;
        for (const ph of [14, 18, 22]) {
          for (let d = last.d + 170; d >= last.d + 70; d -= 10) {
            const [x, z] = ptAt(d);
            if (!rectClear(clear, x, z, st.yaw, 4, 4, 4)) continue;
            // Each leg stands on its own footing: only rule out crags.
            const f = footprint(H, x, z, st.yaw, 3.4, 3.4);
            if (f.hi - f.lo > 9) continue;
            const g = f.hi;
            if (!spanClear(last, d, g + ph)) continue;
            pick = { d, g, h: ph };
            break;
          }
          if (pick) break;
        }
        if (!pick) break;
        pylons.push(pick);
        last = { d: pick.d, y: pick.g + pick.h };
        heads.push(last);
      }
      // Top station beyond the 3rd or 4th pylon (whichever site is flatter), facing back down the line.
      let top: { d: number; y: number; lo: number; n: number } | null = null;
      {
        let bestR = Infinity;
        for (let n = 3; n <= pylons.length; n += 1) {
          const end = { d: pylons[n - 1].d, y: pylons[n - 1].g + pylons[n - 1].h };
          for (let d = end.d + 160; d >= end.d + 50; d -= 5) {
            const [x, z] = ptAt(d + 2.4);
            const yaw = st.yaw + Math.PI;
            const f = footprint(H, x, z, yaw, SW * TOP, SD * TOP);
            // Up here the slope is steep: the (smaller) top station stands on a stone podium.
            if (f.hi - f.lo > SEAT_RANGE.station || f.hi - f.lo >= bestR) continue;
            if (!rectClear(clear, x, z, yaw, SW * TOP + 1, SD * TOP + 1, 6)) continue;
            const yh = f.hi + 0.1 + 6.6;
            if (!spanClear(end, d, yh)) continue;
            top = { d, y: yh, lo: f.lo, n };
            bestR = f.hi - f.lo;
          }
        }
      }
      if (top) {
        pylons.length = top.n;
        heads.length = top.n + 1;
        heads.push({ d: top.d, y: top.y });
        const [x, z] = ptAt(top.d + 2.4);
        const tp = cableStation(top.y - 6.6 - top.lo + 0.3, true);
        for (const list of [tp.stone, tp.solid, tp.detail, tp.glow]) for (const g of list) g.scale(TOP, 1, TOP);
        K.parts(tp, x, top.y - 6.6, z, st.yaw + Math.PI);
        K.note("top-station", x, top.y - 6.6, z);
        K.seat("top-station", "station", x, z, st.yaw + Math.PI, SW * TOP, SD * TOP, top.lo - 0.2, { floor: top.y - 6.6, access: "the cable car", terraced: "cable-car top station on a stone podium, its line fixed" });
        K.keep.push({ x, z, r: 8 });
        for (const p of pylons) {
          const [px, pz] = ptAt(p.d);
          const legs = [
            [-1, -1],
            [1, -1],
            [1, 1],
            [-1, 1],
          ].map(([sx, sz]) => {
            const [lx, lz] = local(px, pz, st.yaw, sx * 1.6, sz * 1.6);
            return H(lx, lz);
          });
          K.put(cablePylon(p.h, (i) => p.g - legs[i] + 0.4, LAT), px, p.g, pz, st.yaw);
          K.note("pylon", px, p.g, pz);
          K.keep.push({ x: px, z: pz, r: 3 });
        }
        // Ropes (two track ropes, straight spans with a little sag).
        const rope: Geo[] = [];
        const ropePts = (side: number) => {
          const pts: THREE.Vector3[] = [];
          for (let i = 0; i + 1 < heads.length; i += 1) {
            const a = heads[i];
            const b = heads[i + 1];
            const n = Math.max(2, Math.round((b.d - a.d) / 12));
            for (let k = i === 0 ? 0 : 1; k <= n; k += 1) {
              const f = k / n;
              const d = a.d + (b.d - a.d) * f;
              const [x, z] = ptAt(d);
              pts.push(new THREE.Vector3(x - st.uz * side * LAT, a.y + (b.y - a.y) * f - Math.sin(f * Math.PI) * 1.2, z + st.ux * side * LAT));
            }
          }
          return pts;
        };
        const lines = [ropePts(-1), ropePts(1)];
        for (const pts of lines)
          for (let i = 1; i < pts.length; i += 1) {
            const a = pts[i - 1];
            const b = pts[i];
            const g = new THREE.CylinderGeometry(0.06, 0.06, a.distanceTo(b), 4, 1, true);
            g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, b.clone().sub(a).normalize()));
            g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
            rope.push(paint(g, "#2b2b2b"));
          }
        // Sheave hangers at both stations: the ropes run off the head frame (the red beam over the bullwheel).
        for (const pts of lines)
          for (const q of [pts[0], pts[pts.length - 1]]) {
            const g = pbox(0.35, 0.75, 0.7, "#2d3338", 0, -0.2, 0);
            g.rotateY(st.yaw);
            g.translate(q.x, q.y, q.z);
            rope.push(g);
          }
        for (const g of rope) K.baker.geo(g, undefined, "solid", undefined, false);
        // Two cabins shuttling in opposite directions (one instanced draw).
        const cum = lines.map((pts) => {
          const c = [0];
          for (let i = 1; i < pts.length; i += 1) c.push(c[i - 1] + pts[i].distanceTo(pts[i - 1]));
          return c;
        });
        const cabin = new THREE.InstancedMesh(cableCabin(), bakedMaterial(), 2);
        cabin.castShadow = true;
        cabin.frustumCulled = false;
        cabin.name = "ashcrown-cabins";
        K.root.add(cabin);
        K.owned.push(cabin.geometry);
        const m = new THREE.Matrix4();
        const q = new THREE.Quaternion().setFromAxisAngle(UP, st.yaw);
        const one = new THREE.Vector3(1, 1, 1);
        const pos = new THREE.Vector3();
        const along = (pts: THREE.Vector3[], c: number[], u: number) => {
          const L = c[c.length - 1];
          const d = Math.max(0, Math.min(L, u * L));
          let i = 1;
          while (i < c.length - 1 && c[i] < d) i += 1;
          const t = (d - c[i - 1]) / Math.max(1e-6, c[i] - c[i - 1]);
          return pos.copy(pts[i - 1]).lerp(pts[i], t);
        };
        const update = (t: number) => {
          // 0.06 ↔ 0.94 of the line, ~3 min round trip.
          const u = 0.5 - 0.44 * Math.cos(t * 0.035);
          for (let k = 0; k < 2; k += 1) {
            const p = along(lines[k], cum[k], k ? 1 - u : u);
            m.compose(p, q, one);
            cabin.setMatrixAt(k, m);
          }
          cabin.instanceMatrix.needsUpdate = true;
        };
        update(0);
        K.anims.push((t) => update(t));
      }
    }
  }
  return yield* K.finish(520);
}

/**
 * A little rocky garden round the hairpin chapel's stone terrace (centred x, z; floor y; front +Z):
 * a low dry-stone wall ringing it ~2.6 m out (open at the front), rocks and flower patches
 * between, and garden steps from the foot of the terrace stairs out through the wall's gap.
 */
function* chapelGarden(K: Scene, H: Ground, clear: Clear, rng: () => number, cx: number, floor: number, cz: number, yaw: number): KitSteps<void> {
  const hw = (CHAPEL.w + 1.2) / 2;
  const hd = (CHAPEL.d + 1.6) / 2;
  const oz = 0.4;
  const OUT = 2.6;
  const ok = (x: number, z: number, r = 0.6) => clear(x, z) > 1.6 && K.occ.free(x, z, r);
  // The wall: round a rounded rectangle, 1 m blocks, each seated on its own ground.
  const W = hw + OUT;
  const D = hd + OUT;
  const RAD = 1.8;
  const ring: [number, number, number][] = [];
  const corner = (ux: number, uz: number, a0: number) => {
    for (let k = 0; k <= 3; k += 1) {
      const a = a0 + (k / 3) * (Math.PI / 2);
      ring.push([ux + Math.cos(a) * RAD, uz + Math.sin(a) * RAD, a + Math.PI / 2]);
    }
  };
  const line = (u0: number, v0: number, u1: number, v1: number) => {
    const L = Math.hypot(u1 - u0, v1 - v0);
    const n = Math.max(1, Math.round(L / 1.0));
    for (let k = 1; k < n; k += 1) ring.push([u0 + ((u1 - u0) * k) / n, v0 + ((v1 - v0) * k) / n, Math.atan2(u1 - u0, v1 - v0) - Math.PI / 2]);
  };
  // Front (+Z) right half, right side, back, left side, front left half: the gap at the front middle.
  line(1.6, D, W - RAD, D);
  corner(W - RAD, D - RAD, Math.PI / 2 - Math.PI / 2);
  line(W, D - RAD, W, -D + RAD);
  corner(W - RAD, -D + RAD, -Math.PI / 2);
  line(W - RAD, -D, -W + RAD, -D);
  corner(-W + RAD, -D + RAD, Math.PI);
  line(-W, -D + RAD, -W, D - RAD);
  corner(-W + RAD, D - RAD, Math.PI / 2);
  line(-W + RAD, D, -1.6, D);
  const stones = ["#a89c88", "#9d9282", "#b5aa98", "#8f8574"];
  let k = 0;
  for (const [u, v, a] of ring) {
    const [x, z] = local(cx, cz, yaw, u, v + oz);
    if (!ok(x, z, 0.4)) continue;
    const g0 = H(x, z);
    // Only where the garden lies below the terrace (not dug into the hill behind it).
    if (g0 > floor - 0.2) continue;
    const h = 0.55 + rng() * 0.15;
    K.put(pbox(1.08, h + 0.35, 0.46, stones[k++ % stones.length], 0, -0.35, 0), x, g0, z, yaw + a, "solid");
    K.put(pbox(1.12, 0.08, 0.54, "#c9bfae", 0, h, 0), x, g0, z, yaw + a, "detail");
  }
  yield;
  // Garden steps: from the foot of the terrace stairs (mountainChapel: 0.3 m risers, 0.4 m treads) out through the gap.
  {
    const nTerrace = Math.max(0, Math.min(10, Math.ceil((floor - H(...local(cx, cz, yaw, 0, hd + oz + 1.0))) / 0.3) - 1));
    const v0 = CHAPEL.d / 2 + 1.4 + nTerrace * 0.4 + 0.4;
    for (let v = v0; v <= D + oz + 1.2; v += 0.55) {
      const [x, z] = local(cx, cz, yaw, 0, v);
      if (clear(x, z) < 1.2) break;
      const g = H(x, z);
      K.put(pbox(1.9, 0.32, 0.5, "#b5aa98", 0, -0.2, 0), x, g, z, yaw, "solid");
      K.occ.add(x, z, 0.8);
    }
  }
  // Rocks and flower patches in the band between the terrace and the wall.
  const FLOWERS = ["#e8443a", "#f2c84b", "#f6f3ec", "#b05fc9", "#ff8fb1", "#4f7fd8"];
  const LEAF = "#4f8a3a";
  for (let q = 0; q < 60; q += 1) {
    const side = Math.floor(rng() * 4);
    const t = rng() * 2 - 1;
    const o = 0.7 + rng() * (OUT - 1.3);
    const [u, v] = side === 0 ? [t * (hw + o), hd + o] : side === 1 ? [hw + o, t * (hd + o)] : side === 2 ? [t * (hw + o), -hd - o] : [-hw - o, t * (hd + o)];
    if (side === 0 && Math.abs(u) < 1.4) continue; // the steps
    const [x, z] = local(cx, cz, yaw, u, v + oz);
    if (!ok(x, z, 0.5)) continue;
    if (H(x, z) > floor - 0.2) continue;
    if (q % 3 === 0) {
      const r = 0.35 + rng() * 0.45;
      const y = bedded(H, x, z, r);
      if (y === null) continue;
      K.put(pball(r, ["#8d877c", "#a09a8e", "#77736b"][q % 3], 0, 0, 0, 0.7, 7), x, y + r * 0.35, z, rng() * 6, "solid");
      K.occ.add(x, z, r);
    } else {
      const col = FLOWERS[Math.floor(rng() * FLOWERS.length)];
      const parts: Geo[] = [pball(0.6, LEAF, 0, 0.05, 0, 0.4, 7)];
      for (let f = 0; f < 11; f += 1) {
        const a = rng() * Math.PI * 2;
        const rr = rng() * 0.5;
        parts.push(pball(0.13, col, Math.cos(a) * rr, 0.24 + rng() * 0.1, Math.sin(a) * rr, 1, 5));
      }
      K.put(mergeParts(parts), x, H(x, z) - 0.02, z, rng() * 6, "detail");
      K.occ.add(x, z, 0.5);
    }
  }
}

const ASPHALT = "#5f6166";
const YARD_CARS: CarKind[] = ["car", "hatch", "estate", "suv", "cinquecento", "pickup", "van"];
const YARD_COLOURS = ["#d8d4cb", "#2f6fd1", "#c8473b", "#1d1d22", "#f6f3ec", "#6b7d4a", "#e0b340", "#8a8f96"];

/**
 * The cable car's valley yard on its pad (world/terrain/ashcrown.ts LIFT_PAD): a tarmac apron
 * with marked bays and parked cars, a drive down to the road, a ticket office by the station,
 * a café kiosk with picnic tables and benches, a sign at the drive's mouth, and people.
 * `padAt(u, v)`: u along the road, v out from its centreline.
 */
function* liftYard(
  K: Scene,
  H: Ground,
  rng: () => number,
  P: AshPath,
  pad: LiftPad,
  padAt: (u: number, v: number) => [number, number],
  st: Site,
): KitSteps<void> {
  const A = LIFT_PAD.along;
  const V0 = LIFT_PAD.half + LIFT_PAD.set;
  const D = LIFT_PAD.depth;
  const out = yawFacing(pad.nx, pad.nz);
  const back = yawFacing(-pad.nx, -pad.nz);
  // The station's side (u) of the pad.
  const su = Math.sign((st.x - pad.rx) * pad.tx + (st.z - pad.rz) * pad.tz) || 1;
  // --- Tarmac over the pad (on the levelled ground); bay lines and cars follow its exact surface.
  let lot: (x: number, z: number) => number = (x, z) => H(x, z) + 0.05;
  {
    const pos: number[] = [];
    const col: number[] = [];
    const c = new THREE.Color(ASPHALT);
    // A 1 m grid, each node over the highest drawn ground round it: the terrain's (~9 m) lattice
    // folds between the nodes stay under the tarmac.
    const N = Math.round(A);
    const M = Math.round(D);
    const pt = (i: number, j: number) => {
      const [x, z] = padAt(-A / 2 + (A * i) / N, V0 + (D * j) / M);
      const g = Math.max(H(x, z), H(x + 0.5, z), H(x - 0.5, z), H(x, z + 0.5), H(x, z - 0.5));
      return [x, g + 0.05, z];
    };
    for (let i = 0; i < N; i += 1)
      for (let j = 0; j < M; j += 1) {
        const a = pt(i, j);
        const b = pt(i + 1, j);
        const cc = pt(i + 1, j + 1);
        const d = pt(i, j + 1);
        for (const p of [a, d, cc, a, cc, b]) {
          pos.push(p[0], p[1], p[2]);
          col.push(c.r, c.g, c.b);
        }
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    // Wound for +Y if the pad frame is left-handed; fix by the first normal.
    if ((g.attributes.normal as THREE.BufferAttribute).getY(0) < 0) {
      const p = g.attributes.position as THREE.BufferAttribute;
      for (let k = 0; k < p.count; k += 3) {
        const x = p.getX(k + 1), y = p.getY(k + 1), z = p.getZ(k + 1);
        p.setXYZ(k + 1, p.getX(k + 2), p.getY(k + 2), p.getZ(k + 2));
        p.setXYZ(k + 2, x, y, z);
      }
      g.computeVertexNormals();
    }
    lot = triSurface(g, lot);
    K.baker.geo(g, undefined, "solid", undefined, false);
  }
  yield;
  // --- The drive: from the road to the pad's front middle.
  {
    const n = nearestAsh(P, pad.rx, pad.rz);
    const R = sampleAsh(P, n.s);
    const side = Math.sign(pad.nx * -R.tz + pad.nz * R.tx) || 1;
    const lane = laneGeometry(H, R, side, [padAt(0, V0 + 0.5), padAt(0, V0 + 3)], 6, ASPHALT);
    K.baker.geo(lane.geo, undefined, "solid", undefined, false);
    ((K.root.userData.lanes ??= []) as [number, number][][]).push(lane.line);
    for (const [x, z] of lane.line) K.occ.add(x, z, 3);
    K.keep.push(...lane.line.filter((_, i) => i % 2 === 0).map(([x, z]) => ({ x, z, r: 3.5 })));
    // The sign at the drive's mouth, facing the road.
    const [sx, sz] = padAt(-6.5, LIFT_PAD.half + 3);
    const g = H(sx, sz);
    K.put(parkSign(["ASHCROWN CABLE CAR", "P  TICKETS  CAFE"], 0.5, 0.3), sx, g, sz, back);
    K.occ.add(sx, sz, 1.5);
  }
  // --- Two rows of bays either side of the aisle, cars in most of them (nose to the aisle).
  const folk: FolkSpec[] = [];
  const person = (x: number, z: number, yaw: number, anim: CrowdAnim) => {
    const y = H(x, z) + 0.05;
    folk.push({ x, y, z, yaw, anim, item: Item.None, dress: dressFor(rng, x, y, z) });
  };
  const lines: Geo[] = [];
  // Bays 2.7 m × 5.6 m (every model fits, mirrors in), side lines and a line across each row's back;
  // each car centred in its bay on the tarmac (render/props/parking.ts).
  const BAY = 2.7;
  const LEN = 5.6;
  const yard = new Parking({ surface: lot, maxFloat: 0.06 });
  yard.blockCircle(st.x, st.z, 9);
  // Buildings the kit has seated so far: no bay (lines or car) under them.
  const built = ((K.root.userData.seats ?? []) as Seat[]).filter((b) => b.kind !== "vehicle").map((b) => ({ x: b.x, z: b.z, yaw: b.yaw, hw: b.w / 2, hd: b.d / 2 }));
  for (const b of built) yard.block(b.x, b.z, b.yaw, b.hw * 2, b.hd * 2);
  for (const [v, facing, dir] of [
    [V0 + 3.4, out, 1],
    [V0 + 14.6, back, -1],
  ] as const) {
    // Bay centres along the row: clear of the drive's mouth and of the station.
    const bays: number[] = [];
    for (let u = -A / 2 + 1.5 + BAY / 2; u <= A / 2 - 1.5 - BAY / 2; u += BAY) {
      if (Math.abs(u) < 4.5) continue;
      const [x, z] = padAt(u, v);
      if (Math.hypot(x - st.x, z - st.z) < 10) continue;
      if (built.some((b) => rectsOverlap(b, { x, z, yaw: facing, hw: BAY / 2, hd: LEN / 2 }, 0.6))) continue;
      bays.push(u);
    }
    // Side lines between / round the bays (one per bay edge), the back line along each run of bays.
    const edges = new Set<number>();
    for (const u of bays) for (const e of [u - BAY / 2, u + BAY / 2]) edges.add(Math.round(e * 100) / 100);
    for (const e of edges) {
      const [ax, az] = padAt(e, v - LEN / 2);
      const [bx, bz] = padAt(e, v + LEN / 2);
      lines.push(bayLine(lot, ax, az, bx, bz));
    }
    // (Runs: consecutive bays.)
    let run0 = 0;
    for (let k = 1; k <= bays.length; k += 1) {
      if (k < bays.length && bays[k] - bays[k - 1] < BAY + 0.01) continue;
      const vb = v - dir * (LEN / 2);
      const [ax, az] = padAt(bays[run0] - BAY / 2, vb);
      const [bx, bz] = padAt(bays[k - 1] + BAY / 2, vb);
      lines.push(bayLine(lot, ax, az, bx, bz));
      run0 = k;
    }
    for (const u of bays) {
      if (rng() < 0.28) continue;
      const kind = YARD_CARS[Math.floor(rng() * YARD_CARS.length)];
      const colour = YARD_COLOURS[Math.floor(rng() * YARD_COLOURS.length)];
      const fp = carFootprint(kind);
      // Footprint centred in the bay.
      const [bx, bz] = padAt(u, v);
      const [ox, oz] = localToWorld(bx, bz, facing, -fp.cx, -fp.cz);
      const park = yard.place(fp, ox, oz, facing, "car@lift-yard");
      if (!park) continue;
      K.put(carGeometry(kind, colour).clone(), park.x, park.y, park.z, facing, "solid", 1, park.pitch, park.roll);
      noteParked(K.root, "car@lift-yard", park);
      K.occ.addRect(park.rect.x, park.rect.z, facing, fp.w + 0.3, fp.d + 0.3);
      // Now and then someone by their car, in the aisle by its nose.
      if (rng() < 0.22) {
        const [px, pz] = padAt(u + 0.6, v + dir * (LEN / 2 + 0.9));
        person(px, pz, rng() * 6.3, CrowdAnim.Idle);
      }
    }
  }
  if (lines.length) K.baker.geo(mergeParts(lines), undefined, "detail", undefined, false);
  yield;
  // --- Ticket office: a kiosk in front of the station, a queue at its counter.
  {
    const [x, z] = padAt(su * (A / 2 - 9) - su * 12.5, V0 + D - 4);
    const f = footprint(H, x, z, back, KIOSK.w, KIOSK.d);
    const y = f.hi + 0.05;
    K.put(kiosk(), x, y, z, back);
    K.seat("ticket office", "building", x, z, back, KIOSK.w, KIOSK.d, f.lo - 0.2, { floor: y, access: "the cable car's yard and its drive" });
    K.occ.addRect(x, z, back, KIOSK.w + 1, KIOSK.d + 1);
    {
      const [qx, qz] = padAt(su * (A / 2 - 9) - su * 12.5 + su * 3.4, V0 + D - 6.5);
      K.put(parkSign(["TICKETS"], 0.4, 0.3), qx, H(qx, qz), qz, back, "detail");
    }
    for (let q = 0; q < 5; q += 1) {
      const [px, pz] = padAt(su * (A / 2 - 9) - su * 12.5 + (rng() - 0.5) * 0.4, V0 + D - 6.2 - q * 0.9);
      person(px, pz, out, q === 0 ? CrowdAnim.Wave : CrowdAnim.Idle);
    }
  }
  // --- Café: a kiosk at the far end, picnic tables and benches before it, people at them.
  {
    const cu = -su * (A / 2 - 6);
    const [x, z] = padAt(cu, V0 + D - 4);
    const f = footprint(H, x, z, back, KIOSK.w, KIOSK.d);
    const y = f.hi + 0.05;
    K.put(kiosk(), x, y, z, back);
    K.seat("cafe", "building", x, z, back, KIOSK.w, KIOSK.d, f.lo - 0.2, { floor: y, access: "the cable car's yard and its drive" });
    K.occ.addRect(x, z, back, KIOSK.w + 1, KIOSK.d + 1);
    {
      const [qx, qz] = padAt(cu - su * 3.6, V0 + D - 6.5);
      K.put(parkSign(["CAFE"], 0.4, 0.3), qx, H(qx, qz), qz, back, "detail");
    }
    for (const [du, dv] of [
      [-3, -10],
      [3, -10],
      [0, -13.5],
    ]) {
      const [tx, tz] = padAt(cu + du, V0 + D + dv);
      K.put(picnicTable(0.3), tx, H(tx, tz) + 0.05, tz, out + Math.PI / 2, "detail");
      K.occ.addRect(tx, tz, out, 2.2, 2.0);
      for (const s of [-1, 1]) {
        const [px, pz] = padAt(cu + du, V0 + D + dv + s * 1.1);
        if (rng() < 0.6) person(px, pz, s > 0 ? back : out, rng() < 0.5 ? CrowdAnim.Idle : CrowdAnim.Clap);
      }
    }
    for (const du of [-6.5, 6.5]) {
      const [bx, bz] = padAt(cu + du, V0 + D - 2.2);
      K.put(bench(), bx, H(bx, bz) + 0.05, bz, back, "detail");
    }
  }
  if (folk.length) K.root.add(createFolk(folk, rng));
  K.note("lift-yard", ...padAt(0, V0 + D / 2).flatMap((c, i) => (i === 0 ? [c, pad.y] : [c])) as [number, number, number]);
}
