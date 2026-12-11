import { riverAt } from "../mainland";
import { CASTLE, COURTYARD_R, VILLAGES, type XZ } from "../mainlandLayout";
import { mapToWorld } from "../regions";
import { JUNCTIONS, type RouteRoadSpec } from "../routeRoads";

/**
 * Grand Tour roads (pure data; registered last in world/mainlandRoads.ts).
 *
 * The road network is one connected graph whose junctions all have an even
 * number of arms, so the whole of Cycloopia can be ridden in a single run
 * that uses every road exactly once (the Tour of Cycloopia: world/grandTour.ts
 * builds the circuit, routes/tour.ts rides it). Every odd junction left by the
 * earlier rounds is paired up here with a short, plausible road — a spur
 * turned into a loop, two nearby tees joined by a lane — and a few road ends
 * were re-attached so two odd tees became one crossroads (see the report in
 * docs/cycloopia-stack.md). Two tees on the same road within
 * `grandTour.MERGE_M` of each other count as one junction (a staggered
 * crossroads / a Y): the rider covers the few metres between them.
 *
 * Island (attach to the loop road by distance, the north road / farm gravel by place):
 *  - North Shore Lane: causeway end (C) → lagoon crossing end (C′), south of the north road.
 *  - Mill Lane: the harbour front's foot (loop road, south) north across the
 *    farm gravel to the north road's foot (loop road, west): two roads meeting
 *    at a crossroads on the gravel.
 * Mainland:
 *  - Brisa High Road: plateau road's west end → over the high ground north of
 *    Brisa → Ostrella (crossroads with the strade loop).
 *  - Calcavento High Road: Calcavento (crossroads with the strade loop) → north
 *    of the plateau road → the Cadence road by the plateau road's end.
 *  - Castle Ridge Road: the castle courtyard's postern gate down the ridge to
 *    Via Recta by the airfield lane (the castle stops being a dead end).
 *  - Vineyard Lane: Via Recta's end (winery lane) round the east of the
 *    vineyards down to the south coast road by the winery cobbles.
 *  - Sector Poggio: white gravel across the inside of the strade loop, from
 *    the airfield lane's end to the winery lane's end.
 *  - Weir Lane: a loop off the Ashcrown Foot road under the dam roads (over
 *    the river on its own bridge).
 *  - Mill Lane (town): valley road at Via Recta's start, over the river, across
 *    the canal towpath, up to the town bridge road by the towpath.
 *  - Saltmarsh Lane: Lagoon Road just east of B up between the strand and the
 *    dunes to the dune road / town bridge road junction.
 *  - Whitefall Lane: Wf (the Ashcrown back road's foot) down the slopes east
 *    of the Wf link to the Hollowpine road.
 */

const M = (mx: number, my: number): XZ => mapToWorld(mx, my);

export const GRAND_TOUR_ROADS = {
  northShore: "north-shore-lane",
  millSouth: "mill-lane-south",
  millNorth: "mill-lane-north",
  brisaHigh: "brisa-high-road",
  calcaventoHigh: "calcavento-high-road",
  castleRidge: "castle-ridge-road",
  vineyardLane: "vineyard-lane",
  poggio: "sector-poggio",
  weir: "weir-lane",
  townMillEast: "town-mill-lane-east",
  townMillWest: "town-mill-lane-west",
  saltmarsh: "saltmarsh-lane",
  whitefall: "whitefall-lane",
} as const;

const R = GRAND_TOUR_ROADS;

/** Junction places (world XZ). */
export const GRAND_TOUR_JUNCTIONS = {
  /** Mill Lane crosses the farm gravel (crossroads). */
  millGravel: M(510.5, 834),
  /** Town Mill Lane crosses the canal towpath (crossroads). */
  townMillTowpath: M(509.5, 646),
  /** Castle courtyard: the postern gate side (world angle of the ring point). */
  posternAngle: (38 * Math.PI) / 180,
};

/** River surface + deck clearance where a lane crosses it. */
function riverClearance(x: number, z: number): number {
  const r = riverAt(x, z, 60);
  if (!r || r.d > r.half + 18) return -Infinity;
  return r.water + 4.2;
}
/** A low canal-style bridge (the towpath runs right along the far bank: no room for ramps). */
function lowRiverClearance(x: number, z: number): number {
  const r = riverAt(x, z, 60);
  if (!r || r.d > r.half + 4) return -Infinity;
  return r.water + 1.6;
}
function riverWater(x: number, z: number): number | null {
  const r = riverAt(x, z, 60);
  return r && r.d < r.half + 6 ? r.water : null;
}

