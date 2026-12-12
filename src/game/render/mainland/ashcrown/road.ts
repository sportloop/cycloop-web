import * as THREE from "three";
import { createRng } from "../../../core/math";
import { createFolk, type FolkSpec } from "../../event/folk";
import { CrowdAnim } from "../../event/people";
import { Item } from "../../event/person";
import { KitBaker, kitLod, meshStats, type Geo } from "../castle/common";
import { SignAtlas, type PanelSpec } from "../signage/atlas";
import { Mesher, signMaterials } from "../signage/mesher";
import type { KitBuild, SiteContext } from "../types";
import { hairpinPanel, kmPanel } from "./boards";
import { nearestAsh, sampleAsh, type AshHairpin, type AshKm, type AshPath, type AshSpan } from "./path";
import { ACT } from "../../../world/roads/ashcrownPlan";
import { snowCover } from "../../../world/snow";
import { carGeometry, type CarKind } from "../plateau/vehicles";
import { ASH, armco, bentPine, boulder, CAMPERVAN_FOOTPRINT, cairn, campervan, dressFor, forestPine, scrub } from "./props";
import { snowBank, snowyPine } from "./snowProps";
import { DECK_FLOAT, noteParked, seatLocal, seatPoints } from "./seat";
import { carFootprint, Parking } from "../../props/parking";
import { addKitTrees } from "../../flora";
import { SPACING, TreeSpacing } from "../../flora/spacing";

/**
 * Dressing along one stretch (~1.5 km) of the Ashcrown roads:
 *  - retaining walls where the road is built out over a drop (stone face +
 *    parapet) and where it is cut into the hillside (stone revetment);
 *  - hairpins: the inside widened with an apron and a kerb, Armco round the
 *    outside, a numbered "Ashbend" board before each, fans + campervans at
 *    the top hairpins of the climb;
 *  - kilometre boards up both climbs (km to the summit, elevation, next km's
 *    grade);
 *  - the mountain's cover by altitude: wind-bent pines on the climb's lower
 *    slopes, forest along the back road, scrub higher up, then black
 *    volcanic scree, boulders and cairns.
 *
 * Static parts bake into a few chunked vertex-colour meshes; signs are one
 * atlas (2 draws); each fan group is one instanced mesh.
 */

export type AshRoadChunkSpec = {
  path: AshPath;
  s0: number;
  s1: number;
  hairpins: AshHairpin[];
  /** Bridges, the tunnel and the Force (their own kits dress them). */
  spans: AshSpan[];
  kms: AshKm[];
  /** Hairpins with fans and campervans. */
  crowds: AshHairpin[];
  /** Distance (m) from (x, z) to the nearest paved road edge (any road). */
  clearance: (x: number, z: number) => number;
  /** Set pieces' ground (scenes.ts): no cover there. */
  keepOut?: (x: number, z: number) => boolean;
};

const DETAIL_FAR = 650;
/** Grit / earth backfill under aprons where the ground dips. */
const GRIT = "#9a8768";
/** Fans' cars on the hairpin aprons. */
const CAR_KINDS: CarKind[] = ["car", "hatch", "estate", "suv", "cinquecento"];
const CAR_COLOURS = ["#d8d4cb", "#2f6fd1", "#c8473b", "#1d1d22", "#f6f3ec", "#6b7d4a", "#e0b340"];

/**
 * The road chunks' tree crowns, by chunk (owner): a chunk's trees keep clear
 * of those the other chunks have placed (a rebuilt chunk drops its own first).
 */
const ROAD_CROWNS = (() => {
  const CELL = 16;
  const cells = new Map<number, { x: number; z: number; r: number; owner: string }[]>();
  const key = (i: number, j: number) => (i + 32768) * 65536 + (j + 32768);
  return {
    drop(owner: string) {
      for (const [k, list] of cells) {
        const kept = list.filter((t) => t.owner !== owner);
        if (kept.length !== list.length) cells.set(k, kept);
      }
    },
    add(owner: string, x: number, z: number, r: number) {
      const k = key(Math.floor(x / CELL), Math.floor(z / CELL));
      const list = cells.get(k);
      if (list) list.push({ x, z, r, owner });
      else cells.set(k, [{ x, z, r, owner }]);
    },
    /** Clear of every other owner's crowns (crown + crown apart). */
    fits(owner: string, x: number, z: number, r: number) {
      const i0 = Math.floor((x - 12) / CELL);
      const j0 = Math.floor((z - 12) / CELL);
      for (let i = i0; i <= Math.floor((x + 12) / CELL); i += 1)
        for (let j = j0; j <= Math.floor((z + 12) / CELL); j += 1)
          for (const t of cells.get(key(i, j)) ?? []) if (t.owner !== owner && (t.x - x) ** 2 + (t.z - z) ** 2 < (t.r + r) ** 2) return false;
      return true;
    },
  };
})();

type V = { x: number; y: number; z: number };

