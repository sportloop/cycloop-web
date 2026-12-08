import * as THREE from "three";
import { createNoise2D } from "../../core/noise";
import { createRng } from "../../core/math";
import { SEA_LEVEL, WORLD_SEED, WORLD_SIZE, type World } from "../../world/island";
import { createZones, mainlandZones, type MainlandZones } from "../../world/mainland";
import { fieldAt, FIELD_LOOKS, mainlandCover, type MainlandCover } from "../../world/mainlandFields";
import { REGIONS, inBounds } from "../../world/regions";
import { isOnTrafficCorridor } from "../../world/traffic";
import type { FrameContext, SystemFactory, WorldSystem } from "../systems";
import { warmShaders, workQueueOf } from "../workQueue";
import { TREE_SHAPE as SHAPE, floraLevels, levelChunk, levelMesh, updateLods, type LodChunk, type Placement } from "./index";
import { getSpecies, type SpeciesId } from "./species";

/**
 * Mainland vegetation, streamed: the same species as the island, scattered
 * lazily per 400 m cell from the mainland's zones (woods with clearings,
 * species stands and thinned edges; Ashcrown's pine skirts and wind-bent
 * pines up its slopes; cypress & olives on the plateau; birches along the
 * river; umbrella pines on the dunes; lone trees and little copses out in
 * pasture and open country; hedgerows on field edges — never inside crops,
 * roads or site pads).
 *
 * Continuous LOD — trees exist at every distance, nothing pops next to you:
 * - Every cell within FAR is scattered (time-sliced row by row, nearest
 *   first). Its trees go into 1,600 m impostor tiles at once, so the horizon
 *   fills in long before you get there.
 * - Cells within NEAR_BUILD (well beyond the mid range) get hi + mid meshes in
 *   small sub-chunks; the shader cross-fades hi ↔ mid ↔ lo per instance
 *   (see `floraLevels`), the CPU only toggles whole sub-chunks.
 * - Only tiny ground cover (grass, flowers, reeds) is spawned around the
 *   camera, in 50 m cells, and it grows out of the ground with distance.
 */

const CELL = 400;
const TILE = 1600;
const PER_TILE = TILE / CELL;
/** Build hi/mid meshes for cells this close (> the largest mid range + a cell of slack). */
const NEAR_BUILD = 520;
const NEAR_DROP = 760;
const COVER_CELL = 50;
/** Ground cover cells within this get built (≥ the largest cover range). */
const COVER_BUILD = 95;
const COVER_DROP = 150;
const FAR = 3200;
const KEEP = 4200;
/** Tree-scatter grid step (m). */
const G = 9;

type Bins = Map<SpeciesId, Placement[]>;
type Cell = {
  key: string;
  cx: number;
  cz: number;
  trees: Bins | null;
  /** In-progress scatter (time-sliced). */
  work: { rng: () => number; row: number; bins: Bins } | null;
  near: { group: THREE.Group; chunks: LodChunk[] } | null;
};
type CoverCell = { key: string; group: THREE.Group; chunks: LodChunk[] };
type Tile = { key: string; tx: number; tz: number; lo: THREE.Group | null; chunks: LodChunk[]; built: number };

