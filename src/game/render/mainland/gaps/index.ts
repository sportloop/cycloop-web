import type { World } from "../../../world/island";
import { getRailway } from "../../../world/mainland";
import type { MainlandSites } from "../../../world/mainlandSites";
import { railEnds } from "../../../world/terrain/gaps";
import type { MainlandKitFactory } from "../../mainlandKits";
import { buildRailwayViaduct } from "../foothills";
import { distilleryKit, fieldTileKits } from "./fields";
import { buildStation } from "./station";
import { makeTimetable, passAt, type Timetable } from "./timetable";
import { buildSteamShuttle, shuttleLength } from "./train";

/**
 * Mainland gaps pass — kits that close loose ends of the first build:
 * the railway's termini and its steam shuttle (whole line, no vanishing),
 * the second (city-side) viaduct, field dressing on real fields, the
 * lavender distillery, the airfield's access lane. Registered from
 * render/mainlandKits.ts.
 */

export { buildDistilleryEstate, distilleryKit, fieldTileKits } from "./fields";
export { buildStation } from "./station";
export type { StationBuild, StationSpec } from "./station";
export { buildSteamShuttle, shuttleLength } from "./train";
export { makeTimetable, passAt, trainAt } from "./timetable";
export type { Timetable, TrainState } from "./timetable";

/** Rail top above the graded bed (as mainlandKits.ts: terrain 0.25 under the bed, track adds 0.45). */
const RAIL_TOP = 0.2;
const CARS = 3;

/** Rail top + tangent at line distance `s` (clamped). */
export function railTop(s: number) {
  const R = getRailway();
  const f = Math.max(0, Math.min(R.xs.length - 1, s / R.step));
  const i = Math.min(R.xs.length - 2, Math.floor(f));
  const t = f - i;
  const dx = R.xs[i + 1] - R.xs[i];
  const dz = R.zs[i + 1] - R.zs[i];
  const l = Math.hypot(dx, dz) || 1;
  return { x: R.xs[i] + dx * t, y: R.ys[i] + (R.ys[i + 1] - R.ys[i]) * t + RAIL_TOP, z: R.zs[i] + dz * t, tx: dx / l, tz: dz / l };
}

let timetable: Timetable | null = null;
/** The steam shuttle's timetable (shared by the train and the level crossing). */
export function railTimetable(): Timetable {
  if (!timetable) timetable = makeTimetable(getRailway().length, shuttleLength(CARS), { speed: 19, accel: 0.3, dwell: 50, offset: 140 });
  return timetable;
}

/** Level-crossing barrier schedule for the road crossing the line at rail distance `s`. */
export function crossingSchedule(s: number) {
  const tt = railTimetable();
  return (time: number) => passAt(tt, s, time);
}

/** Distance from (x, z) to the railway (sampled every ~`stride` bed samples). */
function railDistance(stride: number) {
  const R = getRailway();
  const xs: number[] = [];
  const zs: number[] = [];
  for (let i = 0; i < R.xs.length; i += stride) {
    xs.push(R.xs[i]);
    zs.push(R.zs[i]);
  }
  return (x: number, z: number) => {
    let d = Infinity;
    for (let i = 0; i < xs.length; i++) d = Math.min(d, (xs[i] - x) ** 2 + (zs[i] - z) ** 2);
    return Math.sqrt(d);
  };
}

/** Nearest road centreline sample to (x, z), with the road's half width. */
export function nearestRoadPoint(world: World, x: number, z: number) {
  let best: { d: number; x: number; z: number; half: number; id: string } | null = null;
  for (const e of world.roads.edges) {
    const L = e.line;
    for (let i = 0; i < L.count; i += 1) {
      const d = Math.hypot(L.xs[i] - x, L.zs[i] - z);
      if (!best || d < best.d) best = { d, x: L.xs[i], z: L.zs[i], half: e.style.half, id: e.id };
    }
  }
  return best;
}

/** Termini, the steam shuttle and any viaduct the main kit list doesn't build. */
export function gapsRailwayKits(world: World, S: MainlandSites): MainlandKitFactory[] {
  const R = getRailway();
  const out: MainlandKitFactory[] = [];
  const tt = railTimetable();
  out.push({
    id: "steam-shuttle",
    dist: railDistance(8),
    view: 2600,
    build: (ctx) => buildSteamShuttle(ctx, { at: railTop, timetable: tt, cars: CARS, tunnels: R.tunnels }),
  });
  for (const e of railEnds()) {
    const east = e.id === "station-cadence";
    // s runs from this end's buffers into the line.
    const at = (s: number) => railTop(east ? s : R.length - s);
    const f = at(0);
    const g = at(6);
    // Platform on the north side of the line at both ends.
    const ox = f.x - g.x;
    const oz = f.z - g.z;
    const yaw = Math.atan2(-oz, ox);
    const side: 1 | -1 = Math.cos(yaw) < 0 ? 1 : -1;
    out.push({
      id: `station:${e.id}`,
      at: { x: e.end[0], z: e.end[1] },
      reach: 170,
      view: 2400,
      build: (ctx) => {
        // A paved drive from the forecourt to the nearest road's edge.
        const fx = e.end[0] + e.out[0] * 40;
        const fz = e.end[1] + e.out[1] * 40;
        const road = nearestRoadPoint(world, fx, fz);
        const approachTo = road && road.d < 400 ? { x: road.x - ((road.x - fx) / road.d) * (road.half + 0.5), z: road.z - ((road.z - fz) / road.d) * (road.half + 0.5) } : undefined;
        return buildStation(ctx, { name: e.name, railAt: at, side, platform: 150, waterTower: east, approachTo });
      },
    });
  }
  for (const [a, b] of R.viaducts) {
    if (Math.abs(a - S.viaduct.span[0]) < 1) continue;
    const deck: { x: number; y: number; z: number }[] = [];
    const n = Math.max(1, Math.round((b - a) / 6));
    for (let k = 0; k <= n; k++) {
      const p = railTop(a + ((b - a) * k) / n);
      deck.push({ x: p.x, y: p.y, z: p.z });
    }
    const c = deck[Math.floor(deck.length / 2)];
    out.push({
      id: `railway-viaduct:${Math.round(a)}`,
      at: { x: c.x, z: c.z },
      reach: (b - a) / 2 + 100,
      view: 2800,
      build: (ctx) => buildRailwayViaduct(ctx, { path: deck, train: false }),
    });
  }
  return out;
}

/** Field dressing tiles + the lavender distillery estate. */
export function gapsFieldKits(world: World): MainlandKitFactory[] {
  return [...fieldTileKits(world), distilleryKit(world)];
}