/** Flat-shaded quads with vertex colours. */
class Strips {
  pos: number[] = [];
  col: number[] = [];
  private c = new THREE.Color();
  quad(a: V, b: V, c: V, d: V, hex: string, out?: { x: number; z: number }) {
    // Winding so the face points along `out` (when given).
    let p = [a, b, c, d];
    if (out) {
      const ux = b.x - a.x;
      const uy = b.y - a.y;
      const uz = b.z - a.z;
      const vx = d.x - a.x;
      const vy = d.y - a.y;
      const vz = d.z - a.z;
      const nx = uy * vz - uz * vy;
      const nz = ux * vy - uy * vx;
      if (nx * out.x + nz * out.z < 0) p = [a, d, c, b];
    } else {
      const ux = b.x - a.x;
      const uz = b.z - a.z;
      const vx = d.x - a.x;
      const vz = d.z - a.z;
      if (uz * vx - ux * vz < 0) p = [a, d, c, b];
    }
    this.c.set(hex);
    for (const k of [0, 1, 2, 0, 2, 3]) {
      this.pos.push(p[k].x, p[k].y, p[k].z);
      this.col.push(this.c.r, this.c.g, this.c.b);
    }
  }
  geometry(): Geo | null {
    if (!this.pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.computeVertexNormals();
    return g;
  }
}

export function buildAshcrownRoad(ctx: SiteContext, spec: AshRoadChunkSpec): KitBuild {
  const rng = createRng(ctx.seed * 13 + 5);
  const H = (x: number, z: number) => ctx.heightAt(x, z);
  const P = spec.path;
  const baker = new KitBaker(300, 160);
  const root = new THREE.Group();
  root.name = "ashcrown-road";
  const s0 = Math.max(0, spec.s0);
  const s1 = Math.min(P.length, spec.s1);
  const S = sampleAsh(P, 0);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const sc = new THREE.Vector3();
  const pv = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);
  const eul = new THREE.Euler();
  const put = (g: Geo, x: number, y: number, z: number, yaw: number, scale = 1, layer: "solid" | "detail" = "solid", pitch = 0, roll = 0) => {
    if (pitch || roll) q.setFromEuler(eul.set(pitch, yaw, roll, "YXZ"));
    else q.setFromAxisAngle(UP, yaw);
    m4.compose(pv.set(x, y, z), q, sc.setScalar(scale));
    baker.geo(g, m4, layer);
  };
  // Vehicles (campervans, fans' cars) keep clear of each other and of what this chunk stands by the road (render/props/parking.ts).
  const lot = new Parking({ surface: H, gap: 0.5 });
  const nearHairpin = (s: number, pad: number) => spec.hairpins.find((h) => Math.abs(s - h.s) < h.halfArc + pad);
  /** Inside a structure's own stretch (± `pad` m): the tunnel's rock, the bridges, the Force's crag. */
  const inSpan = (s: number, pad: number) => spec.spans.some((p) => s > p.s0 - pad && s < p.s1 + pad);

  // --- Retaining walls -------------------------------------------------------
  const walls = new Strips();
  {
    type St = { x: number; z: number; nx: number; nz: number; y: number; top: number; bot: number };
    const WSTEP = 3;
    for (const side of [1, -1] as const) {
      let run: St[] = [];
      let kind: "fill" | "cut" | null = null;
      const flush = () => {
        if (run.length >= 3 && kind) emitWall(walls, run, kind);
        run = [];
        kind = null;
      };
      for (let s = s0; s <= s1; s += WSTEP) {
        sampleAsh(P, s, S);
        if (S.part === 2 || s < 40 || s > P.length - 40 || inSpan(s, 12)) {
          flush();
          continue;
        }
        const nx = -S.tz * side;
        const nz = S.tx * side;
        const e = S.half + 1.25;
        const gOut = H(S.x + nx * (e + 3.5), S.z + nz * (e + 3.5));
        const gFar = H(S.x + nx * (e + 7), S.z + nz * (e + 7));
        const drop = S.y - gOut;
        const rise = gFar - S.y;
        let k: "fill" | "cut" | null = null;
        if (drop > 2) k = "fill";
        else if (rise > 3.2) k = "cut";
        if (k !== kind) flush();
        if (!k) continue;
        kind = k;
        const x = S.x + nx * e;
        const z = S.z + nz * e;
        if (k === "fill") run.push({ x, z, nx, nz, y: S.y, top: S.y + 0.85, bot: Math.min(gOut, H(x + nx * 0.6, z + nz * 0.6)) - 0.6 });
        else run.push({ x, z, nx, nz, y: S.y, top: S.y + Math.min(4.2, Math.max(1.4, rise * 0.55)), bot: S.y - 0.5 });
      }
      flush();
    }
  }
  const wg = walls.geometry();
  if (wg) baker.geo(wg, undefined, "solid");

