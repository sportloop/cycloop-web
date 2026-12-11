import { riverAt, riverPoint } from "../mainland";
import { STRAND, type XZ } from "../mainlandLayout";
import type { RouteRoadSpec } from "../routeRoads";
import { CLIFFS, GORGE, getLake, gorgeRidge, sdLine } from "../terrain/features";

/**
 * Roads for the second batch of mainland features (planning: docs/cycloopia-stack.md):
 *
 *  - `gorgeValleyVia` — the river-valley road's middle, re-routed down onto a
 *    ledge on the east bank through Cadence Gorge (world/mainlandRoads.ts splices it in);
 *  - `southCoastVia` — the south coast road re-shaped onto the white cliffs
 *    (rolling over the downs ~110 m back from the edge, down to the fishing
 *    cove's harbour front and up again; spliced into the coast chain);
 *  - Dam Road: off the Ashcrown Foot road west of the river, up the canyon's
 *    west wall, across the reservoir dam's crest and down the east side back
 *    onto the same road east of the river (a loop: two tees);
 *  - Via Recta: a dead-straight, gently rolling Roman road across the
 *    plateau from the valley road (south of the market town) to the winery lane;
 *  - Saltings Boardwalk: off the lagoon road, a low timber boardwalk through
 *    the salt marsh and back onto the lagoon road (two tees);
 *  - Strand Pier: off Saltwind Strand at its midpoint, out over the sea, round
 *    a loop deck at the pier head and back onto the strand (two tees).
 *
 * Every road attaches at both ends. Node degrees touched: see the report in
 * `FEATURE_JUNCTIONS`' doc.
 */

export const FEATURE_ROADS = {
  dam: "dam-road",
  damWest: "dam-road-west",
  damCrest: "dam-crest",
  damEast: "dam-road-east",
  roman: "via-recta",
  boardwalk: "saltings-boardwalk",
  boardwalkWest: "saltings-lane-west",
  boardwalkDeck: "saltings-boardwalk-deck",
  boardwalkEast: "saltings-lane-east",
  pier: "strand-pier",
  pierIn: "strand-pier-in",
  pierDeck: "strand-pier-deck",
  pierOut: "strand-pier-out",
} as const;

const R = FEATURE_ROADS;

/** Strand midpoint (pier) and the pier's two tees on the strand. */
const STRAND_MID = (STRAND.z0 + STRAND.z1) / 2;
export const PIER = {
  /** Pier head loop centre (world XZ) and radius. */
  head: [STRAND.x - 300, STRAND_MID] as XZ,
  radius: 30,
  /** The two legs' z (north / south) and where the deck starts over the beach (x). */
  north: STRAND_MID - 22,
  south: STRAND_MID + 22,
  deckX: STRAND.x - 92,
};

/**
 * Junction places (world XZ) the routes refer to. Degrees: every feature road
 * adds two T-junctions (odd, like the other site roads): dam road ×2 on the
 * Ashcrown Foot road, Via Recta on the valley road + winery lane, the
 * boardwalk ×2 on the lagoon road, the pier ×2 on the strand. The valley /
 * coast re-routes keep their own junctions (D, the town, plateau west,
 * winery south) and their degrees.
 */
export const FEATURE_JUNCTIONS = {
  damWest: [1200, -10170] as XZ,
  damEast: [1965, -10000] as XZ,
  romanWest: [700, -4100] as XZ,
  romanEast: [5250, -4700] as XZ,
  boardwalkWest: [-1660, -2330] as XZ,
  /** Saltings Lane's east end: on along the lagoon's edge to the towpath's foot (crossroads; `MAINLAND_JUNCTIONS.towpathSouth`). */
  boardwalkEast: [-291, -2176] as XZ,
  /** The pier's two legs leave the strand 30 m apart: one (staggered) junction for the Grand Tour (world/grandTour.ts `MERGE_M`). */
  pierNorth: [STRAND.x, STRAND_MID - 15] as XZ,
  pierSouth: [STRAND.x, STRAND_MID + 15] as XZ,
  /** Strand: the TT start house (north end) and the timing gantries. */
  ttStart: [STRAND.x, STRAND.z0 + 160] as XZ,
};

