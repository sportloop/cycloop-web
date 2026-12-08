import { BotController, LocalRiderController, type BotPersonality } from "../../core/controllers";
import { computeDraft } from "../../core/drafting";
import { wrap } from "../../core/math";
import { Peloton } from "../../core/peloton";
import { Route } from "../../core/route";
import { RideSimulation } from "../../core/simulation";
import { createRiderState, routePos, type RiderProfile, type RiderState } from "../../core/types";
import { inVillage } from "../biomes";
import { getWorld, ISLAND_LOOP, naturalHeight } from "../island";
import { FARM_GRAVEL, HARBOUR_FRONT, NORTH_ROAD } from "../routeRoads";
import {
  GRAVEL_ID,
  GRAVEL_REVERSE_ID,
  HARBOUR_LOOP_ID,
  HARBOUR_LOOP_REVERSE_ID,
  ISLAND_LOOP_ID,
  ISLAND_LOOP_REVERSE_ID,
  ISLAND_TOUR_ID,
  ISLAND_TOUR_REVERSE_ID,
  FLAT_SPRINT_GRADE,
  resolveRouteId,
  ROUTE_DEFINITIONS,
  SEGMENT_GAP,
} from "../routes";
import { LOOP_ROAD } from "../roadNetwork";
import { GRAVEL_ROLLING } from "../../core/route";

const world = getWorld();
const fwd = world.routeById(ISLAND_LOOP_ID);
const rev = world.routeById(ISLAND_LOOP_REVERSE_ID);
const L = fwd.length;

const look = { jersey: "#fff", accent: "#000", skin: "#000", bike: "#000" };
const profile = (id: string): RiderProfile => ({ id, name: id, kind: "bot", weight: 70, height: 176, appearance: look });
const club: BotPersonality = { wkg: 3, climbAggression: 0.02, coastBelow: -5, steady: false };
const at = (id: string, routeId: string, pos: number, lateral = 0): RiderState => createRiderState(id, routeId, pos, lateral);

describe("route registry", () => {
  it("is consistent: unique ids, lookups, symmetric opposites, sane segments", () => {
    const ids = world.routes.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(ROUTE_DEFINITIONS.map((d) => d.id));
    expect(world.route).toBe(world.routes[0]);
    expect(world.segments).toBe(world.route.segments);
    for (const r of world.routes) {
      expect(world.hasRoute(r.id)).toBe(true);
      expect(world.routeById(r.id)).toBe(r);
      expect(r.name.length).toBeGreaterThan(0);
      expect(r.description.length).toBeGreaterThan(0);
      if (r.oppositeId) expect(world.routeById(r.oppositeId).oppositeId).toBe(r.id);
      const segIds = r.segments.map((s) => s.id);
      expect(new Set(segIds).size).toBe(segIds.length);
      for (const s of r.segments) {
        expect(s.start).toBeGreaterThanOrEqual(0);
        expect(s.end).toBeLessThan(r.length);
        expect(s.end).toBeGreaterThan(s.start);
      }
      // Every point of the route maps onto the road graph.
      for (let d = 0; d < r.length; d += 97) expect(world.project(r.id, d, r.id)).toBeCloseTo(d, 6);
    }
    expect(world.routeById("no-such-route")).toBe(world.route);
    expect(world.hasRoute("no-such-route")).toBe(false);
  });

  it("resolves route + direction requests", () => {
    expect(resolveRouteId(world, null)).toBe(ISLAND_LOOP_ID);
    expect(resolveRouteId(world, "nope", "reverse")).toBe(ISLAND_LOOP_REVERSE_ID);
    expect(resolveRouteId(world, ISLAND_LOOP_ID, "reverse")).toBe(ISLAND_LOOP_REVERSE_ID);
    expect(resolveRouteId(world, ISLAND_LOOP_REVERSE_ID, "reverse")).toBe(ISLAND_LOOP_REVERSE_ID);
    expect(resolveRouteId(world, ISLAND_LOOP_REVERSE_ID, "forward")).toBe(ISLAND_LOOP_ID);
    expect(resolveRouteId(world, ISLAND_LOOP_REVERSE_ID)).toBe(ISLAND_LOOP_REVERSE_ID);
  });
});