  // --- Hairpins: aprons, kerbs, Armco ---------------------------------------------
  const apron = new Strips();
  for (const h of spec.hairpins) {
    sampleAsh(P, h.s, S);
    const inner = Math.sign((h.cx - S.x) * -S.tz + (h.cz - S.z) * S.tx) || 1;
    const a = h.s - h.halfArc - 14;
    const b = h.s + h.halfArc + 14;
    const W = 3.4;
    let prev: { e: V; i: V; k: V; f: V; fall: number } | null = null;
    let seg = 0;
    for (let s = a; s <= b + 0.01; s += 1.5) {
      sampleAsh(P, s, S);
      const u = (s - a) / (b - a);
      const w = W * Math.sin(Math.PI * Math.min(1, Math.max(0, u))) ** 0.6;
      const nx = -S.tz * inner;
      const nz = S.tx * inner;
      const y = S.y + 0.03;
      const e = { x: S.x + nx * (S.half - 0.15), y, z: S.z + nz * (S.half - 0.15) };
      const i = { x: S.x + nx * (S.half + w), y: y - 0.02, z: S.z + nz * (S.half + w) };
      const k = { x: S.x + nx * (S.half + w + 0.3), y: y + 0.12, z: S.z + nz * (S.half + w + 0.3) };
      // Backfill: where the ground dips below the apron, a grit embankment from the kerb down to it.
      const fall = k.y - H(k.x, k.z);
      const reach = 0.3 + Math.max(0, fall) * 0.9;
      const fx = k.x + nx * reach;
      const fz = k.z + nz * reach;
      const f = { x: fx, y: Math.min(k.y, H(fx, fz)) - 0.25, z: fz };
      if (prev) {
        if (fall > 0.05 || prev.fall > 0.05) apron.quad(prev.k, k, f, prev.f, GRIT, { x: nx, z: nz });
        apron.quad(prev.e, e, i, prev.i, ASH.asphalt);
        const kc = seg % 2 ? ASH.white : ASH.kerbRed;
        apron.quad(prev.i, i, { ...i, y: i.y + 0.12 }, { ...prev.i, y: prev.i.y + 0.12 }, kc, { x: -nx, z: -nz });
        apron.quad({ ...prev.i, y: prev.i.y + 0.12 }, { ...i, y: i.y + 0.12 }, k, prev.k, kc);
        seg += 1;
      }
      prev = { e, i, k, f, fall };
    }
    // Armco round the outside: on a smooth line at the road edge's height, posts down to the ground.
    const rail = armcoLine(P, h);
    baker.geo(armco(rail, H), undefined, "detail");
    for (const p of rail) lot.blockCircle(p.x, p.z, 0.5);
  }
  const ag = apron.geometry();
  if (ag) baker.geo(ag, undefined, "solid", undefined, false);

