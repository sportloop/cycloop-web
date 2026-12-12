import type { World } from "../../../world/island";
import { NODE } from "../../../world/mainlandLayout";
import { ASHCROWN_ROADS } from "../../../world/roads/ashcrown";
import { ACT, ASHCROWN_RIM, ashcrownPlan } from "../../../world/roads/ashcrownPlan";
import type { MainlandKitFactory } from "../../mainlandKits";
import { actRange, nearestAsh, sampleAsh, type AshHairpin, type AshKm, type AshPath, type AshSample, type AshSpan } from "./path";
import { buildAshcrownRoad } from "./road";
import { ashcrownSceneFactories, ashcrownSceneKeepOut } from "./scenes";
import { ashcrownStructureFactories } from "./structures";
import { ashcrownForceFactories } from "./falls";
import { buildAshcrownSummit } from "./summit";

/**
 * Mount Ashcrown's kits (render/mainlandKits.ts adds them with one line):
 * the road dressing in ~1.5 km chunks along the chain (walls, hairpins,
 * boards, cover, fans) and the summit plateau (gate, hotel, café,
 * observatory, viewpoint, crater).
 */

const STEP = 2;
const CHUNK = 1500;
/** Top climb hairpins with fans (numbers count down to the summit). */
const CROWD_HAIRPINS = 5;

/** The chain's sections joined into one evenly sampled centreline. */
export function ashcrownPath(world: World): AshPath | null {
  const ids = world.roads.chains.get(ASHCROWN_ROADS.chain);
  if (!ids?.length) return null;
  const xs: number[] = [];
  const ys: number[] = [];
  const zs: number[] = [];
  const parts: number[] = [];
  const halves: number[] = [];
  const banks: number[] = [];
  let komS = 0;
  let summitS = 0;
  let wfS = 0;
  let total = 0;
  for (const id of ids) {
    const e = world.roads.edge(id);
    if (!e) continue;
    const L = e.line;
    const part = id.startsWith(ASHCROWN_ROADS.climb) ? 0 : id.startsWith(ASHCROWN_ROADS.back) ? 1 : 2;
    const len = (L.count - 1) * L.step;
    const n = Math.max(1, Math.round(len / STEP));
    for (let k = xs.length ? 1 : 0; k <= n; k += 1) {
      const f = ((k / n) * len) / L.step;
      const i = Math.min(L.count - 2, Math.floor(f));
      const t = f - i;
      xs.push(L.xs[i] + (L.xs[i + 1] - L.xs[i]) * t);
      ys.push(L.ys[i] + (L.ys[i + 1] - L.ys[i]) * t);
      zs.push(L.zs[i] + (L.zs[i + 1] - L.zs[i]) * t);
      parts.push(part);
      halves.push(e.style.half);
      banks.push(e.bank ? e.bank[i] + (e.bank[i + 1] - e.bank[i]) * t : 0);
    }
    total += len;
    if (part === 0) {
      // The climb's last section is the plateau.
      komS = summitS;
      summitS = total;
    }
    if (part === 1) wfS = total;
  }
  // Resample to an exact step (sections' rounding drifts a little).
  const count = xs.length;
  const cum = new Float64Array(count);
  for (let i = 1; i < count; i += 1) cum[i] = cum[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]);
  const length = cum[count - 1];
  const scale = length / Math.max(1, total);
  komS *= scale;
  summitS *= scale;
  wfS *= scale;
  const m = Math.round(length / STEP) + 1;
  const P: AshPath = {
    xs: new Float32Array(m),
    ys: new Float32Array(m),
    zs: new Float32Array(m),
    txs: new Float32Array(m),
    tzs: new Float32Array(m),
    part: new Uint8Array(m),
    half: new Float32Array(m),
    bank: new Float32Array(m),
    act: new Uint8Array(m),
    count: m,
    step: length / (m - 1),
    length,
    komS,
    summitS,
    wfS,
  };
  let j = 0;
  for (let k = 0; k < m; k += 1) {
    const s = k * P.step;
    while (j < count - 2 && cum[j + 1] < s) j += 1;
    const t = Math.max(0, Math.min(1, (s - cum[j]) / Math.max(1e-6, cum[j + 1] - cum[j])));
    P.xs[k] = xs[j] + (xs[j + 1] - xs[j]) * t;
    P.ys[k] = ys[j] + (ys[j + 1] - ys[j]) * t;
    P.zs[k] = zs[j] + (zs[j + 1] - zs[j]) * t;
    P.part[k] = parts[t < 0.5 ? j : j + 1];
    P.half[k] = halves[t < 0.5 ? j : j + 1];
    P.bank![k] = banks[j] + (banks[j + 1] - banks[j]) * t;
  }
  // Acts: from the nearest plan vertex (walked along, the chain follows the plan in order).
  {
    const plan = ashcrownPlan();
    const n = plan.xs.length;
    let pi = 0;
    for (let k = 0; k < m; k += 1) {
      const d = (i: number) => (plan.xs[i] - P.xs[k]) ** 2 + (plan.zs[i] - P.zs[k]) ** 2;
      let best = d(pi);
      for (let i = pi + 1; i < Math.min(n, pi + 40); i += 1) {
        const di = d(i);
        if (di < best) {
          best = di;
          pi = i;
        }
      }
      P.act[k] = plan.act[pi];
    }
  }
  for (let k = 0; k < m; k += 1) {
    const a = Math.max(0, k - 1);
    const b = Math.min(m - 1, k + 1);
    const dx = P.xs[b] - P.xs[a];
    const dz = P.zs[b] - P.zs[a];
    const l = Math.hypot(dx, dz) || 1;
    P.txs[k] = dx / l;
    P.tzs[k] = dz / l;
  }
  return P;
}