describe("island-loop (forward) is unchanged by the road-graph refactor", () => {
  it("has exactly the old geometry and segments", () => {
    expect(fwd.length).toBe(6448);
    expect(fwd.count).toBe(3224);
    expect(fwd.segments).toEqual([
      { id: "kom", name: "Summit KOM", kind: "climb", start: 874, end: 3820 },
      { id: "sprint", name: "Harbour Sprint", kind: "sprint", start: 5998, end: 6398 },
    ]);
    // Weighted checksums of the pre-refactor route (control-point Route straight from the spline).
    const sum = (a: Float32Array) => {
      let s = 0;
      for (let i = 0; i < a.length; i += 1) s += a[i] * (1 + (i % 7));
      return s;
    };
    expect(sum(fwd.xs)).toBeCloseTo(1609868.6278119981, 6);
    expect(sum(fwd.zs)).toBeCloseTo(389874.10848458856, 6);
    expect(sum(fwd.elevations)).toBeCloseTo(544893.0535030365, 6);
    expect(fwd.totalAscent).toBeCloseTo(177.7435622215271, 9);
  });

  it("is bit-identical to building the loop straight from its control points", () => {
    const direct = new Route({ id: "direct", name: "direct", controlPoints: ISLAND_LOOP.controlPoints }, naturalHeight, {
      step: 2,
      smoothing: 160,
      minElevation: 3,
      maxGrade: 0.14,
    });
    expect(direct.count).toBe(fwd.count);
    for (const k of ["xs", "zs", "elevations", "grades", "txs", "tzs"] as const) {
      expect(Array.from(fwd[k])).toEqual(Array.from(direct[k]));
    }
  });
});

describe("island-loop-reverse", () => {
  it("is the same road backwards: position at d equals forward at L - d", () => {
    expect(rev.length).toBe(L);
    for (let d = 0; d < L; d += 13.37) {
      const a = rev.sample(d);
      const b = fwd.sample(L - d);
      expect(a.x).toBeCloseTo(b.x, 4);
      expect(a.z).toBeCloseTo(b.z, 4);
      expect(a.y).toBeCloseTo(b.y, 4);
      expect(a.tx).toBeCloseTo(-b.tx, 4);
      expect(a.tz).toBeCloseTo(-b.tz, 4);
      expect(a.grade).toBeCloseTo(-b.grade, 6);
    }
  });

  it("has its own segments, picked for the terrain in its direction", () => {
    const kom = rev.segments.find((s) => s.kind === "climb")!;
    const sprint = rev.segments.find((s) => s.kind === "sprint")!;
    // A sustained climb: real gain, steep average, no descending stretch inside.
    const gain = rev.elevationAt(kom.end) - rev.elevationAt(kom.start);
    expect(gain).toBeGreaterThan(90);
    expect(gain / (kom.end - kom.start)).toBeGreaterThan(0.08);
    for (let d = kom.start; d < kom.end - 100; d += 50) expect(rev.elevationAt(d + 100)).toBeGreaterThan(rev.elevationAt(d));
    // Not the forward KOM mirrored: a different stretch of road.
    const fkom = fwd.segments.find((s) => s.kind === "climb")!;
    expect(L - kom.start).toBeGreaterThan(fkom.end);
    // Tops out at the summit.
    expect(rev.elevationAt(kom.end)).toBeCloseTo(rev.maxElevation, 0);
    // Sprint: through the harbour village, no real climbing.
    for (let d = sprint.start; d <= sprint.end; d += 50) {
      const s = rev.sample(d);
      expect(inVillage(s.x, s.z)).toBe(true);
    }
    const avg = (rev.elevationAt(sprint.end) - rev.elevationAt(sprint.start)) / (sprint.end - sprint.start);
    expect(avg).toBeLessThan(0.01);
    expect(avg).toBeGreaterThan(-0.04);
  });
});

