/**
 * Cycloopia is an archipelago of regions. Cycloop Island stays where it has
 * always been (centred on the origin, `WORLD_SIZE` square); every other
 * region is placed from the planning map (docs/cycloopia-map.py): 30 map px =
 * 1 km, map +y = world +z (south), map +x = world +x (east).
 *
 * The mainland ("Grand Cycloop") is built at `MAINLAND_SCALE` of the map's
 * 20 × 22 km (≈ 14 × 15.4 km), anchored so its south coast faces Cycloop
 * Island across a ~450 m lagoon (the wooden bridge) with the causeway
 * sweeping round the west side.
 *
 * Pure data, no three.js.
 */

export type RegionId = "cycloop" | "mainland" | "spokes" | "hollowpine";

export type Bounds = { minX: number; maxX: number; minZ: number; maxZ: number };

export type Region = {
  id: RegionId;
  name: string;
  /** World-space bounds of the region's land (plus a sea margin). */
  bounds: Bounds;
  /** Rough centre (minimap / camera framing). */
  centre: { x: number; z: number };
  /**
   * Terrain is streamed in LOD chunks (true) or a single fixed mesh (Cycloop
   * Island keeps its original 360² mesh so it looks exactly as before).
   */
  streamed: boolean;
};

/** Map → world scale for the mainland (fraction of the map's true size). */
export const MAINLAND_SCALE = 0.7;
/** World metres per map pixel on the mainland. */
export const MAP_UNIT = (1000 / 30) * MAINLAND_SCALE;
/** Map pixel anchored at world `MAP_ANCHOR_WORLD` (the mainland's junction D). */
const MAP_ANCHOR = [540, 728] as const;
const MAP_ANCHOR_WORLD = [900, -2180] as const;

/** Planning-map pixel → world XZ (mainland placement). */
export function mapToWorld(mx: number, my: number): [number, number] {
  return [(mx - MAP_ANCHOR[0]) * MAP_UNIT + MAP_ANCHOR_WORLD[0], (my - MAP_ANCHOR[1]) * MAP_UNIT + MAP_ANCHOR_WORLD[1]];
}

/** World XZ → planning-map pixel (inverse of `mapToWorld`). */
export function worldToMap(x: number, z: number): [number, number] {
  return [(x - MAP_ANCHOR_WORLD[0]) / MAP_UNIT + MAP_ANCHOR[0], (z - MAP_ANCHOR_WORLD[1]) / MAP_UNIT + MAP_ANCHOR[1]];
}

export const REGIONS: Region[] = [
  {
    id: "cycloop",
    name: "Cycloop Island",
    bounds: { minX: -1600, maxX: 1600, minZ: -1600, maxZ: 1600 },
    centre: { x: 0, z: 0 },
    streamed: false,
  },
  {
    // The Spokes: granite islets off the mainland's south-east coast (world/terrain/spokes.ts).
    // Inside the mainland's bounds (same streamed terrain), listed first so `regionAt` names them.
    id: "spokes",
    name: "The Spokes",
    bounds: { minX: 6880, maxX: 9900, minZ: -4990, maxZ: -2350 },
    centre: { x: 8560, z: -3420 },
    streamed: true,
  },
  {
    // Hollowpine: the forest island off the mainland's north-west coast
    // (world/terrain/hollowpine.ts). Listed before the mainland: its square
    // overlaps the mainland's, and `regionAt` takes the first match.
    id: "hollowpine",
    name: "Hollowpine",
    bounds: { minX: -6800, maxX: -1500, minZ: -16900, maxZ: -11500 },
    centre: { x: -4000, z: -14150 },
    streamed: true,
  },
  {
    id: "mainland",
    name: "Grand Cycloop",
    bounds: { minX: -4800, maxX: 11800, minZ: -18400, maxZ: -1000 },
    centre: { x: 3600, z: -9200 },
    streamed: true,
  },
];

export const regionById = (id: RegionId) => REGIONS.find((r) => r.id === id)!;

export const inBounds = (b: Bounds, x: number, z: number, margin = 0) =>
  x >= b.minX - margin && x <= b.maxX + margin && z >= b.minZ - margin && z <= b.maxZ + margin;

/** The region whose bounds contain (x, z) — Cycloop Island first (it owns its square) — or null (open sea). */
export function regionAt(x: number, z: number): Region | null {
  for (const r of REGIONS) if (inBounds(r.bounds, x, z)) return r;
  return null;
}
