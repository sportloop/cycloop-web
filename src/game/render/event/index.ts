import * as THREE from "three";
import { loopDelta, wrap } from "../../core/math";
import { routePos } from "../../core/types";
import { getAdStats, recordAdImpressions, releaseAdSlots } from "../ads";
import type { FrameContext, SystemFactory, SystemInit, WorldSystem } from "../systems";
import type { Route } from "../../core/route";
import { workQueueOf } from "../workQueue";
import { walkableReady } from "../walkable";
import { archRuntime, gateArch, releaseArchClocks, type ArchClock } from "./arches";
import { createCrowdSystem, spectatorSteps, type CrowdGroup } from "./crowd";
import { createDressingSystem } from "./dressing";
import { createStaticClosures } from "./closures";
import { sharedEventLayout } from "./layout";
import { eventPlan, siteBarriers, sitePeopleFilter, type Site } from "./plan";
import { createSuperfanSystem } from "./superfans";
import { EVENT_UNIFORMS, hype } from "./shared";

/**
 * Race-day systems: the shared event clock (banner/flag flutter, finish
 * clocks, crowd hype, ad impressions), spectator crowds, KOM superfans,
 * gantries and barrier/flag/bunting dressing.
 *
 * Segment dressing is world scenery (event/plan.ts): every segment's
 * gantries, crowds and barriers stand whichever route or direction you ride,
 * streamed in by distance. Only timing (clocks, superfans' chase) follows the
 * rider's route and direction.
 */

function formatElapsed(s: number) {
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  return `${m}:${sec < 10 ? "0" : ""}${sec.toFixed(1)}`;
}

function formatClock(hours: number) {
  const h = Math.floor(hours) % 24;
  const m = Math.floor((hours - Math.floor(hours)) * 60);
  return `${h}:${m < 10 ? "0" : ""}${m}`;
}

const liveClocks = new WeakMap<Route, Map<ArchClock, boolean>>();
/** Does gantry clock `c` time one of `route`'s segments (same id, finishing at this gantry)? */
function liveClock(route: Route, c: ArchClock) {
  let m = liveClocks.get(route);
  if (!m) liveClocks.set(route, (m = new Map()));
  let v = m.get(c);
  if (v === undefined) {
    v = route.segments.some((seg) => {
      if (seg.id !== c.segmentId) return false;
      const e = route.sample(wrap(seg.end, route.length));
      return Math.hypot(e.x - c.end.x, e.z - c.end.z) < 60;
    });
    m.set(c, v);
  }
  return v;
}

