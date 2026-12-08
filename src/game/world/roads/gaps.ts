import { AIRFIELD, type XZ } from "../mainlandLayout";
import { mapToWorld } from "../regions";
import type { RouteRoadSpec } from "../routeRoads";

/**
 * Roads for the mainland gaps pass (pure data; registered in
 * world/mainlandRoads.ts):
 *
 *  - `lagoonRoadLeadVia` — the coast road's first control points out of B.
 *    It used to leave B at ~37° to the causeway, so riding the causeway onto
 *    the lagoon road (Causeway to Castle) was a 143° hairpin. Now it leaves
 *    square to the strand / causeway (heading due east) and swings onto its
 *    old line 700 m on: every turn at B is a ~90–105° T-junction turn.
 *  - Airfield Lane: off Via Recta (the Roman road), north along the
 *    airfield's east side past its gate (the kit's club drive), on to the
 *    strade loop south of the level crossing. Two tees (odd, like the other
 *    site roads): Via Recta at `GAPS_JUNCTIONS.airfieldSouth`, the strade
 *    loop at `GAPS_JUNCTIONS.airfieldNorth`.
 */

const M = (mx: number, my: number): XZ => mapToWorld(mx, my);

export const GAPS_ROADS = {
  airfieldLane: "airfield-lane",
} as const;

/** Airfield strip frame: `u` along the runway from its south end, `v` east of it (the road side). */
const AX = Math.cos(AIRFIELD.angle);
const AZ = Math.sin(AIRFIELD.angle);
const START: XZ = [AIRFIELD.centre[0] - (AX * AIRFIELD.length) / 2, AIRFIELD.centre[1] - (AZ * AIRFIELD.length) / 2];
/** Lane centreline offset from the runway centreline (m): the airfield kit's `roadOffset` (hangar + club house fit between strip and fence). */
export const AIRFIELD_ROAD_OFFSET = 88;
const strip = (u: number, v: number): XZ => [START[0] + AX * u - AZ * v, START[1] + AZ * u + AX * v];

/** Junction places (world XZ). */
export const GAPS_JUNCTIONS = {
  /** Airfield Lane off Via Recta, ~700 m south of the runway. */
  airfieldSouth: [2770, -4372] as XZ,
  /** Airfield Lane onto the strade loop (link between sectors Ostrella and Crete). */
  airfieldNorth: M(671.5, 556),
  /** The airfield gate (club drive) on the lane. */
  airfieldGate: strip(330, AIRFIELD_ROAD_OFFSET),
};

/** Coast road control points between B and its old line (replace the single `M(398, 712)`). */
export function lagoonRoadLeadVia(): XZ[] {
  return [M(388, 692), M(408, 714.5)];
}

export function gapsRoadSpecs(): RouteRoadSpec[] {
  const J = GAPS_JUNCTIONS;
  const side = (u: number) => strip(u, AIRFIELD_ROAD_OFFSET);
  return [
    {
      id: GAPS_ROADS.airfieldLane,
      name: "Airfield Lane",
      style: "lane",
      from: { edge: "via-recta", at: J.airfieldSouth },
      to: { edge: "strade-loop", at: J.airfieldNorth },
      via: [[2730, -4640], side(-90), side(120), side(330), side(560), side(800), side(1060), [3180, -6170], [3560, -6230]],
      minElevation: 3,
      maxGrade: 0.1,
      smoothing: 90,
    },
  ];
}
