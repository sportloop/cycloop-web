import type { World } from "../../../world/island";
import { riverAt, riverPoint } from "../../../world/mainland";
import { STRAND } from "../../../world/mainlandLayout";
import { FEATURE_ROADS, PIER, STRAND_GANTRIES } from "../../../world/roads/features";
import { CLIFFS, getLake, GORGE, gorgeRidge, lighthouseSpot, sdLine } from "../../../world/terrain/features";
import type { MainlandKitFactory } from "../../mainlandKits";
import { villageSteps } from "../plateau/village";
import { expectWalkable } from "../../walkable";
import { chalkFaceSteps, coveSteps, headLightSteps } from "./cliffs";
import { bounds, edgeFrames, edgeLength, edgeOf, nearestS, type Frame } from "./common";
import { damSteps } from "./dam";
import { gorgeSteps } from "./gorge";
import { buildRecta } from "./recta";
import { buildPierHead, buildSaltings, buildTimingGantry } from "./strand";

/**
 * Factories for the second batch of mainland feature kits (render/mainlandKits.ts
 * adds them all with one line). Placed from the road graph and
 * world/terrain/features.ts.
 */

const VALLEY = "river-valley-road";
const STRAND_ROAD = "saltwind-strand";
const COAST_ROAD = "south-coast-road";
const R = FEATURE_ROADS;

const flip = (f: Frame): Frame => ({ ...f, tx: -f.tx, tz: -f.tz, rx: -f.rx, rz: -f.rz });

/** Discs the river's bank dressing (willows, reeds) keeps out of: the dam body and the reservoir. */
export function featureRiverClear(): { x: number; z: number; r: number }[] {
  const L = getLake();
  const out = [{ x: L.centre[0] + L.down[0] * 25, z: L.centre[1] + L.down[1] * 25, r: L.half + 30 }];
  for (let t = L.t - 120; t > L.t - L.up; t -= 120) {
    const p = riverPoint(t);
    out.push({ x: p.x, z: p.z, r: 110 });
  }
  return out;
}

