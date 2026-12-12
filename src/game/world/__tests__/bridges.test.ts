// The kit factories reach the streaming worker pool (import.meta): not needed to build kits here.
jest.mock("../../render/workers/pool", () => ({ streamWorkers: () => null }));

import * as THREE from "three";
import { getWorld } from "../island";
import { bridgeDeckAt, deckLegFooting, SUSPENSION_FOOTWAY } from "../bridgeDeck";
import { archSpot } from "../../render/event/archFrame";
import { HOLLOWPINE_ROADS as HR, suspensionFrame } from "../roads/hollowpine";
import { SUSPENSION } from "../terrain/hollowpine";
import { auditWorld } from "../../dev/worldAudit";
import { openEdgeAudit } from "../../dev/openEdgeAudit";
import { closedStrip, openEdges } from "../../render/mainland/solid";
import { Facets } from "../../render/mainland/spokes/common";
import { SUSPENSION_DECK } from "../../render/mainland/hollowpine/bridges";
import { ARCH_RING_INSET } from "../../render/mainland/foothills/railway";
import { mainlandKitFactories } from "../../render/mainlandKits";
import { createMainlandScatter } from "../../render/workers/mainlandScatter";
import { footwayLamp, suspensionLayout } from "../../render/mainland/hollowpine/bridges";
import { pierStations, PIER_ROAD_CLEAR } from "../../render/mainland/foothills/railway";
import { roadDistanceOf } from "../../render/roadClearance";
import { getRailway } from "../mainland";
import { getMainlandSites } from "../mainlandSites";
import { eventLayout } from "../../render/event/layout";
import { layoutSpectators } from "../../render/event/crowd";

/**
 * Guardrails for every bridge and viaduct in the world (road `bridges` spans,
 * the kits that draw them, the generic decks): no step at a deck joint, no
 * ground poking through or over a deck end, no structure on any road, and the
 * suspension bridge's cable system hangs together.
 */
