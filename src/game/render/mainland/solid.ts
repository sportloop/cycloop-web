import type * as THREE from "three";
import type { Facets, P3 } from "./spokes/common";

/**
 * Closed strips: walls, parapets, kerbs, footways and deck edges drawn as
 * watertight prisms, so no end or side shows its hollow inside (back faces
 * are culled: an open strip end reads as a see-through box).
 *
 * `closedStrip` sweeps a convex cross-section through a run of rows and caps
 * both ends; every face is wound to face away from the strip's axis, whatever
 * order the section's corners come in. `openEdges` is the matching check: the
 * edges of a geometry used by only one triangle (after welding coincident
 * corners), i.e. where a surface stops without meeting another.
 */

export type StripColours = string | { side: string; top?: string; bottom?: string; cap?: string };

const sub = (a: P3, b: P3): P3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const centroid = (ps: P3[]): P3 => {
  const c = { x: 0, y: 0, z: 0 };
  for (const p of ps) {
    c.x += p.x / ps.length;
    c.y += p.y / ps.length;
    c.z += p.z / ps.length;
  }
  return c;
};
const cross = (u: P3, v: P3): P3 => ({ x: u.y * v.z - u.z * v.y, y: u.z * v.x - u.x * v.z, z: u.x * v.y - u.y * v.x });
const dot = (u: P3, v: P3) => u.x * v.x + u.y * v.y + u.z * v.z;

/** Quad a-b-c-d wound to face `out`. */
export function quadFacing(fc: Facets, a: P3, b: P3, c: P3, d: P3, out: P3, col: string) {
  if (dot(cross(sub(b, a), sub(c, a)), out) >= 0) fc.quad(a, b, c, d, col);
  else fc.quad(d, c, b, a, col);
}

function colourOf(c: StripColours, face: "side" | "top" | "bottom" | "cap") {
  if (typeof c === "string") return c;
  return (face === "side" ? c.side : c[face]) ?? c.side;
}

/**
 * A closed prism through `rows` (each a convex cross-section, same corner
 * count and order in every row): side quads between consecutive rows, and
 * end caps on the first / last row unless `caps` says otherwise (an end that
 * butts into another solid). Faces whose outward normal points up / down
 * (|ny| > 0.7) take the `top` / `bottom` colour.
 */
export function closedStrip(fc: Facets, rows: P3[][], col: StripColours, caps: [boolean, boolean] = [true, true]) {
  if (rows.length < 2) return;
  // One solid: its own part (flush faces against the soup's other parts are resolved, mainland/flush.ts).
  fc.part?.();
  const n = rows[0].length;
  const cs = rows.map(centroid);
  for (let i = 0; i + 1 < rows.length; i += 1) {
    const r0 = rows[i];
    const r1 = rows[i + 1];
    const axis = { x: (cs[i].x + cs[i + 1].x) / 2, y: (cs[i].y + cs[i + 1].y) / 2, z: (cs[i].z + cs[i + 1].z) / 2 };
    for (let k = 0; k < n; k += 1) {
      const k1 = (k + 1) % n;
      const m = centroid([r0[k], r0[k1], r1[k], r1[k1]]);
      const out = sub(m, axis);
      const l = Math.hypot(out.x, out.y, out.z) || 1;
      const face = out.y / l > 0.7 ? "top" : out.y / l < -0.7 ? "bottom" : "side";
      quadFacing(fc, r0[k], r0[k1], r1[k1], r1[k], out, colourOf(col, face));
    }
  }
  const cap = (r: P3[], out: P3) => {
    const c = centroid(r);
    for (let k = 0; k < n; k += 1) {
      const a = r[k];
      const b = r[(k + 1) % n];
      if (dot(cross(sub(a, c), sub(b, c)), out) >= 0) fc.tri(c, a, b, colourOf(col, "cap"));
      else fc.tri(c, b, a, colourOf(col, "cap"));
    }
  };
  if (caps[0]) cap(rows[0], sub(cs[0], cs[1]));
  if (caps[1]) cap(rows[rows.length - 1], sub(cs[rows.length - 1], cs[rows.length - 2]));
  fc.part?.();
}

/** A frame along a deck / wall line: position (y = reference level) and unit lateral (right) vector. */
export type StripFrame = { x: number; y: number; z: number; rx: number; rz: number };

/**
 * Rectangular closed strip beside a line of frames: lateral band [lat0, lat1]
 * (m to the right), heights [y0, y1] relative to each frame's y.
 */
export function bandStrip(fc: Facets, frames: StripFrame[], lat0: number, lat1: number, y0: number, y1: number, col: StripColours, caps: [boolean, boolean] = [true, true]) {
  const rows = frames.map((f) => {
    const p = (l: number, y: number): P3 => ({ x: f.x + f.rx * l, y: f.y + y, z: f.z + f.rz * l });
    return [p(lat0, y0), p(lat1, y0), p(lat1, y1), p(lat0, y1)];
  });
  closedStrip(fc, rows, col, caps);
}

/** Edges used by exactly one triangle (corners welded within `tol` m): where a surface stops in mid air. a → b → c is that triangle in its winding order (front face normal = (b − a) × (c − a)). */
export function openEdges(geo: THREE.BufferGeometry, tol = 0.004): { a: P3; b: P3; c: P3 }[] {
  const pos = geo.attributes.position;
  const idx = geo.index;
  const n = idx ? idx.count : pos.count;
  const ids = new Map<string, number>();
  const pts: P3[] = [];
  const weld = (k: number) => {
    const v = idx ? idx.getX(k) : k;
    const x = pos.getX(v);
    const y = pos.getY(v);
    const z = pos.getZ(v);
    const key = `${Math.round(x / tol)},${Math.round(y / tol)},${Math.round(z / tol)}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = pts.length;
      ids.set(key, id);
      pts.push({ x, y, z });
    }
    return id;
  };
  const count = new Map<number, number>();
  const third = new Map<number, [number, number, number]>();
  const N = 1 << 26;
  for (let t = 0; t + 2 < n; t += 3) {
    const v = [weld(t), weld(t + 1), weld(t + 2)];
    if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) continue;
    for (let e = 0; e < 3; e += 1) {
      const a = v[e];
      const b = v[(e + 1) % 3];
      const key = Math.min(a, b) * N + Math.max(a, b);
      count.set(key, (count.get(key) ?? 0) + 1);
      if (!third.has(key)) third.set(key, [a, b, v[(e + 2) % 3]]);
    }
  }
  const out: { a: P3; b: P3; c: P3 }[] = [];
  for (const [key, c] of count)
    if (c === 1) {
      const [a, b, t] = third.get(key)!;
      out.push({ a: pts[a], b: pts[b], c: pts[t] });
    }
  return out;
}

/**
 * The run [i0, i1] of `n` frames a side strip (parapet, footway) may cover:
 * cut back from either end while `blocked(i)` (another road passes there —
 * a strip standing on it would be trimmed open by render/roadClearance.ts).
 */
export function clearRun(n: number, blocked: (i: number) => boolean): [number, number] {
  let i0 = 0;
  let i1 = n - 1;
  while (i0 < i1 && blocked(i0)) i0 += 1;
  while (i1 > i0 && blocked(i1)) i1 -= 1;
  return [i0, i1];
}