/** Hairpins (from the plan) placed on the chain. */
export function ashcrownHairpins(P: AshPath): AshHairpin[] {
  const plan = ashcrownPlan();
  return plan.hairpins.map((h) => {
    const lo = h.part === 0 ? 0 : Math.floor(P.summitS / P.step);
    const hi = h.part === 0 ? Math.ceil(P.summitS / P.step) + 1 : Math.ceil(P.wfS / P.step) + 1;
    const near = nearestAsh(P, plan.xs[h.apex], plan.zs[h.apex], lo, Math.min(P.count, hi));
    return { n: h.n, part: h.part, act: h.act ?? 0, cx: h.x, cz: h.z, r: h.r, s: near.s, halfArc: (plan.cum[h.i1] - plan.cum[h.i0]) / 2, y: P.ys[near.i] };
  });
}

/** Bridges, the tunnel and the Force on the chain. */
export function ashcrownSpans(P: AshPath): AshSpan[] {
  const plan = ashcrownPlan();
  const top = Math.ceil(P.summitS / P.step) + 1;
  return plan.spans.map((sp) => {
    const a = nearestAsh(P, plan.xs[sp.i0], plan.zs[sp.i0], 0, top);
    const b = nearestAsh(P, plan.xs[sp.i1], plan.zs[sp.i1], 0, top);
    return { kind: sp.kind, id: sp.id, s0: Math.min(a.s, b.s), s1: Math.max(a.s, b.s) };
  });
}

/**
 * Avalanche galleries on the north balcony: the two ~110 m stretches under
 * the steepest slopes above the road (clear of the tunnel and the arch).
 */
