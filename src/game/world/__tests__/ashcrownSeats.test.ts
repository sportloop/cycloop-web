import * as THREE from "three";
import { getWorld } from "../island";
import { ashcrownHairpins, ashcrownKitFactories, ashcrownPath } from "../../render/mainland/ashcrown";
import { DECK_FLOAT, SEAT_RANGE, seatGround, seatLocal, type Seat } from "../../render/mainland/ashcrown/seat";
import { isSteps } from "../../render/mainland/steps";
import { roadDistanceOf } from "../../render/roadClearance";
import { createMainlandScatter } from "../../render/workers/mainlandScatter";
import { TREE_SHAPE } from "../../render/flora";

/**
 * Guardrail: Mount Ashcrown's buildings and vehicles (render/mainland/ashcrown/seat.ts)
 * sit on the drawn ground. Builds the kits that place them (the set pieces,
 * the summit, the road chunks with campervans) and checks every recorded
 * footprint: nothing floats (lowest point ≤ 0.4 m over the lowest ground
 * under it), no vehicle is sunk (> 1 m under the highest ground), buildings
 * stand on flat-enough ground and within reach of a road.
 */

/** Just enough of a 2D canvas for the sign atlases to draw into (node). */
function stubCanvas() {
  const ctx: Record<string, unknown> = {};
  const proxy = new Proxy(ctx, {
    get: (t, k: string) => {
      if (k in t) return t[k];
      if (k === "measureText") return (s: string) => ({ width: String(s).length * 8, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 });
      if (k === "createLinearGradient" || k === "createRadialGradient" || k === "createPattern") return () => ({ addColorStop() {} });
      if (k === "getImageData") return (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h });
      return () => undefined;
    },
    set: (t, k: string, v) => {
      t[k] = v;
      return true;
    },
  });
  const canvas = () => ({ width: 1, height: 1, style: {}, getContext: () => proxy, toDataURL: () => "", addEventListener() {} });
  const g = globalThis as Record<string, unknown>;
  g.getComputedStyle ??= () => ({ getPropertyValue: () => "" });
  g.document ??= { createElement: canvas, createElementNS: canvas, fonts: { status: "loaded", ready: new Promise(() => {}) }, body: {}, documentElement: { style: {} } };
}

describe("Mount Ashcrown seats", () => {
  stubCanvas();
  const world = getWorld();
  const scatter = createMainlandScatter(world, TREE_SHAPE);
  const H = scatter.surface;
  const roadDistance = roadDistanceOf(world);
  const P = ashcrownPath(world)!;
  // Campervans park at the top hairpins of the climb.
  const vans = ashcrownHairpins(P).filter((h) => h.part === 0 && h.n <= 5);
  const kits = ashcrownKitFactories(world).filter((f) => {
    if (f.id.startsWith("ashcrown-scenes") || f.id === "ashcrown-summit") return true;
    return f.id.startsWith("ashcrown-road:") && vans.some((h) => (f.dist?.(h.cx, h.cz) ?? Infinity) < -40);
  });
  const seats: Seat[] = [];
  /** Lanes / drives the kits lay to their buildings (root.userData.lanes). */
  const lanes: [number, number][] = [];
  let seed = 1;
  for (const f of kits) {
    let k = f.build({ heightAt: H, roadDistance, seed: 9000 + seed++ });
    if (isSteps(k)) {
      for (;;) {
        const r = k.next();
        if (r.done) {
          k = r.value;
          break;
        }
      }
    }
    k.update?.(0, new THREE.Vector3());
    k.object.traverse((o) => {
      seats.push(...((o.userData.seats as Seat[] | undefined) ?? []));
      for (const l of (o.userData.lanes as [number, number][][] | undefined) ?? []) lanes.push(...l);
    });
    k.dispose();
  }

  it("records the buildings and vehicles", () => {
    expect(seats.filter((s) => s.kind === "building").length).toBeGreaterThan(8);
    expect(seats.filter((s) => s.kind === "vehicle").length).toBeGreaterThan(6);
  });

  it("fans' cars park on the crowd hairpins' aprons, clear of the carriageway", () => {
    const cars = seats.filter((s) => s.what.startsWith("car@hairpin"));
    expect(new Set(cars.map((c) => c.what)).size).toBeGreaterThanOrEqual(3);
    const bad: string[] = [];
    for (const c of cars) {
      // Every footprint corner off the road (roadDistance is from the road edge).
      for (const [u, v] of [[-c.w / 2, -c.d / 2], [c.w / 2, -c.d / 2], [c.w / 2, c.d / 2], [-c.w / 2, c.d / 2]]) {
        const [x, z] = seatLocal(c.x, c.z, c.yaw, u, v);
        const d = roadDistance(x, z);
        if (d < 0.2) bad.push(`${c.what} corner (${x.toFixed(0)},${z.toFixed(0)}) ${d.toFixed(2)} m from the road edge`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("nothing floats, no vehicle is sunk", () => {
    const bad: string[] = [];
    for (const s of seats) {
      const at = `${s.what} @${s.x.toFixed(0)},${s.z.toFixed(0)}`;
      if (s.corners) {
        // Vehicles: every footprint corner within 0.4 m over / 1 m under its ground.
        const uv = [
          [-s.w / 2, -s.d / 2],
          [s.w / 2, -s.d / 2],
          [s.w / 2, s.d / 2],
          [-s.w / 2, s.d / 2],
        ];
        uv.forEach(([u, v], k) => {
          const g = H(...seatLocal(s.x, s.z, s.yaw, u, v));
          const y = s.corners![k];
          if (y - g > (s.deck !== undefined ? DECK_FLOAT : 0.4)) bad.push(`${at} corner ${k} floats ${(y - g).toFixed(2)} m`);
          if (g - y > 1) bad.push(`${at} corner ${k} buried ${(g - y).toFixed(2)} m`);
        });
        continue;
      }
      const g = seatGround(H, s.x, s.z, s.yaw, s.w, s.d);
      if (s.base - g.lo > (s.deck !== undefined ? DECK_FLOAT : 0.4)) bad.push(`${at} floats ${(s.base - g.lo).toFixed(2)} m`);
    }
    expect(bad).toEqual([]);
  });

  it("buildings stand on flat-enough ground, near a road", () => {
    const bad: string[] = [];
    for (const s of seats) {
      if (s.kind === "vehicle") continue;
      const g = seatGround(H, s.x, s.z, s.yaw, s.w, s.d);
      if (g.hi - g.lo > SEAT_RANGE[s.kind] + 0.05) bad.push(`${s.what} @${s.x.toFixed(0)},${s.z.toFixed(0)} on ${(g.hi - g.lo).toFixed(2)} m of slope`);
      // Reached from a road: within 60 m of one, or 30 m of a lane laid to it.
      const road = world.traffic.edgeDistance(s.x, s.z, 80);
      const lane = Math.min(Infinity, ...lanes.map(([x, z]) => Math.hypot(x - s.x, z - s.z)));
      if ((s.kind === "building" || s.kind === "mountain") && road > 60 && lane > 30) bad.push(`${s.what} @${s.x.toFixed(0)},${s.z.toFixed(0)} is ${road.toFixed(0)} m from a road, ${lane.toFixed(0)} m from a lane`);
    }
    expect(bad).toEqual([]);
  });
});
