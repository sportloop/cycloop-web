import * as THREE from "three";
import { loopDelta, wrap } from "../../core/math";
import { routePos } from "../../core/types";
import { getAdStats, recordAdImpressions, releaseAdSlots } from "../ads";
import type { FrameContext, SystemFactory, SystemInit, WorldSystem } from "../systems";
import { archRuntime, createArches } from "./arches";
import { createCrowdSystem } from "./crowd";
import { createDressingSystem } from "./dressing";
import { createRouteClosures } from "./closures";
import { eventLayout, sharedEventLayout } from "./layout";
import { createSuperfanSystem } from "./superfans";
import { EVENT_UNIFORMS, hype } from "./shared";

/**
 * Race-day systems: the shared event clock (banner/flag flutter, finish
 * clocks, crowd hype, ad impressions), spectator crowds, KOM superfans,
 * gantries and barrier/flag/bunting dressing.
 *
 * Segment dressing is per route (direction): only the followed rider's route
 * is shown (see layout.ts for why). Its set is built up front together with
 * the opposite direction's (hidden), so a U-turn just swaps visibility.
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
          if (c.routeId !== routeId || c.position.distanceToSquared(ctx.cameraPosition) > 260 * 260) continue;
          const start = active.get(c.segmentId);
          const done = finished.get(c.segmentId);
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

type RouteSet = { group: THREE.Group; systems: WorldSystem[] };

/**
 * Gantries, segment crowds, superfans and barriers/billboards/slogans for the
 * followed rider's route. Sets are built per route; only the active one is
 * visible and updated, so the cost matches a single route's dressing.
 */
function createRouteDressing(init: SystemInit): WorldSystem {
  const { world } = init;
  const root = new THREE.Group();
  root.name = "event-route-dressing";
  const sets = new Map<string, RouteSet>();
  const build = (id: string) => {
    const existing = sets.get(id);
    if (existing) return existing;
    const route = world.routeById(id);
    const layout = eventLayout(world, route);
    const group = new THREE.Group();
    group.name = `event-route:${route.id}`;
    group.visible = false;
    group.add(createArches(route, route.segments, layout.idPrefix));
    const closures = createRouteClosures(world, route);
    if (closures) group.add(closures);
    const systems = [createCrowdSystem(world, layout), createSuperfanSystem(world, layout), createDressingSystem(world, layout)].filter(
      (x): x is WorldSystem => !!x
    );
    for (const sys of systems) group.add(sys.object);
    root.add(group);
    const set = { group, systems };
    sets.set(route.id, set);
    return set;
  };
  const initial = world.routeById(init.routeId ?? world.route.id);
  build(initial.id).group.visible = true;
  if (initial.oppositeId) build(initial.oppositeId);
  let activeId = initial.id;
  return {
    name: "event-route-dressing",
    object: root,
    update(ctx: FrameContext) {
      const id = ctx.focus ? world.routeById(ctx.focus.state.routeId).id : activeId;
      if (id !== activeId) {
        sets.get(activeId)!.group.visible = false;
        activeId = id;
        build(id).group.visible = true;
      }
      for (const sys of sets.get(activeId)!.systems) sys.update(ctx);
    },
    dispose() {
      for (const set of sets.values()) for (const sys of set.systems) sys.dispose?.();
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
    (init) => createRouteDressing(init),
    (init) => createDressingSystem(init.world, sharedEventLayout(init.world)),
  ];
}
