// The kit table imports the streaming worker pool (import.meta): not needed to build kits here.
jest.mock("../../render/workers/pool", () => ({ streamWorkers: () => null }));

import { getWorld } from "../island";
import { ashcrownHairpins, ashcrownPath } from "../../render/mainland/ashcrown";
import { mainlandKitFactories } from "../../render/mainlandKits";
import { roadDistanceOf } from "../../render/roadClearance";
import { createMainlandScatter } from "../../render/workers/mainlandScatter";
import { TREE_SHAPE } from "../../render/flora";
import { auditParkingKits, type CarAuditResult } from "../../dev/carAudit";
import { carFootprint, Parking, rectsOverlap } from "../../render/props/parking";
import { CAR_KINDS } from "../../render/props/cars";

/**
 * Guardrail: parked vehicles and lot markings (render/props/parking.ts). Builds
 * the kits that park cars — Mount Ashcrown's set pieces (the lift station's
 * yard), its summit car park and the crowd hairpins' road chunks, the plateau
 * villages' piazzas, Port Cadence's crit paddock — and runs the car audit
 * (dev/carAudit.ts): no two footprints overlap, none on a building or the
 * carriageway, tyres on their surface, bay lines within 3 cm of the tarmac.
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

describe("parking helper", () => {
  it("footprints are the models' real plan size", () => {
    for (const k of CAR_KINDS) {
      const f = carFootprint(k);
      expect(f.d).toBeGreaterThan(3.4);
      expect(f.d).toBeLessThan(5.6);
      expect(f.w).toBeGreaterThan(1.6);
      expect(f.w).toBeLessThan(2.4);
      expect(f.wheels).toHaveLength(4);
    }
    expect(carFootprint("pickup").d).toBeGreaterThan(carFootprint("hatch").d + 1);
  });

  it("never parks a car into another, nor off its surface", () => {
    const lot = new Parking({ surface: (x) => x * 0.05 });
    const fp = carFootprint("van");
    expect(lot.place(fp, 0, 0, 0, "a")).not.toBeNull();
    // Nose to tail closer than the van is long: refused.
    expect(lot.place(fp, 0, fp.d - 0.5, 0, "b")).toBeNull();
    expect(lot.place(fp, 0, fp.d + 0.5, 0, "c")).not.toBeNull();
    // Side by side, mirrors touching: refused; a bay over: fine.
    expect(lot.place(fp, fp.w - 0.1, 0, 0, "d")).toBeNull();
    expect(lot.place(fp, fp.w + 0.5, 0, 0, "e")).not.toBeNull();
    for (let i = 0; i < lot.cars.length; i += 1) for (let j = i + 1; j < lot.cars.length; j += 1) expect(rectsOverlap(lot.cars[i].rect, lot.cars[j].rect)).toBe(false);
    // Rolled to the slope across it (local +X rises with world +X at yaw 0).
    expect(lot.cars[0].roll).toBeCloseTo(Math.atan(0.05), 3);
    lot.blockCircle(20, 0, 1);
    expect(lot.place(fp, 20, 0, 0, "f")).toBeNull();
  });
});

describe("parked cars across the world", () => {
  stubCanvas();
  const world = getWorld();
  const scatter = createMainlandScatter(world, TREE_SHAPE);
  const P = ashcrownPath(world)!;
  const crowds = ashcrownHairpins(P).filter((h) => h.part === 0 && h.n <= 5);
  const kits = mainlandKitFactories(world).filter((f) => {
    if (f.id.startsWith("ashcrown-scenes") || f.id === "ashcrown-summit" || f.id.startsWith("village:") || f.id === "cadence-crit") return true;
    return f.id.startsWith("ashcrown-road:") && crowds.some((h) => (f.dist?.(h.cx, h.cz) ?? Infinity) < -40);
  });
  let r: CarAuditResult;
  beforeAll(async () => {
    r = await auditParkingKits(kits, { ground: scatter.surface, roadDistance: roadDistanceOf(world) });
  }, 600000);

  it("builds the kits and finds their cars and bay lines", () => {
    expect(r.failed).toEqual([]);
    expect(r.cars).toBeGreaterThan(30);
    expect(r.marks).toBeGreaterThan(20);
    expect(Object.keys(r.perKit).some((k) => k.startsWith("ashcrown-road:"))).toBe(true);
  });

  it("no car overlaps another, a building or the carriageway; tyres on the ground; lines on the tarmac", () => {
    expect(r.hits.map((h) => `${h.kit} ${h.what} @${h.x},${h.z}: ${h.problem}`)).toEqual([]);
  });
});
