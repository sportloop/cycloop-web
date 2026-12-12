import type { Hardscape, V3 } from "./hardscape";

/**
 * The hardscape guardrail (render/mainland/hardscape.ts), shared by the
 * node tests (world/__tests__/cadence.test.ts) and the dev audit of every
 * town's surface (game/dev/hardscapeAudit.ts). Meshes a window of the
 * surface and checks that it is:
 *  - closed: every open edge of the top has a kerb face or skirt under it;
 *  - single-valued: no two tops at one spot (overlaps at two heights);
 *  - what placers read: `walkTop` is the drawn top (±3 cm);
 *  - never under the ground, and never on a carriageway (`road`: signed
 *    distance to the nearest road's edge and its level there).
 */
export type HardscapeCheckOpts = {
  ground?: (x: number, z: number) => number;
  road?: (x: number, z: number) => { d: number; y: number | null };
  /** Grid step (m) of the sampled checks. */
  step?: number;
};

export function checkHardscape(hard: Hardscape, x0: number, z0: number, x1: number, z1: number, opts: HardscapeCheckOpts = {}): { bad: string[]; tops: number } {
  x0 = Math.floor(x0 / 8) * 8;
  z0 = Math.floor(z0 / 8) * 8;
  x1 = Math.ceil(x1 / 8) * 8;
  z1 = Math.ceil(z1 / 8) * 8;
  const bad: string[] = [];
  type T = { a: V3; b: V3; c: V3 };
  const tops: T[] = [];
  const wallEdges = new Set<string>();
  const key = (p: V3) => `${Math.round(p[0] * 200)},${Math.round(p[2] * 200)}`;
  const ek = (p: V3, q: V3) => [key(p), key(q)].sort().join("|");
  const steps = hard.meshSteps(
    x0,
    z0,
    x1,
    z1,
    (a, b, c) => {
      const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
      const area = Math.hypot(ny, (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
      if (Math.abs(ny) > 0.3 * area) tops.push({ a, b, c });
      else
        for (const [p, q] of [
          [a, b],
          [b, c],
          [c, a],
        ])
          wallEdges.add(ek(p, q));
    },
    { top: () => "a", kerb: "b", face: "c", tactile: "d", skirt: "e" },
  );
  while (!steps.next().done);
  const at = (x: number, z: number) => `@${x.toFixed(1)},${z.toFixed(1)}`;

  // Closed.
  const uses = new Map<string, number>();
  const edgesOf = (t: T): [V3, V3][] => [
    [t.a, t.b],
    [t.b, t.c],
    [t.c, t.a],
  ];
  for (const t of tops) for (const [p, q] of edgesOf(t)) uses.set(ek(p, q), (uses.get(ek(p, q)) ?? 0) + 1);
  const onFrame = (p: V3) => Math.abs(p[0] - x0) < 1e-3 || Math.abs(p[0] - x1) < 1e-3 || Math.abs(p[2] - z0) < 1e-3 || Math.abs(p[2] - z1) < 1e-3;
  const open: string[] = [];
  let edges = 0;
  for (const t of tops)
    for (const [p, q] of edgesOf(t)) {
      edges++;
      if (uses.get(ek(p, q)) !== 1 || wallEdges.has(ek(p, q)) || (onFrame(p) && onFrame(q))) continue;
      const pp = hard.probe(p[0], p[2]);
      const pq = hard.probe(q[0], q[2]);
      open.push(`open edge ${at(p[0], p[2])} → ${at(q[0], q[2])} (c ${pp.c.toFixed(3)}/${pq.c.toFixed(3)}, o ${pp.o.toFixed(3)}/${pq.o.toFixed(3)})`);
    }
  // (Zero-area slivers the mesher drops leave the odd T-junction, not a hole.)
  if (open.length >= edges * 0.002) bad.push(...open.slice(0, 5));

  // Single-valued, walkTop as drawn, above the ground, off the roads.
  const C = 4;
  const grid = new Map<number, T[]>();
  for (const t of tops) {
    const xs = [t.a[0], t.b[0], t.c[0]];
    const zs = [t.a[2], t.b[2], t.c[2]];
    for (let gi = Math.floor(Math.min(...xs) / C); gi <= Math.floor(Math.max(...xs) / C); gi++)
      for (let gj = Math.floor(Math.min(...zs) / C); gj <= Math.floor(Math.max(...zs) / C); gj++) {
        const k = gi * 100000 + gj;
        const l = grid.get(k);
        if (l) l.push(t);
        else grid.set(k, [t]);
      }
  }
  const step = opts.step ?? 0.5;
  let overlaps = 0;
  let mismatch = 0;
  let under = 0;
  let onRoad = 0;
  for (let x = x0 + step / 2; x < x1; x += step)
    for (let z = z0 + step / 2; z < z1; z += step) {
      const ys: number[] = [];
      for (const t of grid.get(Math.floor(x / C) * 100000 + Math.floor(z / C)) ?? []) {
        const d = (t.b[2] - t.c[2]) * (t.a[0] - t.c[0]) + (t.c[0] - t.b[0]) * (t.a[2] - t.c[2]);
        if (Math.abs(d) < 1e-12) continue;
        const u = ((t.b[2] - t.c[2]) * (x - t.c[0]) + (t.c[0] - t.b[0]) * (z - t.c[2])) / d;
        const v = ((t.c[2] - t.a[2]) * (x - t.c[0]) + (t.a[0] - t.c[0]) * (z - t.c[2])) / d;
        if (u < 1e-6 || v < 1e-6 || 1 - u - v < 1e-6) continue;
        ys.push(u * t.a[1] + v * t.b[1] + (1 - u - v) * t.c[1]);
      }
      if (ys.length > 1 && Math.max(...ys) - Math.min(...ys) > 0.02 && overlaps++ < 3) bad.push(`two tops ${at(x, z)}: ${ys.map((y) => y.toFixed(2))}`);
      const w = hard.walkTop(x, z);
      if (ys.length && w !== null && Math.abs(w - ys[0]) > 0.03 && mismatch++ < 3) bad.push(`walkTop ${w.toFixed(2)} vs drawn ${ys[0].toFixed(2)} ${at(x, z)}`);
      if (w === null) continue;
      if (opts.ground) {
        const g = opts.ground(x, z);
        // (A 2 m cell may cut a lattice crease by a couple of centimetres: 2.5 cm is the limit.)
        if (w < g - 0.025 && under++ < 3) bad.push(`pavement ${(w - g).toFixed(2)} m under the ground ${at(x, z)}`);
      }
      if (opts.road) {
        const r = opts.road(x, z);
        // On the paved width at or over its level (under it the road hides it; well under a bridge deck is fine).
        if (r.d < -0.3 && (r.y === null || w >= r.y) && onRoad++ < 3) bad.push(`pavement on a road ${at(x, z)}`);
      }
    }
  if (overlaps > 3 || mismatch > 3 || under > 3 || onRoad > 3) bad.push(`(totals: ${overlaps} two-top, ${mismatch} walkTop, ${under} under ground, ${onRoad} on road samples of ${Math.round(((x1 - x0) * (z1 - z0)) / (step * step))})`);
  return { bad, tops: tops.length };
}