describe("U-turn mapping", () => {
  it("lands on the same spot of road and round-trips", () => {
    for (let d = 0; d < L; d += 41.3) {
      const there = world.uTurn(ISLAND_LOOP_ID, d)!;
      expect(there.routeId).toBe(ISLAND_LOOP_REVERSE_ID);
      const a = fwd.sample(d);
      const b = rev.sample(there.pos);
      expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(1e-3);
      const back = world.uTurn(there.routeId, there.pos)!;
      expect(back.routeId).toBe(ISLAND_LOOP_ID);
      expect(wrap(back.pos - d + L / 2, L) - L / 2).toBeCloseTo(0, 6);
    }
    // Any lap: positions are lap-relative.
    expect(world.uTurn(ISLAND_LOOP_ID, L * 3 + 100)!.pos).toBeCloseTo(L - 100, 6);
  });

  it("keeps the world spot and keeps you on your side, with `distance` monotonic", () => {
    const rider = new LocalRiderController({ ...profile("me"), kind: "local" }, ISLAND_LOOP_ID, 1234.5, 1.2);
    const before = rider.state.distance;
    const a = fwd.sample(routePos(rider.state));
    const there = world.uTurn(rider.state.routeId, routePos(rider.state))!;
    rider.moveToRoute(there.routeId, there.pos, 1.2);
    expect(rider.state.distance).toBe(before);
    expect(rider.state.routeId).toBe(ISLAND_LOOP_REVERSE_ID);
    const b = rev.sample(routePos(rider.state));
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(1e-3);
    // Right of travel both ways = mirrored across the centre line in the world.
    const right = (s: typeof a, lat: number) => [s.x - s.tz * lat, s.z + s.tx * lat];
    const [x0, z0] = right(a, 1.2);
    const [x1, z1] = right(b, 1.2);
    expect(Math.hypot(x0 + x1 - 2 * a.x, z0 + z1 - 2 * a.z)).toBeLessThan(1e-3);
  });

  it("bleeds speed to zero while the ride keeps counting distance", () => {
    const sim = new RideSimulation(fwd, (id) => world.routeById(id));
    const me = new LocalRiderController({ ...profile("me"), kind: "local" }, ISLAND_LOOP_ID, 300, 1.2);
    me.state.speed = 10;
    me.setInput({ power: 250, cadence: 90, heartRate: 0 });
    sim.add(me);
    me.brakeToStop(1);
    const d0 = me.state.distance;
    for (let i = 0; i < 30; i += 1) sim.step(1 / 60);
    expect(me.state.speed).toBeGreaterThan(3);
    expect(me.state.speed).toBeLessThan(7);
    let min = Infinity;
    for (let i = 0; i < 32; i += 1) {
      sim.step(1 / 60);
      min = Math.min(min, me.state.speed);
    }
    expect(min).toBe(0); // stopped at ~1 s
    expect(me.state.distance - d0).toBeGreaterThan(4);
    expect(me.state.power).toBe(250);
    for (let i = 0; i < 60; i += 1) sim.step(1 / 60);
    expect(me.state.speed).toBeGreaterThan(0.5); // pedalling away again
  });
});

