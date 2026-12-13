import type { GameEvent } from "./events";
import { wrap } from "./math";
import type { SegmentDefinition } from "./segments";
import { routePos, type RiderId, type RiderState } from "./types";

/** What a bot is currently trying to do. Shared so other bots can read it. */
export type BotIntent =
  | "solo"
  | "follow"
  | "pull"
  | "drift"
  | "pull-through"
  | "attack"
  | "sprint"
  | "recover";

/** Riders closer than this (m) to the rider ahead ride in the same group. */
export const GROUP_GAP = 12;
/** A rider this far (m) off the back of their old group has been dropped. */
const DROP_GAP = 22;
/** How often (ms of sim time) group membership is recomputed. */
const REGROUP_INTERVAL = 500;

type Membership = {
  /** Index into `groups` */
  group: number;
  /** 0 = front of the group */
  position: number;
};

export type PelotonGroup = {
  /** Front to back */
  ids: RiderId[];
};

/** What the peloton needs to know about a route: its loop length and segments. */
export type PelotonCourse = { length: number; segments: readonly SegmentDefinition[] };

type Course = { length: number; kom: SegmentDefinition | null; sprint: SegmentDefinition | null };

type RiderMemory = {
  /**
   * The group (front to back, *including this rider*) from the last time
   * they rode in a group of 3+. Shared by every member — copying it per
   * rider is O(n²) in a big bunch.
   */
  mates: RiderId[] | null;
  matesAt: number;
  droppedAt: number;
  formedAt: number;
  /** The announced group they were in (`formations` counter), 0 = none */
  formation: number;
};

/**
 * Shared, deterministic view of how riders are bunched on the road. Bots read
 * it to find groups, see who is pulling and coordinate attacks; it also emits
 * the race's group-level events (`group-formed`, `dropped`, `attack`).
 *
 * Bots call `sync(ctx.time, riders)` at the top of their update; the first
 * call of each simulation step recomputes (at most every 500 ms), so the
 * result only depends on rider states — never on frame timing or Math.random.
 *
 * Riders are only ever grouped with riders on the same route (= same roads in
 * the same direction): distances on different routes are not comparable, and
 * an oncoming rider is never part of your bunch. `courseOf` resolves a route
 * id to its length and segments; unknown ids use the constructor's course.
 */
export class Peloton {
  readonly intents = new Map<RiderId, BotIntent>();
  groups: PelotonGroup[] = [];
  private membership = new Map<RiderId, Membership>();
  private memory = new Map<RiderId, RiderMemory>();
  private events: GameEvent[] = [];
  private lastSync = -1;
  private nextRegroupAt = 0;
  private lastFormedAt = -Infinity;
  private formations = 0;
  lastAttackAt = -Infinity;
  readonly kom: SegmentDefinition | null;
  readonly sprint: SegmentDefinition | null;
  private courses = new Map<string, Course>();
  private fallback: Course;

  constructor(
    readonly routeLength: number,
    segments: readonly SegmentDefinition[] = [],
    private courseOf?: (routeId: string) => PelotonCourse | null
  ) {
    this.kom = segments.find((s) => s.kind === "climb") ?? null;
    this.sprint = segments.find((s) => s.kind === "sprint") ?? null;
    this.fallback = { length: routeLength, kom: this.kom, sprint: this.sprint };
  }

  private course(routeId: string | undefined): Course {
    if (routeId === undefined || !this.courseOf) return this.fallback;
    let c = this.courses.get(routeId);
    if (!c) {
      const info = this.courseOf(routeId);
      c = info
        ? {
            length: info.length,
            kom: info.segments.find((s) => s.kind === "climb") ?? null,
            sprint: info.segments.find((s) => s.kind === "sprint") ?? null,
          }
        : this.fallback;
      this.courses.set(routeId, c);
    }
    return c;
  }

  sync(time: number, riders: ReadonlyMap<RiderId, RiderState>) {
    if (time === this.lastSync) return;
    this.lastSync = time;
    if (time < this.nextRegroupAt) return;
    this.nextRegroupAt = time + REGROUP_INTERVAL;
    this.regroup(time, riders);
  }

  emit(event: GameEvent) {
    this.events.push(event);
    if (this.events.length > 64) this.events.shift();
  }

  /** Hand over (and clear) events produced since the last call. */
  drain(): GameEvent[] {
    if (!this.events.length) return [];
    const out = this.events;
    this.events = [];
    return out;
  }

  groupOf(id: RiderId): PelotonGroup | null {
    const m = this.membership.get(id);
    return m ? this.groups[m.group] : null;
  }

  groupSize(id: RiderId): number {
    return this.groupOf(id)?.ids.length ?? 1;
  }

  /** 0 = on the front of their group. */
  positionInGroup(id: RiderId): number {
    return this.membership.get(id)?.position ?? 0;
  }

  isBot(id: RiderId) {
    return this.intents.has(id);
  }

  /**
   * Lap-relative position helpers for segment-aware tactics. `distance` is a
   * position along `routeId` (see `routePos`); omit the id for the default course.
   */
  onKom(distance: number, marginStart = 0, marginEnd = 0, routeId?: string) {
    const c = this.course(routeId);
    return this.inSegment(c.kom, c.length, distance, marginStart, marginEnd);
  }

  /** Metres to the sprint line (lap-relative), or null when not approaching it. */
  toSprintLine(distance: number, window = 450, routeId?: string): number | null {
    const { sprint, length: L } = this.course(routeId);
    if (!sprint) return null;
    const togo = wrap(sprint.end - wrap(distance, L), L);
    if (togo <= window) return togo;
    // Just past the line: report a small negative distance.
    const past = L - togo;
    return past < 30 ? -past : null;
  }

