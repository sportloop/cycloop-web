import { mapToWorld, MAP_UNIT } from "./regions";

/**
 * The mainland's plan, transcribed from docs/cycloopia-map.py (map pixels)
 * and placed in the world with `mapToWorld`. Terrain (world/mainland.ts),
 * roads (world/mainlandRoads.ts) and the kit sites (world/mainlandSites.ts)
 * all read these, so the volcano, the river, the castle hill and the roads
 * agree by construction. Pure data.
 */

export type XZ = [number, number];

const M = (mx: number, my: number): XZ => mapToWorld(mx, my);
const Ms = (pts: [number, number][]): XZ[] => pts.map(([x, y]) => M(x, y));
/** Map pixels → metres. */
export const px = (n: number) => n * MAP_UNIT;

/** Coastline (map `MAIN`), clockwise on the map. */
export const COAST = Ms([
  [400, 400], [425, 330], [445, 250], [480, 170], [545, 115], [625, 95], [705, 110], [775, 160], [810, 240], [815, 320],
  [870, 370], [925, 420], [955, 490], [945, 560], [905, 615], [845, 660], [790, 695], [700, 735], [600, 752], [520, 748],
  [450, 735], [395, 712], [362, 670], [354, 600], [352, 520], [356, 450],
]);

/** Map graph nodes (the planned junctions). C is on Cycloop Island (see mainlandRoads.ts). */
export const NODE = {
  A: M(372, 425),
  B: M(372, 692),
  D: M(540, 728),
  E: M(790, 688),
  V: M(595, 395),
  G: M(800, 342),
  F: M(880, 500),
  /** Mount Ashcrown summit (the climb road comes in a later round). */
  S: M(625, 222),
} as const;

/** Mount Ashcrown: summit, height and the massif's radii (m). */
export const VOLCANO = { x: NODE.S[0], z: NODE.S[1], height: 1450, rx: 1.1, rz: 0.95, crater: 300 };

/** River Cadence: source on Ashcrown's south flank → the lagoon west of D. */
export const RIVER = Ms([
  [606, 290], [592, 340], [574, 388], [556, 426], [530, 462], [514, 512], [505, 560], [509, 608], [511, 655], [505, 705], [498, 752],
]);

/** Saltwind Strand: dead straight on the beach (x = map 372). */
export const STRAND = { x: NODE.A[0], z0: NODE.A[1], z1: NODE.B[1] };

/** Market town square (start/finish of the rolling routes) and the castle above it. */
export const TOWN = M(533, 610);
export const CASTLE = M(563, 590);
/** Castle hill rise above the town (m) and the courtyard radius. */
export const CASTLE_RISE = 80;
export const COURTYARD_R = 46;

/** Three villages along the plateau road (sprint signs between them). */
export const VILLAGES = Ms([
  [602, 474],
  [684, 488],
  [762, 474],
]);
export const VILLAGE_NAMES = ["Brisa", "Ostrella", "Calcavento"];

/** Hilltop winery and its vineyard slopes (south-facing, above the coast road). */
export const WINERY = M(720, 652);

/**
 * Railway: Port Cadence station (terminus at grade on the city's western
 * edge, beside the coast road) → across the plateau, over the valley, to the
 * Saltwind halt (terminus just short of the dune road). Both ends are pinned
 * to the ground (world/terrain/gaps.ts); the steam train shuttles between them.
 */
export const RAILWAY = Ms([
  [862, 563], [848, 560], [820, 548], [760, 540], [700, 532], [640, 524], [590, 518], [540, 516], [500, 516], [460, 511], [436, 506],
]);

/** Where the railway crosses the strade road at grade (the rail bed is pinned to the ground here). */
export const LEVEL_CROSSING = M(675.86, 528.67);

/** Wind-farm ridge in the north-western foothills. */
export const WIND_RIDGE = Ms([
  [462, 356], [495, 342], [528, 332], [552, 326],
]);

