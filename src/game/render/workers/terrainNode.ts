import * as THREE from "three";
import { createNoise2D } from "../../core/noise";
import { smoothstep } from "../../core/math";
import type { World } from "../../world/island";
import { SEA_LEVEL, WORLD_SEED } from "../../world/island";
import { createZones, mainlandZones } from "../../world/mainland";
import { CASTLE, COURTYARD_R } from "../../world/mainlandLayout";
import { mainlandCover, type MainlandCover } from "../../world/mainlandFields";
import { snowCover } from "../../world/snow";
import { PALETTE } from "../palette";

/**
 * One streamed terrain quadtree node (render/terrainStream.ts), generated off
 * the main thread (stream.worker.ts) or — SSR / tests / no workers — inline.
 * Pure and deterministic: the same inputs give bit-identical arrays on
 * either thread.
 *
 * Besides the node's own grid (positions, normals, colours, field masks) it
 * computes:
 * - `error`: the node's geometric error — the largest height difference
 *   between this node's surface and the terrain one level finer (sampled on
 *   the child lattice, so road cuttings / sunk coarse vertices count). The
 *   streamer splits a node while that error projects to more than ~1.5 px.
 * - morph targets: for every vertex, what the *parent* level draws at that
 *   spot (height, normal, colour, field weight — midpoints take the
 *   parent's triangle edge / diagonal). The vertex shader blends towards
 *   them with distance, so a node appearing in place of its parent starts
 *   out identical to it and refines smoothly: no pop.
 */

export type TerrainNodeSpec = {
  x0: number;
  z0: number;
  size: number;
  level: number;
  seg: number;
  maxLevel: number;
  /** Offset of this node in its parent's lattice, in this node's steps (0 or seg); null for roots. */
  ox: number | null;
  oz: number | null;
  /** Parent's effective error (m): baked into the morph range (0 = no morph). */
  morphError: number;
  /**
   * What the parent draws at its vertices over this node (see `parentLattice`):
   * y, normal xyz, colour rgb, farm weight per vertex — exactly the parent's
   * buffers, so the morph target is the parent's surface to the bit.
   */
  parent: Float32Array | null;
  /** Skirt depth factor (× size, + 4 m). */
  skirt: number;
};

export type TerrainNodeData = {
  /** Heights with a one-sample border, (seg + 3)² (sea depth texture). */
  hs: Float32Array;
  position: Float32Array;
  normal: Float32Array;
  color: Float32Array;
  /** farm weight, field kind, morph error (m). */
  farm: Float32Array;
  /** Parent height, parent normal. */
  morph0: Float32Array;
  /** Parent colour, parent farm weight. */
  morph1: Float32Array;
  minY: number;
  maxY: number;
  /** Geometric error vs. the next level (m; 0 for leaves). */
  error: number;
};

const c = (hex: string) => new THREE.Color(hex);

/** Grid indices round the edge (i along +x on row 0, then down, back, up). */
export function perimeter(seg: number) {
  const n = seg + 1;
  const r: number[] = [];
  for (let i = 0; i < seg; i += 1) r.push(i);
  for (let j = 0; j < seg; j += 1) r.push(j * n + seg);
  for (let i = seg; i > 0; i -= 1) r.push(seg * n + i);
  for (let j = seg; j > 0; j -= 1) r.push(j * n);
  return r;
}