export function grandTourRoadSpecs(): RouteRoadSpec[] {
  const J = GRAND_TOUR_JUNCTIONS;
  const pa = J.posternAngle;
  const ring = (r: number): XZ => [CASTLE[0] + Math.cos(pa) * r, CASTLE[1] + Math.sin(pa) * r * 0.86];
  const lane = { style: "lane" as const, minElevation: 2.6, maxGrade: 0.1, smoothing: 90 };
  return [
    // --- Island ---------------------------------------------------------------
    {
      ...lane,
      id: R.northShore,
      name: "North Shore Lane",
      from: { edge: "north-road", at: [-93, -1163] },
      to: { edge: "north-road", at: [651, -1150] },
      via: [M(501, 776.5), M(510, 778), M(520, 778), M(526.5, 776)],
      smoothing: 70,
    },
    {
      ...lane,
      id: R.millSouth,
      name: "Mill Lane",
      from: { edge: "loop-road", s: JUNCTIONS.harbourEast },
      to: { edge: "farm-gravel", at: J.millGravel },
      via: [M(518.6, 851.5), M(520, 846.5), M(519.2, 841.5), M(516, 837.8), M(512.8, 835.2)],
      maxGrade: 0.13,
      smoothing: 60,
    },
    {
      ...lane,
      id: R.millNorth,
      name: "Mill Lane",
      from: { edge: "farm-gravel", at: J.millGravel },
      to: { edge: "loop-road", s: JUNCTIONS.northValley },
      via: [M(507.5, 832.8), M(502, 829.2), M(496, 825.3), M(490.6, 822)],
    },
    // --- Mainland ---------------------------------------------------------------
    {
      ...lane,
      id: R.brisaHigh,
      name: "Brisa High Road",
      from: { edge: "plateau-road", at: M(549.5, 467) },
      to: { edge: "plateau-road", at: VILLAGES[1] },
      via: [M(556, 460), M(572, 454), M(600, 456), M(630, 461), M(658, 468), M(676, 474), M(683, 479)],
      minElevation: 3,
      smoothing: 120,
    },
    {
      ...lane,
      id: R.calcaventoHigh,
      name: "Calcavento High Road",
      from: { edge: "plateau-road", at: VILLAGES[2] },
      to: { edge: "cadence-road", at: M(859.5, 419) },
      via: [M(763, 465), M(776, 453), M(798, 441), M(820, 429), M(842, 418)],
      minElevation: 3,
      smoothing: 120,
    },
    {
      id: R.castleRidge,
      name: "Castle Ridge Road",
      style: "cobble",
      from: { edge: "castle-courtyard", at: ring(COURTYARD_R) },
      to: { edge: "via-recta", at: M(618.7, 634.2) },
      via: [ring(COURTYARD_R + 40), ring(COURTYARD_R + 110), M(578, 605), M(590, 615), M(602, 624), M(611, 630)],
      minElevation: 3,
      maxGrade: 0.12,
      smoothing: 60,
      lead: 12,
    },
    {
      ...lane,
      id: R.vineyardLane,
      name: "Vineyard Lane",
      from: { edge: "winery-lane", at: M(726.2, 619.9) },
      to: { edge: "south-coast-road", at: M(714.9, 725) },
      via: [M(736, 621), M(748, 630), M(753, 650), M(752, 672), M(745, 695), M(732, 712)],
      minElevation: 3,
      smoothing: 100,
    },
    {
      id: R.poggio,
      name: "Sector Poggio",
      style: "strade",
      from: { edge: "strade-link-1", at: M(671, 556.1) },
      to: { edge: "strade-crete", at: M(727.2, 590.8) },
      via: [M(680, 557), M(693, 561), M(706, 569), M(718, 577), M(726, 584)],
      minElevation: 3,
      maxGrade: 0.12,
      smoothing: 80,
    },
    {
      ...lane,
      id: R.weir,
      name: "Weir Lane",
      from: { edge: "ashcrown-foot-road", at: M(553.1, 384.6) },
      to: { edge: "ashcrown-foot-road", at: M(585.6, 393) },
      via: [M(555, 392), M(562, 398), M(570, 401), M(578, 401.5), M(585, 399)],
      minAt: riverClearance,
      waterAt: riverWater,
      smoothing: 70,
    },
    {
      ...lane,
      id: R.townMillEast,
      name: "Mill Lane",
      from: { edge: "river-valley-road", at: M(531.2, 645.7) },
      to: { edge: "canal-towpath", at: J.townMillTowpath },
      via: [M(525, 646), M(518, 646), M(513.5, 646)],
      minAt: lowRiverClearance,
      waterAt: riverWater,
      smoothing: 60,
      lead: 12,
    },
    {
      ...lane,
      id: R.townMillWest,
      name: "Mill Lane",
      from: { edge: "canal-towpath", at: J.townMillTowpath },
      to: { edge: "town-farm-road", at: M(498.4, 612.1) },
      via: [M(505, 645.5), M(500.5, 641), M(498.5, 632), M(498, 622), M(498.3, 616.5)],
      smoothing: 70,
      lead: 12,
    },
    {
      ...lane,
      id: R.saltmarsh,
      name: "Saltmarsh Lane",
      from: { edge: "lagoon-road", at: M(373.5, 691.9) },
      to: { edge: "dune-road", at: M(427.8, 600.9) },
      via: [M(377, 685), M(384, 669), M(391, 648), M(401, 625), M(412, 608), M(420, 603)],
      smoothing: 110,
    },
    {
      ...lane,
      id: R.whitefall,
      name: "Whitefall Lane",
      from: { edge: "wf-link", at: M(457.5, 246.6) },
      to: { edge: "hollowpine-road", at: M(448.2, 397.4) },
      via: [M(465, 258), M(474, 285), M(479, 315), M(475, 345), M(464, 372), M(453, 388)],
      minElevation: 3,
      smoothing: 120,
    },
  ];
}