  // --- Signs: hairpin boards + km boards -----------------------------------------------
  const panels: PanelSpec[] = [];
  type Board = { kind: "hairpin" | "km"; id: string; x: number; y: number; z: number; yaw: number };
  const boards: Board[] = [];
  for (const h of spec.hairpins) {
    const climbDir = h.part === 0 ? 1 : -1;
    const sb = h.s - climbDir * (h.halfArc + 24);
    sampleAsh(P, sb, S);
    const inner = Math.sign((h.cx - S.x) * -S.tz + (h.cz - S.z) * S.tx) || 1;
    const o = S.half + 2.4;
    // On the outside of the bend (riders see it ahead as they set up for the turn).
    const x = S.x + S.tz * inner * o;
    const z = S.z - S.tx * inner * o;
    const id = `hp:${h.part}:${h.n}`;
    panels.push(hairpinPanel(id, h.n, h.y, h.part === 0 ? "Ashcrown" : "West Face"));
    boards.push({ kind: "hairpin", id, x, y: H(x, z), z, yaw: Math.atan2(-S.tx * climbDir, -S.tz * climbDir) });
  }
  for (const k of spec.kms) {
    sampleAsh(P, k.s, S);
    // Right of the climbing direction.
    const rx = -S.tz * k.dir;
    const rz = S.tx * k.dir;
    const o = S.half + 1.6;
    const x = S.x - rx * o;
    const z = S.z - rz * o;
    const id = `km:${k.dir}:${k.kmToGo}`;
    panels.push(kmPanel(id, k.title, k.kmToGo, k.y, k.grade));
    boards.push({ kind: "km", id, x, y: H(x, z), z, yaw: Math.atan2(-S.tx * k.dir, -S.tz * k.dir) });
  }
  let signMeshes: { solid: THREE.Mesh; print: THREE.Mesh; dispose: () => void } | null = null;
  const signCam = new THREE.Vector3(0, 1e6, 0);
  if (boards.length) {
    const atlas = new SignAtlas([], [], panels);
    const mesher = new Mesher();
    const base = new THREE.Matrix4();
    const one = new THREE.Vector3(1, 1, 1);
    const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z);
    const cyl = (r: number, h: number, x: number, y: number, z: number) => new THREE.CylinderGeometry(r, r, h, 6).translate(x, y + h / 2, z);
    for (const b of boards) {
      base.compose(pv.set(b.x, b.y, b.z), q.setFromAxisAngle(UP, b.yaw), one);
      mesher.anchor.set(b.x, b.y, b.z);
      if (b.kind === "hairpin") {
        mesher.solid(cyl(0.05, 2.9, -0.65, -0.3, -0.05), "#8d949b", base);
        mesher.solid(cyl(0.05, 2.9, 0.65, -0.3, -0.05), "#8d949b", base);
        mesher.solid(box(1.98, 1.18, 0.05, 0, 1.6, -0.09), "#dfe3e8", base);
        mesher.quad(base, 0, 2.19, -0.06, 1.9, 1.1, atlas.panel(b.id), "#ffffff");
      } else {
        mesher.solid(box(0.8, 1.55, 0.34, 0, -0.3, 0), ASH.white, base);
        mesher.solid(box(0.84, 0.3, 0.38, 0, 1.25, 0), "#f6c945", base);
        mesher.quad(base, 0, 0.62, 0.175, 0.72, 0.9, atlas.panel(b.id), "#ffffff");
      }
    }
    const mats = signMaterials(atlas.texture, signCam, 900, 380);
    const geos = mesher.build();
    const solid = new THREE.Mesh(geos.solid, mats.solid);
    solid.castShadow = true;
    solid.receiveShadow = true;
    const print = new THREE.Mesh(geos.print, mats.print);
    print.renderOrder = 1;
    root.add(solid, print);
    signMeshes = {
      solid,
      print,
      dispose: () => {
        geos.solid.dispose();
        geos.print.dispose();
        mats.solid.dispose();
        mats.print.dispose();
        atlas.dispose();
      },
    };
  }

  // --- The Wall: ploughed snow banks either side, fans behind them -----------------------
  const wallFolk: FolkSpec[] = [];
  {
    const BANK = 6;
    for (let s = s0; s < s1; s += BANK) {
      sampleAsh(P, s, S);
      if (S.part !== 0 || S.act !== ACT.wall || nearHairpin(s, 16) || inSpan(s, 10)) continue;
      for (const side of [1, -1]) {
        if (rng() < 0.12) continue;
        const nx = -S.tz * side;
        const nz = S.tx * side;
        const u = S.half + 1.45;
        const x = S.x + nx * u;
        const z = S.z + nz * u;
        // On the ground beside the road (not over a retaining wall's drop, not against a revetment).
        const g0 = H(x, z);
        const gOut = H(S.x + nx * (S.half + 4.5), S.z + nz * (S.half + 4.5));
        if (S.y - gOut > 1.6 || gOut - S.y > 3) continue;
        const h = 0.8 + rng() * 0.7 + (S.y - 1050) / 400;
        put(snowBank(BANK + 0.6, Math.min(1.7, h), rng), x, Math.min(g0, S.y) - 0.12, z, Math.atan2(-nx, -nz), 1, "solid");
        lot.block(x, z, Math.atan2(-nx, -nz), BANK + 0.6, 1.8);
        // Fans behind the bank, thicker towards the top.
        if (rng() < 0.18 + (S.y - 1050) / 1400) {
          const k = 1 + Math.floor(rng() * 3);
          for (let q = 0; q < k; q += 1) {
            const o = S.half + 2.6 + rng() * 1.6;
            const along = (rng() - 0.5) * BANK;
            const fx = S.x + nx * o + S.tx * along;
            const fz = S.z + nz * o + S.tz * along;
            if (spec.clearance(fx, fz) < 2.2) continue;
            const r = rng();
            const anim = r < 0.35 ? CrowdAnim.Clap : r < 0.55 ? CrowdAnim.Wave : r < 0.7 ? CrowdAnim.Flag : r < 0.85 ? CrowdAnim.Cowbell : CrowdAnim.Jump;
            const item = anim === CrowdAnim.Flag ? Item.Flag : anim === CrowdAnim.Cowbell ? Item.Cowbell : Item.None;
            const fy = H(fx, fz);
            wallFolk.push({ x: fx, y: fy, z: fz, yaw: Math.atan2(-nx, -nz), anim, item, dress: dressFor(rng, fx, fy, fz) });
            lot.blockCircle(fx, fz, 0.6);
          }
        }
      }
    }
  }
  if (wallFolk.length) root.add(createFolk(wallFolk, rng));

  // --- Snow poles: orange marker poles along the verges wherever the road runs through snow.
  {
    const pole = new THREE.CylinderGeometry(0.035, 0.045, 2.4, 5).translate(0, 1.2, 0);
    const cols = pole.attributes.position;
    const c = new Float32Array(cols.count * 3);
    const o = new THREE.Color("#f07a1c");
    const k = new THREE.Color("#1d1d1f");
    for (let i = 0; i < cols.count; i += 1) {
      const band = cols.getY(i) > 2.0 ? k : o;
      c.set([band.r, band.g, band.b], i * 3);
    }
    pole.setAttribute("color", new THREE.Float32BufferAttribute(c, 3));
    for (let s = s0 + 7; s < s1; s += 26) {
      sampleAsh(P, s, S);
      if (S.part === 2 || inSpan(s, 8) || nearHairpin(s, 8) || (s > P.komS - 40 && s < P.summitS + 40)) continue;
      if (snowCover(S.x, S.z, S.y) < 0.5) continue;
      for (const side of [1, -1]) {
        const nx = -S.tz * side;
        const nz = S.tx * side;
        const x = S.x + nx * (S.half + 0.75);
        const z = S.z + nz * (S.half + 0.75);
        if (spec.clearance(x, z) < 0.6) continue;
        put(pole.clone(), x, Math.min(H(x, z), S.y) - 0.1, z, 0, 1, "detail");
        lot.blockCircle(x, z, 0.3);
      }
    }
    pole.dispose();
  }

  // --- Cover by altitude: pines, forest, scrub, scree, cairns -------------------------
  {
    const pines = Array.from({ length: 6 }, () => bentPine(rng));
    const forest = Array.from({ length: 6 }, (_, k) => forestPine(rng, 7 + k * 1.6));
    const snowy = Array.from({ length: 5 }, (_, k) => snowyPine(rng, 6 + k * 1.5));
    const bushes = Array.from({ length: 4 }, () => scrub(rng));
    const rocks = Array.from({ length: 8 }, (_, k) => boulder(rng, 0.5 + (k % 4) * 0.35));
    const screeRocks = Array.from({ length: 6 }, (_, k) => boulder(rng, 0.3 + (k % 3) * 0.25, ASH.scree));
    const cairns = Array.from({ length: 4 }, () => cairn(rng));
    const pick = (a: Geo[]) => a[Math.floor(rng() * a.length) % a.length].clone();
    // Pines never interpenetrate (flora/spacing.ts): crown radius ≈ 0.28 × height for the tiered
    // pines (props/vegetation pineGeometry), ≈ 2.6 m × scale for the bent ones.
    // Crowns keep clear of each other outright (crown + crown), across chunks too: stacked hairpin
    // legs belong to different chunks, and a chunk's cover reaches ~50 m off its road.
    const owner = `${Math.round(s0)}`;
    ROAD_CROWNS.drop(owner);
    const crowns = new TreeSpacing();
    const kitCrowns: { x: number; z: number; r: number }[] = [];
    const claim = (x: number, z: number, r: number) => {
      const rr = r / SPACING;
      if (!crowns.fits(x, z, rr, 6 / SPACING) || !ROAD_CROWNS.fits(owner, x, z, r)) return false;
      crowns.add(x, z, rr);
      ROAD_CROWNS.add(owner, x, z, r);
      kitCrowns.push({ x, z, r });
      return true;
    };
    const pickTree = (a: Geo[], h0: number, dh: number, x: number, z: number, sc: number) => {
      const k = Math.floor(rng() * a.length) % a.length;
      return claim(x, z, 0.28 * (h0 + k * dh) * sc) ? a[k].clone() : null;
    };
    const STEP = 5;
    let lastCairn = -1e9;
    const steep = (x: number, z: number) => Math.hypot(H(x + 1.5, z) - H(x - 1.5, z), H(x, z + 1.5) - H(x, z - 1.5)) / 3;
    for (let s = s0; s < s1; s += STEP) {
      sampleAsh(P, s, S);
      if (s < 30 || s > P.length - 30) continue;
      // The summit plateau is dressed by its own kit (summit.ts); the structures by theirs.
      if (s > P.komS - 60 && s < P.summitS + 60) continue;
      if (inSpan(s, 25)) continue;
      const y = S.y;
      const back = S.part === 1;
      const link = S.part === 2;
      for (const side of [1, -1]) {
        const nx = -S.tz * side;
        const nz = S.tx * side;
        // How many things per station by zone.
        let n = 0;
        let what: "bent" | "forest" | "scrub" | "scree" = "scrub";
        if (link) {
          what = "forest";
          n = rng() < 0.35 ? 1 : 0;
        } else if (back && y < 950) {
          what = "forest";
          n = rng() < 0.85 ? 1 + (rng() < 0.4 ? 1 : 0) : 0;
        } else if (!back && y < 1000) {
          what = y < 650 || rng() < 0.6 ? "bent" : "scrub";
          n = rng() < (y < 400 ? 0.22 : 0.3) ? 1 : 0;
        } else if (y < 1180) {
          what = rng() < 0.5 ? "scrub" : "scree";
          n = rng() < 0.45 ? 1 : 0;
          if (back && rng() < 0.25) what = "forest";
        } else {
          what = "scree";
          n = rng() < 0.65 ? 1 + (rng() < 0.3 ? 1 : 0) : 0;
        }
        for (let k = 0; k < n; k += 1) {
          const lat = S.half + 5 + (what === "scree" ? rng() * 26 : rng() * 42);
          const along = (rng() - 0.5) * STEP;
          const x = S.x + nx * lat + S.tx * along;
          const z = S.z + nz * lat + S.tz * along;
          if (spec.clearance(x, z) < (what === "forest" ? 6 : what === "bent" ? 4 : 2)) continue;
          if (spec.keepOut?.(x, z)) continue;
          // Seated by its lowest side: on a slope the downhill edge must reach the ground.
          const seat = (r: number) => Math.min(H(x, z), H(x + r, z), H(x - r, z), H(x, z + r), H(x, z - r));
          const seatRange = (px: number, pz: number, r: number) => {
            let lo = H(px, pz);
            let hi = lo;
            for (let q = 0; q < 8; q += 1) {
              const h = H(px + Math.cos(q * 0.785) * r, pz + Math.sin(q * 0.785) * r);
              lo = Math.min(lo, h);
              hi = Math.max(hi, h);
            }
            return hi - lo;
          };
          const gy = seat(0.4);
          // Above the snow line the conifers carry snow, and the scrub is under it (rocks show instead).
          const cover = snowCover(x, z, gy);
          if (what === "scrub" && cover > 0.3) what = "scree";
          const white = (what === "bent" || what === "forest") && cover > 0.4;
          if (white) {
            if (steep(x, z) > 1.25) continue;
            const sc = 0.8 + rng() * 0.4;
            const g = pickTree(snowy, 6, 1.5, x, z, sc);
            if (g) {
              put(g, x, gy - 0.2, z, rng() * 6.3, sc);
              lot.blockCircle(x, z, 1.2 * sc);
            }
          } else if (what === "bent") {
            if (steep(x, z) > 1.1) continue;
            // The crown streams downwind (local +X): keep it off the road too.
            const yaw = 0.25 + (rng() - 0.5) * 0.5;
            const sc = 0.85 + rng() * 0.4;
            const reach = 4.2 * sc;
            if (spec.clearance(x + Math.cos(yaw) * reach, z - Math.sin(yaw) * reach) < 1.5) continue;
            if (!claim(x + Math.cos(yaw) * 1.4 * sc, z - Math.sin(yaw) * 1.4 * sc, 2.6 * sc)) continue;
            put(pick(pines), x, gy - 0.2, z, yaw, sc);
            lot.blockCircle(x + Math.cos(yaw) * 1.4 * sc, z - Math.sin(yaw) * 1.4 * sc, 2.6 * sc);
          } else if (what === "forest") {
            if (steep(x, z) > 1.25) continue;
            const sc = 0.8 + rng() * 0.45;
            const g = pickTree(forest, 7, 1.6, x, z, sc);
            if (g) {
              put(g, x, gy - 0.2, z, rng() * 6.3, sc);
              lot.blockCircle(x, z, 1.2 * sc);
            }
          } else if (what === "scrub") {
            // Not on ground steeper than the bush is tall across it (it would sink uphill).
            if (seatRange(x, z, 1.1) > 0.6) continue;
            put(pick(bushes), x, gy - 0.1, z, rng() * 6.3, 0.8 + rng() * 0.6, "detail");
            lot.blockCircle(x, z, 1);
          } else {
            const big = rng() < 0.25;
            const size = big ? 1 + rng() * 1.4 : 0.8 + rng() * 0.8;
            // Whole rocks stay off the verge, not just their middles.
            if (big && spec.clearance(x, z) < 2.5 + size * 2) continue;
            // Bedded half in the ground across its width; none on ground falling away more than
            // the rock is tall (it would be buried uphill, or float downhill).
            const set = big ? rocks : screeRocks;
            const ri = Math.floor(rng() * set.length) % set.length;
            const R = (big ? 0.5 + (ri % 4) * 0.35 : 0.3 + (ri % 3) * 0.25) * size;
            const ring = [H(x, z), ...Array.from({ length: 8 }, (_, q) => H(x + Math.cos(q * 0.785) * R, z + Math.sin(q * 0.785) * R))];
            const lo = Math.min(...ring);
            const hi = Math.max(...ring);
            if (hi - lo > 0.8 * R) continue;
            put(set[ri].clone(), x, (lo + hi) / 2 - 0.1, z, rng() * 6.3, size, big ? "solid" : "detail");
            lot.blockCircle(x, z, R * 1.15);
          }
        }
      }
      // Cairns by the road above the treeline (every ~350 m, alternating sides).
      if (y > 1150 && s - lastCairn > 350 && !nearHairpin(s, 30) && Math.abs(P.komS - s) > 800) {
        const side = rng() < 0.5 ? 1 : -1;
        const lat = S.half + 3.2 + rng() * 2;
        const x = S.x - S.tz * side * lat;
        const z = S.z + S.tx * side * lat;
        if (spec.clearance(x, z) > 1.5) {
          put(pick(cairns), x, H(x, z) - 0.05, z, rng() * 6, 1 + rng() * 0.4, "detail");
          lot.blockCircle(x, z, 0.9);
          lastCairn = s;
        }
      }
    }
    // Scattered flora keeps its crowns off these.
    addKitTrees("ashcrown-road", kitCrowns);
  }

  // --- Fans and campervans at the top hairpins ---------------------------------------
  for (const h of spec.crowds) {
    sampleAsh(P, h.s, S);
    const inner = Math.sign((h.cx - S.x) * -S.tz + (h.cz - S.z) * S.tx) || 1;
    const folk: FolkSpec[] = [];
    const n = 12 + Math.floor(rng() * 8);
    for (let k = 0; k < n; k += 1) {
      const s = h.s + (rng() - 0.5) * (h.halfArc * 2 + 50);
      sampleAsh(P, s, S);
      const out = rng() < 0.6 ? -inner : inner;
      const o = S.half + (out === -inner ? 2.3 : 4.6) + rng() * 2.2;
      const x = S.x - S.tz * out * o;
      const z = S.z + S.tx * out * o;
      if (spec.clearance(x, z) < 0.8) continue;
      const r = rng();
      const anim = r < 0.3 ? CrowdAnim.Clap : r < 0.5 ? CrowdAnim.Wave : r < 0.65 ? CrowdAnim.Flag : r < 0.8 ? CrowdAnim.Cowbell : r < 0.9 ? CrowdAnim.Jump : CrowdAnim.Idle;
      const item = anim === CrowdAnim.Flag ? Item.Flag : anim === CrowdAnim.Cowbell ? Item.Cowbell : Item.None;
      const y = H(x, z);
      folk.push({ x, y, z, yaw: Math.atan2(S.tz * out, -S.tx * out), anim, item, dress: dressFor(rng, x, y, z) });
      lot.blockCircle(x, z, 0.6);
    }
    if (folk.length) {
      const m = createFolk(folk, rng);
      root.add(m);
    }
    // A campervan parked in the hairpin's inside: the flattest spot there (or none), tilted to the drawn ground.
    if (h.n % 2 === 0) {
      sampleAsh(P, h.s, S);
      const fp = CAMPERVAN_FOOTPRINT;
      const vanOpts = { free: (x: number, z: number) => spec.clearance(x, z) >= 1.2, maxFloat: 0.2 };
      let best: { x: number; z: number; yaw: number; float: number } | null = null;
      for (const f of [0, 0.15, 0.3, 0.45])
        for (const a of [-0.5, -0.25, 0, 0.25, 0.5]) {
          // Round the hairpin's centre, from the apex's radial line (the footprint's centre there).
          const ang = Math.atan2(S.z - h.cz, S.x - h.cx) + a;
          const cx = h.cx + Math.cos(ang) * h.r * f;
          const cz = h.cz + Math.sin(ang) * h.r * f;
          for (const yaw of [Math.atan2(S.tx, S.tz) + Math.PI / 2, Math.atan2(S.tx, S.tz), ang + Math.PI / 2]) {
            const [x, z] = seatLocal(cx, cz, yaw, -fp.cx, -fp.cz);
            if (!lot.fits(fp, x, z, yaw, vanOpts)) continue;
            const fit = lot.fit(fp, x, z, yaw, vanOpts);
            if (fit && (!best || fit.float < best.float)) best = { x, z, yaw, float: fit.float };
          }
        }
      const park = best && lot.place(fp, best.x, best.z, best.yaw, `campervan@hairpin${h.n}`, vanOpts);
      if (park) {
        put(campervan(rng), park.x, park.y, park.z, park.yaw, 1, "solid", park.pitch, park.roll);
        noteParked(root, `campervan@hairpin${h.n}`, park);
      }
    }
    // Fans' cars parked nose to tail on the inside apron: on its tarmac (off the carriageway,
    // inside the kerb), each car's real footprint clear of the others, the campervan, the fans
    // and the rail (render/props/parking.ts), only where the apron lies near its ground.
    {
      const a = h.s - h.halfArc - 14;
      const b = h.s + h.halfArc + 14;
      const apronW = (s: number) => 3.4 * Math.sin(Math.PI * Math.min(1, Math.max(0, (s - a) / (b - a)))) ** 0.6;
      const i0 = Math.max(0, Math.floor((a - 20) / P.step));
      const i1 = Math.min(P.count, Math.ceil((b + 20) / P.step));
      const T = sampleAsh(P, 0);
      /** The apron under (x, z): its height and whether the point is on its tarmac. */
      const apronAt = (x: number, z: number) => {
        const n = nearestAsh(P, x, z, i0, i1);
        sampleAsh(P, n.s, T);
        const lat = ((x - T.x) * -T.tz + (z - T.z) * T.tx) * inner;
        const s = n.s;
        return { y: T.y + 0.02, on: s > a && s < b && lat > T.half + 0.3 && lat < T.half + apronW(s) - 0.2 };
      };
      const carOpts = {
        surface: (x: number, z: number) => apronAt(x, z).y,
        free: (x: number, z: number) => apronAt(x, z).on && spec.clearance(x, z) >= 0.3,
        maxFloat: 0.05,
        deck: true,
        // Nose to tail, about a metre apart.
        gap: 0.9,
      };
      let parked = 0;
      for (let s = a + 3; s <= b - 3 && parked < 3; s += 0.5) {
        const kind = CAR_KINDS[Math.floor(rng() * CAR_KINDS.length)];
        const fp = carFootprint(kind);
        const w = Math.min(apronW(s - fp.d / 2), apronW(s), apronW(s + fp.d / 2));
        if (w < fp.w + 0.6) continue;
        sampleAsh(P, s, S);
        const nx = -S.tz * inner;
        const nz = S.tx * inner;
        // Against the kerb, the footprint's centre on the apron's normal at s.
        const lat = S.half + w - 0.25 - fp.w / 2;
        const flip = rng() < 0.5;
        const yaw = Math.atan2(S.tx, S.tz) + (flip ? Math.PI : 0);
        const [x, z] = seatLocal(S.x + nx * lat, S.z + nz * lat, yaw, -fp.cx, -fp.cz);
        // Only where the apron's ground is near it (the backfill under it): no car on a high embankment.
        const fit = lot.fits(fp, x, z, yaw, carOpts) && lot.fit(fp, x, z, yaw, carOpts);
        if (!fit) continue;
        const r = lot.rectOf(fp, x, z, yaw);
        const uv = [
          [-r.hw, -r.hd],
          [r.hw, -r.hd],
          [r.hw, r.hd],
          [-r.hw, r.hd],
        ];
        if (uv.some(([u, v], k) => fit.corners[k] - H(...seatLocal(r.x, r.z, yaw, u, v)) > DECK_FLOAT - 0.05)) continue;
        if (seatPoints(r.x, r.z, yaw, fp.w, fp.d).some(([px, pz]) => apronAt(px, pz).y - H(px, pz) > DECK_FLOAT - 0.05)) continue;
        const park = lot.place(fp, x, z, yaw, `car@hairpin${h.n}`, carOpts);
        if (!park) continue;
        const colour = CAR_COLOURS[Math.floor(rng() * CAR_COLOURS.length)];
        put(carGeometry(kind, colour).clone(), park.x, park.y, park.z, yaw, 1, "solid", park.pitch, park.roll);
        noteParked(root, `car@hairpin${h.n}`, park, park.y);
        parked += 1;
        // A random gap to the next car.
        s += rng() * 3;
      }
    }
  }

  const built = baker.build("ashcrown-road");
  root.add(built.root);
  const lod = kitLod(built, DETAIL_FAR, 1e9);
  const stats = meshStats(root);
  return {
    object: root,
    update(_t, cam) {
      lod(cam);
      signCam.copy(cam);
    },
    dispose() {
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && m.name !== "folk") m.geometry.dispose();
      });
      signMeshes?.dispose();
    },
    stats,
  };
}