export function createMainlandFlora(world: World) {
  const group = new THREE.Group();
  group.name = "flora-mainland";
  const floraRoot = group;
  const spec = getSpecies;
  // Warm the shared species + their LOD materials now (load time), not mid-ride.
  const warmup = new THREE.Group();
  for (const id of ["broadleaf", "pine", "cypress", "olive", "birch", "maple", "bush", "rock", "hedge", "grass", "poppy", "daisy", "cornflower", "reeds"] as SpeciesId[]) {
    for (const lv of floraLevels(spec(id))) warmup.add(new THREE.InstancedMesh(lv.geo, lv.material, 1));
  }
  const mainland = REGIONS.find((r) => r.id === "mainland")!.bounds;
  const cells = new Map<string, Cell>();
  const coverCells = new Map<string, CoverCell>();
  const tiles = new Map<string, Tile>();
  const Z = createZones();
  const cover: MainlandCover = { woods: 0, farm: 0, kind: 0 };
  const mix = createNoise2D(WORLD_SEED + 701);
  const stands = createNoise2D(WORLD_SEED + 702);
  const glades = createNoise2D(WORLD_SEED + 703);
  const tintField = createNoise2D(WORLD_SEED + 704);
  const hueField = createNoise2D(WORLD_SEED + 705);
  const flowers = createNoise2D(WORLD_SEED + 32);
  const stats = { cells: 0, trees: 0, ms: 0, worstMs: 0, near: 0, cover: 0, worst: {} as Record<string, number>, rows: 0, rowMs: 0 };
  const timed = <T>(k: string, f: () => T): T => {
    const t = performance.now();
    const r = f();
    stats.worst[k] = Math.max(stats.worst[k] ?? 0, performance.now() - t);
    return r;
  };

  // Drawn terrain at the leaf LOD: the island's lattice continued (render/terrainStream.ts).
  const seg = 360;
  const step = WORLD_SIZE / seg;
  const half = WORLD_SIZE / 2;
  // `world.heightAt` is the expensive part of the scatter (~6 µs): memoise the lattice nodes.
  const nodes = new Map<number, number>();
  const H = (i: number, j: number) => {
    const k = i * 65536 + j;
    let h = nodes.get(k);
    if (h === undefined) {
      if (nodes.size > 400_000) nodes.clear();
      h = world.heightAt(-half + i * step, -half + j * step);
      nodes.set(k, h);
    }
    return h;
  };
  const surface = (x: number, z: number) => {
    const gx = (x + half) / step;
    const gz = (z + half) / step;
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const fx = gx - ix;
    const fz = gz - iz;
    const ha = H(ix, iz);
    const hb = H(ix, iz + 1);
    const hd = H(ix + 1, iz);
    if (fx + fz <= 1) return ha + (hd - ha) * fx + (hb - ha) * fz;
    const hc = H(ix + 1, iz + 1);
    return hc + (hb - hc) * (1 - fx) + (hd - hc) * (1 - fz);
  };
  /** Lowest drawn point under a small footprint (no floating on convex ground). */
  const ground = (x: number, z: number, r: number) => {
    let lo = surface(x, z);
    for (let i = 0; i < 4; i += 1) {
      const a = (i / 4) * Math.PI * 2 + 0.4;
      lo = Math.min(lo, surface(x + Math.cos(a) * r, z + Math.sin(a) * r));
    }
    return lo;
  };

  /**
   * Place one tree with natural variety: stretch, lean (plus a downwind bias
   * where it's exposed), yaw, and a patchy tint / hue (whole stands share a
   * slightly different green).
   */
  const placeTree = (bins: Bins, rng: () => number, id: SpeciesId, x: number, z: number, s: number, windBent = 0) => {
    const [sy0, sy1, lean] = SHAPE[id] ?? [0.9, 1.1, 0.05];
    const y = ground(x, z, 0.45 * s) - 0.15 * s;
    let list = bins.get(id);
    if (!list) bins.set(id, (list = []));
    const t = tintField(x / 90, z / 90);
    const hue = Math.max(-1, Math.min(1, hueField(x / 160, z / 160) * 0.8 + (rng() - 0.5) * 0.9));
    list.push({
      x,
      y,
      z,
      s,
      sy: sy0 + rng() * (sy1 - sy0),
      r: rng() * Math.PI * 2,
      tint: (0.86 + rng() * 0.24) * (1 + 0.09 * t),
      hue,
      lx: (rng() - 0.5) * 2 * lean,
      // Prevailing westerly: exposed trees lean east (+x).
      lz: (rng() - 0.5) * 2 * lean - windBent * (0.06 + rng() * 0.08),
    });
  };

  /** Zone / slope / field gating shared by every tree spot. Returns null where nothing may grow. */
  const site = (x: number, z: number) => {
    if (Math.abs(x) < half && Math.abs(z) < half) return null;
    mainlandZones(x, z, Z);
    if (Z.sd < 20 || Z.pad > 0.15 || Z.lava > 0.4 || Z.channel < 1.5) return null;
    // Heights from the drawn (memoised) lattice: what the trees stand on anyway.
    const h = surface(x, z);
    if (h < SEA_LEVEL + 1.2 || h > 980) return null;
    const hx = surface(x + 4, z);
    const hz = surface(x, z + 4);
    const slope = 1 - 4 / Math.hypot(h - hx, 4, h - hz);
    mainlandCover(x, z, h, slope, Z, cover);
    let field: "none" | "edge" | "pasture" = "none";
    if (cover.farm > 0.5) {
      const f = fieldAt(x, z, cover.kind);
      if (f.use === "pasture") field = "pasture";
      else if (f.edge > FIELD_LOOKS[f.use].headland) return null;
      else field = "edge";
    }
    return { h, slope, field, Z: Z as MainlandZones };
  };
  /** Keep trunks — and canopies of the bigger trees — off roads and their shoulders. */
  const roadClear = (x: number, z: number, s: number, broad = true) => !isOnTrafficCorridor(x, z, (broad ? 4 : 3) + (broad ? 1.6 : 0.6) * s);

  /** One row of the tree grid scan (biome-driven forest + sparse open-country trees). */
  function scatterRow(cell: Cell, bins: Bins, rng: () => number, gz: number) {
    const x0 = cell.cx * CELL;
    const z0 = cell.cz * CELL;
    for (let gx = 0; gx < CELL; gx += G) {
      const x = x0 + gx + rng() * G;
      const z = z0 + gz + rng() * G;
      const roll = rng();
      if (roll > 0.6) continue; // nothing anywhere is denser than this
      const at = site(x, z);
      if (!at) continue;
      const { h, slope, field, Z: zn } = at;
      const m = mix(x / 500, z / 500);
      const s = 0.72 + rng() * 0.66;
      if (field === "edge") {
        if (!roadClear(x, z, 1, false)) continue;
        if (roll < 0.05) placeTree(bins, rng, cover.kind === 1 ? "cypress" : "hedge", x, z, 0.9 + rng() * 0.3);
        else if (roll < 0.06) placeTree(bins, rng, cover.kind === 1 ? "olive" : rng() < 0.3 ? "maple" : "broadleaf", x, z, s);
        continue;
      }
      if (field === "pasture") continue; // shade trees & copses: see `openCountry`
      if (slope > 0.5) {
        if (roll < 0.05 && roadClear(x, z, 1, false)) placeTree(bins, rng, "rock", x, z, 0.7 + rng() * 2.4);
        continue;
      }
      const w = cover.woods;
      if (w > 0.25) {
        // Woods: thinned towards the edge, with glades and stands of other species.
        const edge = Math.min(1, (w - 0.25) / 0.35);
        const glade = glades(x / 150, z / 150);
        const open = glade > 0.5 ? 0 : glade > 0.38 ? 0.4 : 1;
        if (roll >= 0.5 * w * (0.6 + 0.4 * edge) * open) {
          // Edge scrub: bushes along the wood margin.
          if (edge < 0.6 && roll < 0.04 && roadClear(x, z, 1, false)) placeTree(bins, rng, "bush", x, z, 0.7 + rng() * 0.6);
          continue;
        }
        const size = s * (0.8 + 0.25 * edge) * (open < 1 ? 0.9 : 1);
        if (!roadClear(x, z, size)) continue;
        const stand = stands(x / 130, z / 130);
        let id: SpeciesId;
        if (zn.volcR < 5200 && h > 80) id = stand > 0.45 ? "birch" : roll < 0.03 ? "birch" : "pine";
        else if (zn.plateau > 0.4) id = m > 0 ? "cypress" : "olive";
        else if (zn.valley > 0.4) id = m > 0.2 || stand > 0.35 ? "birch" : stand < -0.45 ? "maple" : "broadleaf";
        else if (stand > 0.45) id = "birch";
        else if (stand < -0.5) id = "pine";
        else id = m > 0.35 ? "maple" : m < -0.3 ? "birch" : roll < 0.04 * (2 - edge) ? "bush" : "broadleaf";
        placeTree(bins, rng, id, x, z, id === "pine" ? size * 1.1 : size);
        continue;
      }
      if (zn.dune > 0.3) {
        if (roll < 0.01 && roadClear(x, z, s)) placeTree(bins, rng, "pine", x, z, s * 1.1, 1);
        else if (roll < 0.022 && roadClear(x, z, 1, false)) placeTree(bins, rng, "bush", x, z, s * 0.8, 0.5);
        continue;
      }
      if (zn.volcR < 6500 && h > 640) {
        if (roll < 0.018 && roadClear(x, z, 1, false)) placeTree(bins, rng, "rock", x, z, 0.7 + rng() * 2.2);
        else if (h < 820 && roll < 0.024 && roadClear(x, z, s)) placeTree(bins, rng, "pine", x, z, s * 0.75, 1);
        continue;
      }
      if (zn.plateau > 0.4) {
        // Cypress clumps and olive groves on the strade hills.
        if (roll < 0.02 * (1 + m) && roadClear(x, z, 0.5)) placeTree(bins, rng, "cypress", x, z, s);
        else if (m < -0.25 && roll < 0.06 && roadClear(x, z, s)) placeTree(bins, rng, "olive", x, z, s);
        continue;
      }
      if (zn.valley > 0.5 && zn.channel < 4 && roll < 0.08) {
        if (roadClear(x, z, s)) placeTree(bins, rng, roll < 0.05 ? "birch" : "broadleaf", x, z, s);
        continue;
      }
      if (zn.city > 0.3) {
        if (roll < 0.008 && roadClear(x, z, s)) placeTree(bins, rng, "broadleaf", x, z, s);
        continue;
      }
      // Open meadow: the odd tree and bush (lone trees and copses come from `openCountry`).
      if (roll < 0.008 && roadClear(x, z, s)) placeTree(bins, rng, rng() < 0.25 ? "maple" : "broadleaf", x, z, s);
      else if (roll < 0.016 && roadClear(x, z, 1, false)) placeTree(bins, rng, "bush", x, z, s * 0.9);
    }
  }

  /**
   * Lone trees and little copses out in open country — pasture, meadows, the
   * plateau, the dunes and Ashcrown's bare upper slopes — so bare land reads
   * as countryside rather than a lawn.
   */
  function openCountry(cell: Cell, bins: Bins, rng: () => number) {
    const x0 = cell.cx * CELL;
    const z0 = cell.cz * CELL;
    const tries = 18;
    for (let k = 0; k < tries; k += 1) {
      const cx = x0 + rng() * CELL;
      const cz = z0 + rng() * CELL;
      const kind = rng();
      const count = rng();
      const at = site(cx, cz);
      if (!at || at.slope > 0.4) continue;
      const zn = at.Z;
      const open = cover.woods < 0.2 && (at.field === "pasture" || cover.farm < 0.5);
      if (!open || zn.city > 0.3) continue;
      // What grows here, and how exposed it is.
      let pick: () => SpeciesId;
      let n: number;
      let spread: number;
      let bent = 0;
      if (zn.dune > 0.3) {
        pick = () => (rng() < 0.7 ? "pine" : "bush");
        n = 1 + Math.floor(count * 4);
        spread = 7 + rng() * 8;
        bent = 1;
      } else if (zn.volcR < 6500 && at.h > 560) {
        if (at.h > 860) continue;
        pick = () => (rng() < 0.75 ? "pine" : "rock");
        n = 1 + Math.floor(count * 5);
        spread = 6 + rng() * 10;
        bent = 1;
      } else if (zn.plateau > 0.4) {
        pick = () => (rng() < 0.55 ? "cypress" : rng() < 0.7 ? "olive" : "bush");
        n = 1 + Math.floor(count * count * 6);
        spread = 5 + rng() * 9;
      } else {
        const r = rng();
        pick = () => {
          const q = rng();
          return q < 0.18 ? "bush" : q < 0.32 ? (r < 0.5 ? "maple" : "birch") : q < 0.4 && r > 0.7 ? "pine" : "broadleaf";
        };
        // Mostly lone shade trees; sometimes a copse of 3–7.
        n = count < 0.5 ? 1 : count < 0.7 ? 2 : 3 + Math.floor(rng() * 5);
        spread = 6 + rng() * 10;
      }
      if (kind > (zn.dune > 0.3 ? 0.5 : 0.7)) continue;
      const onPlateau = zn.plateau >= 0.4;
      for (let i = 0; i < n; i += 1) {
        const a = rng() * Math.PI * 2;
        const rr = i === 0 ? 0 : spread * Math.sqrt(rng());
        const x = cx + Math.cos(a) * rr;
        const z = cz + Math.sin(a) * rr;
        const id = i === 0 && n === 1 && bent === 0 && !onPlateau ? "broadleaf" : pick();
        // Lone trees grow big; copse trees vary more.
        const s = n === 1 ? 1.05 + rng() * 0.45 : 0.7 + rng() * 0.6;
        const big = id !== "bush" && id !== "rock" && id !== "cypress";
        if (i > 0 && !site(x, z)) continue;
        if (!roadClear(x, z, s, big)) continue;
        placeTree(bins, rng, id, x, z, id === "rock" ? 0.6 + rng() * 1.6 : id === "bush" ? s * 0.85 : s, bent);
        // A boulder or bush at the foot of the odd lone tree.
        if (n === 1 && rng() < 0.3) {
          const bx = x + (rng() - 0.5) * 6;
          const bz = z + (rng() - 0.5) * 6;
          if (site(bx, bz) && roadClear(bx, bz, 1, false)) placeTree(bins, rng, rng() < 0.6 ? "bush" : "rock", bx, bz, 0.6 + rng() * 0.6);
        }
      }
    }
  }

  /** Advance a cell's scatter by rows until `deadline`. Returns true when done. */
  function scatterStep(cell: Cell, deadline: number) {
    cell.work ??= { rng: createRng((cell.cx * 73856093) ^ (cell.cz * 19349663) ^ 0x5eed), row: 0, bins: new Map() };
    const w = cell.work;
    while (w.row < CELL) {
      const t = performance.now();
      scatterRow(cell, w.bins, w.rng, w.row);
      const dt = performance.now() - t;
      stats.rows = (stats.rows ?? 0) + 1;
      stats.rowMs = (stats.rowMs ?? 0) + dt;
      stats.worst.row = Math.max(stats.worst.row ?? 0, dt);
      w.row += G;
      if (performance.now() > deadline && w.row < CELL) return false;
    }
    openCountry(cell, w.bins, w.rng);
    cell.trees = w.bins;
    cell.work = null;
    stats.cells += 1;
    for (const l of w.bins.values()) stats.trees += l.length;
    return true;
  }

  /** Ground cover for one 50 m cell around the camera. */
  function buildCover(cx: number, cz: number): CoverCell {
    const bins: Bins = new Map();
    const rng = createRng((cx * 83492791) ^ (cz * 2654435761) ^ 0xc0ffee);
    const add = (id: SpeciesId, x: number, z: number, s: number) => {
      const y = surface(x, z) - 0.04 * s;
      let list = bins.get(id);
      if (!list) bins.set(id, (list = []));
      list.push({ x, y, z, s, sy: 0.8 + rng() * 0.45, r: rng() * Math.PI * 2, tint: 0.88 + rng() * 0.24, hue: rng() * 2 - 1, lx: (rng() - 0.5) * 0.2, lz: (rng() - 0.5) * 0.2 });
    };
    const g = 5;
    const x0 = cx * COVER_CELL;
    const z0 = cz * COVER_CELL;
    for (let gz = 0; gz < COVER_CELL; gz += g)
      for (let gx = 0; gx < COVER_CELL; gx += g) {
        const x = x0 + gx + rng() * g;
        const z = z0 + gz + rng() * g;
        const roll = rng();
        const s = 0.8 + rng() * 0.8;
        if (Math.abs(x) < half && Math.abs(z) < half) continue;
        mainlandZones(x, z, Z);
        if (Z.sd < 0 || Z.pad > 0.15 || Z.lava > 0.4) continue;
        const reedy = Z.channel > 0.9 && Z.channel < 1.7;
        if (!reedy && Z.channel < 1.7) continue;
        const h = surface(x, z);
        if (h < SEA_LEVEL + 0.6 || h > 700) continue;
        // Off the paved road *and* its shoulder (corridor test is to the nearest 2 m sample: +1 m slack).
        if (isOnTrafficCorridor(x, z, 3 + 0.5 * s)) continue;
        if (reedy) {
          if (roll < 0.7) add("reeds", x, z, 0.8 + rng() * 0.6);
          continue;
        }
        mainlandCover(x, z, h, 0, Z, cover);
        if (cover.farm > 0.5) {
          const f = fieldAt(x, z, cover.kind);
          if (f.use !== "pasture" && f.edge > FIELD_LOOKS[f.use].headland) continue;
        }
        if (roll < (Z.dune > 0.3 ? 0.75 : 0.5)) add("grass", x, z, s);
        else if (roll < 0.58 && Z.dune < 0.3) {
          const n = flowers(x / 70, z / 70);
          add(n > 0.2 ? "poppy" : n < -0.2 ? "cornflower" : "daisy", x, z, 0.8 + rng() * 0.5);
        }
      }
    const group = new THREE.Group();
    const chunks: LodChunk[] = [];
    for (const [id, list] of bins) {
      const sp = spec(id);
      const lv = floraLevels(sp)[0];
      const mesh = levelMesh(lv, list);
      mesh.visible = false;
      group.add(mesh);
      chunks.push({ minX: x0, maxX: x0 + COVER_CELL, minZ: z0, maxZ: z0 + COVER_CELL, object: mesh, near: lv.near, far: lv.far });
    }
    floraRoot.add(group);
    stats.cover += 1;
    return { key: `${cx},${cz}`, group, chunks };
  }

  /** Hi + mid meshes of a cell, in small sub-chunks (bounds = their instances). */
  function buildNear(cell: Cell) {
    const g = new THREE.Group();
    const chunks: LodChunk[] = [];
    for (const [id, list] of cell.trees!) {
      const sp = spec(id);
      for (const lv of floraLevels(sp)) {
        if (lv.key === "lo") continue;
        const size = levelChunk(sp, lv);
        const buckets = new Map<string, Placement[]>();
        for (const p of list) {
          const k = `${Math.floor(p.x / size)},${Math.floor(p.z / size)}`;
          const b = buckets.get(k);
          if (b) b.push(p);
          else buckets.set(k, [p]);
        }
        for (const b of buckets.values()) {
          let minX = Infinity;
          let maxX = -Infinity;
          let minZ = Infinity;
          let maxZ = -Infinity;
          for (const p of b) {
            minX = Math.min(minX, p.x);
            maxX = Math.max(maxX, p.x);
            minZ = Math.min(minZ, p.z);
            maxZ = Math.max(maxZ, p.z);
          }
          const mesh = levelMesh(lv, b);
          mesh.visible = false;
          g.add(mesh);
          chunks.push({ minX, maxX, minZ, maxZ, object: mesh, near: lv.near, far: lv.far });
        }
      }
    }
    group.add(g);
    stats.near += 1;
    return { group: g, chunks };
  }

  function buildLo(tile: Tile, count: number) {
    disposeGroup(tile.lo);
    const all = new Map<SpeciesId, Placement[]>();
    for (let j = 0; j < PER_TILE; j += 1)
      for (let i = 0; i < PER_TILE; i += 1) {
        const c = cells.get(`${tile.tx * PER_TILE + i},${tile.tz * PER_TILE + j}`);
        if (!c?.trees) continue;
        for (const [id, list] of c.trees) {
          const a = all.get(id);
          if (a) a.push(...list);
          else all.set(id, [...list]);
        }
      }
    const g = new THREE.Group();
    const chunks: LodChunk[] = [];
    const x0 = tile.tx * TILE;
    const z0 = tile.tz * TILE;
    for (const [id, list] of all) {
      const lv = floraLevels(spec(id)).find((l) => l.key === "lo");
      if (!lv || !list.length) continue;
      const mesh = levelMesh(lv, list);
      mesh.visible = false;
      g.add(mesh);
      chunks.push({ minX: x0, maxX: x0 + TILE, minZ: z0, maxZ: z0 + TILE, object: mesh, near: lv.near, far: Math.min(lv.far, FAR + CELL) });
    }
    group.add(g);
    tile.lo = g;
    tile.chunks = chunks;
    tile.built = count;
  }

  const cellOf = (cx: number, cz: number) => {
    const key = `${cx},${cz}`;
    let c = cells.get(key);
    if (!c) cells.set(key, (c = { key, cx, cz, trees: null, work: null, near: null }));
    return c;
  };
  const tileOf = (tx: number, tz: number) => {
    const key = `${tx},${tz}`;
    let t = tiles.get(key);
    if (!t) tiles.set(key, (t = { key, tx, tz, lo: null, chunks: [], built: -1 }));
    return t;
  };
  const distTo = (x0: number, z0: number, size: number, x: number, z: number) =>
    Math.hypot(Math.max(x0 - x, 0, x - (x0 + size)), Math.max(z0 - z, 0, z - (z0 + size)));

  function disposeGroup(g: THREE.Group | null) {
    if (!g) return;
    group.remove(g);
    for (const m of g.children) (m as THREE.InstancedMesh).dispose();
  }

  const pendingTiles = new Set<Tile>();
  let last = new THREE.Vector3(1e9, 0, 0);
  const lastCam = new THREE.Vector3(1e9, 0, 0);
  let order: Cell[] = [];
  /** Every live LOD chunk (near sub-chunks, cover, impostor tiles) — visibility toggled each frame. */
  let live: LodChunk[] = [];
  let liveDirty = true;
  const collectLive = () => {
    live = [];
    for (const c of cells.values()) if (c.near) live.push(...c.near.chunks);
    for (const c of coverCells.values()) live.push(...c.chunks);
    for (const t of tiles.values()) live.push(...t.chunks);
    liveDirty = false;
  };

  return {
    group,
    stats,
    warmup,
    /**
     * Per frame: housekeeping, ground cover around the camera (small, must be
     * on time) and chunk visibility. Tree streaming runs from `work` (the
     * shared work queue, or in here when there is none).
     */
    update(cam: THREE.Vector3, budgetMs = 2.5, selfWork = true) {
      if (!inBounds(mainland, cam.x, cam.z, FAR + 400)) {
        group.visible = false;
        return;
      }
      group.visible = true;
      const t0 = performance.now();
      const deadline = t0 + budgetMs;
      const over = () => performance.now() > deadline;
      if (cam.distanceToSquared(last) > 30 * 30) {
        last = cam.clone();
        // Cells within FAR, nearest first; drop what's far behind.
        order = [];
        const r = Math.ceil(FAR / CELL);
        const ccx = Math.floor(cam.x / CELL);
        const ccz = Math.floor(cam.z / CELL);
        for (let j = -r; j <= r; j += 1)
          for (let i = -r; i <= r; i += 1) {
            const cx = ccx + i;
            const cz = ccz + j;
            const x0 = cx * CELL;
            const z0 = cz * CELL;
            if (!inBounds(mainland, x0 + CELL / 2, z0 + CELL / 2, CELL)) continue;
            if (Math.abs(x0 + CELL / 2) < half && Math.abs(z0 + CELL / 2) < half) continue;
            if (distTo(x0, z0, CELL, cam.x, cam.z) > FAR) continue;
            order.push(cellOf(cx, cz));
          }
        order.sort((a, b) => distTo(a.cx * CELL, a.cz * CELL, CELL, cam.x, cam.z) - distTo(b.cx * CELL, b.cz * CELL, CELL, cam.x, cam.z));
        for (const c of cells.values()) {
          const d = distTo(c.cx * CELL, c.cz * CELL, CELL, cam.x, cam.z);
          if (c.near && d > NEAR_DROP) {
            disposeGroup(c.near.group);
            c.near = null;
            liveDirty = true;
          }
          if (d > KEEP) {
            c.trees = null;
            cells.delete(c.key);
          }
        }
        for (const c of coverCells.values()) {
          if (distTo(Number(c.key.split(",")[0]) * COVER_CELL, Number(c.key.split(",")[1]) * COVER_CELL, COVER_CELL, cam.x, cam.z) > COVER_DROP) {
            disposeGroup(c.group);
            coverCells.delete(c.key);
            liveDirty = true;
          }
        }
        for (const t of tiles.values()) {
          if (distTo(t.tx * TILE, t.tz * TILE, TILE, cam.x, cam.z) > KEEP) {
            disposeGroup(t.lo);
            tiles.delete(t.key);
            liveDirty = true;
          }
        }
      }

      // 2. Ground cover around the camera (small cells; nearest first, a few per frame at most).
      if (inBounds(mainland, cam.x, cam.z, COVER_BUILD)) {
        const r = Math.ceil(COVER_BUILD / COVER_CELL);
        const ccx = Math.floor(cam.x / COVER_CELL);
        const ccz = Math.floor(cam.z / COVER_CELL);
        const want: [number, number, number][] = [];
        for (let j = -r; j <= r; j += 1)
          for (let i = -r; i <= r; i += 1) {
            const cx = ccx + i;
            const cz = ccz + j;
            if (coverCells.has(`${cx},${cz}`)) continue;
            const d = distTo(cx * COVER_CELL, cz * COVER_CELL, COVER_CELL, cam.x, cam.z);
            if (d < COVER_BUILD) want.push([d, cx, cz]);
          }
        want.sort((a, b) => a[0] - b[0]);
        for (const [d, cx, cz] of want) {
          // Always build what's about to become visible; the rest waits for spare budget.
          if (over() && d > 60) break;
          if (d > 60 && performance.now() > t0 + 1) break;
          coverCells.set(`${cx},${cz}`, timed("cover", () => buildCover(cx, cz)));
          liveDirty = true;
        }
      }
      lastCam.copy(cam);
      if (selfWork) this.work(Math.max(0.5, deadline - performance.now()));
      if (liveDirty) collectLive();
      updateLods(live, cam.x, cam.z);
      const dt = performance.now() - t0;
      stats.ms += dt;
      stats.worstMs = Math.max(stats.worstMs, dt);
    },
    /** Distance (m) to the nearest tree-streaming work left, Infinity when idle. */
    pending() {
      for (const c of order) {
        const d = distTo(c.cx * CELL, c.cz * CELL, CELL, lastCam.x, lastCam.z);
        if (!c.trees || (!c.near && d < NEAR_BUILD)) return d;
      }
      return pendingTiles.size ? FAR : Infinity;
    },
    /** One bounded slice of tree streaming. Returns true while work remains. */
    work(budgetMs = 2) {
      const cam = lastCam;
      const t0 = performance.now();
      const deadline = t0 + budgetMs;
      const over = () => performance.now() > deadline;
      // 1. Trees: scatter (time-sliced) nearest first; hi/mid meshes well before they're needed.
      const dirty = new Set<Tile>();
      for (const c of order) {
        if (!c.trees && !inBounds(mainland, cam.x, cam.z, FAR + 400)) break;
        if (over()) break;
        if (!c.trees) {
          if (!timed("scatter", () => scatterStep(c, deadline))) break;
          dirty.add(tileOf(Math.floor(c.cx / PER_TILE), Math.floor(c.cz / PER_TILE)));
        }
        if (!c.near && distTo(c.cx * CELL, c.cz * CELL, CELL, cam.x, cam.z) < NEAR_BUILD) {
          c.near = timed("near", () => buildNear(c));
          liveDirty = true;
        }
      }
      // 3. Rebuild impostor tiles whose cells changed (at most one per frame).
      for (const t of dirty) pendingTiles.add(t);
      for (const t of pendingTiles) {
        if (over() && t.lo) break;
        let n = 0;
        for (let j = 0; j < PER_TILE; j += 1)
          for (let i = 0; i < PER_TILE; i += 1) if (cells.get(`${t.tx * PER_TILE + i},${t.tz * PER_TILE + j}`)?.trees) n += 1;
        if (n !== t.built) {
          timed("lo", () => buildLo(t, n));
          liveDirty = true;
        }
        pendingTiles.delete(t);
        break;
      }
      const dt = performance.now() - t0;
      stats.ms += dt;
      stats.worstMs = Math.max(stats.worstMs, dt);
      return this.pending() < Infinity;
    },
    dispose() {
      for (const c of cells.values()) disposeGroup(c.near?.group ?? null);
      for (const c of coverCells.values()) disposeGroup(c.group);
      for (const t of tiles.values()) disposeGroup(t.lo);
    },
  };
}
/** Flora system for the streamed mainland (see `createMainlandFlora`). */
export const mainlandFloraSystem: SystemFactory = ({ world, scene }) => {
  const flora = createMainlandFlora(world);
  // Compile every flora LOD material up front so streamed meshes never stall on first sight.
  void warmShaders(scene, flora.warmup);
  const job = { id: "flora-mainland-trees", priority: () => flora.pending(), run: () => flora.work(1.5) };
  const system: WorldSystem & { stats: typeof flora.stats } = {
    name: "flora-mainland",
    object: flora.group,
    stats: flora.stats,
    update(ctx: FrameContext) {
      const queue = workQueueOf(scene);
      flora.update(ctx.cameraPosition, 2.5, !queue);
      if (queue && !queue.has(job.id) && flora.pending() < Infinity) queue.add(job);
    },
    dispose: () => flora.dispose(),
  };
  return system;
};