  private inSegment(seg: SegmentDefinition | null, L: number, distance: number, marginStart: number, marginEnd: number) {
    if (!seg) return false;
    const lap = wrap(distance, L);
    const from = seg.start + marginStart;
    const to = seg.end - marginEnd;
    return from <= to ? lap >= from && lap <= to : lap >= from || lap <= to;
  }

  private regroup(time: number, riders: ReadonlyMap<RiderId, RiderState>) {
    // Bucket by route (insertion order of riders keeps this deterministic).
    const byRoute = new Map<string, { id: RiderId; pos: number }[]>();
    for (const s of riders.values()) {
      let list = byRoute.get(s.routeId);
      if (!list) byRoute.set(s.routeId, (list = []));
      list.push({ id: s.id, pos: wrap(routePos(s), this.course(s.routeId).length) });
    }
    const groups: PelotonGroup[] = [];
    this.membership.clear();
    for (const [routeId, list] of byRoute) this.cluster(list, this.course(routeId).length, groups);
    groups.forEach((g, gi) => g.ids.forEach((id, position) => this.membership.set(id, { group: gi, position })));
    this.groups = groups;

    this.detectDrops(time, riders);
    this.detectFormations(time);
  }

  /** Split one route's riders into groups (front to back), appended to `groups`. */
  private cluster(list: { id: RiderId; pos: number }[], L: number, groups: PelotonGroup[]) {
    // Back of the loop first; ties broken by id so ordering is deterministic.
    list.sort((a, b) => a.pos - b.pos || (a.id < b.id ? -1 : 1));
    if (!list.length) return;
    // Start clustering just after the biggest hole so no group straddles the cut.
    let cut = 0;
    let biggest = -1;
    for (let i = 0; i < list.length; i += 1) {
      const next = list[(i + 1) % list.length];
      const gap = wrap(next.pos - list[i].pos, L) || (list.length === 1 ? L : 0);
      if (gap > biggest) {
        biggest = gap;
        cut = (i + 1) % list.length;
      }
    }
    let current: RiderId[] = [];
    for (let k = 0; k < list.length; k += 1) {
      const r = list[(cut + k) % list.length];
      if (k > 0) {
        const prev = list[(cut + k - 1) % list.length];
        if (wrap(r.pos - prev.pos, L) > GROUP_GAP) {
          groups.push({ ids: current.reverse() });
          current = [];
        }
      }
      current.push(r.id);
    }
    groups.push({ ids: current.reverse() });
  }

  private remember(id: RiderId): RiderMemory {
    let m = this.memory.get(id);
    if (!m) {
      m = { mates: null, matesAt: -Infinity, droppedAt: -Infinity, formedAt: -Infinity, formation: 0 };
      this.memory.set(id, m);
    }
    return m;
  }

  private detectDrops(time: number, riders: ReadonlyMap<RiderId, RiderState>) {
    let emitted = 0;
    for (const group of this.groups) {
      for (const id of group.ids) {
        const mem = this.remember(id);
        if (group.ids.length >= 3) {
          mem.mates = group.ids;
          mem.matesAt = time;
          continue;
        }
        if (!mem.mates || time - mem.matesAt > 30000) continue;
        const me = riders.get(id);
        if (!me) continue;
        const L = this.course(me.routeId).length;
        const myPos = routePos(me);
        // Old mates still riding together up the road, clearly ahead of me?
        let aheadTogether = 0;
        let front: RiderId | null = null;
        let nearest = Infinity;
        for (const mateId of mem.mates) {
          if (mateId === id) continue;
          const mate = riders.get(mateId);
          if (!mate || mate.routeId !== me.routeId) continue; // turned round / other road
          const gap = wrap(routePos(mate) - myPos, L);
          if (gap > L / 2) continue; // behind me
          if (this.groupSize(mateId) >= 2) aheadTogether += 1;
          if (gap < nearest) nearest = gap;
          if (!front || wrap(routePos(mate) - routePos(riders.get(front)!), L) < L / 2) front = mateId;
        }
        const myMatesHere = group.ids.filter((x) => x !== id && mem.mates!.includes(x)).length;
        if (
          front &&
          nearest > DROP_GAP &&
          nearest < 300 &&
          aheadTogether >= 2 &&
          myMatesHere < aheadTogether &&
          time - mem.droppedAt > 60000 &&
          emitted < 3
        ) {
          mem.droppedAt = time;
          mem.mates = null;
          emitted += 1;
          const ahead = this.groupOf(front);
          this.emit({ type: "dropped", riderId: id, fromGroupOf: ahead ? ahead.ids[0] : front });
        }
      }
    }
  }

  private detectFormations(time: number) {
    if (time - this.lastFormedAt < 15000) return;
    for (const group of this.groups) {
      if (group.ids.length < 3) continue;
      // Only announce genuinely new bunches, not the same riders re-touching
      // wheels after a gap opened and closed.
      // How many of this group were announced together before (per announcement)?
      const together = new Map<number, number>();
      for (const id of group.ids) {
        const f = this.remember(id).formation;
        if (f) together.set(f, (together.get(f) ?? 0) + 1);
      }
      let fresh = 0;
      for (const id of group.ids) {
        const mem = this.remember(id);
        const known = mem.formation ? together.get(mem.formation)! - 1 : 0;
        if (time - mem.formedAt > 240000 || known * 2 < group.ids.length - 1) fresh += 1;
      }
      if (fresh * 2 < group.ids.length) continue;
      const formation = ++this.formations;
      for (const id of group.ids) {
        const mem = this.remember(id);
        mem.formedAt = time;
        mem.formation = formation;
      }
      this.lastFormedAt = time;
      this.emit({ type: "group-formed", riderIds: [...group.ids] });
      return;
    }
  }
}
