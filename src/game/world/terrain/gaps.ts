import { clamp } from "../../core/math";
import { RAILWAY, type XZ } from "../mainlandLayout";
import type { Pad } from "../mainland";
import { catmull, resample } from "../polyIndex";

/**
 * Terrain for the mainland "gaps" pass (pure, deterministic, no world access):
 *  - the railway's two termini (Port Cadence in the east, Saltwind halt in
 *    the west): flat pads round the platforms / head buildings, and the rail
 *    bed pinned to them (`pinRailEnds`), so the line starts and ends at grade
 *    instead of on a viaduct in mid-air;
 *  - the lavender distillery's yard (a small round pad beside its lane).
 *
 * world/mainland.ts appends `GAPS_PADS` to its pad list and calls
 * `pinRailEnds` while grading the railway.
 */

/** Platform length (m of line from the buffer stops) held level at each terminus. */
export const STATION_PLATFORM = 170;
/** How far the station pad runs on past the buffer stops (forecourt + head building). */
export const STATION_BEYOND = 55;
/** Steepest grade off the station level (the line's ruling grade elsewhere is 2.2%). */
const STATION_GRADE = 0.025;

export type RailEnd = {
  id: "station-cadence" | "station-saltwind";
  name: string;
  /** Buffer-stop end of the line. */
  end: XZ;
  /** Unit vector pointing out of the line, past the buffers. */
  out: XZ;
};

let ends: [RailEnd, RailEnd] | null = null;
/** The line's two termini (same centreline as world/mainland.ts's railway). */
export function railEnds(): [RailEnd, RailEnd] {
  if (ends) return ends;
  const line = resample(catmull(RAILWAY, false, 10), 10);
  const end = (i: number, j: number): [XZ, XZ] => {
    const [x, z] = line[i];
    const dx = x - line[j][0];
    const dz = z - line[j][1];
    const l = Math.hypot(dx, dz) || 1;
    return [[x, z], [dx / l, dz / l]];
  };
  const [e0, o0] = end(0, 6);
  const [e1, o1] = end(line.length - 1, line.length - 7);
  ends = [
    { id: "station-cadence", name: "Port Cadence", end: e0, out: o0 },
    { id: "station-saltwind", name: "Saltwind Halt", end: e1, out: o1 },
  ];
  return ends;
}

/**
 * Lavender distillery yard (world XZ) and its pad radius: beside the plateau
 * road east of Calcavento, among the lavender fields (render/mainland/gaps
 * builds the estate, faced to the road).
 */
export const DISTILLERY = { x: 6879, z: -8480, r: 40 };

/** Flat pads added by this pass (appended to world/mainland.ts's pad list). */
export function gapsPads(): Pad[] {
  const pads: Pad[] = railEnds().map((e): Pad => {
    const mid = (STATION_BEYOND - STATION_PLATFORM) / 2;
    return {
      id: e.id,
      x: e.end[0] + e.out[0] * mid,
      z: e.end[1] + e.out[1] * mid,
      r: 0,
      blend: 70,
      rect: { hl: (STATION_PLATFORM + STATION_BEYOND) / 2, hw: 30, angle: Math.atan2(e.out[1], e.out[0]) },
    };
  });
  pads.push({ id: "lavender-distillery", x: DISTILLERY.x, z: DISTILLERY.z, r: DISTILLERY.r, blend: 40 });
  return pads;
}

/**
 * Pin the graded rail bed to the ground at both termini: level along the
 * platforms, then held within a ≤ 2.5% cone of that level until it meets the
 * line's own grading (embankments / cuttings / tunnels take up the rest).
 * `ground(i)` is the terrain (pads included) under bed sample `i`.
 */
export function pinRailEnds(ys: Float32Array, step: number, ground: (i: number) => number) {
  const n = ys.length;
  const plat = Math.round(STATION_PLATFORM / step);
  for (const fromEnd of [false, true]) {
    const at = (k: number) => (fromEnd ? n - 1 - k : k);
    let y0 = 0;
    for (let k = 0; k <= plat; k += 1) y0 += ground(at(k));
    y0 /= plat + 1;
    for (let k = 0; k < n; k += 1) {
      const i = at(k);
      const d = Math.max(0, (k - plat) * step);
      const y = clamp(ys[i], y0 - STATION_GRADE * d, y0 + STATION_GRADE * d);
      if (y === ys[i] && d > 0) break;
      ys[i] = y;
    }
  }
}