export function featureKitFactories(world: World): MainlandKitFactory[] {
  const out: MainlandKitFactory[] = [];

  // --- Cadence Gorge --------------------------------------------------------------
  {
    const e = edgeOf(world, VALLEY);
    const L = e.line;
    let s0 = Infinity;
    let s1 = -Infinity;
    for (let i = 0; i < L.count; i += 1) {
      const r = riverAt(L.xs[i], L.zs[i], 80);
      if (!r || gorgeRidge(L.xs[i], L.zs[i]) < 0.12) continue;
      s0 = Math.min(s0, i * L.step);
      s1 = Math.max(s1, i * L.step);
    }
    const along = (t: number) => {
      const p = riverPoint(t);
      return nearestS(world, VALLEY, p.x + p.tz * GORGE.roadLat, p.z - p.tx * GORGE.roadLat).s;
    };
    const ts = along(GORGE.tunnel.t);
    const gs = along(GORGE.gallery.t);
    const road = edgeFrames(world, VALLEY, s0 - 40, s1 + 40, 2);
    const tunnel = edgeFrames(world, VALLEY, ts - GORGE.tunnel.half, ts + GORGE.tunnel.half, 2);
    const gallery = edgeFrames(world, VALLEY, gs - GORGE.gallery.half, gs + GORGE.gallery.half, 2);
    const bb = bounds(road);
    out.push({
      id: "feature:gorge",
      at: bb.at,
      reach: bb.reach + 120,
      view: 1800,
      build: (ctx) => gorgeSteps(ctx, { road, half: e.style.half, tunnel, gallery }),
    });
  }

  // --- Ashcrown Dam + reservoir -------------------------------------------------------
  {
    const crest = edgeFrames(world, R.damCrest, 0, Infinity, 2);
    const wl = edgeLength(world, R.damWest);
    const keeper = edgeFrames(world, R.damWest, wl - 38, wl - 38, 1)[0];
    const half = edgeOf(world, R.damCrest).style.half;
    const L = getLake();
    const b = L.box;
    out.push({
      id: "feature:dam",
      at: { x: (b.minX + b.maxX) / 2, z: (b.minZ + b.maxZ) / 2 },
      reach: Math.hypot(b.maxX - b.minX, b.maxZ - b.minZ) / 2,
      view: 2600,
      build: (ctx) => damSteps(ctx, { crest, half, keeper }),
    });
  }

  // --- Via Recta: poplars + milestones, per ~1.2 km stretch -----------------------------
  {
    const len = edgeLength(world, R.roman);
    const half = edgeOf(world, R.roman).style.half;
    const n = Math.max(1, Math.round(len / 1200));
    const miles = [1, 2, 3, 4, 5].map((k) => ({ s: k * 1480, n: k })).filter((m) => m.s < len - 60);
    for (let k = 0; k < n; k += 1) {
      const s0 = (len * k) / n;
      const s1 = (len * (k + 1)) / n;
      const road = edgeFrames(world, R.roman, s0, s1, 1);
      const bb = bounds(road);
      out.push({
        id: `feature:via-recta-${k}`,
        at: bb.at,
        reach: bb.reach + 20,
        view: 1600,
        build: (ctx) => buildRecta(ctx, { road, half, clear: [55, len - 55], miles: miles.filter((m) => m.s >= s0 && m.s < s1) }),
      });
    }
  }

  // --- White cliffs, lighthouse, fishing cove -------------------------------------------
  {
    const span = CLIFFS.x1 - CLIFFS.x0;
    const n = Math.round(span / 1100);
    for (let k = 0; k < n; k += 1) {
      const x0 = CLIFFS.x0 + (span * k) / n;
      const x1 = CLIFFS.x0 + (span * (k + 1)) / n;
      const zA = sdLine(x0, 30);
      const zB = sdLine(x1, 30);
      out.push({
        id: `feature:chalk-${k}`,
        at: { x: (x0 + x1) / 2, z: (zA + zB) / 2 },
        reach: Math.hypot(x1 - x0, zB - zA) / 2 + 80,
        view: 3200,
        build: (ctx) => chalkFaceSteps(ctx, x0, x1),
      });
    }
    const lh = lighthouseSpot();
    out.push({ id: "feature:lighthouse", at: { x: lh.x, z: lh.z }, reach: 60, view: 4000, build: (ctx) => headLightSteps(ctx) });
    const cx = CLIFFS.cove.x;
    const cz = sdLine(cx, 0);
    out.push({ id: "feature:cove", at: { x: cx, z: cz }, reach: 260, view: 2200, build: (ctx) => coveSteps(ctx) });
    // The cove's houses: a village along the coast road where it drops to the harbour front.
    const at = nearestS(world, COAST_ROAD, cx, sdLine(cx, 60));
    const roadPath = edgeFrames(world, COAST_ROAD, at.s - 300, at.s + 300, 3).map((f) => ({ x: f.x, y: f.y, z: f.z }));
    const centre = { x: cx, z: sdLine(cx, 80) };
    expectWalkable({ id: "village:Chalkhaven", x0: centre.x - 240, x1: centre.x + 240, z0: centre.z - 240, z1: centre.z + 240 });
    out.push({
      id: "feature:cove-village",
      at: centre,
      reach: 170,
      view: 2200,
      build: (ctx) =>
        villageSteps(ctx, { centre, roadPath, style: "provencal", name: "Chalkhaven", roadWidth: 2 * edgeOf(world, COAST_ROAD).style.half, halfLength: 80 }),
    });
  }

  // --- Saltings boardwalk ----------------------------------------------------------------
  {
    const deck = edgeFrames(world, R.boardwalkDeck, 0, Infinity, 2);
    const half = edgeOf(world, R.boardwalkDeck).style.half;
    const bb = bounds(deck);
    out.push({ id: "feature:saltings", at: bb.at, reach: bb.reach + 30, view: 1500, build: (ctx) => buildSaltings(ctx, deck, half) });
  }

  // --- Saltwind Strand: TT start house, timing gantries, pier head ------------------------
  {
    const half = edgeOf(world, STRAND_ROAD).style.half;
    const labels = ["START", "SPLIT", "FINISH"];
    STRAND_GANTRIES.forEach((z, k) => {
      const s = nearestS(world, STRAND_ROAD, STRAND.x, z).s;
      let f = edgeFrames(world, STRAND_ROAD, s, s, 1)[0];
      if (f.tz < 0) f = flip(f); // travel south (the TT direction)
      const landSide = (f.rx > 0 ? 1 : -1) as 1 | -1;
      out.push({
        id: `feature:gantry-${k}`,
        at: { x: f.x, z: f.z },
        reach: 30,
        view: 1400,
        build: (ctx) => buildTimingGantry(ctx, f, half, labels[k], k === 0, landSide),
      });
    });
    const deck = edgeFrames(world, R.pierDeck, 0, Infinity, 2);
    const dh = edgeOf(world, R.pierDeck).style.half;
    const [hx, hz] = PIER.head;
    const legs = [
      deck.filter((f) => f.z < hz && Math.hypot(f.x - hx, f.z - hz) > PIER.radius + 6),
      deck.filter((f) => f.z > hz && Math.hypot(f.x - hx, f.z - hz) > PIER.radius + 6),
    ];
    const deckY = deck[Math.floor(deck.length / 2)].y;
    out.push({
      id: "feature:pier-head",
      at: { x: (hx + PIER.deckX) / 2, z: hz },
      reach: (PIER.deckX - hx) / 2 + 50,
      view: 1600,
      build: (ctx) => buildPierHead(ctx, { x: hx, z: hz }, PIER.radius, deckY, legs, dh),
    });
  }

  return out;
}