/** Lava field: centreline down Ashcrown's south-east flank and its half width (m). */
export const LAVA = { line: Ms([[646, 248], [664, 290], [684, 330], [704, 370]]), half: px(11) };

/** Hot-springs village at the volcano's south-east foot. */
export const HOT_SPRINGS = M(742, 360);

/** Airfield runway: centre, heading (radians from +x towards +z), length / width (m). */
export const AIRFIELD = { centre: M(618, 585), angle: -1.25, length: 1000, width: 45 };

/** Port Cadence: city centre (flat plain) and the stadium / velodrome. */
export const CITY = M(882, 505);
export const STADIUM = M(926, 532);

/**
 * Port Cadence crit circuit: the downtown lap round the Vieux Port, the
 * market, the Old Town hill and the business district — its plan (and the
 * city's) lives in world/cadenceLayout.ts.
 */
export { CRIT_COURSE, CRIT_LOOP } from "./cadenceLayout";

/**
 * Causeway: from the strand's south end (B) round the mainland's south-west
 * shoulder, north of the highway islet, onto Cycloop Island's north road (C).
 * World XZ, B → C (excluding the ends).
 */
export const CAUSEWAY_VIA: XZ[] = [
  [-2930, -2700],
  // A gentle S (±55 m off the old arc, ~1.3 km wavelength) so the crossing
  // reads as built, not ruled: it swings round Gull Rock islet (mid-way) and
  // runs straight over the boat-channel arch (CAUSEWAY_ARCH).
  [-2834, -2470],
  [-2685, -2272],
  [-2501, -2109],
  [-2346, -1910],
  [-2166, -1725],
  [-1934, -1618],
  [-1680, -1581],
  [-1437, -1545],
  [-1199, -1460],
  [-959, -1365],
  [-709, -1346],
  [-458, -1349],
  [-280, -1290],
];

/** Lagoon bridge: from the island's north road (C′) across the lagoon to the mainland (towards D). World XZ. */
export const BRIDGE_VIA: XZ[] = [
  [664, -1215],
  [690, -1300],
  [740, -1500],
  [790, -1700],
  [830, -1880],
];

/**
 * Causeway dressing, placed off the causeway's centreline (CAUSEWAY_VIA):
 * terrain in world/mainland.ts (`causewayShallows`), props in
 * render/mainland/causeway. World XZ, metres.
 */
/** Boat channel through the embankment, carried on a humped stone arch: centre, road direction there, channel half width, deck height. */
export const CAUSEWAY_ARCH = { x: -2344, z: -1907, dir: [0.65, 0.76] as XZ, half: 12, deck: 6.4 };
/** Gull Rock: the islet half way across (road over its north side, lay-by, hut, beacon and jetty on the south). */
export const GULL_ROCK = { x: -1706, z: -1528, r: 72, top: 6 };
/** Small rocky islets (peak height `h` above the sea). */
export const CAUSEWAY_ISLETS: { x: number; z: number; r: number; h: number }[] = [
  { x: -2080, z: -1850, r: 22, h: 5 },
  { x: -1170, z: -1318, r: 18, h: 4 },
  { x: -865, z: -1571, r: 30, h: 7 },
  { x: -642, z: -1518, r: 14, h: 3 },
  { x: -2815, z: -2147, r: 12, h: 2.5 },
  { x: -2790, z: -2110, r: 9, h: 2 },
];
/** Sandbars just awash at low water: centre, half length / width, heading (radians from +x towards +z). */
export const CAUSEWAY_SANDBARS: { x: number; z: number; rx: number; rz: number; yaw: number }[] = [
  { x: -1221, z: -1586, rx: 140, rz: 22, yaw: 0.38 },
  { x: -789, z: -1258, rx: 120, rz: 18, yaw: 0.02 },
  { x: -2032, z: -1525, rx: 160, rz: 26, yaw: 0.36 },
];
/** Tidal flats off the mainland end: centre and radius. */
export const CAUSEWAY_FLATS = { x: -2850, z: -2480, r: 520 };
