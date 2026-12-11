import type { World } from "../../../world/island";
import { HOLLOWPINE_JUNCTIONS as HJ, HOLLOWPINE_ROADS as HR } from "../../../world/roads/hollowpine";
import { CHAIRLIFT, FALLS, HP, LAKES, lakeById } from "../../../world/terrain/hollowpine";
import type { MainlandKitFactory } from "../../mainlandKits";
import type { XZ } from "./common";
import { fallsSteps } from "./falls";
import { lakeSteps } from "./lakes";
import { loggingSteps } from "./logging";
import { signageSteps, type Fingerpost, type RouteBoard } from "./signage";
import { chairliftSteps, villageSteps } from "./village";

/**
 * Hollowpine's dressing kits (the bridges are in ./bridges.ts):
 *  - hollowpine:lake:<id>   still water, jetties, canoes (+ a boathouse on Pine Lake);
 *  - hollowpine:falls       the Pine Lake falls, plunge pool, streams, boulders;
 *  - hollowpine:village     chalets, church, café + square round the H2 crossroads;
 *  - hollowpine:chairlift   the summer chairlift up Hollow Fell (moving chairs);
 *  - hollowpine:logging     sawmill yard, trailside log piles, the clear-cut;
 *  - hollowpine:signs       junction fingerposts, village and route boards.
 */

/** Distance from (x, z) to the nearest of a point set. */
function pointsDist(pts: readonly XZ[]) {
  return (x: number, z: number) => {
    let d = Infinity;
    for (const [px, pz] of pts) d = Math.min(d, Math.hypot(px - x, pz - z));
    return d;
  };
}

/** Samples of road edges every `every`-th point (for kit distance). */
function edgeSamples(world: World, ids: readonly string[], every = 6): XZ[] {
  const out: XZ[] = [];
  for (const id of ids) {
    const e = world.roads.edges.find((r) => r.id === id);
    if (!e) continue;
    for (let i = 0; i < e.line.count; i += every) out.push([e.line.xs[i], e.line.zs[i]]);
  }
  return out;
}

export function hollowpineDressingKits(world: World): MainlandKitFactory[] {
  if (!world.roads.edges.some((e) => e.id === HR.pinewood)) return [];
  const roadDist = (x: number, z: number) => world.traffic.edgeDistance(x, z, 60);
  const out: MainlandKitFactory[] = [];

  const DRESS: Record<string, { jetties: number; boathouse: boolean; view: number }> = {
    "hollow-water": { jetties: 2, boathouse: true, view: 3600 },
    "pine-lake": { jetties: 1, boathouse: true, view: 2600 },
    "mirror-tarn": { jetties: 1, boathouse: false, view: 1500 },
  };
  for (const lake of LAKES) {
    const d = DRESS[lake.id] ?? { jetties: 1, boathouse: false, view: 1500 };
    out.push({
      id: `hollowpine:lake:${lake.id}`,
      at: { x: lake.x, z: lake.z },
      reach: Math.max(lake.rx, lake.rz) * 1.2,
      view: d.view,
      build: (ctx) => lakeSteps(ctx, { lake, jetties: d.jetties, boathouse: d.boathouse, roadDist }),
    });
  }

  {
    const top = FALLS.upper[0];
    const end = FALLS.lower[FALLS.lower.length - 1];
    out.push({
      id: "hollowpine:falls",
      at: { x: (top[0] + end[0]) / 2, z: (top[1] + end[1]) / 2 },
      reach: Math.hypot(top[0] - end[0], top[1] - end[1]) / 2 + 40,
      view: 2400,
      build: (ctx) => fallsSteps(ctx),
    });
  }

  const villageRoads = [HR.pinewood, HR.logging, HR.shore, HR.lakeTrack];
  out.push({
    id: "hollowpine:village",
    at: { x: HP.H2[0] + 30, z: HP.H2[1] + 30 },
    reach: 270,
    view: 2400,
    build: (ctx) => villageSteps(ctx, { world, roads: villageRoads, roadDist }),
  });

  {
    const [ax, az] = CHAIRLIFT.bottom;
    const [bx, bz] = CHAIRLIFT.top;
    out.push({
      id: "hollowpine:chairlift",
      at: { x: (ax + bx) / 2, z: (az + bz) / 2 },
      reach: Math.hypot(bx - ax, bz - az) / 2 + 20,
      view: 2400,
      build: (ctx) => chairliftSteps(ctx),
    });
  }

  {
    const trail = [HR.logging, HR.lakeTrack];
    const pts = [...edgeSamples(world, trail), HP.clearcut, HP.sawmill];
    const near = pointsDist(pts);
    out.push({
      id: "hollowpine:logging",
      dist: (x, z) => Math.min(near(x, z), Math.hypot(x - HP.clearcut[0], z - HP.clearcut[1]) - 220),
      view: 1200,
      build: (ctx) => loggingSteps(ctx, { world, trail, roadDist }),
    });
  }

  {
    const hw = lakeById("hollow-water");
    const pl = lakeById("pine-lake");
    const tarn = lakeById("mirror-tarn");
    const posts: Fingerpost[] = [
      {
        at: HJ.H2,
        arms: [
          { label: "NARROWS BRIDGE", to: HP.abutment },
          { label: "LOGGING TRAIL", to: HP.sawmill },
          { label: "PINE LAKE", to: [pl.x, pl.z] },
          { label: "MIRROR TARN", to: [tarn.x, tarn.z] },
        ],
      },
      {
        at: HJ.JW,
        arms: [
          { label: "HOLLOWPINE", to: HP.H2 },
          { label: "SUSPENSION BRIDGE", to: HP.H },
          { label: "HOLLOW WATER", to: [hw.x, hw.z] },
          { label: "PINE LAKE", to: [pl.x + 200, pl.z + 120] },
        ],
      },
      {
        at: HJ.wf,
        arms: [
          { label: "HOLLOWPINE", to: HP.abutment },
          { label: "ASHCROWN", to: [HJ.wf[0] + 600, HJ.wf[1] + 300] },
        ],
      },
      { at: HJ.H, arms: [{ label: "HOLLOWPINE", to: HP.JW }] },
    ];
    const boards: RouteBoard[] = [
      { edge: HR.pinewood, s: 440, side: 1, lines: ["HOLLOWPINE"] },
      { edge: HR.pinewood, s: 880, side: -1, lines: ["HOLLOWPINE"] },
      { edge: HR.logging, s: 45, side: 1, lines: ["LOGGING TRAIL", "GRAVEL"] },
      { edge: HR.shore, s: 45, side: 1, lines: ["HOLLOWPINE LAKES"] },
      { edge: HR.pinewood, s: -70, side: 1, lines: ["BRIDGE TO BRIDGE", "HOLLOWPINE"] },
      { edge: HR.lakeTrack, s: 300, side: -1, lines: ["HOLLOW WATER"] },
    ];
    const pts: XZ[] = [...posts.map((p) => p.at)];
    for (const bd of boards) {
      const e = world.roads.edges.find((r) => r.id === bd.edge);
      if (!e) continue;
      const L = e.line;
      const i = Math.max(0, Math.min(L.count - 1, Math.round((bd.s >= 0 ? bd.s : (L.count - 1) * L.step + bd.s) / L.step)));
      pts.push([L.xs[i], L.zs[i]]);
    }
    const near = pointsDist(pts);
    out.push({
      id: "hollowpine:signs",
      dist: (x, z) => near(x, z) - 20,
      view: 450,
      build: (ctx) => signageSteps(ctx, { world, posts, boards, roadDist }),
    });
  }
  return out;
}
