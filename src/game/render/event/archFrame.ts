import type { Route } from "../../core/route";
import { ROAD_WIDTH } from "../../world/island";

/** Gantry legs stand this far either side of the centreline (m). */
export const ARCH_HALF_SPAN = ROAD_WIDTH / 2 + 1.3;
/** How far (m) a gantry may move off its nominal spot to find a square, clear place. */
export const ARCH_REACH = 40;
/** The road may turn at most this much (°) across a gantry. */
export const ARCH_BEND = 6;
const CHORD = 3;

export type ArchSpot = { d: number; x: number; y: number; z: number; heading: number; bend: number; legs: [number, number][] };

/**
 * Where a gantry stands at route distance `d`, and its heading (local Z along
 * the direction of travel). The heading comes from the chord ±3 m around it,
 * kept inside the route: a route's sample tangent at 0 wraps round to its last
 * point, which for a point-to-point route is the far end of the map
 * (gantries at the start were turned up to 90° off the road).
 */
export function archFrame(route: Route, d: number): ArchSpot {
  const s = route.sample(d);
  const end = route.length - route.step;
  const a = route.sample(Math.max(0, d - CHORD));
  const b = route.sample(Math.min(end, d + CHORD));
  const heading = Math.atan2(b.x - a.x, b.z - a.z);
  const h0 = Math.atan2(s.x - a.x, s.z - a.z);
  const h1 = Math.atan2(b.x - s.x, b.z - s.z);
  const bend = d - CHORD < 0 || d + CHORD > end ? 0 : Math.abs((((h1 - h0) * 180) / Math.PI + 540) % 360 - 180);
  const c = Math.cos(heading);
  const n = Math.sin(heading);
  return { d, x: s.x, y: s.y, z: s.z, heading, bend, legs: [-1, 1].map((k) => [s.x + c * k * ARCH_HALF_SPAN, s.z - n * k * ARCH_HALF_SPAN] as [number, number]) };
}

/**
 * The gantry for route distance `d`: at `d` if the road is straight there and
 * both legs stand off every road (`roadDistance`: m to the nearest paved
 * edge), else the nearest such spot within `ARCH_REACH` m (a start on a
 * junction, a KOM line on a hairpin). Checked by
 * world/__tests__/routeInspection.test.ts.
 */
export function archSpot(route: Route, d: number, roadDistance?: (x: number, z: number) => number): ArchSpot {
  const ok = (f: ArchSpot) => f.bend <= ARCH_BEND && (!roadDistance || f.legs.every(([x, z]) => roadDistance(x, z) > 0.4));
  const end = route.length - route.step;
  for (let k = 0; k <= ARCH_REACH; k += 2)
    for (const dd of k ? [d + k, d - k] : [d]) {
      if (dd < 0 || dd > end) continue;
      const f = archFrame(route, dd);
      if (ok(f)) return f;
    }
  return archFrame(route, d);
}