describe("riders on opposite routes at the same spot never interact along the road", () => {
  // Forward rider at 1000 m; reverse riders right next to it in the world, and
  // one whose *number* is just ahead (but is ~4.4 km away on the other road).
  const p = 1000;
  const me = at("me", ISLAND_LOOP_ID, p, 1.2);
  const oncomingSameSpot = at("oncoming", ISLAND_LOOP_REVERSE_ID, L - p - 2, 1.2);
  const numericLookalike = at("lookalike", ISLAND_LOOP_REVERSE_ID, p + 2, 1.2);
  const sameRouteWheel = at("wheel", ISLAND_LOOP_ID, p + 2, 1.2);

  it("no draft across routes", () => {
    expect(computeDraft(me, [oncomingSameSpot, numericLookalike], L)).toBe(0);
    expect(computeDraft(me, [sameRouteWheel], L)).toBeGreaterThan(0.2);
  });

  it("no grouping across routes", () => {
    const pel = new Peloton(L, world.segments, (id) => (world.hasRoute(id) ? world.routeById(id) : null));
    const riders = new Map([me, oncomingSameSpot, numericLookalike, sameRouteWheel].map((s) => [s.id, s]));
    pel.sync(1, riders);
    expect(pel.groupOf("me")?.ids).toEqual(["wheel", "me"]);
    expect(pel.groupSize("oncoming")).toBe(1);
    expect(pel.groupSize("lookalike")).toBe(1);
    // Segment helpers read each rider's own route.
    expect(pel.onKom(2000, 0, 0, ISLAND_LOOP_ID)).toBe(true);
    expect(pel.onKom(2000, 0, 0, ISLAND_LOOP_REVERSE_ID)).toBe(true);
    expect(pel.onKom(1200, 0, 0, ISLAND_LOOP_REVERSE_ID)).toBe(false);
    expect(pel.toSprintLine(6300, 450, ISLAND_LOOP_REVERSE_ID)).toBeCloseTo(98);
  });

  it("bots don't follow oncoming wheels, and keep right when riders come the other way", () => {
    const pel = new Peloton(L, world.segments, (id) => (world.hasRoute(id) ? world.routeById(id) : null));
    const oncoming = (a: RiderState, b: RiderState) => {
      const r = world.routeById(a.routeId);
      if (r.oppositeId !== b.routeId) return null;
      const q = world.project(b.routeId, routePos(b), a.routeId)!;
      const d = wrap(q - routePos(a), r.length);
      return d > r.length / 2 ? d - r.length : d;
    };
    const sim = new RideSimulation(fwd, (id) => world.routeById(id), oncoming);
    const bot = new BotController(profile("bot"), ISLAND_LOOP_ID, p, -1.5, club, 7, pel);
    // Numerically 3 m ahead on the reverse route (miles away), and an oncoming rider 60 m up the road.
    const ghost = new BotController(profile("ghost"), ISLAND_LOOP_REVERSE_ID, p + 3, 0, club, 8, pel);
    const towards = new BotController(profile("towards"), ISLAND_LOOP_REVERSE_ID, L - p - 60, 1.2, club, 9, pel);
    for (const b of [bot, ghost, towards]) sim.add(b);
    for (let i = 0; i < 60; i += 1) sim.step(1 / 60);
    expect(bot.wheelId).toBeNull();
    expect(bot.keepRight).toBe(true);
    expect(bot.targetLateral).toBeGreaterThanOrEqual(0.6);
    expect(ghost.wheelId).toBeNull();
  });
});

