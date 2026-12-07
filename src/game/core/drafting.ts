import { loopDelta } from "./math";
import { routePos, type RiderState } from "./types";

/** Maximum aero saving when tucked right on a wheel. */
export const MAX_DRAFT = 0.33;
/** Beyond this gap (m) there's no measurable draft. */
export const DRAFT_RANGE = 12;
/** Lateral width (m) of the slipstream behind a rider. */
const DRAFT_WIDTH = 1.4;

/**
 * Draft benefit for `rider` from everyone ahead of it. Benefit decays with
 * longitudinal gap and lateral misalignment; riders in a line compound a
 * little (bunch effect) but are capped at a realistic maximum. Only riders
 * on the same route (and so the same direction) count — an oncoming rider at
 * the same spot gives no draft.
 */
export function computeDraft(
  rider: RiderState,
  others: Iterable<RiderState>,
  routeLength: number
): number {
  let best = 0;
  let bunch = 0;
  const pos = routePos(rider);
  for (const other of others) {
    if (other.id === rider.id || other.routeId !== rider.routeId) continue;
    const gap = loopDelta(pos, routePos(other), routeLength);
    if (gap <= 0.6 || gap > DRAFT_RANGE) continue;
    const lateral = Math.abs(other.lateral - rider.lateral);
    if (lateral > DRAFT_WIDTH * 1.6) continue;
    const longitudinal = 1 - (gap - 0.6) / (DRAFT_RANGE - 0.6);
    const alignment = Math.max(0, 1 - lateral / (DRAFT_WIDTH * 1.6));
    const benefit = MAX_DRAFT * longitudinal ** 1.5 * alignment;
    if (benefit > best) best = benefit;
    bunch += benefit;
  }
  // Riding inside a bunch is a little better than one wheel.
  return Math.min(MAX_DRAFT * 1.25, best + (bunch - best) * 0.15);
}