export function ashcrownGalleries(P: AshPath, world: World, spans: AshSpan[]): AshSpan[] {
  const r = actRange(P, ACT.balcony);
  if (!r) return [];
  const LEN = 110;
  const scored: { s: number; score: number }[] = [];
  for (let s = r[0] + 80; s + LEN < r[1] - 60; s += 10) {
    if (spans.some((p) => s + LEN > p.s0 - 70 && s < p.s1 + 70)) continue;
    let score = 0;
    let ok = true;
    for (let t = s; t <= s + LEN; t += 10) {
      const S = sampleAsh(P, t);
      // Uphill: whichever side rises.
      const a = world.heightAt(S.x - S.tz * 25, S.z + S.tx * 25) - S.y;
      const b = world.heightAt(S.x + S.tz * 25, S.z - S.tx * 25) - S.y;
      score += Math.max(a, b);
      if (P.part[Math.round(t / P.step)] !== 0) ok = false;
    }
    if (ok) scored.push({ s, score });
  }
  scored.sort((a, b) => b.score - a.score);
  const out: AshSpan[] = [];
  for (const c of scored) {
    if (out.length >= 2) break;
    if (out.some((g) => Math.abs(g.s0 - c.s) < 400)) continue;
    out.push({ kind: "gallery", id: `avalanche-gallery-${out.length}`, s0: c.s, s1: c.s + LEN });
  }
  return out.sort((a, b) => a.s0 - b.s0);
}

/** Kilometre boards up both climbs (km to the summit), nudged off the hairpins. */
export function ashcrownKms(P: AshPath, hairpins: AshHairpin[], spans: AshSpan[] = []): AshKm[] {
  const out: AshKm[] = [];
  const y = (s: number) => sampleAsh(P, s).y;
  // Off the hairpins, and out of the tunnel / off the bridges / clear of the Force (just before them).
  const clear = (s: number, dir: 1 | -1) => {
    for (let k = 0; k < 6; k += 1) {
      const h = hairpins.find((p) => Math.abs(s - p.s) < p.halfArc + 30);
      if (h) {
        s = h.s - dir * (h.halfArc + 32);
        continue;
      }
      const sp = spans.find((p) => s > p.s0 - 30 && s < p.s1 + 30);
      if (sp) {
        s = dir > 0 ? sp.s0 - 32 : sp.s1 + 32;
        continue;
      }
      return s;
    }
    return s;
  };
  for (let k = 1; k * 1000 < P.komS - 50; k += 1) {
    const s = clear(P.komS - k * 1000, 1);
    const ahead = Math.min(P.komS, s + 1000);
    out.push({ s, dir: 1, kmToGo: k, y: y(s), grade: (y(ahead) - y(s)) / Math.max(1, ahead - s), title: "Ashcrown" });
  }
  for (let k = 1; P.summitS + k * 1000 < P.wfS - 50; k += 1) {
    const s = clear(P.summitS + k * 1000, -1);
    const ahead = Math.max(P.summitS, s - 1000);
    out.push({ s, dir: -1, kmToGo: k, y: y(s), grade: (y(ahead) - y(s)) / Math.max(1, s - ahead), title: "West Face" });
  }
  return out;
}

