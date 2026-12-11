import {
  BRIDGE_VIA,
  CASTLE,
  CAUSEWAY_VIA,
  COURTYARD_R,
  CRIT_LOOP,
  NODE,
  STRAND,
  TOWN,
  VILLAGES,
  WINERY,
  type XZ,
} from "./mainlandLayout";
import { causewayChannelAt, causewayDeckAt, channelHalf, riverAt, riverPoint, RIVER_LENGTH } from "./mainland";
import { mapToWorld } from "./regions";
import { NORTH_ROAD, type RouteRoadSpec } from "./routeRoads";
import { cadenceRoadSpecs, critSurfaceAt } from "./roads/cadence";
import { featureRoadSpecs, gorgeLedgeAt, gorgeValleyVia, southCoastVia } from "./roads/features";
import { ashcrownRoadSpecs } from "./roads/ashcrown";
import { gapsRoadSpecs, lagoonRoadLeadVia } from "./roads/gaps";
import { hollowpineRoadSpecs } from "./roads/hollowpine";
import { grandTourRoadSpecs } from "./roads/grandTour";
import { spokesChain, spokesDeckAt } from "./roads/spokes";

/**
 * The mainland's road graph (planning map: docs/cycloopia-map.py) plus the
 * two crossings from Cycloop Island, as route-road specs (world/routeRoads.ts)
 * so they share the island's junction, grading and rendering machinery.
 *
 * Long roads are *chains*: one centreline + profile cut into sections with
 * their own style (Saltwind Strand and the causeway inside the west road, the
 * lagoon bridge inside its approach, white-gravel sectors between asphalt
 * links…). Junctions are T-junctions (`from` / `to` on another edge); a map
 * node with four roads is two tees on opposite sides at the same spot.
 *
 * Map nodes and their degree (planned / this round):
 *  - A (4 / 4): west road through, dune road, the Hollowpine suspension bridge (world/roads/hollowpine.ts).
 *  - B (4 / 4): west road through (strand → causeway), lagoon road (+ dune road just east).
 *  - C (4 / 4): Cycloop Island's north road through, causeway (C) and lagoon bridge (C′, 650 m east).
 *  - D (4 / 4): coast road through, river-valley road (north) × lagoon bridge (south).
 *  - E (2 / 2): coast road through: South Coast Road in, Spokes Road out (world/roads/spokes.ts).
 *  - V (4 / 3): west road through, river-valley road; the Ashcrown climb comes later.
 *  - G (2 / 2): bend of the west road.
 *  - F (4 / 4): Port Cadence crit loop with the west road and the coast chain's end (back from The Spokes).
 * Temporarily odd this round: A, V (fixed by the suspension bridge and the
 * Ashcrown climb). The coast road's old provisional E–F link is gone: the
 * chain now runs E → The Spokes (islets + bridges) → F, so E and F stay
 * even. Site roads add their own T-junctions (castle,
 * plateau, strade, winery, towpath, farm road) — see `SITE_JUNCTIONS`.
 */

const M = (mx: number, my: number): XZ => mapToWorld(mx, my);

// --- Edge / chain ids ---------------------------------------------------------

export const MAINLAND_ROADS = {
  crit: "cadence-crit",
  /** Chain F → G → V → A → B → C. */
  west: "west-road",
  cadenceRoad: "cadence-road",
  ashcrownFoot: "ashcrown-foot-road",
  hollowpineRoad: "hollowpine-road",
  strand: "saltwind-strand",
  causeway: "causeway",
  /** Chain B → D → E → F. */
  coast: "coast-road",
  lagoonRoad: "lagoon-road",
  southCoast: "south-coast-road",
  cadenceCoast: "cadence-coast-road",
  valley: "river-valley-road",
  /** Chain C′ → D. */
  lagoon: "lagoon-crossing",
  lagoonApproach: "lagoon-approach",
  lagoonBridge: "lagoon-bridge",
  lagoonNorth: "lagoon-north",
  dune: "dune-road",
  courtyard: "castle-courtyard",
  castleClimb: "castle-climb",
  farmRoad: "town-farm-road",
  towpath: "canal-towpath",
  plateau: "plateau-road",
  /** Chain V1 → V2 (three white-gravel sectors). */
  strade: "strade-loop",
  stradeOne: "strade-ostrella",
  stradeLinkOne: "strade-link-1",
  stradeTwo: "strade-crete",
  stradeLinkTwo: "strade-link-2",
  stradeThree: "strade-cipressi",
  /** Chain coast road → winery → strade loop. */
  winery: "winery-road",
  wineryClimb: "winery-climb",
  wineryLane: "winery-lane",
} as const;