describe("routes over the new roads", () => {
  const courses = [
    { fwd: HARBOUR_LOOP_ID, rev: HARBOUR_LOOP_REVERSE_ID, road: HARBOUR_FRONT, min: 3000, max: 4000 },
    { fwd: GRAVEL_ID, rev: GRAVEL_REVERSE_ID, road: FARM_GRAVEL, min: 5000, max: 8000 },
    { fwd: ISLAND_TOUR_ID, rev: ISLAND_TOUR_REVERSE_ID, road: NORTH_ROAD, min: 12000, max: 18000 },
  ];

  it.each(courses)("$fwd is a closed, continuous loop without kinks (both ways)", ({ fwd: f, rev: b, road, min, max }) => {
    for (const id of [f, b]) {
      const r = world.routeById(id);
      expect(r.id).toBe(id);
      expect(r.length).toBeGreaterThan(min);
      expect(r.length).toBeLessThan(max);
      let maxTurn = 0;
      let maxGradeJump = 0;
      for (let i = 0; i < r.count; i += 1) {
        const n = (i + 1) % r.count; // includes the closing pair (last → first sample)
        const p = (i - 1 + r.count) % r.count;
        const gap = Math.hypot(r.xs[n] - r.xs[i], r.zs[n] - r.zs[i]);
        expect(gap).toBeGreaterThan(1.9);
        expect(gap).toBeLessThan(2.1);
        expect(Math.abs(r.elevations[n] - r.elevations[i])).toBeLessThan(0.4);
        const a1 = Math.atan2(r.zs[i] - r.zs[p], r.xs[i] - r.xs[p]);
        const a2 = Math.atan2(r.zs[n] - r.zs[i], r.xs[n] - r.xs[i]);
        maxTurn = Math.max(maxTurn, Math.abs(Math.atan2(Math.sin(a2 - a1), Math.cos(a2 - a1))));
        maxGradeJump = Math.max(maxGradeJump, Math.abs(r.grades[n] - r.grades[i]));
      }
      // Junction turns are rounded (≥ ~8 m radius), no steps in the profile.
      expect(maxTurn).toBeLessThan(0.3);
      expect(maxGradeJump).toBeLessThan(0.06);
      // It actually rides its new road, through junctions with the loop.
      const legs = world.legs(id);
      expect(legs.map((l) => l.edge)).toEqual([LOOP_ROAD, road, LOOP_ROAD]);
      for (let k = 0; k < legs.length; k += 1) expect(wrap(legs[k].routeTo - legs[(k + 1) % legs.length].routeFrom + r.length / 2, r.length) - r.length / 2).toBeCloseTo(0, 6);
    }
  });

  it.each(courses)("$rev is $fwd backwards: position at d equals forward at L - d", ({ fwd: f, rev: b }) => {
    const a = world.routeById(f);
    const r = world.routeById(b);
    expect(r.length).toBeCloseTo(a.length, 6);
    expect(r.reverse).toBe(true);
    expect(a.oppositeId).toBe(b);
    const n = a.length;
    for (let d = 0; d < n; d += 7.77) {
      const p = r.sample(d);
      const q = a.sample(n - d);
      expect(Math.hypot(p.x - q.x, p.z - q.z)).toBeLessThan(1e-3);
      expect(p.y).toBeCloseTo(q.y, 3);
      expect(p.tx).toBeCloseTo(-q.tx, 2);
      expect(p.tz).toBeCloseTo(-q.tz, 2);
    }
  });

  it.each(courses)("U-turns on $fwd land on the same spot and round-trip", ({ fwd: f, rev: b }) => {
    const a = world.routeById(f);
    const r = world.routeById(b);
    for (let d = 0; d < a.length; d += 53.1) {
      const there = world.uTurn(f, d)!;
      expect(there.routeId).toBe(b);
      const p = a.sample(d);
      const q = r.sample(there.pos);
      expect(Math.hypot(p.x - q.x, p.z - q.z)).toBeLessThan(1e-3);
      const back = world.uTurn(b, there.pos)!;
      expect(back.routeId).toBe(f);
      expect(wrap(back.pos - d + a.length / 2, a.length) - a.length / 2).toBeCloseTo(0, 6);
    }
  });

  it.each(courses)("$fwd has its own segments each way, within the lap and fit for their kind", ({ fwd: f, rev: b }) => {
    for (const id of [f, b]) {
      const r = world.routeById(id);
      expect(r.segments.length).toBeGreaterThanOrEqual(2);
      for (const s of r.segments) {
        expect(s.start).toBeGreaterThanOrEqual(0);
        expect(s.end).toBeLessThan(r.length);
        const len = s.end - s.start;
        const avg = (r.elevationAt(s.end) - r.elevationAt(s.start)) / len;
        if (s.kind === "climb") {
          expect(len).toBeGreaterThan(400);
          expect(avg * len).toBeGreaterThan(40);
          expect(avg).toBeGreaterThan(0.035); // the loop's long Summit KOM averages 4%
          // Sustained: no descending 100 m inside (the loop's own KOM, reused on the tour, has a false flat).
          if (s.id !== "kom") for (let d = s.start; d < s.end - 100; d += 50) expect(r.elevationAt(d + 100)).toBeGreaterThan(r.elevationAt(d));
        } else {
          expect(len).toBeGreaterThanOrEqual(200);
          expect(len).toBeLessThanOrEqual(450);
          expect(Math.abs(avg)).toBeLessThan(0.05); // the loop's Harbour Sprint drops ~4.7% into the village
        }
      }
    }
    // Climbs are picked per direction: no reverse segment is a forward climb backwards (flat sprints may be).
    const a = world.routeById(f);
    const r = world.routeById(b);
    for (const s of r.segments) {
      for (const t of a.segments) {
        const overlap = Math.min(a.length - s.start, t.end) - Math.max(a.length - s.end, t.start);
        if (s.kind === "climb" || t.kind === "climb") expect(overlap).toBeLessThan(0.5 * (s.end - s.start));
      }
    }
  });

  it("rolls slower on gravel: the gravel route's lanes are gravel, everything else asphalt", () => {
    const g = world.routeById(GRAVEL_ID);
    expect(g.gravelShare).toBeGreaterThan(0.5);
    const legs = world.legs(GRAVEL_ID);
    const mid = (legs[1].routeFrom + legs[1].routeTo) / 2;
    expect(g.rollingAt(mid)).toBe(GRAVEL_ROLLING);
    expect(g.rollingAt(100)).toBe(1);
    expect(g.halfWidthAt(mid)).toBeLessThan(4);
    for (const id of [HARBOUR_LOOP_ID, ISLAND_TOUR_ID, ISLAND_LOOP_ID]) expect(world.routeById(id).gravelShare).toBe(0);
    // Same power, gravel vs asphalt: the rider is slower on gravel.
    const speedOn = (pos: number) => {
      const sim = new RideSimulation(g, (id) => world.routeById(id));
      const me = new LocalRiderController({ ...profile("me"), kind: "local" }, GRAVEL_ID, pos, 1.2);
      me.setInput({ power: 200, cadence: 90, heartRate: 0 });
      sim.add(me);
      const d0 = me.state.distance;
      for (let i = 0; i < 60 * 20; i += 1) sim.step(1 / 60);
      return me.state.distance - d0;
    };
    // Two flat-ish stretches: the foothill lane (gravel) vs the coast road (asphalt).
    const lane = g.segments.find((s) => s.id === "foothill-lane-sprint")!;
    expect(speedOn(lane.start - 60)).toBeLessThan(speedOn(900) * 0.95);
  });

  it("only routes that use a junction arm ride it", () => {
    // Loop just past the harbour turn-off: the island loop rides it, the harbour loop doesn't.
    expect(world.rides(ISLAND_LOOP_ID, LOOP_ROAD, 800)).toBe(true);
    expect(world.rides(HARBOUR_LOOP_ID, LOOP_ROAD, 800)).toBe(false);
    expect(world.rides(HARBOUR_LOOP_ID, HARBOUR_FRONT, 500)).toBe(true);
    expect(world.rides(ISLAND_LOOP_ID, HARBOUR_FRONT, 500)).toBe(false);
    // The tour rides the summit twice and every bit of the loop at least once except the west valley.
    expect(world.rides(ISLAND_TOUR_ID, LOOP_ROAD, 3000)).toBe(true);
    expect(world.rides(ISLAND_TOUR_ID, NORTH_ROAD, 1000)).toBe(true);
  });
});

