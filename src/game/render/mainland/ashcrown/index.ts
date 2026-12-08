import type { World } from "../../../world/island";
import { NODE } from "../../../world/mainlandLayout";
import { ASHCROWN_ROADS } from "../../../world/roads/ashcrown";
import { ASHCROWN_RIM, ASHCROWN_SITES, ashcrownPlan } from "../../../world/roads/ashcrownPlan";
import type { MainlandKitFactory } from "../../mainlandKits";
import { nearestAsh, sampleAsh, type AshHairpin, type AshKm, type AshPath } from "./path";
import { buildAshcrownRoad } from "./road";
import { buildAshcrownSummit } from "./summit";

/**
 * Mount Ashcrown's kits (render/mainlandKits.ts adds them with one line):
 * the road dressing in ~1.5 km chunks along the chain (walls, hairpins,
 * boards, cover, fans) and the summit (gantry, plaza, café, observatory,
 * crater).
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
    }
    total += len;
    if (part === 0) summitS = total;
    if (part === 1) wfS = total;
  }
  // Resample to an exact step (sections' rounding drifts a little).
  const count = xs.length;
  const cum = new Float64Array(count);
  for (let i = 1; i < count; i += 1) cum[i] = cum[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]);
  const length = cum[count - 1];
  const scale = length / Math.max(1, total);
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
    count: m,
    step: length / (m - 1),
    length,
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
    return { n: h.n, part: h.part, cx: h.x, cz: h.z, r: h.r, s: near.s, halfArc: (plan.cum[h.i1] - plan.cum[h.i0]) / 2, y: P.ys[near.i] };
  });
}

/** Kilometre boards up both climbs (km to the summit), nudged off the hairpins. */
export function ashcrownKms(P: AshPath, hairpins: AshHairpin[]): AshKm[] {
  const out: AshKm[] = [];
  const y = (s: number) => sampleAsh(P, s).y;
  const clear = (s: number, dir: 1 | -1) => {
    for (let k = 0; k < 6; k += 1) {
      const h = hairpins.find((p) => Math.abs(s - p.s) < p.halfArc + 30);
      if (!h) return s;
      s = h.s - dir * (h.halfArc + 32);
    }
    return s;
  };
  for (let k = 1; k * 1000 < P.summitS - 50; k += 1) {
    const s = clear(P.summitS - k * 1000, 1);
    const ahead = Math.min(P.summitS, s + 1000);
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
  const kms = ashcrownKms(P, hairpins);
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
          kms: kms.filter((k) => inChunk(k.s)),
          crowds: crowds.filter((h) => inChunk(h.s)),
          clearance,
        }),
    });
  }

  const [cx, cz] = NODE.S;
  out.push({
    id: "ashcrown-summit",
    at: { x: cx, z: cz },
    reach: ASHCROWN_RIM + 140,
    view: 2600,
    build: (ctx) =>
      buildAshcrownSummit(ctx, {
        path: P,
        crater: { x: cx, z: cz, rim: ASHCROWN_RIM },
        plaza: { x: ASHCROWN_SITES.plaza.at[0], z: ASHCROWN_SITES.plaza.at[1], r: ASHCROWN_SITES.plaza.r },
        observatory: { x: ASHCROWN_SITES.observatory.at[0], z: ASHCROWN_SITES.observatory.at[1], r: ASHCROWN_SITES.observatory.r },
        clearance,
      }),
  });
  return out;
}