/** Mainland / off-island ground colours and field masks. */
export function createPainter(world: World) {
  const variation = createNoise2D(WORLD_SEED + 11);
  const forest = createNoise2D(WORLD_SEED + 12);
  const cover: MainlandCover = { woods: 0, farm: 0, kind: 0 };
  const Z = createZones();
  const tmp = new THREE.Color();
  const P = {
    sand: c(PALETTE.sand),
    wetSand: c(PALETTE.wetSand),
    seabed: c(PALETTE.seabed),
    deep: c(PALETTE.waterDeep),
    grassLow: c(PALETTE.grassLow),
    grassHigh: c(PALETTE.grassHigh),
    grassDry: c(PALETTE.grassDry),
    grassLight: c("#b5ea62"),
    forestFloor: c(PALETTE.forestFloor),
    pineFloor: c("#3f8a3e"),
    rock: c(PALETTE.rock),
    rockDark: c(PALETTE.rockDark),
    duneSand: c("#f3dfa0"),
    duneGrass: c("#b4d06c"),
    golden: c("#d9cf6c"),
    lush: c("#7bd64c"),
    cityGreen: c("#b9c98e"),
    scrub: c("#a7a86a"),
    ash: c("#93857a"),
    ashDark: c("#62574f"),
    crater: c("#7b4f40"),
    basalt: c("#3e383b"),
    basaltLight: c("#5a5052"),
    yard: c("#c9c19a"),
    square: c("#b8ab98"),
    mown: c("#a6dc5e"),
    ridge: c("#b8d36a"),
    marsh: c("#7fa85a"),
    river: c("#3fb9d6"),
    snow: c("#eef3f8"),
    snowShade: c("#c4d3ea"),
  };

  /** Writes colour into `out`, returns farm weight in [0,1] and kind into `kindOut[0]`. */
  return function paint(x: number, z: number, h: number, slope: number, out: THREE.Color, kindOut: number[]): number {
    const n = variation(x / 60, z / 60) * 0.5 + 0.5;
    kindOut[0] = 0;
    if (h < SEA_LEVEL - 0.5) {
      out.copy(P.seabed).lerp(P.deep, smoothstep(0, 10, -h));
      return 0;
    }
    mainlandZones(x, z, Z);
    // Beach: only on the shore itself (the mainland's coastal plain is low).
    const beach = (1 - smoothstep(SEA_LEVEL + 2.6, SEA_LEVEL + 4.5, h)) * (1 - smoothstep(90, 170, Z.sd));
    if (beach > 0.999 || h < SEA_LEVEL + 0.4) {
      out.copy(P.wetSand).lerp(P.sand, smoothstep(SEA_LEVEL, SEA_LEVEL + 1.5, h));
      return 0;
    }
    out.copy(P.grassLow).lerp(P.grassHigh, smoothstep(10, 160, h) * 0.8 + n * 0.25);
    const patch = variation(x / 260 + 40, z / 260 - 17);
    out.lerp(P.grassLight, smoothstep(0.25, 0.45, patch) * 0.45);
    out.lerp(P.grassHigh, smoothstep(-0.25, -0.45, patch) * 0.35);
    mainlandCover(x, z, h, slope, Z, cover);
    const woods = cover.woods;
    out.lerp((Z.volcR < 5200 && h > 120) || Z.forest > 0.5 ? P.pineFloor : P.forestFloor, woods * 0.65);
    out.lerp(P.grassDry, smoothstep(0.55, 1, n) * 0.35);

    // Regions.
    if (Z.valley > 0) out.lerp(P.lush, Z.valley * 0.45);
    if (Z.plateau > 0) out.lerp(P.golden, Z.plateau * (0.35 + 0.25 * n));
    if (Z.city > 0) out.lerp(P.cityGreen, Z.city * 0.5);
    if (Z.ridge > 0) out.lerp(P.ridge, Z.ridge * 0.5);
    if (Z.dune > 0) {
      const tuft = smoothstep(-0.45, 0.15, variation(x / 35, z / 90) + 0.3 * forest(x / 90, z / 40));
      tmp.copy(P.duneSand).lerp(P.duneGrass, tuft * 0.9);
      out.lerp(tmp, Z.dune * 0.92);
    }
    // Mount Ashcrown: pine skirts, scrub, ash, a dark summit and a rusty crater.
    if (Z.volcR < 6500) {
      out.lerp(P.scrub, smoothstep(360, 620, h) * 0.85);
      out.lerp(P.ash, smoothstep(600, 950, h) * 0.9);
      out.lerp(P.ashDark, smoothstep(1050, 1360, h) * 0.8);
      if (Z.volcR < 330) out.lerp(P.crater, (1 - smoothstep(220, 330, Z.volcR)) * 0.7);
    }
    if (Z.lava > 0) {
      tmp.copy(P.basalt).lerp(P.basaltLight, smoothstep(0.2, 0.8, n));
      out.lerp(tmp, Z.lava);
    }
    if (Z.pad > 0) {
      const look = Z.padId === "airfield" ? P.mown : Z.padId === "town-square" ? P.square : Z.padId === "stadium" ? P.mown : P.yard;
      out.lerp(look, smoothstep(0.55, 1, Z.pad) * 0.7);
    }
    if (Z.sd > 120 && h < 3) out.lerp(P.marsh, (1 - smoothstep(1.5, 3, h)) * 0.6);
    out.lerp(P.sand, beach);
    // River channel (the river kit draws the water near the camera; this reads from afar).
    if (Z.channel < 1.2) out.lerp(P.river, 1 - smoothstep(0.75, 1.1, Z.channel));
    const rockiness = smoothstep(0.16, 0.32, slope) * (1 - Z.dune);
    out.lerp(n > 0.5 ? P.rock : P.rockDark, rockiness);
    // Ashcrown's snow (world/snow.ts): patchy at the line, blue-shaded on steep
    // faces, rock through on cliffs; only a dusting in the crater.
    if (Z.volcR < 5600) {
      const cosA = Math.max(0.05, 1 - slope);
      let s = snowCover(x, z, h, Math.sqrt(1 - cosA * cosA) / cosA);
      if (s > 0) {
        s = smoothstep(0.18, 0.8, s + (forest(x / 48, z / 48) * 0.7 + variation(x / 13 + 9, z / 13) * 0.3) * 0.32 * (1 - s));
        s *= 1 - 0.8 * (1 - smoothstep(200, 290, Z.volcR));
        tmp.copy(P.snow).lerp(P.snowShade, smoothstep(0.08, 0.3, slope) * 0.75 + n * 0.12);
        out.lerp(tmp, s);
      }
    }

    kindOut[0] = cover.kind;
    // Grass verges along roads (fields start a few metres back): a smooth ramp
    // on road distance, so the field edge doesn't sawtooth along the grid.
    if (cover.farm > 0.01) {
      const d = world.traffic.edgeDistance(x, z, 40);
      if (d < 40) return Math.max(0, Math.min(cover.farm, 0.51 + (d - 7) / 30));
    }
    return cover.farm;
  };
}