/** Timing gantries along Saltwind Strand (world z), north → south: start house, split, finish. */
export const STRAND_GANTRIES = [STRAND.z0 + 160, STRAND.z0 + 160 + 2850, STRAND.z0 + 160 + 5700];

// ---------------------------------------------------------------------------
// Re-routes spliced into the lead's roads
// ---------------------------------------------------------------------------

/** River point + offset east of it (m) at arc length t. */
function bank(t: number, lat: number): XZ {
  const p = riverPoint(t);
  return [p.x + p.tz * lat, p.z - p.tx * lat];
}

/**
 * The valley road between the plateau junction and the market town: off the
 * valley side, under the railway viaduct, down onto the gorge ledge (east
 * bank) and out to the town. Replaces the old middle via points.
 */
export function gorgeValleyVia(): XZ[] {
  const out: XZ[] = [
    [783, -7383],
    [470, -7020],
  ];
  for (let t = GORGE.t0 - 170; t <= GORGE.t1 + 80; t += 150) out.push(bank(t, GORGE.roadLat));
  out.push([300, -5300]);
  return out;
}

/**
 * Is (x, z) on the gorge ledge (the valley road's stretch between the river
 * and the east wall where the walls stand full height)? The valley road
 * grades only its bed there (`RouteRoadSpec.ledgeAt`), so the east wall rises
 * straight off the road's edge instead of being cut back into a grassy slope.
 */
export function gorgeLedgeAt(x: number, z: number): boolean {
  if (gorgeRidge(x, z) < 0.5) return false;
  const r = riverAt(x, z, 80);
  if (!r || r.t < GORGE.t0 - 120 || r.t > GORGE.t1 + 60) return false;
  const lat = (x - r.x) * r.tz - (z - r.z) * r.tx;
  return lat > 0 && lat < GORGE.eastWall;
}

/**
 * The south coast road between D and E along the clifftop: every ~320 m at a
 * set distance back from the (cove-adjusted) shore; in the cove it comes down
 * to the harbour front. The first point is where the Lagoon Road section ends.
 */
