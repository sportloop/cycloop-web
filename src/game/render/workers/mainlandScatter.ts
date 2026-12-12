import { createNoise2D } from "../../core/noise";
import { createRng } from "../../core/math";
import { SEA_LEVEL, WORLD_SEED, WORLD_SIZE, type World } from "../../world/island";
import { createZones, mainlandZones, type MainlandZones } from "../../world/mainland";
import { fieldAt, FIELD_LOOKS, mainlandCover, type MainlandCover } from "../../world/mainlandFields";
import { snowCover } from "../../world/snow";
import { isOnTrafficCorridor } from "../../world/traffic";
import type { Placement } from "../flora/index";
import type { SpeciesId } from "../flora/species";
import { crownOf, SPACING, TreeSpacing } from "../flora/spacing";

/**
 * Mainland tree scatter for one 400 m cell (render/flora/mainland.ts streams
 * them): pure and deterministic, so it runs in the stream worker
 * (stream.worker.ts) and gives bit-identical placements to the main-thread
 * fallback. Kept free of materials / meshes (no flora/index.ts value imports)
 * so the worker bundle stays small; the species shape table is passed in.
 *
 * Woods with clearings, species stands and thinned edges; Ashcrown's pine
 * skirts and wind-bent pines up its slopes; cypress & olives on the plateau;
 * birches along the river; umbrella pines on the dunes; lone trees and little
 * copses out in pasture and open country; hedgerows on field edges — never
 * inside crops, roads or site pads.
 */

export const SCATTER_CELL = 400;
/** Tree-scatter grid step (m). */
const G = 9;

export type Bins = Map<SpeciesId, Placement[]>;
/** Stretch range + lean per species (flora/index.ts `TREE_SHAPE`). */
export type ShapeTable = Partial<Record<SpeciesId, [number, number, number]>>;

/** Packed placements: per species, 10 doubles per tree (x y z s sy r tint hue lx lz). */
export type PackedBins = { ids: SpeciesId[]; data: Float64Array[] };
const STRIDE = 10;

export function packBins(bins: Bins): PackedBins {
  const ids: SpeciesId[] = [];
  const data: Float64Array[] = [];
  for (const [id, list] of bins) {
    const a = new Float64Array(list.length * STRIDE);
    for (let i = 0; i < list.length; i += 1) {
      const p = list[i];
      const o = i * STRIDE;
      a[o] = p.x;
      a[o + 1] = p.y;
      a[o + 2] = p.z;
      a[o + 3] = p.s;
      a[o + 4] = p.sy ?? 1;
      a[o + 5] = p.r;
      a[o + 6] = p.tint;
      a[o + 7] = p.hue ?? 0;
      a[o + 8] = p.lx ?? 0;
      a[o + 9] = p.lz ?? 0;
    }
    ids.push(id);
    data.push(a);
  }
  return { ids, data };
}

export function unpackBins(p: PackedBins): Bins {
  const bins: Bins = new Map();
  for (let k = 0; k < p.ids.length; k += 1) {
    const a = p.data[k];
    const list: Placement[] = [];
    for (let o = 0; o < a.length; o += STRIDE) list.push({ x: a[o], y: a[o + 1], z: a[o + 2], s: a[o + 3], sy: a[o + 4], r: a[o + 5], tint: a[o + 6], hue: a[o + 7], lx: a[o + 8], lz: a[o + 9] });
    bins.set(p.ids[k], list);
  }
  return bins;
}