describe("segments both ways", () => {
  const avgGrade = (r: Route, s: { start: number; end: number }) => (r.elevationAt(s.end) - r.elevationAt(s.start)) / (s.end - s.start);
  /** `seg` of route `id` on its opposite route: [start, end] there (null if it doesn't ride that road). */
  const onOpposite = (id: string, seg: { start: number; end: number }) => {
    const r = world.routeById(id);
    const o = world.routeById(r.oppositeId!);
    const near = (d: number) => (Math.abs(o.length - r.length) < 1 ? o.length - d : undefined);
    const a = world.project(id, seg.end, o.id, near(seg.end));
    const b = world.project(id, seg.start, o.id, near(seg.start));
    return a === null || b === null ? null : { o, start: a, end: b };
  };

  it("every flat sprint is raced the other way round too, over the same stretch, under its own name", () => {
    let checked = 0;
    for (const r of world.routes) {
      if (!r.oppositeId) continue;
      for (const s of r.segments) {
        if (s.kind !== "sprint" || Math.abs(avgGrade(r, s)) > FLAT_SPRINT_GRADE) continue;
        checked += 1;
        const m = onOpposite(r.id, s);
        expect(m).not.toBeNull();
        // Ridden the other way: the stretch's end comes first there.
        expect(m!.end).toBeGreaterThan(m!.start);
        const twin = m!.o.segments.find((t) => t.kind === "sprint" && Math.min(t.end, m!.end) - Math.max(t.start, m!.start) > 0.9 * (s.end - s.start));
        expect({ route: r.id, sprint: s.id, twin: !!twin }).toEqual({ route: r.id, sprint: s.id, twin: true });
        expect(Math.abs(avgGrade(m!.o, twin!))).toBeLessThanOrEqual(FLAT_SPRINT_GRADE);
        if (twin!.id !== s.id) expect(twin!.name).not.toBe(s.name);
      }
    }
    expect(checked).toBeGreaterThanOrEqual(20);
  });

  it("reuses the forward sprints that were one-way before", () => {
    const has = (id: string, seg: string) => world.routeById(id).segments.some((s) => s.id === seg);
    expect(has(HARBOUR_LOOP_REVERSE_ID, "harbour-wall-sprint")).toBe(true);
    expect(has(GRAVEL_REVERSE_ID, "orchard-lane-sprint")).toBe(true);
    expect(has("causeway-castle", "lagoon-west-sprint")).toBe(true);
    expect(has("causeway-castle-reverse", "upstream-sprint")).toBe(true);
    expect(has("causeway-castle-reverse", "causeway-out-sprint")).toBe(true);
    for (const id of ["sandpiper-sprint", "breakers-sprint"]) expect(has("saltwind-tt", id)).toBe(true);
    for (const id of ["tideline-sprint", "marram-sprint"]) expect(has("saltwind-tt-reverse", id)).toBe(true);
  });

  it("never turns a climb into a descent the other way", () => {
    for (const r of world.routes) {
      if (!r.oppositeId) continue;
      for (const c of r.segments.filter((s) => s.kind === "climb")) {
        const m = onOpposite(r.id, c);
        if (!m) continue;
        for (const t of m.o.segments) {
          const overlap = Math.min(t.end, m.end) - Math.max(t.start, m.start);
          if (overlap > 0.3 * (c.end - c.start)) expect(avgGrade(m.o, t)).toBeGreaterThan(-0.01);
        }
      }
    }
  });

  it("keeps every route's segments apart, mirrored ones with a sane gap", () => {
    const mirrored = new Set(ROUTE_DEFINITIONS.flatMap((d) => (d.mirrorSprints ?? []).map((m) => `${d.id}:${m.id}`)));
    for (const r of world.routes) {
      const segs = [...r.segments].sort((a, b) => a.start - b.start);
      for (let k = 0; k < segs.length; k += 1) {
        for (let j = k + 1; j < segs.length; j += 1) {
          const [a, b] = [segs[k], segs[j]];
          expect(b.start).toBeGreaterThanOrEqual(a.end);
          if (mirrored.has(`${r.id}:${a.id}`) || mirrored.has(`${r.id}:${b.id}`)) expect(b.start - a.end).toBeGreaterThanOrEqual(SEGMENT_GAP);
        }
      }
    }
  });
});
