/**
 * Height grid → smooth closed SVG outlines (marching squares). Pure: the
 * world map samples terrain into a `HeightGrid` once and turns each height
 * threshold into an even-odd filled path (islands and lakes both close,
 * because the grid is treated as bottomless outside its edges).
 */

export type HeightGrid = {
  /** World x / z of sample (0, 0) and the spacing (m). */
  x0: number;
  z0: number;
  step: number;
  nx: number;
  nz: number;
  /** Row-major heights (index = j * nx + i, i along x). */
  h: Float32Array;
};

type Pt = [number, number];

const OUTSIDE = -1e9;

/** Closed contour loops of `grid` at height `t` (world XZ). */
export function contourLoops(grid: HeightGrid, t: number): Pt[][] {
  const { nx, nz, h, x0, z0, step } = grid;
  // Pad by one cell all round so every contour closes.
  const W = nx + 2;
  const H = nz + 2;
  const v = (i: number, j: number) => (i <= 0 || j <= 0 || i > nx || j > nz ? OUTSIDE : h[(j - 1) * nx + (i - 1)]);
  // Edge keys: horizontal edge (i,j)-(i+1,j) → 2k, vertical (i,j)-(i,j+1) → 2k+1, k = j*W+i.
  const hk = (i: number, j: number) => (j * W + i) * 2;
  const vk = (i: number, j: number) => (j * W + i) * 2 + 1;
  const links = new Map<number, number[]>();
  const link = (a: number, b: number) => {
    let la = links.get(a);
    if (!la) links.set(a, (la = []));
    la.push(b);
    let lb = links.get(b);
    if (!lb) links.set(b, (lb = []));
    lb.push(a);
  };
  for (let j = 0; j < H - 1; j += 1) {
    for (let i = 0; i < W - 1; i += 1) {
      const a = v(i, j) > t ? 1 : 0;
      const b = v(i + 1, j) > t ? 1 : 0;
      const c = v(i + 1, j + 1) > t ? 1 : 0;
      const d = v(i, j + 1) > t ? 1 : 0;
      const idx = a | (b << 1) | (c << 2) | (d << 3);
      if (idx === 0 || idx === 15) continue;
      const top = hk(i, j);
      const bottom = hk(i, j + 1);
      const left = vk(i, j);
      const right = vk(i + 1, j);
      switch (idx) {
        case 1: case 14: link(left, top); break;
        case 2: case 13: link(top, right); break;
        case 3: case 12: link(left, right); break;
        case 4: case 11: link(right, bottom); break;
        case 6: case 9: link(top, bottom); break;
        case 7: case 8: link(left, bottom); break;
        case 5: case 10: {
          const centre = (v(i, j) + v(i + 1, j) + v(i + 1, j + 1) + v(i, j + 1)) / 4 > t;
          // a & c high (5) or b & d high (10); the centre decides which pairs join.
          if ((idx === 5) === centre) {
            link(left, bottom);
            link(top, right);
          } else {
            link(left, top);
            link(right, bottom);
          }
          break;
        }
      }
    }
  }
  const point = (key: number): Pt => {
    const vert = key & 1;
    const k = key >> 1;
    const i = k % W;
    const j = (k - i) / W;
    const va = v(i, j);
    const vb = vert ? v(i, j + 1) : v(i + 1, j);
    const f = Math.max(0, Math.min(1, (t - va) / (vb - va || 1)));
    const gi = i - 1 + (vert ? 0 : f);
    const gj = j - 1 + (vert ? f : 0);
    return [x0 + gi * step, z0 + gj * step];
  };
  const loops: Pt[][] = [];
  const seen = new Set<number>();
  for (const start of links.keys()) {
    if (seen.has(start)) continue;
    const loop: Pt[] = [];
    let prev = -1;
    let cur = start;
    while (!seen.has(cur)) {
      seen.add(cur);
      loop.push(point(cur));
      const next = links.get(cur)!.find((n) => n !== prev && !seen.has(n));
      if (next === undefined) break;
      prev = cur;
      cur = next;
    }
    if (loop.length >= 4) loops.push(loop);
  }
  return loops;
}

/** Chaikin corner cutting on a closed loop (rounder, toon-like coastlines). */
export function chaikin(loop: Pt[], iterations = 2): Pt[] {
  let pts = loop;
  for (let it = 0; it < iterations; it += 1) {
    const out: Pt[] = [];
    for (let k = 0; k < pts.length; k += 1) {
      const p = pts[k];
      const q = pts[(k + 1) % pts.length];
      out.push([p[0] * 0.75 + q[0] * 0.25, p[1] * 0.75 + q[1] * 0.25], [p[0] * 0.25 + q[0] * 0.75, p[1] * 0.25 + q[1] * 0.75]);
    }
    pts = out;
  }
  return pts;
}

/** Loop area (m², unsigned). */
export function loopArea(loop: Pt[]): number {
  let a = 0;
  for (let k = 0; k < loop.length; k += 1) {
    const p = loop[k];
    const q = loop[(k + 1) % loop.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a / 2);
}

/** Closed loops → one SVG path (integer metres; use fill-rule evenodd). */
export function loopsToPath(loops: Pt[][], minArea = 0): string {
  let d = "";
  for (const raw of loops) {
    if (minArea > 0 && loopArea(raw) < minArea) continue;
    const loop = chaikin(raw, 2);
    d += `M${Math.round(loop[0][0])} ${Math.round(loop[0][1])}`;
    let lx = loop[0][0];
    let lz = loop[0][1];
    for (let k = 1; k < loop.length; k += 1) {
      const [x, z] = loop[k];
      if (Math.abs(x - lx) + Math.abs(z - lz) < 12) continue;
      d += `L${Math.round(x)} ${Math.round(z)}`;
      lx = x;
      lz = z;
    }
    d += "Z";
  }
  return d;
}

/** Open polyline → SVG path (integer metres), dropping points closer than `minGap`. */
export function polylinePath(xs: ArrayLike<number>, zs: ArrayLike<number>, minGap = 15, closed = false, from = 0, to = xs.length): string {
  if (to - from < 2) return "";
  let d = `M${Math.round(xs[from])} ${Math.round(zs[from])}`;
  let lx = xs[from];
  let lz = zs[from];
  for (let i = from + 1; i < to; i += 1) {
    const last = i === to - 1;
    if (!last && Math.abs(xs[i] - lx) + Math.abs(zs[i] - lz) < minGap) continue;
    d += `L${Math.round(xs[i])} ${Math.round(zs[i])}`;
    lx = xs[i];
    lz = zs[i];
  }
  return closed ? `${d}Z` : d;
}