/**
 * The Armco line round a hairpin's outside (world points, ~2 m apart): 1.5 m
 * off the paved edge at the height of the road's surface there (its crossfall
 * carried out to the rail), smoothed along so the rail runs in one fair curve
 * — never following the ground's dips (the posts reach down to it instead).
 */
export function armcoLine(P: AshPath, h: AshHairpin): THREE.Vector3[] {
  const S = sampleAsh(P, h.s);
  const inner = Math.sign((h.cx - S.x) * -S.tz + (h.cz - S.z) * S.tx) || 1;
  const raw: { x: number; z: number; y: number }[] = [];
  for (let s = h.s - h.halfArc - 18; s <= h.s + h.halfArc + 18; s += 2) {
    sampleAsh(P, s, S);
    const o = S.half + 1.5;
    // Left of travel is (tz, −tx); the surface rises `bank` m per m to the left.
    const lat = inner * o;
    const edge = inner * S.half;
    raw.push({ x: S.x + S.tz * lat, z: S.z - S.tx * lat, y: S.y + (S.bank ?? 0) * edge });
  }
  // Fair the heights: a few passes of a small moving average (ends held).
  let ys = raw.map((p) => p.y);
  for (let pass = 0; pass < 3; pass += 1) ys = ys.map((y, i) => (i === 0 || i === ys.length - 1 ? y : (ys[i - 1] + 2 * y + ys[i + 1]) / 4));
  return raw.map((p, i) => new THREE.Vector3(p.x, ys[i], p.z));
}

