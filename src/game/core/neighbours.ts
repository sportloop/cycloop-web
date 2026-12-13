import { wrap } from "./math";
import { routePos, type RiderId, type RiderState } from "./types";

/** Slack (m) on every window: riders move a little during a step after the index is built. */
const SLACK = 2;

type Lane = { states: RiderState[]; pos: Float64Array; length: number };

/**
 * Riders bucketed by route and sorted along it, rebuilt (lazily) once per
 * simulation step. Bots look for wheels, draft and gaps only within a few
 * dozen metres on their own route; this turns those every-rider scans
 * (O(n²) a step) into a binary search plus the handful of riders nearby.
 */
export class RouteIndex {
  private lanes = new Map<string, Lane>();
  private dirty = true;

  constructor(
    private riders: ReadonlyMap<RiderId, RiderState>,
    private lengthOf: (routeId: string) => number
  ) {}

  /** Positions changed (new step) or riders came/went: rebuild on next query. */
  invalidate() {
    this.dirty = true;
  }

  private build() {
    this.dirty = false;
    const byRoute = new Map<string, RiderState[]>();
    for (const s of this.riders.values()) {
      let list = byRoute.get(s.routeId);
      if (!list) byRoute.set(s.routeId, (list = []));
      list.push(s);
    }
    this.lanes.clear();
    for (const [routeId, list] of byRoute) {
      const length = this.lengthOf(routeId);
      const keyed = list.map((s) => ({ s, p: wrap(routePos(s), length) }));
      keyed.sort((a, b) => a.p - b.p);
      this.lanes.set(routeId, { states: keyed.map((k) => k.s), pos: Float64Array.from(keyed, (k) => k.p), length });
    }
  }

  /** Everyone on `routeId` (any order). */
  onRoute(routeId: string): readonly RiderState[] {
    if (this.dirty) this.build();
    return this.lanes.get(routeId)?.states ?? [];
  }

  /**
   * Riders on `state`'s route from `behind` metres behind to `ahead` metres
   * ahead of it (loop-aware; may include `state` itself and a few riders just
   * outside the window — callers check exact gaps).
   */
  near(state: RiderState, behind: number, ahead: number, out: RiderState[] = []): RiderState[] {
    out.length = 0;
    if (this.dirty) this.build();
    const lane = this.lanes.get(state.routeId);
    if (!lane) return out;
    const { states, pos, length } = lane;
    if (behind + ahead + 2 * SLACK >= length) {
      for (const s of states) out.push(s);
      return out;
    }
    const p = wrap(routePos(state), length);
    const from = p - behind - SLACK;
    const to = p + ahead + SLACK;
    const collect = (a: number, b: number) => {
      for (let i = lowerBound(pos, a); i < pos.length && pos[i] <= b; i += 1) out.push(states[i]);
    };
    if (from < 0) {
      collect(from + length, length);
      collect(0, to);
    } else if (to >= length) {
      collect(from, length);
      collect(0, to - length);
    } else collect(from, to);
    return out;
  }
}

function lowerBound(a: Float64Array, v: number) {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (a[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