const R = MAINLAND_ROADS;

/** Junction places (world XZ) the routes refer to. */
export const MAINLAND_JUNCTIONS = {
  /** West road meets the crit loop (north side of it). */
  critNorth: M(879, 481),
  /** Coast road meets the crit loop (south side). */
  critSouth: M(884, 519),
  /** C: causeway onto Cycloop Island's north road. */
  causewayC: [-95, -1168] as XZ,
  /** C′: lagoon bridge off the north road. */
  bridgeC: [651, -1152] as XZ,
  A: NODE.A,
  B: NODE.B,
  D: NODE.D,
  E: NODE.E,
  V: NODE.V,
  G: NODE.G,
  /** Dune road onto the coast road east of B, opposite the saltings lane (crossroads; `FEATURE_JUNCTIONS.boardwalkWest`). */
  duneSouth: [-1660, -2330] as XZ,
  /** Market town square on the valley road (castle climb east, farm road west). */
  town: TOWN,
  /** Castle climb onto the courtyard loop. */
  courtyard: [CASTLE[0] - COURTYARD_R * 0.72, CASTLE[1] + COURTYARD_R * 0.69] as XZ,
  /** Plateau road off the valley road / onto the Cadence road. */
  plateauWest: M(548, 467),
  plateauEast: M(852, 424),
  /** Strade loop ends on the plateau road (villages 2 and 3). */
  stradeWest: VILLAGES[1],
  stradeEast: VILLAGES[2],
  /** Winery road: off the coast road, onto the strade loop. */
  winerySouth: M(712, 721),
  wineryNorth: M(727, 590),
  /** Farm road onto the dune road. */
  farmWest: M(424, 600),
  /** Towpath ends: off the farm road west of the town bridge, onto the lagoon road. */
  towpathNorth: M(500, 612),
  towpathSouth: M(489, 727),
};

/** T-junctions added by site roads this round (each odd until the network grows): see the report. */
export const SITE_JUNCTIONS = [
  "town (valley road: castle climb + farm road = crossroads, even)",
  "castle courtyard (lollipop: climb onto the loop, odd)",
  "farm road / dune road (odd)",
  "towpath ends (2, odd)",
  "plateau road ends (2, odd)",
  "strade loop ends at villages 2 and 3 (odd)",
  "winery road ends (coast road, strade loop: odd)",
];

// --- Helpers ------------------------------------------------------------------

/** Water level under a road point: the sea (0) where the ground is below it, or the river's surface. */
function waterAt(x: number, z: number): number | null {
  const r = riverAt(x, z, 60);
  if (r && r.d < r.half + 6) return r.water;
  return null;
}
/** Deck clearance over the river channel. */
function riverClearance(x: number, z: number): number {
  const r = riverAt(x, z, 60);
  if (!r || r.d > r.half + 18) return -Infinity;
  return r.water + 4.2;
}

/** Points along the river's west bank (towpath) between two arc lengths. */
function towpathLine(t0: number, t1: number, step: number): XZ[] {
  const out: XZ[] = [];
  const n = Math.max(2, Math.round((t1 - t0) / step));
  for (let k = 0; k <= n; k += 1) {
    const t = t0 + ((t1 - t0) * k) / n;
    const p = riverPoint(t);
    const off = channelHalf(t / RIVER_LENGTH) + 15;
    // Flowing south, the west bank is to the right of travel: (−tz, tx).
    out.push([p.x - p.tz * off, p.z + p.tx * off]);
  }
  return out;
}