export function ashcrownKitFactories(world: World): MainlandKitFactory[] {
  const P = ashcrownPath(world);
  if (!P) return [];
  const out: MainlandKitFactory[] = [];
  const clearance = (x: number, z: number) => world.traffic.edgeDistance(x, z, 30);
  const hairpins = ashcrownHairpins(P);
  const keepOut = ashcrownSceneKeepOut(P, hairpins);
  const spans = [...ashcrownSpans(P), ...ashcrownGalleries(P, world, ashcrownSpans(P))];
  const kms = ashcrownKms(P, hairpins, spans);
  const crowds = hairpins.filter((h) => h.part === 0 && h.n <= CROWD_HAIRPINS);

  const chunks = Math.max(1, Math.round(P.length / CHUNK));
  for (let c = 0; c < chunks; c += 1) {
    const s0 = (c * P.length) / chunks;
    const s1 = ((c + 1) * P.length) / chunks;
    const xs: number[] = [];
    const zs: number[] = [];
    for (let s = s0; s <= s1; s += 16) {
      const p = sampleAsh(P, s);
      xs.push(p.x);
      zs.push(p.z);
    }
    const dist = (x: number, z: number) => {
      let best = Infinity;
      for (let i = 0; i < xs.length; i += 1) best = Math.min(best, (xs[i] - x) ** 2 + (zs[i] - z) ** 2);
      return Math.sqrt(best) - 60;
    };
    const inChunk = (s: number) => s >= s0 && s < s1;
    out.push({
      id: `ashcrown-road:${c}`,
      dist,
      view: 1100,
      build: (ctx) =>
        buildAshcrownRoad(ctx, {
          path: P,
          s0,
          s1,
          hairpins: hairpins.filter((h) => inChunk(h.s)),
          spans,
          kms: kms.filter((k) => inChunk(k.s)),
          crowds: crowds.filter((h) => inChunk(h.s)),
          clearance,
          keepOut,
        }),
    });
  }

  out.push(...ashcrownStructureFactories(world, P, spans));
  out.push(...ashcrownForceFactories(world));

  const [cx, cz] = NODE.S;
  out.push({
    id: "ashcrown-summit",
    at: { x: cx, z: cz },
    reach: ASHCROWN_RIM + 220,
    view: 2600,
    build: (ctx) =>
      buildAshcrownSummit(ctx, {
        path: P,
        crater: { x: cx, z: cz, rim: ASHCROWN_RIM },
        clearance,
      }),
  });
  out.push(...ashcrownSceneFactories(world, P, hairpins));
  return out;
}

/** Lateral band (m out from the paved edge) the Wall's ploughed snow banks fill (road.ts: centred half + 1.45, 1.6 m deep). */
export const SNOWBANK_BAND: [number, number] = [0.5, 2.45];

const bankKeepOuts = new WeakMap<World, (x: number, z: number) => boolean>();

/**
 * Keep-out for crowd placement (render/event): true where one of the Wall's
 * snow banks may stand — either side of the climb through the Wall act, in
 * `SNOWBANK_BAND` off the paved edge (outside the hairpins). The banks are
 * kit props, not part of the drawn ground, so a ground probe can't see them.
 */
export function ashcrownSnowbankKeepOut(world: World): (x: number, z: number) => boolean {
  let f = bankKeepOuts.get(world);
  if (f) return f;
  const P = ashcrownPath(world);
  if (!P) {
    f = () => false;
    bankKeepOuts.set(world, f);
    return f;
  }
  const hairpins = ashcrownHairpins(P);
  const CELL = 8;
  const key = (i: number, j: number) => i * 100003 + j;
  const grid = new Map<number, AshSample[]>();
  for (let s = 0; s < P.summitS; s += 1.5) {
    const S = sampleAsh(P, s);
    if (S.part !== 0 || S.act !== ACT.wall) continue;
    if (hairpins.some((h) => h.part === 0 && Math.abs(s - h.s) < h.halfArc + 16)) continue;
    const k = key(Math.floor(S.x / CELL), Math.floor(S.z / CELL));
    let l = grid.get(k);
    if (!l) grid.set(k, (l = []));
    l.push(S);
  }
  f = (x, z) => {
    const i = Math.floor(x / CELL);
    const j = Math.floor(z / CELL);
    for (let di = -1; di <= 1; di += 1)
      for (let dj = -1; dj <= 1; dj += 1)
        for (const S of grid.get(key(i + di, j + dj)) ?? []) {
          const dx = x - S.x;
          const dz = z - S.z;
          // Within this sample's slice along the road, in the band either side.
          if (Math.abs(dx * S.tx + dz * S.tz) > 0.8) continue;
          const lat = Math.abs(-dx * S.tz + dz * S.tx) - S.half;
          if (lat >= SNOWBANK_BAND[0] && lat <= SNOWBANK_BAND[1]) return true;
        }
    return false;
  };
  bankKeepOuts.set(world, f);
  return f;
}