type Painter = ReturnType<typeof createPainter>;

const painters = new WeakMap<World, Painter>();
const painterOf = (world: World) => {
  let p = painters.get(world);
  if (!p) painters.set(world, (p = createPainter(world)));
  return p;
};

/**
 * Height a node at `level` (vertex spacing `step`) draws at a vertex whose
 * true height is `h`: coarse tiles sink next to roads (so their big triangles
 * stay under road cuttings / beds until the detailed tiles arrive), and the
 * castle courtyard is sunk under the kit's paving.
 */
function displayY(world: World, x: number, z: number, h: number, level: number, step: number, maxLevel: number) {
  let y = h;
  if (level < maxLevel && world.traffic.edgeDistance(x, z, step + 8) < step) {
    const H = world.heightAt;
    const r = step * 0.6;
    y = Math.min(y, H(x - r, z), H(x + r, z), H(x, z - r), H(x, z + r)) - 1;
  }
  const dc = Math.hypot(x - CASTLE[0], z - CASTLE[1]);
  if (dc < COURTYARD_R + 17) y -= 0.6 * Math.min(1, (COURTYARD_R + 17 - dc) / 3);
  return y;
}

/** Castle-courtyard sink only (what the finest level draws over true height). */
function leafY(x: number, z: number, h: number) {
  const dc = Math.hypot(x - CASTLE[0], z - CASTLE[1]);
  return dc < COURTYARD_R + 17 ? h - 0.6 * Math.min(1, (COURTYARD_R + 17 - dc) / 3) : h;
}

/** The parent-lattice window covering a child at offset (ox, oz) (child steps): first index, count. */
export function parentLattice(ox: number, oz: number, seg: number) {
  const pa = Math.floor(ox / 2);
  const pb = Math.ceil((ox + seg) / 2);
  const qa = Math.floor(oz / 2);
  const qb = Math.ceil((oz + seg) / 2);
  return { pa, qa, pw: pb - pa + 1, ph: qb - qa + 1 };
}