/** Arc length of the river nearest a world point. */
function riverT(p: XZ) {
  return riverAt(p[0], p[1], 3000)!.t;
}

// --- Specs ----------------------------------------------------------------------

export function mainlandRoadSpecs(naturalHeight: (x: number, z: number) => number): RouteRoadSpec[] {
  const J = MAINLAND_JUNCTIONS;
  const strandIn: XZ = [STRAND.x, STRAND.z0 + 60];
  const strandOut: XZ = [STRAND.x, STRAND.z1 - 60];
  // Town bridge over the river and the towpath's run down the west bank.
  const tTown = riverT([TOWN[0] - 600, TOWN[1]]);
  const tMouth = riverT(J.towpathSouth);
  const tow = towpathLine(tTown + 140, tMouth - 160, 160);
  const coastCliffs = southCoastVia();
  const bLead = lagoonRoadLeadVia();
  const spokes = spokesChain(3 + bLead.length + coastCliffs.length);

  return [
    {
      id: R.crit,
      name: "Port Cadence Crit",
      style: "route",
      closed: true,
      via: CRIT_LOOP,
      // The cobbled pavé on the east street (drawn by the crit kit).
      surfaceOverride: critSurfaceAt,
      minElevation: 3,
      smoothing: 60,
      waterAt,
    },
    {
      // F → G → V → A → B → C: the Cadence road up to the volcano's foot, west
      // along it to the Hollowpine corner, Saltwind Strand and the causeway.
      id: R.west,
      name: "West Road",
      style: "route",
      from: { edge: R.crit, at: J.critNorth },
      to: { edge: NORTH_ROAD, at: J.causewayC },
      via: [
        M(872, 455), // 0
        M(860, 420),
        M(842, 388),
        NODE.G, // 3
        M(760, 378),
        M(690, 398),
        M(640, 400),
        NODE.V, // 7
        M(540, 383),
        M(490, 390),
        M(430, 402),
        NODE.A, // 11
        strandIn,
        strandOut,
        NODE.B, // 14
        ...CAUSEWAY_VIA,
      ],
      sections: [
        { id: R.cadenceRoad, name: "Cadence Road", style: "route", to: 3 },
        { id: R.ashcrownFoot, name: "Ashcrown Foot Road", style: "route", to: 8 },
        { id: R.hollowpineRoad, name: "Hollowpine Road", style: "route", to: 12 },
        { id: R.strand, name: "Saltwind Strand", style: "route", to: 15 },
        { id: R.causeway, name: "The Causeway", style: "causeway" },
      ],
      minElevation: 2.6,
      // The causeway humps over its boat channel on a stone arch (a deck span: no embankment there).
      minAt: (x, z) => Math.max(riverClearance(x, z), causewayDeckAt(x, z)),
      waterAt: (x, z) => waterAt(x, z) ?? causewayChannelAt(x, z),
      maxGrade: 0.1,
      smoothing: 160,
    },
    {
      // B → D → E along the south coast, over The Spokes' bridges and islets to F (world/roads/spokes.ts).
      id: R.coast,
      name: "Coast Road",
      style: "route",
      from: { edge: R.west, at: NODE.B },
      to: { edge: R.crit, at: J.critSouth },
      via: [
        // Leaves B square to the strand / causeway (no hairpin onto the causeway): world/roads/gaps.ts.
        ...bLead,
        M(440, 724),
        M(480, 728),
        NODE.D, // 3
        // Clifftop road over the white cliffs and the fishing cove (world/roads/features.ts).
        ...coastCliffs,
        NODE.E, // 3 + bLead.length + coastCliffs.length
        ...spokes.via,
      ],
      sections: [
        { id: R.lagoonRoad, name: "Lagoon Road", style: "route", to: 3 + bLead.length },
        { id: R.southCoast, name: "South Coast Road", style: "route", to: 3 + bLead.length + coastCliffs.length },
        ...spokes.sections,
      ],
      minElevation: 2.6,
      minAt: (x, z) => Math.max(riverClearance(x, z), spokesDeckAt(x, z)),
      waterAt,
      maxGrade: 0.1,
      smoothing: 140,
    },
    {
      // V → town → D down the east bank of the river.
      id: R.valley,
      name: "River Valley Road",
      style: "route",
      from: { edge: R.west, at: NODE.V },
      to: { edge: R.coast, at: NODE.D },
      // Through Cadence Gorge on the east-bank ledge (world/roads/features.ts).
      via: [M(580, 420), M(560, 448), J.plateauWest, ...gorgeValleyVia(), TOWN, M(531, 650), M(534, 690), M(538, 712)],
      // On the gorge ledge only the road bed is graded (the east wall stays a wall).
      ledgeAt: gorgeLedgeAt,
      minElevation: 2.6,
      minAt: riverClearance,
      waterAt,
      maxGrade: 0.09,
      smoothing: 160,
    },
    {
      // C′ → D: down the island's cliff road, the wooden bridge across the lagoon, up to D.
      id: R.lagoon,
      name: "Lagoon Crossing",
      style: "lane",
      from: { edge: NORTH_ROAD, at: J.bridgeC },
      to: { edge: R.coast, at: NODE.D },
      via: [...BRIDGE_VIA, M(540, 742)],
      sections: [
        { id: R.lagoonApproach, name: "Lagoon Crossing", style: "lane", to: 1 },
        { id: R.lagoonBridge, name: "Lagoon Bridge", style: "bridge-wood", to: 3 },
        { id: R.lagoonNorth, name: "Lagoon Crossing", style: "lane" },
      ],
      minElevation: 2.6,
      // Deck ~5 m over the lagoon, ramping down to the shore roads.
      minAt: (x, z) => (naturalHeight(x, z) < -0.3 ? 5.2 : -Infinity),
      maxGrade: 0.09,
      smoothing: 80,
      lead: 10,
    },
    {
      id: R.dune,
      name: "Dune Road",
      style: "lane",
      from: { edge: R.west, at: NODE.A },
      to: { edge: R.coast, at: J.duneSouth },
      via: [M(392, 448), M(420, 482), M(432, 540), M(428, 600), M(410, 648), M(411, 690), M(421, 709)],
      minElevation: 2.6,
      waterAt,
      maxGrade: 0.08,
      smoothing: 100,
    },
    {
      id: R.courtyard,
      name: "Castle Courtyard",
      style: "cobble",
      closed: true,
      via: Array.from({ length: 8 }, (_, k): XZ => {
        const a = (k / 8) * Math.PI * 2;
        return [CASTLE[0] + Math.cos(a) * COURTYARD_R, CASTLE[1] + Math.sin(a) * COURTYARD_R * 0.86];
      }),
      minElevation: 3,
      smoothing: 40,
      maxGrade: 0.06,
    },
    {
      // Cobbled climb from the town square up through the walls and the gate.
      id: R.castleClimb,
      name: "Castle Cobbles",
      style: "cobble",
      from: { edge: R.valley, at: TOWN },
      to: { edge: R.courtyard, at: J.courtyard },
      via: (() => {
        const dx = CASTLE[0] - TOWN[0];
        const dz = CASTLE[1] - TOWN[1];
        const L = Math.hypot(dx, dz);
        const ux = dx / L;
        const uz = dz / L;
        // Gentle S-bends either side of the straight line.
        const pts: XZ[] = [];
        for (const [f, o] of [
          [0.13, 30],
          [0.33, -45],
          [0.55, 35],
          [0.75, -25],
          [0.87, 0],
        ] as const) {
          const d = 30 + (L - COURTYARD_R - 60) * f;
          pts.push([TOWN[0] + ux * d - uz * o, TOWN[1] + uz * d + ux * o]);
        }
        return pts;
      })(),
      minElevation: 3,
      maxGrade: 0.13,
      smoothing: 50,
      lead: 12,
    },
    {
      // West from the town square over the town bridge to the dune road.
      id: R.farmRoad,
      name: "Town Bridge Road",
      style: "lane",
      from: { edge: R.valley, at: TOWN },
      to: { edge: R.dune, at: J.farmWest },
      via: [M(522, 611), M(510, 612), M(497, 612), M(470, 608), M(445, 602)],
      minElevation: 2.6,
      minAt: riverClearance,
      waterAt,
      maxGrade: 0.08,
      smoothing: 80,
    },
    {
      id: R.towpath,
      name: "Canal Towpath",
      style: "towpath",
      from: { edge: R.farmRoad, at: J.towpathNorth },
      to: { edge: R.lagoonRoad, at: J.towpathSouth },
      via: tow,
      minElevation: 1.5,
      maxGrade: 0.06,
      smoothing: 120,
      lead: 10,
    },
    {
      // Across the plateau through the three villages to the Cadence road.
      id: R.plateau,
      name: "Plateau Road",
      style: "route",
      from: { edge: R.valley, at: J.plateauWest },
      to: { edge: R.west, at: J.plateauEast },
      via: [M(572, 468), VILLAGES[0], M(640, 482), VILLAGES[1], M(724, 484), VILLAGES[2], M(800, 458), M(830, 438)],
      minElevation: 3,
      waterAt,
      maxGrade: 0.1,
      smoothing: 140,
    },
    {
      // Strade bianche: three white-gravel sectors (asphalt links between) looping south of the villages.
      id: R.strade,
      name: "Strade Loop",
      style: "strade",
      from: { edge: R.plateau, at: J.stradeWest },
      to: { edge: R.plateau, at: J.stradeEast },
      via: [M(680, 506), M(676, 528), M(670, 550), M(680, 574), M(700, 588), M(726, 591), M(748, 580), M(758, 560), M(763, 535), M(764, 505)],
      sections: [
        { id: R.stradeOne, name: "Sector Ostrella", style: "strade", to: 2 },
        { id: R.stradeLinkOne, name: "Strade Loop", style: "lane", to: 4 },
        { id: R.stradeTwo, name: "Sector Crete", style: "strade", to: 6 },
        { id: R.stradeLinkTwo, name: "Strade Loop", style: "lane", to: 7 },
        { id: R.stradeThree, name: "Sector Cipressi", style: "strade" },
      ],
      minElevation: 3,
      maxGrade: 0.12,
      smoothing: 80,
    },
    {
      // Off the coast road, cobbled up through the vineyards to the winery, on to the strade loop.
      id: R.winery,
      name: "Winery Road",
      style: "lane",
      from: { edge: R.coast, at: J.winerySouth },
      to: { edge: R.strade, at: J.wineryNorth },
      via: [M(715, 704), M(712, 686), M(719, 672), M(716, 660), [WINERY[0], WINERY[1] + 20], M(724, 634), M(727, 612)],
      sections: [
        { id: R.wineryClimb, name: "Winery Cobbles", style: "cobble", to: 4 },
        { id: R.wineryLane, name: "Winery Road", style: "lane" },
      ],
      minElevation: 3,
      maxGrade: 0.13,
      smoothing: 60,
    },
    // Port Cadence streets: boulevard, harbour road, velodrome loop, pier (world/roads/cadence.ts).
    ...cadenceRoadSpecs(),
    // Gorge, dam road, Via Recta, saltings boardwalk, strand pier (world/roads/features.ts).
    ...featureRoadSpecs(naturalHeight),
    // Mount Ashcrown: summit climb from V, back road to Wf, Wf link (world/roads/ashcrown.ts).
    ...ashcrownRoadSpecs(),
    // Airfield Lane: Via Recta → past the airfield gate → strade loop (world/roads/gaps.ts).
    ...gapsRoadSpecs(),
    // Hollowpine: Narrows Bridge from Wf, the island's roads, the suspension bridge to A (world/roads/hollowpine.ts).
    ...hollowpineRoadSpecs(naturalHeight),
    // Grand Tour: the lanes that make every junction even (world/roads/grandTour.ts).
    ...grandTourRoadSpecs(),
  ];
}