/** A wall run: retaining wall (fill: parapet + face down the drop) or revetment (cut: face up the hillside). */
function emitWall(out: Strips, run: { x: number; z: number; nx: number; nz: number; y: number; top: number; bot: number }[], kind: "fill" | "cut") {
  const T = kind === "fill" ? 0.55 : 0.7;
  // End caps: the wall's cross-section closed at both ends of the run (no looking inside an open strip).
  for (const [k, j] of [
    [0, 1],
    [run.length - 1, run.length - 2],
  ] as const) {
    const a = run[k];
    // Outward: away from the run's next station.
    const dir = { x: a.x - run[j].x, z: a.z - run[j].z };
    const at = (u: number, y: number) => ({ x: a.x + a.nx * u, y, z: a.z + a.nz * u });
    if (kind === "fill") out.quad(at(0, a.y - 0.25), at(0, a.top), at(T, a.top), at(T + 0.25, a.bot), ASH.wallDark, dir);
    else out.quad(at(0, a.bot), at(0.35, a.top), at(0.35 + T, a.top + 0.15), at(0.35 + T, a.bot), ASH.wallDark, dir);
  }
  for (let i = 1; i < run.length; i += 1) {
    const a = run[i - 1];
    const b = run[i];
    const face = (i % 3 === 0 ? ASH.wallDark : ASH.wall) as string;
    if (kind === "fill") {
      // Inner face (road side, parapet), cap, outer face down to the ground.
      const ai = { x: a.x, y: a.y - 0.25, z: a.z };
      const bi = { x: b.x, y: b.y - 0.25, z: b.z };
      const at = { x: a.x, y: a.top, z: a.z };
      const bt = { x: b.x, y: b.top, z: b.z };
      const ao = { x: a.x + a.nx * T, y: a.top, z: a.z + a.nz * T };
      const bo = { x: b.x + b.nx * T, y: b.top, z: b.z + b.nz * T };
      const ab = { x: a.x + a.nx * (T + 0.25), y: a.bot, z: a.z + a.nz * (T + 0.25) };
      const bb = { x: b.x + b.nx * (T + 0.25), y: b.bot, z: b.z + b.nz * (T + 0.25) };
      out.quad(ai, bi, bt, at, face, { x: -a.nx, z: -a.nz });
      out.quad(at, bt, bo, ao, ASH.coping);
      out.quad(ao, bo, bb, ab, face, { x: a.nx, z: a.nz });
    } else {
      // Revetment face from below the shoulder up the cut, cap into the slope.
      const ab = { x: a.x, y: a.bot, z: a.z };
      const bb = { x: b.x, y: b.bot, z: b.z };
      const at = { x: a.x + a.nx * 0.35, y: a.top, z: a.z + a.nz * 0.35 };
      const bt = { x: b.x + b.nx * 0.35, y: b.top, z: b.z + b.nz * 0.35 };
      const ac = { x: a.x + a.nx * (0.35 + T), y: a.top + 0.15, z: a.z + a.nz * (0.35 + T) };
      const bc = { x: b.x + b.nx * (0.35 + T), y: b.top + 0.15, z: b.z + b.nz * (0.35 + T) };
      out.quad(ab, bb, bt, at, face, { x: -a.nx, z: -a.nz });
      out.quad(at, bt, bc, ac, ASH.coping);
    }
  }
}