/** Placement objects as the main thread builds them (`sy`/`hue`/`lx`/`lz` always set) — the round trip is exact. */
export function createMainlandScatter(world: World, SHAPE: ShapeTable) {
  const CELL = SCATTER_CELL;
  const Z = createZones();
  const cover: MainlandCover = { woods: 0, farm: 0, kind: 0 };
  const mix = createNoise2D(WORLD_SEED + 701);
  const stands = createNoise2D(WORLD_SEED + 702);
  const glades = createNoise2D(WORLD_SEED + 703);
  const tintField = createNoise2D(WORLD_SEED + 704);
  const hueField = createNoise2D(WORLD_SEED + 705);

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
  /** Per cell (generators may interleave): its crowns placed so far and its corner. */
  const spacingOf = new WeakMap<Bins, { crowns: TreeSpacing; x0: number; z0: number }>();
  const placeTree = (bins: Bins, rng: () => number, id: SpeciesId, x: number, z: number, s: number, windBent = 0) => {
    // Crowns never interpenetrate (flora/spacing.ts): not with this cell's
    // trees, and not across a cell edge — each crown keeps SPACING × its own
    // radius from its cell's edges, so two cells' crowns keep the sum.
    const crown = crownOf(id, s);
    const sp = spacingOf.get(bins);
    if (crown > 0 && sp) {
      const m = SPACING * crown;
      if (x - sp.x0 < m || sp.x0 + CELL - x < m || z - sp.z0 < m || sp.z0 + CELL - z < m) return;
      if (!sp.crowns.fits(x, z, crown)) return;
    }
    const y = ground(x, z, 0.45 * s) - 0.15 * s;
    // Ashcrown above the snow line: only snow-laden pines (no leafy trees or
    // bushes), thinning as the snow deepens.
    if (id !== "rock" && id !== "hedge") {
      const snow = snowCover(x, z, y);
      if (snow > 0) {
        const hash = Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1;
        if (hash < snow * 0.35 || (id === "bush" && snow > 0.3)) return;
        if (snow > 0.3) id = "pineSnow";
      }
    }
    const [sy0, sy1, lean] = SHAPE[id] ?? [0.9, 1.1, 0.05];
    if (crown > 0 && sp) sp.crowns.add(x, z, crown);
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
      else if (f.use === "lavender" || f.use === "sunflower" || f.edge > FIELD_LOOKS[f.use].headland) return null;
      else field = "edge";
    } else if (cover.farm > 0.02) {
      // Fringe of a crop cell (trimmed by a bank or the river): the rows may still run here.
      const f = fieldAt(x, z, cover.kind);
      if (f.use === "lavender" || f.use === "sunflower") return null;
    }
    return { h, slope, field, Z: Z as MainlandZones };
  };
  /** Keep trunks — and canopies of the bigger trees — off roads and their shoulders. */
  const roadClear = (x: number, z: number, s: number, broad = true) => !isOnTrafficCorridor(x, z, (broad ? 4 : 3) + (broad ? 1.6 : 0.6) * s);

  /** One row of the tree grid scan (biome-driven forest + sparse open-country trees). */
  function scatterRow(cx: number, cz: number, bins: Bins, rng: () => number, gz: number) {
    const x0 = cx * CELL;
    const z0 = cz * CELL;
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
        if (zn.forest > 0.5) id = stand > 0.5 ? (m > 0.3 ? "birchGold" : "birch") : roll < 0.02 ? "birch" : "pine";
        else if (zn.volcR < 5200 && h > 80) id = stand > 0.45 ? "birch" : roll < 0.03 ? "birch" : "pine";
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
  function openCountry(cx0: number, cz0: number, bins: Bins, rng: () => number) {
    const x0 = cx0 * CELL;
    const z0 = cz0 * CELL;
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

  return {
    surface,
    /**
     * A cell's scatter, one grid row per `next()` (the main-thread fallback
     * time-slices it; the worker runs it straight through). Returns the bins.
     */
    *cell(cx: number, cz: number): Generator<void, Bins, void> {
      const rng = createRng((cx * 73856093) ^ (cz * 19349663) ^ 0x5eed);
      const bins: Bins = new Map();
      spacingOf.set(bins, { crowns: new TreeSpacing(), x0: cx * CELL, z0: cz * CELL });
      for (let row = 0; row < CELL; row += G) {
        scatterRow(cx, cz, bins, rng, row);
        if (row + G < CELL) yield;
      }
      openCountry(cx, cz, bins, rng);
      return bins;
    },
  };
}

/** Run a scatter generator to completion. */
export function finish<T>(g: Generator<void, T, void>): T {
  for (;;) {
    const r = g.next();
    if (r.done) return r.value;
  }
}