/** Event clock + race-state glue. Must run before the crowds (it sets hype). */
function createEventClock(init: SystemInit): WorldSystem {
  const object = new THREE.Group();
  object.name = "event-clock";
  const world = init.world;
  const active = new Map<string, number>(); // segment id -> start (ctx.time)
  const finished = new Map<string, { elapsed: number; at: number }>();
  let prevD: number | null = null;
  let clockTick = 0;
  let routeId = init.routeId ?? world.route.id;
  return {
    name: "event-clock",
    object,
    update(ctx: FrameContext) {
      EVENT_UNIFORMS.uEventTime.value = ctx.time;
      EVENT_UNIFORMS.uEventWind.value = 0.45 + ctx.env.wind.strength * 1.3;
      hype.value *= Math.exp(-ctx.dt / 4.5);

      const focus = ctx.focus;
      // New route (U-turn): attempts on the old one are void.
      if (focus && focus.state.routeId !== routeId) {
        routeId = focus.state.routeId;
        active.clear();
        finished.clear();
        prevD = null;
      }
      const route = world.routeById(routeId);
      const L = route.length;
      for (const e of ctx.events) {
        if (!focus || !("riderId" in e) || e.riderId !== focus.id) continue;
        if (e.type === "segment-complete") {
          hype.value = 1;
          const started = active.get(e.segmentId);
          finished.set(e.segmentId, { elapsed: started !== undefined ? ctx.time - started : e.elapsed / 1000, at: ctx.time });
          active.delete(e.segmentId);
        } else if (e.type === "attack") hype.value = Math.max(hype.value, 0.5);
        else if (e.type === "segment-start") active.set(e.segmentId, ctx.time);
      }
      // Track segment starts ourselves too (lap-relative crossing of seg.start).
      if (focus) {
        const d = wrap(routePos(focus.state), L);
        if (prevD !== null && Math.abs(loopDelta(prevD, d, L)) < 50) {
          for (const seg of route.segments) {
            const a = loopDelta(seg.start, prevD, L);
            const b = loopDelta(seg.start, d, L);
            if (a < 0 && b >= 0) active.set(seg.id, ctx.time);
            const ea = loopDelta(seg.end, prevD, L);
            const eb = loopDelta(seg.end, d, L);
            if (ea < 0 && eb >= 0 && active.has(seg.id)) {
              finished.set(seg.id, { elapsed: ctx.time - active.get(seg.id)!, at: ctx.time });
              active.delete(seg.id);
              hype.value = Math.max(hype.value, 0.8);
            }
          }
        }
        prevD = d;
      }

      // Finish clocks: ~10 Hz, only when the camera is near.
      clockTick -= ctx.dt;
      if (clockTick <= 0) {
        clockTick = 0.1;
        for (const c of archRuntime.clocks) {
          if (c.position.distanceToSquared(ctx.cameraPosition) > 260 * 260) continue;
          // Timing only on clocks of this route's segments (same id, ending at this gantry); the rest tell the time.
          const live = liveClock(route, c);
          const start = live ? active.get(c.segmentId) : undefined;
          const done = live ? finished.get(c.segmentId) : undefined;
          if (start !== undefined) c.draw(formatElapsed(ctx.time - start));
          else if (done && ctx.time - done.at < 12) c.draw(Math.floor((ctx.time - done.at) * 2) % 2 ? formatElapsed(done.elapsed) : "");
          else c.draw(formatClock(ctx.env.timeOfDay));
        }
      }

      ctx.camera.updateMatrixWorld();
      recordAdImpressions(ctx.camera, ctx.dt);
    },
    dispose() {
      releaseAdSlots(init.scene);
    },
  };
}

/** Build a site / gantry when the camera (or the road ahead) is this close to its extent (m)… */
const SITE_BUILD = 650;
const GATE_BUILD = 1500;
/** …and drop it again this far out. */
const SITE_DROP = 1500;
const GATE_DROP = 2400;

type Built = { object: THREE.Object3D; systems: WorldSystem[]; crowd: CrowdGroup | null };

/** Free a built gantry (all its geometry, materials and textures are its own). */
function disposeArch(o: THREE.Object3D) {
  releaseArchClocks(o);
  releaseAdSlots(o);
  o.traverse((m) => {
    if (!(m instanceof THREE.Mesh)) return;
    m.geometry.dispose();
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
      const map = (mat as THREE.MeshBasicMaterial).map;
      // Ad creatives are the provider's; banner / clock canvases are ours.
      if (map && !m.name.startsWith("ad:")) map.dispose();
      mat.dispose();
    }
  });
}

/**
 * Race-day dressing as world props (event/plan.ts): every segment's gantries,
 * crowds, superfans, barriers, billboards and slogans, whichever route or
 * direction is ridden. Streamed: a site / gantry is built (through the work
 * queue, a slice at a time) once the camera or the road ahead nears it, and
 * freed again when far behind.
 */