/** Pack the parent's drawn vertex data over a child's window (main thread, from the parent's buffers). */
export function packParent(ox: number, oz: number, seg: number, pos: ArrayLike<number>, nor: ArrayLike<number>, col: ArrayLike<number>, farm: ArrayLike<number>) {
  const { pa, qa, pw, ph } = parentLattice(ox, oz, seg);
  const n = seg + 1;
  const out = new Float32Array(pw * ph * 8);
  for (let j = 0; j < ph; j += 1)
    for (let i = 0; i < pw; i += 1) {
      const k = (qa + j) * n + pa + i;
      const o = (j * pw + i) * 8;
      out[o] = pos[k * 3 + 1];
      out[o + 1] = nor[k * 3];
      out[o + 2] = nor[k * 3 + 1];
      out[o + 3] = nor[k * 3 + 2];
      out[o + 4] = col[k * 3];
      out[o + 5] = col[k * 3 + 1];
      out[o + 6] = col[k * 3 + 2];
      out[o + 7] = farm[k * 3];
    }
  return out;
}

export function buildTerrainNode(world: World, spec: TerrainNodeSpec): TerrainNodeData {
  const { x0, z0, size, level, seg, maxLevel } = spec;
  const paint = painterOf(world);
  const n = seg + 1;
  const step = size / seg;
  const H = world.heightAt;
  const ring = perimeter(seg);
  // Heights with a one-sample border (normals across node edges).
  const m = n + 2;
  const hs = new Float32Array(m * m);
  for (let j = 0; j < m; j += 1) for (let i = 0; i < m; i += 1) hs[j * m + i] = H(x0 + (i - 1) * step, z0 + (j - 1) * step);

  const nv = n * n + ring.length;
  const pos = new Float32Array(nv * 3);
  const nor = new Float32Array(nv * 3);
  const col = new Float32Array(nv * 3);
  const farm = new Float32Array(nv * 3);
  const morph0 = new Float32Array(nv * 4);
  const morph1 = new Float32Array(nv * 4);
  const colour = new THREE.Color();
  const kind = [0];
  let minY = Infinity;
  let maxY = -Infinity;
  for (let j = 0; j < n; j += 1)
    for (let i = 0; i < n; i += 1) {
      const k = j * n + i;
      const x = x0 + i * step;
      const z = z0 + j * step;
      const y = displayY(world, x, z, hs[(j + 1) * m + i + 1], level, step, maxLevel);
      pos[k * 3] = x;
      pos[k * 3 + 1] = y;
      pos[k * 3 + 2] = z;
      const nx = hs[(j + 1) * m + i] - hs[(j + 1) * m + i + 2];
      const nz = hs[j * m + i + 1] - hs[(j + 2) * m + i + 1];
      const ny = 2 * step;
      const l = Math.hypot(nx, ny, nz);
      nor[k * 3] = nx / l;
      nor[k * 3 + 1] = ny / l;
      nor[k * 3 + 2] = nz / l;
      const f = paint(x, z, y, 1 - ny / l, colour, kind);
      col[k * 3] = colour.r;
      col[k * 3 + 1] = colour.g;
      col[k * 3 + 2] = colour.b;
      farm[k * 3] = f;
      farm[k * 3 + 1] = kind[0];
      farm[k * 3 + 2] = spec.morphError;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }

  // --- Morph targets: what the parent draws here ------------------------------
  if (spec.ox === null || spec.oz === null || !spec.parent || spec.morphError <= 0) {
    for (let k = 0; k < n * n; k += 1) {
      morph0[k * 4] = pos[k * 3 + 1];
      morph0[k * 4 + 1] = nor[k * 3];
      morph0[k * 4 + 2] = nor[k * 3 + 1];
      morph0[k * 4 + 3] = nor[k * 3 + 2];
      morph1[k * 4] = col[k * 3];
      morph1[k * 4 + 1] = col[k * 3 + 1];
      morph1[k * 4 + 2] = col[k * 3 + 2];
      morph1[k * 4 + 3] = farm[k * 3];
    }
  } else {
    const ox = spec.ox;
    const oz = spec.oz;
    const { pa, qa, pw } = parentLattice(ox, oz, seg);
    const P = spec.parent!;
    const at = (pi: number, pj: number) => ((pj - qa) * pw + (pi - pa)) * 8;
    const tmp = new Float64Array(8);
    for (let j = 0; j < n; j += 1)
      for (let i = 0; i < n; i += 1) {
        const u = ox + i;
        const v = oz + j;
        const ui = u >> 1;
        const vi = v >> 1;
        let a: number;
        let b: number;
        if (!(u & 1) && !(v & 1)) a = b = at(ui, vi);
        else if (u & 1 && !(v & 1)) {
          a = at(ui, vi);
          b = at(ui + 1, vi);
        } else if (!(u & 1) && v & 1) {
          a = at(ui, vi);
          b = at(ui, vi + 1);
        } else {
          // Cell centre: on the parent's b–d diagonal (see the index winding).
          a = at(ui + 1, vi);
          b = at(ui, vi + 1);
        }
        for (let q = 0; q < 8; q += 1) tmp[q] = (P[a + q] + P[b + q]) / 2;
        const nl = Math.hypot(tmp[1], tmp[2], tmp[3]) || 1;
        const k = j * n + i;
        morph0[k * 4] = tmp[0];
        morph0[k * 4 + 1] = tmp[1] / nl;
        morph0[k * 4 + 2] = tmp[2] / nl;
        morph0[k * 4 + 3] = tmp[3] / nl;
        morph1[k * 4] = tmp[4];
        morph1[k * 4 + 1] = tmp[5];
        morph1[k * 4 + 2] = tmp[6];
        morph1[k * 4 + 3] = tmp[7];
        if (tmp[0] < minY) minY = tmp[0];
        if (tmp[0] > maxY) maxY = tmp[0];
      }
  }

  // --- Geometric error vs. the next level (sampled on the child lattice) -------
  let error = 0;
  if (level < maxLevel) {
    const half = step / 2;
    const n2 = seg * 2 + 1;
    // Node vertices (sunk coarse vertices) and cell centres (where the
    // diagonal interpolation strays most); edge midpoints are skipped — a
    // third of the height samples for nearly the same bound.
    for (let b = 0; b < n2; b += 1)
      for (let a = b & 1; a < n2; a += 2) {
        const x = x0 + a * half;
        const z = z0 + b * half;
        // Node vertices reuse the bordered heights.
        const h = !(a & 1) && !(b & 1) ? hs[((b >> 1) + 1) * m + (a >> 1) + 1] : H(x, z);
        // What the finer level would draw here (its own road sink aside).
        const fine = leafY(x, z, h);
        // What this node draws here.
        const i = Math.min(seg - 1, a >> 1);
        const j = Math.min(seg - 1, b >> 1);
        const fx = (a - i * 2) / 2;
        const fz = (b - j * 2) / 2;
        const ya = pos[(j * n + i) * 3 + 1];
        const yb = pos[(j * n + i + 1) * 3 + 1];
        const yd = pos[((j + 1) * n + i) * 3 + 1];
        let y: number;
        if (fx + fz <= 1) y = ya + (yb - ya) * fx + (yd - ya) * fz;
        else {
          const ye = pos[((j + 1) * n + i + 1) * 3 + 1];
          y = ye + (yd - ye) * (1 - fx) + (yb - ye) * (1 - fz);
        }
        const e = Math.abs(fine - y);
        if (e > error) error = e;
      }
  }

  // --- Skirt -----------------------------------------------------------------
  const drop = size * spec.skirt + 4;
  const base = n * n;
  for (let r = 0; r < ring.length; r += 1) {
    const s = ring[r];
    const k = base + r;
    pos[k * 3] = pos[s * 3];
    pos[k * 3 + 1] = pos[s * 3 + 1] - drop;
    pos[k * 3 + 2] = pos[s * 3 + 2];
    for (let q = 0; q < 3; q += 1) {
      nor[k * 3 + q] = nor[s * 3 + q];
      col[k * 3 + q] = col[s * 3 + q];
      farm[k * 3 + q] = farm[s * 3 + q];
    }
    for (let q = 0; q < 4; q += 1) {
      morph0[k * 4 + q] = morph0[s * 4 + q];
      morph1[k * 4 + q] = morph1[s * 4 + q];
    }
    morph0[k * 4] -= drop;
  }
  return { hs, position: pos, normal: nor, color: col, farm, morph0, morph1, minY, maxY, error };
}

/** Buffers to transfer back from a worker. */
export const terrainNodeTransfer = (d: TerrainNodeData): ArrayBuffer[] =>
  [d.hs, d.position, d.normal, d.color, d.farm, d.morph0, d.morph1].map((a) => a.buffer as ArrayBuffer);