describe("bridges", () => {
  const world = getWorld();

  it("the drawn terrain stays below the road on every bridge span and 15 m beyond each end", () => {
    const scatter = createMainlandScatter(world, {});
    const bad: string[] = [];
    let spans = 0;
    for (const e of world.roads.edges) {
      if (e.hidden || !e.bridges.length) continue;
      const L = e.line;
      for (const [a, b] of e.bridges) {
        spans += 1;
        let worst = 0;
        let at = "";
        for (let s = Math.max(0, a - 15); s <= Math.min(L.length, b + 15); s += 1) {
          const i = Math.min(L.count - 1, Math.round(s / L.step));
          for (const o of [-0.95, -0.5, 0, 0.5, 0.95]) {
            const lat = o * e.style.half;
            const x = L.xs[i] - L.tzs[i] * lat;
            const z = L.zs[i] + L.txs[i] * lat;
            const over = scatter.surface(x, z) - (L.ys[i] + (e.bank ? e.bank[i] * lat : 0));
            if (over > worst) {
              worst = over;
              at = `@${s} m (${Math.round(x)}, ${Math.round(z)})`;
            }
          }
        }
        if (worst > 0.05) bad.push(`${e.id} [${Math.round(a)}-${Math.round(b)}]: ground ${worst.toFixed(2)} m over the road ${at}`);
      }
    }
    expect(spans).toBeGreaterThan(20);
    expect(bad).toEqual([]);
  });

  it("no bridge kit or generic deck stands on any carriageway, nor steps up at a deck joint (> 5 cm)", async () => {
    const ids = mainlandKitFactories(world)
      .filter((k) => (k.hides ?? []).some((h) => h.startsWith("bridge:")) || /viaduct/.test(k.id))
      .map((k) => k.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    expect(ids.length).toBeGreaterThan(15);
    const r = await auditWorld(new RegExp(`^(${ids.join("|")})$`), { decks: true, low: 0.05 });
    expect(r.failed).toEqual([]);
    expect(r.hits.map((h) => `${h.kit} [${h.mesh}] on ${h.edge} ${Math.round(h.from)}-${Math.round(h.to)} m, ${h.low.toFixed(2)}..${h.high.toFixed(2)} m up @${h.x},${h.z}`)).toEqual([]);
  }, 600_000);

  it("closed strips are watertight (no open edge), whatever order their section corners come in", () => {
    const fc = new Facets();
    const row = (x: number, flip: boolean) => {
      const r = [
        { x, y: 0, z: 0 },
        { x, y: 0, z: 1 },
        { x, y: 1, z: 1 },
        { x, y: 1.2, z: 0 },
      ];
      return flip ? r.reverse() : r;
    };
    closedStrip(fc, [row(0, false), row(2, false), row(5, false)], "#888");
    closedStrip(fc, [row(10, true), row(13, true)], "#888");
    expect(openEdges(fc.geometry())).toEqual([]);
  });

  it("no bridge kit shows an open wall end, parapet, kerb or footway to a rider (exposed internal faces)", () => {
    const r = openEdgeAudit(world, /^(hollowpine:suspension-bridge|hollowpine:narrows-bridge|spokes:spokes-.*-bridge|spokes:spokes-long-spoke|railway-viaduct|cadence-harbour|bridge:.*|causeway)$/);
    expect(r.kits).toBeGreaterThan(13);
    expect(r.hits.map((h) => `${h.kit} [${h.mesh}] ${h.len} m edge @${h.x},${h.y},${h.z} (${h.road} +${h.lat} m, ${h.dy} m up)`)).toEqual([]);
  }, 600_000);

  it("the suspension bridge's deck edge covers the road's shoulder (no water between the road and the kerb)", () => {
    const e = world.roads.edge(HR.bridge)!;
    expect(SUSPENSION_DECK.gutter).toBeLessThanOrEqual(e.style.half);
    // The gutter slab sits just over the shoulder's top at the carriageway edge and reaches the footway's kerb.
    expect(SUSPENSION_DECK.gutterTop).toBeGreaterThan(e.style.shoulder.top);
    expect(SUSPENSION_DECK.gutterTop).toBeLessThan(0.03);
    expect(e.style.half + e.style.shoulder.width).toBeLessThan(SUSPENSION_FOOTWAY.outer);
  });

  it("viaduct arch rings stand proud of the arch they line (no coincident soffit to z-fight)", () => {
    expect(ARCH_RING_INSET).toBeGreaterThanOrEqual(0.05);
  });

  it("viaduct piers stand clear of the roads passing under (a wide arch spans the road)", () => {
    const R = getRailway();
    const S = getMainlandSites(world);
    const rd = roadDistanceOf(world);
    const [a, b] = S.viaduct.span;
    const path: { x: number; y: number; z: number }[] = [];
    for (let s = a; s <= b; s += 6) {
      const i = Math.min(R.xs.length - 1, Math.round(s / R.step));
      path.push({ x: R.xs[i], y: R.ys[i], z: R.zs[i] });
    }
    let L = 0;
    for (let i = 1; i < path.length; i += 1) L += Math.hypot(path[i].x - path[i - 1].x, path[i].z - path[i - 1].z);
    const st = pierStations(path, L, 17, 5.6, rd);
    const bad = st.slice(1, -1).filter((p) => rd(p.x, p.z) < PIER_ROAD_CLEAR + 2.8);
    expect(S.viaduct.crosses).not.toBeNull();
    expect(bad.map((p) => `${Math.round(p.x)},${Math.round(p.z)}`)).toEqual([]);
  });

  it("race gantries on a bridge stand on its footway or parapet coping (never beside the deck over the water)", () => {
    const rd = roadDistanceOf(world);
    const bad: string[] = [];
    let onDecks = 0;
    for (const r of world.routes)
      for (const d of [0, ...r.segments.flatMap((s) => [s.start, s.end])]) {
        const f = archSpot(r, d, rd);
        if (!bridgeDeckAt(world, r.id, f.d)) continue;
        onDecks += 1;
        if (!deckLegFooting(world, r.id, f.d)) bad.push(`${r.id}@${Math.round(f.d)}`);
      }
    expect(onDecks).toBeGreaterThan(10);
    expect(bad).toEqual([]);
  });

  describe("suspension bridge", () => {
    const S = SUSPENSION;
    // Road height by distance from A (as the kit reads it).
    const e = world.roads.edge(HR.bridge)!;
    const pts: [number, number][] = [];
    for (let i = 0; i < e.line.count; i += 1) pts.push([suspensionFrame(e.line.xs[i], e.line.zs[i]).s, e.line.ys[i]]);
    pts.sort((p, q) => p[0] - q[0]);
    const roadY = (s: number) => {
      let k = 1;
      while (k < pts.length - 1 && pts[k][0] < s) k += 1;
      const [s0, y0] = pts[k - 1];
      const [s1, y1] = pts[k];
      return y0 + ((y1 - y0) * Math.min(1, Math.max(0, (s - s0) / (s1 - s0 || 1))));
    };
    const L = suspensionLayout(roadY);

    it("floor beams (at every hanger foot, 1.2 m deep) stay under the deck slab: nothing pokes up through the road or footway", () => {
      const bad = L.hangers.filter((h) => h.bottom + 0.6 > roadY(h.s) - 0.5).map((h) => Math.round(h.s));
      expect(L.hangers.length).toBeGreaterThan(50);
      expect(bad).toEqual([]);
    });

    it("hangers reach the main cable", () => {
      expect(L.hangers.length).toBeGreaterThan(100);
      // The tube is built through `stations`: its centre between them is the chord.
      const tube = (s: number) => {
        let k = 1;
        while (k < L.stations.length - 1 && L.stations[k] < s) k += 1;
        const a = L.stations[k - 1];
        const b = L.stations[k];
        return L.cableY(a) + ((L.cableY(b) - L.cableY(a)) * (s - a)) / (b - a);
      };
      const bad = L.hangers.filter((h) => Math.abs(h.top - tube(h.s)) > 0.1 || h.top - L.cableR < h.bottom + 1);
      expect(bad.map((h) => `${h.s}: top ${h.top.toFixed(2)} vs cable ${tube(h.s).toFixed(2)}`)).toEqual([]);
    });

    it("the main cable runs anchorage → saddles → anchorage and ends inside both anchorage housings", () => {
      expect(L.stations[0]).toBe(S.southAnchor);
      expect(L.stations[L.stations.length - 1]).toBe(S.northAnchor);
      expect(L.stations).toContain(S.southTower);
      expect(L.stations).toContain(S.northTower);
      // Over the saddles: inside the saddle housing (tower top .. +2.4).
      for (const s of [S.southTower, S.northTower]) {
        expect(L.cableY(s) - L.cableR).toBeGreaterThan(S.towerTop);
        expect(L.cableY(s) + L.cableR).toBeLessThan(S.towerTop + 2.4);
      }
      for (const [s, dirOut] of [
        [S.southAnchor, -1],
        [S.northAnchor, 1],
      ] as const) {
        const A = L.anchorage(s, dirOut);
        const top = (u: number) => A.topIn + ((A.topOut - A.topIn) * (u - A.sIn)) / (A.sOut - A.sIn);
        // The end point is inside the housing (all round, by the tube radius)...
        expect(L.cableLat - L.cableR).toBeGreaterThan(A.lat0);
        expect(L.cableLat + L.cableR).toBeLessThan(A.lat1);
        expect(L.cableY(s) - L.cableR).toBeGreaterThan(A.bottom);
        expect(L.cableY(s) + L.cableR).toBeLessThan(top(s));
        // ...and the cable enters through the span-side face, below the housing's top all the way in.
        expect(L.cableY(A.sIn) + L.cableR).toBeLessThan(A.topIn);
        for (let k = 0; k <= 20; k += 1) {
          const u = s + ((A.sIn - s) * k) / 20;
          expect(L.cableY(u) + L.cableR).toBeLessThan(top(u));
        }
      }
    });

    it("lamp standards are one connected piece (post, arm, lantern, glow)", () => {
      const lamp = footwayLamp({ x: 10, y: 40, z: 20 }, { x: -0.6, z: 0.8 }, 8.4, 1.5);
      const boxes = [...lamp.solid, lamp.glow].map((g) => {
        g.computeBoundingBox();
        return g.boundingBox!.clone().expandByScalar(0.01);
      });
      // Every part touches the post through a chain of touching parts.
      const seen = new Set([0]);
      for (let grew = true; grew; ) {
        grew = false;
        boxes.forEach((b, i) => {
          if (!seen.has(i) && [...seen].some((j) => boxes[j].intersectsBox(b))) {
            seen.add(i);
            grew = true;
          }
        });
      }
      expect(seen.size).toBe(boxes.length);
      // Standing on its base, the lantern out over the road side.
      expect(boxes[0].min.y).toBeCloseTo(40 - 0.01, 2);
      const head = new THREE.Vector3();
      boxes[3].getCenter(head);
      expect(Math.hypot(head.x - 10, head.z - 20)).toBeCloseTo(1.5, 1);
    });

    it("race-day spectators on the bridge stand on its footway, not inside it or over the water", () => {
      const route = world.routeById("bridge-to-bridge");
      const crowd = layoutSpectators(world, eventLayout(world, route)).flatMap((z) => z.people);
      const on = crowd.filter((p) => bridgeDeckAt(world, route.id, p.d)?.edge === HR.bridge);
      expect(on.length).toBeGreaterThan(50);
      const bad = on.filter((p) => {
        const s = route.sample(p.d);
        const lat = Math.abs((p.x - s.x) * -s.tz + (p.z - s.z) * s.tx);
        return Math.abs(p.y - (s.y + SUSPENSION_FOOTWAY.top)) > 0.02 || lat < SUSPENSION_FOOTWAY.inner + 0.2 || lat > SUSPENSION_FOOTWAY.outer - 0.2;
      });
      expect(bad.map((p) => `${Math.round(p.d)} m`)).toEqual([]);
      // Nor on any paved surface off the deck (the junction at A, where the KOM starts).
      const paved = crowd.filter((p) => !bridgeDeckAt(world, route.id, p.d) && world.traffic.edgeDistance(p.x, p.z, 6) < 0.3);
      expect(paved.map((p) => `${Math.round(p.d)} m (${Math.round(p.x)}, ${Math.round(p.z)})`)).toEqual([]);
    });
  });
});
