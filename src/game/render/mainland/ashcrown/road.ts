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
import { sampleAsh, type AshHairpin, type AshKm, type AshPath } from "./path";
import { ASH, armco, bentPine, boulder, cairn, campervan, forestPine, scrub } from "./props";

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
  kms: AshKm[];
  /** Hairpins with fans and campervans. */
  crowds: AshHairpin[];
  /** Distance (m) from (x, z) to the nearest paved road edge (any road). */
  clearance: (x: number, z: number) => number;
};

const DETAIL_FAR = 650;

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
  const put = (g: Geo, x: number, y: number, z: number, yaw: number, scale = 1, layer: "solid" | "detail" = "solid") => {
    m4.compose(pv.set(x, y, z), q.setFromAxisAngle(UP, yaw), sc.setScalar(scale));
    baker.geo(g, m4, layer);
  };
  const nearHairpin = (s: number, pad: number) => spec.hairpins.find((h) => Math.abs(s - h.s) < h.halfArc + pad);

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
        if (S.part === 2 || s < 40 || s > P.length - 40) {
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
    let prev: { e: V; i: V; k: V } | null = null;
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
      if (prev) {
        apron.quad(prev.e, e, i, prev.i, ASH.asphalt);
        const kc = seg % 2 ? ASH.white : ASH.kerbRed;
        apron.quad(prev.i, i, { ...i, y: i.y + 0.12 }, { ...prev.i, y: prev.i.y + 0.12 }, kc, { x: -nx, z: -nz });
        apron.quad({ ...prev.i, y: prev.i.y + 0.12 }, { ...i, y: i.y + 0.12 }, k, prev.k, kc);
        seg += 1;
      }
      prev = { e, i, k };
    }
    // Armco round the outside.
    const pts: THREE.Vector3[] = [];
    for (let s = h.s - h.halfArc - 18; s <= h.s + h.halfArc + 18; s += 2) {
      sampleAsh(P, s, S);
      const o = S.half + 1.5;
      const x = S.x + S.tz * inner * o;
      const z = S.z - S.tx * inner * o;
      pts.push(new THREE.Vector3(x, Math.min(S.y, H(x, z) + 0.3), z));
    }
    baker.geo(armco(pts), undefined, "detail");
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

  // --- Cover by altitude: pines, forest, scrub, scree, cairns -------------------------
  {
    const pines = Array.from({ length: 6 }, () => bentPine(rng));
    const forest = Array.from({ length: 6 }, (_, k) => forestPine(rng, 7 + k * 1.6));
    const bushes = Array.from({ length: 4 }, () => scrub(rng));
    const rocks = Array.from({ length: 8 }, (_, k) => boulder(rng, 0.5 + (k % 4) * 0.35));
    const screeRocks = Array.from({ length: 6 }, (_, k) => boulder(rng, 0.3 + (k % 3) * 0.25, ASH.scree));
    const cairns = Array.from({ length: 4 }, () => cairn(rng));
    const pick = (a: Geo[]) => a[Math.floor(rng() * a.length) % a.length].clone();
    const STEP = 5;
    let lastCairn = -1e9;
    const steep = (x: number, z: number) => Math.hypot(H(x + 1.5, z) - H(x - 1.5, z), H(x, z + 1.5) - H(x, z - 1.5)) / 3;
    for (let s = s0; s < s1; s += STEP) {
      sampleAsh(P, s, S);
      if (s < 30 || s > P.length - 30) continue;
      // The summit plateau is dressed by its own kit (summit.ts).
      if (s > P.komS - 60 && s < P.summitS + 60) continue;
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
          // Seated by its lowest side: on a slope the downhill edge must reach the ground.
          const seat = (r: number) => Math.min(H(x, z), H(x + r, z), H(x - r, z), H(x, z + r), H(x, z - r));
          const gy = seat(0.4);
          if (what === "bent") {
            if (steep(x, z) > 1.1) continue;
            put(pick(pines), x, gy - 0.2, z, 0.25 + (rng() - 0.5) * 0.5, 0.85 + rng() * 0.4);
          } else if (what === "forest") {
            if (steep(x, z) > 1.25) continue;
            put(pick(forest), x, gy - 0.2, z, rng() * 6.3, 0.8 + rng() * 0.45);
          } else if (what === "scrub") {
            put(pick(bushes), x, gy - 0.1, z, rng() * 6.3, 0.8 + rng() * 0.6, "detail");
          } else {
            const big = rng() < 0.25;
            const size = big ? 1 + rng() * 1.4 : 0.8 + rng() * 0.8;
            // Whole rocks stay off the verge, not just their middles.
            if (big && spec.clearance(x, z) < 2.5 + size * 2) continue;
            put(pick(big ? rocks : screeRocks), x, seat((big ? 1.3 : 0.6) * size) - 0.1, z, rng() * 6.3, size, big ? "solid" : "detail");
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
          lastCairn = s;
        }
      }
    }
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
      folk.push({ x, y: H(x, z), z, yaw: Math.atan2(S.tz * out, -S.tx * out), anim, item });
    }
    if (folk.length) {
      const m = createFolk(folk, rng);
      root.add(m);
    }
    // A campervan parked in the hairpin's inside.
    if (h.n % 2 === 0) {
      sampleAsh(P, h.s, S);
      const x = h.cx + (S.x - h.cx) * 0.25;
      const z = h.cz + (S.z - h.cz) * 0.25;
      put(campervan(rng), x, H(x, z), z, Math.atan2(S.tx, S.tz) + Math.PI / 2, 1, "solid");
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

/** A wall run: retaining wall (fill: parapet + face down the drop) or revetment (cut: face up the hillside). */
function emitWall(out: Strips, run: { x: number; z: number; nx: number; nz: number; y: number; top: number; bot: number }[], kind: "fill" | "cut") {
  const T = kind === "fill" ? 0.55 : 0.7;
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
