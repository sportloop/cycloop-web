import { wrap } from "./math";

export type SegmentDefinition = {
  id: string;
  name: string;
  kind: "climb" | "sprint";
  /** Lap-relative start distance, metres */
  start: number;
  /** Lap-relative end distance, metres */
  end: number;
};

export type SegmentEffort = {
  segmentId: string;
  name: string;
  elapsed: number;
  /** Personal best before this effort, if any */
  previousBest: number | null;
  isPersonalBest: boolean;
};

export type ActiveSegment = {
  segment: SegmentDefinition;
  startedAt: number;
  /** metres remaining */
  remaining: number;
  elapsed: number;
};

/**
 * Times the local rider over KOM/sprint segments. Works on wrapped
 * (lap-relative) distance, so repeated laps each produce an effort.
 */
export class SegmentTracker {
  private active = new Map<string, number>(); // segmentId -> start time
  private prevDistance: number | null = null;

  constructor(
    private segments: SegmentDefinition[],
    private routeLength: number,
    private getBest: (id: string) => number | null
  ) {}

  /** Returns any efforts completed during this update. */
  update(distance: number, now: number): SegmentEffort[] {
    const completed: SegmentEffort[] = [];
    const prev = this.prevDistance;
    this.prevDistance = distance;
    if (prev === null || distance <= prev) return completed;

    for (const seg of this.segments) {
      if (this.crossed(prev, distance, seg.start)) {
        this.active.set(seg.id, now);
      }
      if (this.crossed(prev, distance, seg.end) && this.active.has(seg.id)) {
        const elapsed = now - this.active.get(seg.id)!;
        this.active.delete(seg.id);
        const previousBest = this.getBest(seg.id);
        completed.push({
          segmentId: seg.id,
          name: seg.name,
          elapsed,
          previousBest,
          isPersonalBest: previousBest === null || elapsed < previousBest,
        });
      }
    }
    return completed;
  }

  current(distance: number, now: number): ActiveSegment | null {
    for (const seg of this.segments) {
      const startedAt = this.active.get(seg.id);
      if (startedAt === undefined) continue;
      const lapPos = wrap(distance, this.routeLength);
      const remaining = wrap(seg.end - lapPos, this.routeLength);
      return { segment: seg, startedAt, remaining, elapsed: now - startedAt };
    }
    return null;
  }

  /** True if `target` (lap-relative) lies in (from, to] of absolute distance. */
  private crossed(from: number, to: number, target: number) {
    const lapFrom = Math.floor(from / this.routeLength);
    const lapTo = Math.floor(to / this.routeLength);
    for (let lap = lapFrom; lap <= lapTo; lap += 1) {
      const abs = lap * this.routeLength + target;
      if (abs > from && abs <= to) return true;
    }
    return false;
  }
}