export function southCoastVia(): XZ[] {
  const out: XZ[] = [[1833, -1993]];
  for (let x = 2150; x <= 6350; x += 320) {
    const cove = 1 - Math.min(1, Math.max(0, (Math.abs(x - CLIFFS.cove.x) - 120) / 380));
    const sd = CLIFFS.roadSd - 52 * cove;
    out.push([x, sdLine(x, sd)]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Feature roads
// ---------------------------------------------------------------------------

export function featureRoadSpecs(naturalHeight: (x: number, z: number) => number): RouteRoadSpec[] {
  const J = FEATURE_JUNCTIONS;
  const L = getLake();
  const ax = (o: number): XZ => [L.centre[0] + L.across[0] * o, L.centre[1] + L.across[1] * o];
  // Where the canyon wall (east +1 / west −1 of the river) reaches `target` m at arc length t.
  const contour = (t: number, side: -1 | 1, target: number): XZ => {
    let o = 20;
    while (o < 600) {
      const [x, z] = bank(t, side * o);
      if (naturalHeight(x, z) >= target) break;
      o += 3;
    }
    return bank(t, side * (o + 4));
  };
  const crestEnd = (side: -1 | 1) => {
    let o = 20;
    while (o < L.half + 40 && naturalHeight(...ax(side * o)) < L.crest - 0.2) o += 2;
    return side * o;
  };
  const cw = crestEnd(-1);
  const ce = crestEnd(1);
  // Approaches: along the walls downstream, descending gently (contour of a falling design line).
  const westDrops = [12, 8, 4.5, 1.5];
  const eastDrops = [1.5, 7, 15, 23];
  const damVia: XZ[] = [
    [1330, -10300],
    ...[800, 520, 280, 90].map((dt, k) => contour(L.t + dt, -1, L.crest - westDrops[k])),
    ax(cw),
    ax(cw * 0.5),
    ax(0),
    ax(ce * 0.5),
    ax(ce),
    ...[90, 280, 520, 800].map((dt, k) => contour(L.t + dt, 1, L.crest - eastDrops[k])),
    [1990, -10230],
  ];

  // Via Recta: collinear points between its two tees.
  const [rx0, rz0] = J.romanWest;
  const [rx1, rz1] = J.romanEast;
  const romanVia: XZ[] = [];
  const RN = 10;
  for (let k = 1; k < RN; k += 1) {
    const f = 0.03 + (0.94 * k) / RN;
    romanVia.push([rx0 + (rx1 - rx0) * f, rz0 + (rz1 - rz0) * f]);
  }

  // Pier: out along the north leg, round the head, back along the south leg.
  const [hx, hz] = PIER.head;
  const head: XZ[] = [];
  for (const deg of [-55, -100, -145, 180, 145, 100, 55]) {
    const a = (deg * Math.PI) / 180;
    head.push([hx + Math.cos(a) * PIER.radius, hz + Math.sin(a) * PIER.radius]);
  }
  const pierVia: XZ[] = [
    [STRAND.x - 30, PIER.north + 1],
    [PIER.deckX, PIER.north],
    [hx + 120, PIER.north],
    [hx + 50, PIER.north],
    ...head,
    [hx + 50, PIER.south],
    [hx + 120, PIER.south],
    [PIER.deckX, PIER.south],
    [STRAND.x - 30, PIER.south - 1],
  ];
  const pierDeckFrom = 1;
  const pierDeckTo = pierVia.length - 2;

  return [
    {
      id: R.dam,
      name: "Dam Road",
      style: "lane",
      from: { edge: "ashcrown-foot-road", at: J.damWest },
      to: { edge: "ashcrown-foot-road", at: J.damEast },
      via: damVia,
      sections: [
        { id: R.damWest, name: "Dam Road", style: "lane", to: 5 },
        { id: R.damCrest, name: "Ashcrown Dam", style: "lane", to: 9 },
        { id: R.damEast, name: "Dam Road", style: "lane" },
      ],
      // The crest is the dam embankment's top (world/terrain/features.ts): the profile just follows the ground.
      minElevation: 3,
      maxGrade: 0.09,
      smoothing: 90,
      lead: 16,
    },
    {
      id: R.roman,
      name: "Via Recta",
      style: "route",
      from: { edge: "river-valley-road", at: J.romanWest },
      to: { edge: "winery-road", at: J.romanEast },
      via: romanVia,
      minElevation: 3,
      maxGrade: 0.07,
      smoothing: 200,
      lead: 30,
    },
    {
      id: R.boardwalk,
      name: "Saltings Boardwalk",
      style: "lane",
      from: { edge: "lagoon-road", at: J.boardwalkWest },
      to: { edge: "lagoon-road", at: J.boardwalkEast },
      via: [
        [-1625, -2240],
        [-1580, -2160],
        [-1500, -2060],
        [-1340, -1975],
        [-1150, -1945],
        [-960, -1960],
        [-820, -2030],
        [-745, -2110],
        [-700, -2135],
        [-600, -2120],
        [-480, -2112],
        [-370, -2120],
        [-318, -2140],
      ],
      sections: [
        { id: R.boardwalkWest, name: "Saltings Lane", style: "lane", to: 1 },
        {
          id: R.boardwalkDeck,
          name: "Saltings Boardwalk",
          style: "bridge-wood",
          to: 7,
        },
        { id: R.boardwalkEast, name: "Saltings Lane", style: "lane" },
      ],
      minElevation: 1.2,
      // A low deck ~1 m over the flats and creeks.
      minAt: (x, z) => (naturalHeight(x, z) < 1.4 ? 1.85 : -Infinity),
      maxGrade: 0.06,
      smoothing: 40,
      lead: 12,
    },
    {
      id: R.pier,
      name: "Strand Pier",
      style: "lane",
      from: { edge: "west-road", at: J.pierNorth },
      to: { edge: "west-road", at: J.pierSouth },
      via: pierVia,
      sections: [
        { id: R.pierIn, name: "Strand Pier", style: "lane", to: pierDeckFrom },
        {
          id: R.pierDeck,
          name: "Strand Pier",
          style: "bridge-wood",
          to: pierDeckTo,
        },
        { id: R.pierOut, name: "Strand Pier", style: "lane" },
      ],
      minElevation: 2.6,
      // Deck ~4.2 m over the sea, ramping up gently across the beach.
      minAt: (x, z) => (naturalHeight(x, z) < 0.3 ? 4.2 : -Infinity),
      maxGrade: 0.06,
      smoothing: 30,
      lead: 10,
    },
  ];
}