function createEventWorld(init: SystemInit): WorldSystem {
  const { world } = init;
  const root = new THREE.Group();
  root.name = "event-world";
  const plan = eventPlan(world);
  const crowd = createCrowdSystem(world);
  root.add(crowd.object);
  const queue = workQueueOf(init.scene);
  const sites = new Map<number, Built>();
  const gates = new Map<number, THREE.Object3D>();
  const pending = new Set<string>();
  const cam = new THREE.Vector3();
  const cost = (x: number, z: number, r: number) => (queue ? queue.focus.pointCost(x, z, r) : Math.max(0, Math.hypot(x - cam.x, z - cam.z) - r));

  function* buildSite(site: Site): Generator<void, Built> {
    // The walkable surface under the site first (a town's hardscape: render/walkable.ts).
    yield* walkableReady(site.x, site.z, site.r + 30);
    const runs = siteBarriers(plan, site.index);
    yield;
    const accept = sitePeopleFilter(plan, site.index);
    const people = (yield* spectatorSteps(world, site.layout, accept)).flatMap((z) => z.people);
    yield;
    const group = people.length ? crowd.add(people, `crowd:${site.key}`) : null;
    yield;
    const object = new THREE.Group();
    object.name = `event-site:${site.key}`;
    const systems = [createDressingSystem(world, site.layout, { runs, gates: plan.gates, clear: accept }), createSuperfanSystem(world, site.layout)].filter((x): x is WorldSystem => !!x);
    for (const sys of systems) object.add(sys.object);
    return { object, systems, crowd: group };
  }

  const dropSite = (i: number) => {
    const b = sites.get(i)!;
    sites.delete(i);
    root.remove(b.object);
    if (b.crowd) crowd.remove(b.crowd);
    for (const sys of b.systems) sys.dispose?.();
  };

  const schedule = (id: string, priority: () => number, steps: Generator<void, unknown>, done: (v: unknown) => void) => {
    pending.add(id);
    const step = () => {
      const r = steps.next();
      if (r.done) {
        pending.delete(id);
        done(r.value);
        return false;
      }
      return true;
    };
    if (!queue) {
      while (step());
      return;
    }
    queue.add({ id, priority, run: () => step() });
  };

  return {
    name: "event-world",
    object: root,
    update(ctx: FrameContext) {
      cam.copy(ctx.cameraPosition);
      for (let i = 0; i < plan.gates.length; i += 1) {
        const g = plan.gates[i];
        const d = cost(g.spot.x, g.spot.z, 6);
        const built = gates.get(i);
        if (!built && d < GATE_BUILD && !pending.has(`gate:${i}`)) {
          schedule(
            `gate:${i}`,
            () => cost(g.spot.x, g.spot.z, 6),
            (function* () {
              yield* walkableReady(g.spot.x, g.spot.z, 12);
              return gateArch(g, world);
            })(),
            (o) => {
              const obj = o as THREE.Object3D;
              if (cost(g.spot.x, g.spot.z, 6) > GATE_DROP) return disposeArch(obj);
              gates.set(i, obj);
              root.add(obj);
            }
          );
        } else if (built && d > GATE_DROP) {
          gates.delete(i);
          root.remove(built);
          disposeArch(built);
        }
      }
      for (const site of plan.sites) {
        const built = sites.get(site.index);
        const id = `event-site:${site.index}`;
        const d = cost(site.x, site.z, site.r);
        if (!built && !pending.has(id) && d < SITE_BUILD) {
          schedule(
            id,
            () => cost(site.x, site.z, site.r),
            buildSite(site),
            (b) => {
              sites.set(site.index, b as Built);
              root.add((b as Built).object);
            }
          );
        } else if (built && d > SITE_DROP) dropSite(site.index);
      }
      crowd.update(ctx);
      for (const b of sites.values()) for (const sys of b.systems) sys.update(ctx);
    },
    dispose() {
      for (const i of [...sites.keys()]) dropSite(i);
      for (const o of gates.values()) disposeArch(o);
      gates.clear();
      crowd.dispose?.();
    },
  };
}

/** Systems owned by this area. Return factories; the renderer instantiates them. */
export function createEventSystems(): SystemFactory[] {
  if (typeof window !== "undefined" && process.env.NODE_ENV !== "production") {
    (window as unknown as { __cycloopAds?: unknown }).__cycloopAds = { getAdStats };
  }
  return [
    (init) => createEventClock(init),
    (init) => createCrowdSystem(init.world, sharedEventLayout(init.world)),
    (init) => createEventWorld(init),
    (init) => createDressingSystem(init.world, sharedEventLayout(init.world)),
    // ROAD CLOSED barriers: static scenery on unrideable stubs only (world/closures.ts).
    (init) => ({ name: "road-closures", object: createStaticClosures(init.world) ?? new THREE.Group(), update() {} }),
  ];
}
