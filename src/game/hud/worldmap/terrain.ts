import { naturalHeight } from "../../world/island";
import { contourLoops, loopsToPath, type HeightGrid } from "./contours";
import type { MapBounds } from "./data";

/**
 * The map's land: the real terrain (`naturalHeight`, the same function the
 * world's meshes are built from) sampled on a grid and traced into toon
 * height bands. Sampling the whole archipelago is a few hundred ms, so it is
 * time-sliced (never blocks a frame for long), memoised for the session and
 * cached in sessionStorage behind a fingerprint of the terrain (so edits to
 * the world invalidate it automatically).
 */

/** Height bands (m): shallows, beach, then grass → rock → summit. */
export const BANDS = [
  { t: -7, id: "shallows" },
  { t: 0, id: "beach" },
  { t: 3, id: "lowland" },
  { t: 70, id: "hills" },
  { t: 220, id: "uplands" },
  { t: 480, id: "highlands" },
  { t: 800, id: "rock" },
  { t: 1150, id: "summit" },
] as const;

export type BandId = (typeof BANDS)[number]["id"];
export type TerrainPaths = { bands: { id: BandId; d: string }[] };

/** Coarse grid spacing (m) over the archipelago, and the fine grid over Cycloop Island. */
const COARSE = 100;
const FINE = 40;
const ISLAND = 1700;
/** Inside this square the coarse grid defers to the fine one (land thresholds only). */
const ISLAND_MASK = 1650;
const VERSION = 3;

let memo: Promise<TerrainPaths> | null = null;

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
const yieldFrame = () => new Promise<void>((r) => (typeof requestAnimationFrame !== "undefined" ? requestAnimationFrame(() => r()) : setTimeout(r, 0)));

async function sampleGrid(x0: number, z0: number, step: number, nx: number, nz: number, budgetMs = 10): Promise<HeightGrid> {
  const h = new Float32Array(nx * nz);
  let t0 = now();
  for (let j = 0; j < nz; j += 1) {
    const z = z0 + j * step;
    for (let i = 0; i < nx; i += 1) h[j * nx + i] = naturalHeight(x0 + i * step, z);
    if (now() - t0 > budgetMs) {
      await yieldFrame();
      t0 = now();
    }
  }
  return { x0, z0, step, nx, nz, h };
}

/** Cheap terrain fingerprint: a scatter of heights over the map (changes when anyone edits the terrain). */
function fingerprint(b: MapBounds): string {
  let hash = 2166136261 ^ VERSION;
  for (let k = 0; k < 160; k += 1) {
    const u = ((k * 0.6180339887) % 1) * (b.maxX - b.minX) + b.minX;
    const w = ((k * 0.7548776662) % 1) * (b.maxZ - b.minZ) + b.minZ;
    const h = Math.round(naturalHeight(u, w) * 10);
    hash = Math.imul(hash ^ h, 16777619);
  }
  return `${VERSION}:${Math.round(b.minX)}:${Math.round(b.maxX)}:${Math.round(b.minZ)}:${Math.round(b.maxZ)}:${(hash >>> 0).toString(36)}`;
}

const STORAGE_KEY = "cycloop.worldmap.terrain";

function readCache(fp: string): TerrainPaths | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { fp: string; paths: TerrainPaths };
    return v.fp === fp ? v.paths : null;
  } catch {
    return null;
  }
}

function writeCache(fp: string, paths: TerrainPaths) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ fp, paths }));
  } catch {
    /* storage full / unavailable: memo only */
  }
}

async function build(bounds: MapBounds): Promise<TerrainPaths> {
  const fp = fingerprint(bounds);
  const cached = readCache(fp);
  if (cached) return cached;

  const x0 = Math.floor(bounds.minX / COARSE) * COARSE;
  const z0 = Math.floor(bounds.minZ / COARSE) * COARSE;
  const coarse = await sampleGrid(x0, z0, COARSE, Math.ceil((bounds.maxX - x0) / COARSE) + 1, Math.ceil((bounds.maxZ - z0) / COARSE) + 1);
  const fn = Math.round((2 * ISLAND) / FINE) + 1;
  const fine = await sampleGrid(-ISLAND, -ISLAND, FINE, fn, fn);

  // Coarse grid with Cycloop Island cut out (the fine grid draws it).
  const masked: HeightGrid = { ...coarse, h: new Float32Array(coarse.h) };
  for (let j = 0; j < coarse.nz; j += 1) {
    const z = coarse.z0 + j * COARSE;
    if (Math.abs(z) > ISLAND_MASK) continue;
    for (let i = 0; i < coarse.nx; i += 1) {
      const x = coarse.x0 + i * COARSE;
      if (Math.abs(x) <= ISLAND_MASK) masked.h[j * coarse.nx + i] = Math.min(masked.h[j * coarse.nx + i], -30);
    }
  }
  // Fine grid: only the island square (bottomless beyond it).
  const bands: TerrainPaths["bands"] = [];
  for (const band of BANDS) {
    await yieldFrame();
    const minArea = band.t < 0 ? 60000 : band.t < 10 ? 8000 : 40000;
    let d: string;
    if (band.t < 0) d = loopsToPath(contourLoops(coarse, band.t), minArea);
    else d = loopsToPath(contourLoops(masked, band.t), minArea) + loopsToPath(contourLoops(fine, band.t), minArea / 4);
    bands.push({ id: band.id, d });
  }
  const paths = { bands };
  writeCache(fp, paths);
  return paths;
}

/** Terrain band outlines for the map (memoised; resolves within a second on first use). */
export function terrainPaths(bounds: MapBounds): Promise<TerrainPaths> {
  if (!memo) memo = build(bounds).catch((e) => {
    memo = null;
    throw e;
  });
  return memo;
}
