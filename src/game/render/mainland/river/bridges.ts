import * as THREE from "three";
import { at, blob, faceted, mergeParts, paint, paintBy, textGeometry, type Geo } from "../../props/countryside-geo";
import { pball, pbar, pbox, pcyl, v3 } from "../../props/kit";
import type { KitBuild, PathXZ, SiteContext } from "../types";
import { Collector, gableRoof, gableWall, trs, wallLantern } from "./parts";
import { clamp, createRng, frame, lerp } from "./util";

/**
 * Three characterful road bridges + a wooden footbridge.
 *
 *  - "stone-arch":   hump-backed masonry bridge, 1–5 segmental arches with
 *                    voussoirs, cutwaters on the piers, string course,
 *                    parapets with coping, end pillars with lanterns, ivy.
 *  - "covered-wood": red timber covered bridge on stone piers: board-and-batten
 *                    walls with a band of windows, interior Howe-truss
 *                    bracing, pitched shingle roof, white portals with a
 *                    date board, lanterns inside and out.
 *  - "iron-truss":   painted camelback Pratt through-truss on stone piers,
 *                    overhead bracing, portal plates with builder's plaque,
 *                    lattice railings, portal lamps.
 *
 * Each is ONE vertex-coloured mesh + ONE glow mesh (2 draw calls). The deck
 * height profile is exposed (`deck`) so the road renderer can ride it: the
 * road surface top is exactly `deck.heightAt(t)`.
 */

export type BridgeKind = "stone-arch" | "covered-wood" | "iron-truss";

type P3 = { x: number; z: number; y?: number };

export type BridgeSpec = {
  kind: BridgeKind;
  /** Where the road meets the bridge on the first bank (deck start). */
  start: P3;
  /** Deck end on the far bank. */
  end: P3;
  /** Deck height at the ends: one value for both, or [start, end]. Default: `start.y`/`end.y`, else terrain + 0.15. */
  deckY?: number | [number, number];
  /** Carriageway width (m). */
  roadWidth: number;
  /** Width of the water to clear (m), centred between start and end. Default span − 8. */
  riverWidth?: number;
  /** Water level under the bridge. Default: lowest terrain along the span + 1.1. */
  waterLevel?: number;
  /** Hump of a stone-arch deck at mid-span (m). Default min(1.4, span × 0.03). */
  rise?: number;
  /** Draw the road surface on the deck (default true). With false the structure top sits 6 cm below the profile so your own road ribbon lies on it. */
  surface?: boolean;
  /**
   * The road's own centreline over the span. A road that curves while the
   * bridge is straight runs onto one footway, and the road-clearance trim
   * (render/roadClearance.ts) cuts the footway and parapet open there; with
   * this, the whole structure bends sideways to follow it.
   */
  centreline?: { x: number; z: number }[];
};

export type BridgeDeck = {
  start: { x: number; y: number; z: number };
  end: { x: number; y: number; z: number };
  length: number;
  /** Carriageway width. */
  width: number;
  /** atan2(dx, dz) of start → end. */
  heading: number;
  /** Road surface height at distance `t` (m) from the start along the deck. */
  heightAt(t: number): number;
  /** Road surface height at a world point over the deck, or null when off it. */
  heightAtXZ(x: number, z: number): number | null;
  /** Centreline every ~1 m with y = road surface (ready for a road ribbon). */
  path: PathXZ;
};

export type BridgeBuild = KitBuild & { deck: BridgeDeck };

type Ctx = {
  ctx: SiteContext;
  L: number;
  rw: number;
  /** Deck surface profile. */
  y: (t: number) => number;
  /** Ground at a local point. */
  g: (x: number, z: number) => number;
  /** Distance (m) from a local point to the nearest road's paved edge (Infinity without `ctx.roadDistance`). */
  rd: (x: number, z: number) => number;
  water: number;
  riverW: number;
  surface: boolean;
  rng: () => number;
  c: Collector;
};

// ---------------------------------------------------------------------------
// Geometry helpers (local frame: deck from z = 0 to z = L, x across, y absolute)

/** Solid swept along z: rectangle x ∈ [x0, x1], y ∈ [bot(z), top(z)], sampled at `zs`. */
function sweep(zs: number[], x0: number, x1: number, bot: (z: number) => number, top: (z: number) => number, hex: string | ((z: number, face: string) => string)): Geo {
  const pos: number[] = [];
  const col: number[] = [];
  const C = new THREE.Color();
  const color = (z: number, face: string) => C.set(typeof hex === "string" ? hex : hex(z, face));
  const quad = (a: number[], b: number[], c: number[], d: number[], z: number, face: string) => {
    color(z, face);
    for (const p of [a, b, c, a, c, d]) {
      pos.push(p[0], p[1], p[2]);
      col.push(C.r, C.g, C.b);
    }
  };
  for (let i = 0; i < zs.length - 1; i += 1) {
    const za = zs[i];
    const zb = zs[i + 1];
    const ta = top(za);
    const tb = top(zb);
    const ba = bot(za);
    const bb = bot(zb);
    const zm = (za + zb) / 2;
    // top (+y), outer x1 (+x), inner x0 (−x), bottom (−y)
    quad([x0, ta, za], [x0, tb, zb], [x1, tb, zb], [x1, ta, za], zm, "top");
    quad([x1, ta, za], [x1, tb, zb], [x1, bb, zb], [x1, ba, za], zm, "side");
    quad([x0, ba, za], [x0, bb, zb], [x0, tb, zb], [x0, ta, za], zm, "side");
    quad([x0, ba, za], [x1, ba, za], [x1, bb, zb], [x0, bb, zb], zm, "bottom");
  }
  // end caps
  for (const [z, sgn] of [
    [zs[0], -1],
    [zs[zs.length - 1], 1],
  ] as const) {
    const t = top(z);
    const b = bot(z);
    if (sgn < 0) quad([x0, b, z], [x0, t, z], [x1, t, z], [x1, b, z], z, "end");
    else quad([x1, b, z], [x1, t, z], [x0, t, z], [x0, b, z], z, "end");
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

const range = (a: number, b: number, step: number) => {
  const out: number[] = [];
  const n = Math.max(1, Math.ceil((b - a) / step));
  for (let i = 0; i <= n; i += 1) out.push(a + ((b - a) * i) / n);
  return out;
};

/** Wall slab from a to b (plan), top/bottom heights at each end, thickness t. */
function slab(a: THREE.Vector3, b: THREE.Vector3, topA: number, topB: number, botA: number, botB: number, t: number, hex: string): Geo {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const l = Math.hypot(dx, dz) || 1;
  const nx = (-dz / l) * (t / 2);
  const nz = (dx / l) * (t / 2);
  const c = [
    [a.x - nx, botA, a.z - nz],
    [a.x + nx, botA, a.z + nz],
    [b.x + nx, botB, b.z + nz],
    [b.x - nx, botB, b.z - nz],
    [a.x - nx, topA, a.z - nz],
    [a.x + nx, topA, a.z + nz],
    [b.x + nx, topB, b.z + nz],
    [b.x - nx, topB, b.z - nz],
  ];
  const g = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
  // Map the unit box corners (±½) onto the 8 corners.
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i += 1) {
    const ix = p.getX(i) > 0 ? 1 : 0;
    const iy = p.getY(i) > 0 ? 1 : 0;
    const iz = p.getZ(i) > 0 ? 1 : 0;
    // x → side (−n / +n), z → a / b, y → bottom / top
    const idx = (iy ? 4 : 0) + (iz ? (ix ? 2 : 3) : ix ? 1 : 0);
    p.setXYZ(i, c[idx][0], c[idx][1], c[idx][2]);
  }
  g.deleteAttribute("normal");
  g.computeVertexNormals();
  return paint(g, hex);
}

/** Box from a to b (local), cross-section w × h, painted. */
function bar(a: THREE.Vector3, b: THREE.Vector3, w: number, hex: string, h = w) {
  return pbar(a, b, w, hex, h);
}

/** Deck road surface + kerbs (if enabled). */
function deckSurface(k: Ctx, half: number, kerbW: number, asphalt: string, kerb: string) {
  if (!k.surface) return;
  const zs = range(0, k.L, 1);
  k.c.add(sweep(zs, -half, half, (z) => k.y(z) - 0.12, (z) => k.y(z), asphalt));
  // Centre + edge lines.
  k.c.add(sweep(zs, -half + 0.25, -half + 0.4, (z) => k.y(z) - 0.1, (z) => k.y(z) + 0.006, "#f4f1e8"));
  k.c.add(sweep(zs, half - 0.4, half - 0.25, (z) => k.y(z) - 0.1, (z) => k.y(z) + 0.006, "#f4f1e8"));
  for (let z = 1; z < k.L - 2; z += 4.5) k.c.add(sweep([z, z + 2.2], -0.06, 0.06, (zz) => k.y(zz) - 0.1, (zz) => k.y(zz) + 0.006, "#f6c945"));
  if (kerbW > 0) for (const s of [-1, 1]) k.c.add(sweep(zs, s < 0 ? -half - kerbW : half, s < 0 ? -half : half + kerbW, (z) => k.y(z) - 0.12, (z) => k.y(z) + 0.14, kerb));
}

/** Stone pier with pointed cutwaters on both faces (±x), from ground to `top`. */
function pier(k: Ctx, z: number, len: number, width: number, top: number, stone: string, cap: string) {
  const bottom = Math.min(k.g(0, z), k.water - 1.5) - 1.0;
  k.c.add(pbox(width, top - bottom, len, stone, 0, bottom, z));
  for (const s of [-1, 1]) {
    // Triangular cutwater prism.
    const shape = new THREE.Shape();
    shape.moveTo(-len / 2, 0);
    shape.lineTo(len / 2, 0);
    shape.lineTo(0, len * 0.75);
    shape.closePath();
    const h = Math.max(1, k.water + 0.7 - bottom);
    const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
    // shape (x, y) = (z along deck, outward), extrude → up.
    g.rotateX(-Math.PI / 2);
    // now: shape x → x, shape y → −z, depth → y. Map to (outward = s·x, along = z).
    g.applyMatrix4(new THREE.Matrix4().set(0, 0, -s, 0, 0, 1, 0, 0, s, 0, 0, 0, 0, 0, 0, 1));
    g.translate(s * width / 2, bottom, z);
    k.c.add(paint(faceted(g), stone));
    // Pyramid cap on the cutwater.
    const capG = new THREE.ConeGeometry(len * 0.62, 0.9, 3);
    capG.rotateY(s > 0 ? Math.PI / 2 : -Math.PI / 2);
    capG.translate(s * (width / 2 + len * 0.22), bottom + h + 0.45, z);
    k.c.add(paint(faceted(capG), cap));
  }
}

/** Lantern on a post-top at (x, y, z). */
function postLantern(k: Ctx, x: number, y: number, z: number) {
  k.c.add(pcyl(0.06, 0.09, 0.5, "#2c3138", x, y, z, 6));
  k.c.add(pcyl(0.24, 0.05, 0.16, "#2c3138", x, y + 0.95, z, 6));
  k.c.add(pcyl(0.08, 0.16, 0.08, "#2c3138", x, y + 0.48, z, 6));
  k.c.add(pball(0.05, "#2c3138", x, y + 1.15, z));
  k.c.addGlow(pcyl(0.14, 0.12, 0.42, "#ffe08a", x, y + 0.54, z, 6));
}

function ivy(k: Ctx, x: number, z: number, top: number, drop: number, side: number) {
  const parts: Geo[] = [];
  const n = 4 + Math.floor(k.rng() * 4);
  for (let i = 0; i < n; i += 1) {
    const r = 0.35 + k.rng() * 0.35;
    const y = top - k.rng() * drop;
    const g = at(blob(r, 1, 77 + i, 0.25, [0.45, 1.1, 1]), x + side * 0.12, y, z + (k.rng() - 0.5) * 1.6);
    parts.push(paintBy(g, (p, n, out) => out.set(n.y > 0.3 ? "#6fb04a" : "#3f7f35")));
  }
  k.c.addAll(parts, null);
}

// ---------------------------------------------------------------------------
// Stone arch

function stoneArch(k: Ctx) {
  const stone = "#d8c7a3";
  const stoneDark = "#b7a481";
  const coping = "#ece2cc";
  const half = k.rw / 2;
  const walk = 0.6;
  const parW = 0.45;
  const W = k.rw + 2 * (walk + parW);
  const hw = W / 2;
  const deckTop = (z: number) => k.y(z) - (k.surface ? 0.12 : 0.06);

  // Arch layout over the river.
  const region0 = Math.max(2.5, (k.L - k.riverW) / 2 - 1.5);
  const region1 = k.L - region0;
  const regionL = region1 - region0;
  const n = clamp(Math.round(regionL / 13), 1, 5);
  const pt = n > 1 ? 2.2 : 0;
  const span = (regionL - (n - 1) * pt) / n;
  let ys = k.water + 0.5;
  let minDeck = Infinity;
  for (let z = region0; z <= region1; z += 0.5) minDeck = Math.min(minDeck, deckTop(z));
  let rise = Math.min(span * 0.42, minDeck - 1.0 - ys);
  if (rise < 1.2) {
    rise = Math.min(span * 0.42, 1.2);
    ys = minDeck - 1.0 - rise;
  }
  const arches: { z0: number; z1: number; R: number; cy: number; zm: number }[] = [];
  for (let i = 0; i < n; i += 1) {
    const z0 = region0 + i * (span + pt);
    const z1 = z0 + span;
    const R = (span * span) / 4 / (2 * rise) + rise / 2;
    arches.push({ z0, z1, R, cy: ys + rise - R, zm: (z0 + z1) / 2 });
  }
  let bottomY = Infinity;
  for (let z = -1; z <= k.L + 1; z += 1) bottomY = Math.min(bottomY, k.g(0, z));
  bottomY = Math.min(bottomY, k.water - 2) - 1;

  // Body: one extruded outline with the arch notches.
  const outline: [number, number][] = [];
  outline.push([-0.6, bottomY]);
  for (const z of range(-0.6, k.L + 0.6, 1)) outline.push([z, deckTop(clamp(z, 0, k.L))]);
  outline.push([k.L + 0.6, bottomY]);
  for (let i = arches.length - 1; i >= 0; i -= 1) {
    const a = arches[i];
    outline.push([a.z1, bottomY], [a.z1, ys]);
    const th = Math.asin(clamp(span / 2 / a.R, -1, 1));
    const steps = 16;
    for (let j = 1; j < steps; j += 1) {
      // From the right springing (angle +th) over the crown to the left (−th).
      const ang = th - (2 * th * j) / steps;
      outline.push([a.zm + Math.sin(ang) * a.R, a.cy + Math.cos(ang) * a.R]);
    }
    outline.push([a.z0, ys], [a.z0, bottomY]);
  }
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  const body = new THREE.ExtrudeGeometry(shape, { depth: W, bevelEnabled: false, curveSegments: 1 });
  // (sx, sy, ez) → (x = W/2 − ez, y = sy, z = sx): a proper rotation.
  body.applyMatrix4(new THREE.Matrix4().set(0, 0, -1, W / 2, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1));
  k.c.add(
    paintBy(faceted(body), (p, nn, out) => {
      if (nn.y < -0.3) out.set("#a89676");
      else if (nn.y > 0.6) out.set(stoneDark);
      else out.set(stone);
    })
  );

  // Masonry detail on both faces: voussoirs, string course, stray blocks, ivy.
  for (const s of [-1, 1]) {
    const fx = s * (hw + 0.04);
    for (const a of arches) {
      const th = Math.asin(clamp(span / 2 / a.R, -1, 1));
      const nv = Math.max(9, Math.round((2 * th * a.R) / 0.55)) | 1;
      for (let j = 0; j < nv; j += 1) {
        const ang = th - (2 * th * (j + 0.5)) / nv;
        const r0 = a.R + 0.02;
        const len = j === (nv - 1) / 2 ? 0.95 : 0.7;
        const cz = a.zm + Math.sin(ang) * (r0 + len / 2);
        const cy = a.cy + Math.cos(ang) * (r0 + len / 2);
        const blockW = (2 * th * a.R) / nv - 0.05;
        const g = new THREE.BoxGeometry(0.16, len, blockW);
        g.rotateX(-ang);
        g.translate(fx, cy, cz);
        k.c.add(paint(g, j === (nv - 1) / 2 ? "#f0e4c8" : j % 2 ? "#c9b48c" : "#bea97f"));
      }
    }
    // String course just under the parapet.
    const zs = range(-0.5, k.L + 0.5, 1);
    k.c.add(sweep(zs, s < 0 ? -hw - 0.12 : hw, s < 0 ? -hw : hw + 0.12, (z) => deckTop(clamp(z, 0, k.L)) - 0.25, (z) => deckTop(clamp(z, 0, k.L)) - 0.05, "#e6d8b8"));
    // Stray proud blocks.
    for (let i = 0; i < Math.round(k.L * 0.35); i += 1) {
      const z = k.rng() * k.L;
      const top = deckTop(z) - 0.4;
      const inArch = arches.find((a) => z > a.z0 - 0.3 && z < a.z1 + 0.3);
      let lo = Math.max(k.water + 0.1, k.g(s * hw, z) + 0.1);
      if (inArch) {
        const dz = z - inArch.zm;
        lo = Math.max(lo, inArch.cy + Math.sqrt(Math.max(0, inArch.R * inArch.R - dz * dz)) + 0.85);
      }
      if (top - lo < 0.3) continue;
      const y = lo + k.rng() * (top - lo - 0.25);
      k.c.add(pbox(0.06, 0.26, 0.5 + k.rng() * 0.3, k.rng() < 0.5 ? "#cfbd98" : "#dccca8", fx, y, z));
    }
    // Ivy near the abutments.
    for (const z of [region0 - 1.2, region1 + 1.2]) if (k.rng() < 0.8) ivy(k, fx, z, deckTop(z) - 0.3, 2.2, s);
  }

  // Cutwaters on the piers.
  for (let i = 0; i < arches.length - 1; i += 1) {
    const z = (arches[i].z1 + arches[i + 1].z0) / 2;
    const bottom = bottomY;
    for (const s of [-1, 1]) {
      const shape2 = new THREE.Shape();
      shape2.moveTo(-pt / 2, 0);
      shape2.lineTo(pt / 2, 0);
      shape2.lineTo(0, pt * 0.8);
      shape2.closePath();
      const h = ys + 0.9 - bottom;
      const g = new THREE.ExtrudeGeometry(shape2, { depth: h, bevelEnabled: false });
      g.rotateX(-Math.PI / 2);
      g.applyMatrix4(new THREE.Matrix4().set(0, 0, -s, 0, 0, 1, 0, 0, s, 0, 0, 0, 0, 0, 0, 1));
      g.translate(s * hw, bottom, z);
      k.c.add(paint(faceted(g), stone));
      const cap = new THREE.ConeGeometry(pt * 0.66, 1.1, 3);
      cap.rotateY(s > 0 ? Math.PI / 2 : -Math.PI / 2);
      cap.translate(s * (hw + pt * 0.27), ys + 0.9 + 0.55, z);
      k.c.add(paint(faceted(cap), coping));
    }
  }

  // Footways + parapets with coping, end pillars with lanterns.
  const zs = range(0, k.L, 1);
  for (const s of [-1, 1]) {
    const inner = s * (half + walk);
    const outer = s * hw;
    k.c.add(sweep(zs, Math.min(s * half, inner), Math.max(s * half, inner), (z) => deckTop(z) - 0.1, (z) => k.y(z) + 0.15, (_z, f) => (f === "top" ? "#d9ccb0" : "#c2b08c")));
    k.c.add(sweep(zs, Math.min(inner, outer), Math.max(inner, outer), (z) => deckTop(z) - 0.1, (z) => k.y(z) + 1.0, (_z, f) => (f === "top" ? coping : stone)));
    k.c.add(sweep(zs, Math.min(inner, outer) - 0.06, Math.max(inner, outer) + 0.06, (z) => k.y(z) + 1.0, (z) => k.y(z) + 1.16, coping));
    for (const z of [0, k.L]) {
      const y0 = k.y(z);
      const cx = s * (hw - parW / 2);
      k.c.add(pbox(0.85, 1.55, 0.85, stone, cx, Math.min(y0, k.g(cx, z)) - 0.6, z));
      k.c.add(pbox(1.0, 0.18, 1.0, coping, cx, y0 + 0.95, z));
      const cap = new THREE.ConeGeometry(0.62, 0.45, 4);
      cap.rotateY(Math.PI / 4);
      k.c.add(paint(faceted(at(cap, cx, y0 + 1.36, z)), coping));
      postLantern(k, cx, y0 + 1.5, z);
    }
  }
  // Splayed wing walls retaining the approach embankments.
  for (const [z, dir] of [
    [0, -1],
    [k.L, 1],
  ] as const) {
    for (const s of [-1, 1]) {
      const x0 = s * (hw - parW / 2);
      const ang = 0.5;
      // Shortened where it would reach into a road meeting the bridge end (a towpath, a junction).
      let len = 5.5;
      const end = (l: number): [number, number] => [x0 + s * Math.sin(ang) * l, z + dir * Math.cos(ang) * l];
      while (len > 1.5 && [len, len / 2].some((l) => k.rd(...end(l)) < 0.7)) len -= 0.5;
      const [x1, z1] = end(len);
      const yTop0 = k.y(z) + 0.9;
      const yTop1 = Math.max(k.g(x1, z1) + 0.3, yTop0 - 1.8);
      const bot0 = k.g(x0, z) - 0.8;
      const bot1 = k.g(x1, z1) - 0.8;
      k.c.add(slab(v3(x0, 0, z), v3(x1, 0, z1), yTop0, yTop1, bot0, bot1, 0.5, stone));
      k.c.add(slab(v3(x0, 0, z), v3(x1, 0, z1), yTop0 + 0.14, yTop1 + 0.14, yTop0, yTop1, 0.62, coping));
    }
  }
  deckSurface(k, half, 0, "#646a78", "#d9ccb0");
}

// ---------------------------------------------------------------------------
// Covered wooden bridge

function coveredWood(k: Ctx) {
  const red = "#b8432f";
  const redDark = "#93352a";
  const trim = "#fbf6ec";
  const timber = "#6b4428";
  const roofC = "#4b4f5a";
  const half = k.rw / 2;
  const wallX = half + 0.45;
  const H = 4.4;
  const deckBase = (z: number) => k.y(z) - 0.12;

  // Substructure: abutments + piers + deck beams.
  const stone = "#cbbd9f";
  for (const z of [1.2, k.L - 1.2]) {
    const bottom = Math.min(k.g(0, z), k.g(-wallX, z), k.g(wallX, z)) - 1.2;
    k.c.add(pbox(2 * wallX + 1.0, deckBase(z) - 0.55 - bottom, 3.0, stone, 0, bottom, z));
    k.c.add(pbox(2 * wallX + 1.2, 0.2, 3.2, "#e3d6bf", 0, deckBase(z) - 0.75, z));
  }
  const nPier = Math.max(0, Math.round(k.L / 22) - 1);
  for (let i = 1; i <= nPier; i += 1) {
    const z = (k.L * i) / (nPier + 1);
    pier(k, z, 2.4, 2 * wallX + 0.4, deckBase(z) - 0.55, stone, "#e3d6bf");
  }
  const zsAll = range(0, k.L, 1.5);
  k.c.add(sweep(zsAll, -wallX - 0.1, wallX + 0.1, (z) => deckBase(z) - 0.75, (z) => deckBase(z), timber));
  // Burr arch: a laminated timber arch inside each wall, springing from the abutments.
  for (const s of [-1, 1]) {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 18; i += 1) {
      const t = i / 18;
      const z = 0.6 + (k.L - 1.2) * t;
      // Just inside the wall, clear of the carriageway (a rib over the road edge is trimmed open by roadClearance).
      pts.push(v3(s * (wallX - 0.2), deckBase(z) - 0.6 + Math.sin(Math.PI * t) * (H - 0.4), z));
    }
    for (let i = 0; i < pts.length - 1; i += 1) k.c.add(bar(pts[i], pts[i + 1], 0.24, "#7a4b2a", 0.5));
  }

  // Walls: lower band, window band (posts + openings), upper band — board & batten.
  const bay = 3.0;
  const nb = Math.max(3, Math.round(k.L / bay));
  const bz = k.L / nb;
  for (const s of [-1, 1]) {
    const x0 = s < 0 ? -wallX - 0.08 : wallX - 0.08;
    const x1 = x0 + 0.16;
    const zs = range(0, k.L, 1.5);
    k.c.add(sweep(zs, x0, x1, (z) => deckBase(z), (z) => deckBase(z) + 1.15, red));
    k.c.add(sweep(zs, x0, x1, (z) => deckBase(z) + 2.05, (z) => deckBase(z) + H, red));
    // Window sills / heads (white trim, outside).
    const ox = s * (wallX + 0.1);
    k.c.add(sweep(zs, Math.min(ox, ox + s * 0.06), Math.max(ox, ox + s * 0.06), (z) => deckBase(z) + 1.08, (z) => deckBase(z) + 1.2, trim));
    k.c.add(sweep(zs, Math.min(ox, ox + s * 0.06), Math.max(ox, ox + s * 0.06), (z) => deckBase(z) + 2.0, (z) => deckBase(z) + 2.12, trim));
    for (let i = 0; i <= nb; i += 1) {
      const z = i * bz;
      const zc = clamp(z, 0.25, k.L - 0.25);
      // Post between windows (wide red pier + white trim edges).
      const pw = i === 0 || i === nb ? 0.5 : 1.0;
      k.c.add(pbox(0.16, 0.9, pw, red, s * wallX, deckBase(zc) + 1.15, clamp(zc, pw / 2, k.L - pw / 2)));
      for (const e of [-1, 1]) if (!((i === 0 && e < 0) || (i === nb && e > 0))) k.c.add(pbox(0.05, 0.9, 0.08, trim, s * (wallX + 0.1), deckBase(zc) + 1.15, zc + (e * pw) / 2));
      // Interior Howe-truss X bracing in each bay.
      if (i < nb) {
        const za = z + 0.3;
        const zb = z + bz - 0.3;
        const xi = s * (wallX - 0.2);
        const ya = deckBase(za) + 0.15;
        const yb = deckBase(zb) + H - 0.25;
        k.c.add(bar(v3(xi, ya, za), v3(xi, yb, zb), 0.18, "#8a5a34"));
        k.c.add(bar(v3(xi, deckBase(zb) + 0.15, zb), v3(xi, deckBase(za) + H - 0.25, za), 0.18, "#8a5a34"));
        k.c.add(pbox(0.22, H - 0.2, 0.22, "#7a4b2a", xi, deckBase(z + 0.15), clamp(z + 0.15, 0.2, k.L)));
      }
    }
    // Battens on the outside.
    for (let z = 0.3; z < k.L; z += 0.6) {
      const y0 = deckBase(z);
      k.c.add(pbox(0.04, 1.05, 0.07, redDark, s * (wallX + 0.1), y0 + 0.02, z));
      k.c.add(pbox(0.04, H - 2.2, 0.07, redDark, s * (wallX + 0.1), y0 + 2.12, z));
    }
  }
  // Tie beams across the top + rafter feel inside.
  for (let i = 0; i <= nb; i += 1) {
    const z = clamp(i * bz, 0.2, k.L - 0.2);
    k.c.add(pbox(2 * wallX, 0.22, 0.22, "#7a4b2a", 0, deckBase(z) + H - 0.25, z));
    k.c.add(bar(v3(0, deckBase(z) + H - 0.03, z), v3(0, deckBase(z) + H + 1.5, z), 0.14, "#7a4b2a"));
  }
  // Board ceiling between the tie beams (warm wood instead of the dark roof underside).
  k.c.add(sweep(range(0, k.L, 1.5), -wallX, wallX, (z) => deckBase(z) + H + 0.02, (z) => deckBase(z) + H + 0.08, "#9a6a3e"));
  // Roof (flat deck assumed for the roof line; follows the mean slope).
  const yMid = deckBase(k.L / 2) + H;
  const slope = (deckBase(k.L) - deckBase(0)) / k.L;
  const roofParts = gableRoof(2 * wallX + 1.4, 1.9, k.L + 1.4, roofC, 0, 0.16);
  // Shingle courses.
  for (const s of [-1, 1]) {
    for (let r = 0; r < 4; r += 1) {
      const t = (r + 0.5) / 4;
      const x = s * (wallX + 0.7) * (1 - t);
      const y = 1.9 * t + 0.17;
      const g = new THREE.BoxGeometry(0.05, 0.08, k.L + 1.4);
      g.rotateZ(s * -Math.atan2(1.9, wallX + 0.7));
      g.translate(x, y, 0);
      roofParts.push(paint(g, r % 2 ? "#5a5f6b" : "#40444e"));
    }
  }
  roofParts.push(pbox(0.3, 0.16, k.L + 1.5, "#383b44", 0, 1.92, 0));
  const roofM = new THREE.Matrix4().makeRotationX(-Math.atan(slope)).setPosition(0, yMid, k.L / 2);
  k.c.addAll(roofParts, roofM);
  // Gable portals with trim, valance arch and a date board.
  for (const [z, dir] of [
    [0, -1],
    [k.L, 1],
  ] as const) {
    const y0 = deckBase(z) + H;
    k.c.add(gableWall(2 * wallX + 0.3, 1.85, 0.18, red, y0, z + dir * 0.05));
    // Trim along the rake + header.
    k.c.add(pbox(2 * wallX + 0.5, 0.22, 0.24, trim, 0, y0 - 0.25, z + dir * 0.06));
    for (const s of [-1, 1]) {
      k.c.add(bar(v3(s * (wallX + 0.75), y0 + 0.05, z + dir * 0.16), v3(0, y0 + 2.05, z + dir * 0.16), 0.2, trim, 0.12));
      // Corner boards.
      k.c.add(pbox(0.24, H, 0.24, trim, s * (wallX + 0.06), deckBase(z), z));
    }
    // Valance arch under the header (a row of boards stepping down to the sides).
    for (let i = -5; i <= 5; i += 1) {
      const x = (i / 5) * (wallX - 0.3);
      const drop = 0.25 + 0.55 * Math.pow(Math.abs(i / 5), 2.2);
      k.c.add(pbox((wallX - 0.3) / 5 + 0.02, drop, 0.1, red, x, y0 - 0.25 - drop, z + dir * 0.05));
    }
    k.c.add(pbox(1.9, 0.66, 0.06, "#f6e7c4", 0, y0 + 0.32, z + dir * 0.16));
    const txt = textGeometry("1887", 0.4, "#5a2a22", 0.3);
    if (dir < 0) txt.rotateY(Math.PI);
    k.c.add(txt.translate(0, y0 + 0.45, z + dir * 0.2));
    // Portal lanterns on the corner boards.
    for (const s of [-1, 1]) {
      const l = wallLantern(0, 0, 0);
      const m = trs(s * (wallX + 0.06), deckBase(z) + 2.6, z + dir * 0.12, dir < 0 ? Math.PI : 0);
      k.c.addAll(l.solid, m);
      k.c.addGlowAll(l.glow, m);
    }
  }
  // Hanging lamps inside.
  for (let z = bz * 1.5; z < k.L - bz; z += bz * 3) {
    const y = deckBase(z) + H - 0.25;
    k.c.add(pcyl(0.015, 0.015, 0.6, "#2c3138", 0, y - 0.6, z, 4));
    k.c.add(pcyl(0.2, 0.06, 0.14, "#2c3138", 0, y - 0.75, z, 6));
    k.c.addGlow(pcyl(0.11, 0.11, 0.26, "#ffe08a", 0, y - 1.0, z, 6));
  }
  // Floor: planks across + two lengthwise running boards.
  if (k.surface) {
    for (let z = 0.2; z < k.L; z += 0.45) {
      const zz = clamp(z, 0.2, k.L - 0.2);
      k.c.add(pbox(2 * wallX - 0.1, 0.12, 0.42, Math.floor(z / 0.45) % 3 === 0 ? "#b07a45" : Math.floor(z / 0.45) % 3 === 1 ? "#c08a55" : "#a8703f", 0, k.y(zz) - 0.12, zz));
    }
    const zs = range(0, k.L, 1.5);
    for (const x of [-1.1, 1.1]) k.c.add(sweep(zs, x - 0.35, x + 0.35, (z) => k.y(z) - 0.06, (z) => k.y(z) + 0.012, "#8a5a34"));
  } else {
    k.c.add(sweep(range(0, k.L, 1.5), -wallX, wallX, (z) => deckBase(z) - 0.05, (z) => deckBase(z) + 0.06, "#a8703f"));
  }
  // Kick boards along the inside walls.
  for (const s of [-1, 1]) k.c.add(sweep(range(0, k.L, 1.5), s < 0 ? -wallX + 0.08 : wallX - 0.38, s < 0 ? -wallX + 0.38 : wallX - 0.08, (z) => k.y(z) - 0.05, (z) => k.y(z) + 0.25, "#6b4428"));
}

// ---------------------------------------------------------------------------
// Iron truss

function ironTruss(k: Ctx) {
  const paintC = "#3e8e7e";
  const paintDark = "#2f6f63";
  const cream = "#f6e7c4";
  const half = k.rw / 2;
  const walk = 1.2;
  const tx = half + walk + 0.25;
  const deckBase = (z: number) => k.y(z) - 0.12;
  const stone = "#c9bba0";

  // Supports: abutments and (for long spans) one middle pier.
  const twoSpan = k.L > 48;
  const supports = twoSpan ? [0.6, k.L / 2, k.L - 0.6] : [0.6, k.L - 0.6];
  for (const z of [supports[0], supports[supports.length - 1]]) {
    const bottom = Math.min(k.g(0, z), k.g(-tx, z), k.g(tx, z)) - 1.2;
    k.c.add(pbox(2 * tx + 1.6, deckBase(z) - 0.8 - bottom, 3.0, stone, 0, bottom, z));
    k.c.add(pbox(2 * tx + 1.8, 0.2, 3.2, "#e3d6bf", 0, deckBase(z) - 1.0, z));
  }
  if (twoSpan) pier(k, k.L / 2, 2.6, 2 * tx + 1.0, deckBase(k.L / 2) - 0.8, stone, "#e3d6bf");

  // Deck: girders + slab + footway, lattice railings.
  const zs = range(0, k.L, 1.5);
  k.c.add(sweep(zs, -tx - 0.25, tx + 0.25, (z) => deckBase(z) - 0.8, (z) => deckBase(z) - 0.1, paintDark));
  k.c.add(sweep(zs, -tx, tx, (z) => deckBase(z) - 0.1, (z) => deckBase(z) + 0.02, "#a9a69c"));
  for (const s of [-1, 1]) {
    const a = s * half;
    const b = s * (half + walk);
    k.c.add(sweep(zs, Math.min(a, b), Math.max(a, b), (z) => deckBase(z), (z) => k.y(z) + 0.15, "#c8c2b2"));
    // Railing between footway and road? No — on the truss side: top rail + lattice.
    const rx = s * (half + walk + 0.05);
    k.c.add(sweep(zs, rx - 0.05, rx + 0.05, (z) => k.y(z) + 1.0, (z) => k.y(z) + 1.1, paintC));
    k.c.add(sweep(zs, rx - 0.04, rx + 0.04, (z) => k.y(z) + 0.2, (z) => k.y(z) + 0.28, paintC));
    for (let z = 0.4; z < k.L - 0.4; z += 0.7) {
      k.c.add(bar(v3(rx, k.y(z) + 0.24, z), v3(rx, k.y(z + 0.7) + 1.04, z + 0.7), 0.04, paintC));
      k.c.add(bar(v3(rx, k.y(z) + 1.04, z), v3(rx, k.y(z + 0.7) + 0.24, z + 0.7), 0.04, paintC));
    }
  }

  // Trusses (per span): camelback top chord, Pratt diagonals.
  const spans: [number, number][] = twoSpan ? [[0.4, k.L / 2 - 0.4], [k.L / 2 + 0.4, k.L - 0.4]] : [[0.4, k.L - 0.4]];
  for (const [za, zb] of spans) {
    const sl = zb - za;
    const n = Math.max(4, Math.round(sl / 4.5));
    const pz = (i: number) => za + (sl * i) / n;
    const topY = (i: number) => {
      if (i <= 0 || i >= n) return deckBase(pz(i));
      const u = i / n;
      return deckBase(pz(i)) + 5.2 + 1.6 * Math.sin(Math.PI * u) - (i === 1 || i === n - 1 ? 0.6 : 0);
    };
    for (const s of [-1, 1]) {
      const x = s * tx;
      const P = (i: number, top: boolean) => v3(x, top ? topY(i) : deckBase(pz(i)), pz(i));
      // Bottom chord.
      for (let i = 0; i < n; i += 1) k.c.add(bar(P(i, false), P(i + 1, false), 0.42, paintC, 0.5));
      // End posts + top chord.
      k.c.add(bar(P(0, false), P(1, true), 0.48, paintC));
      k.c.add(bar(P(n, false), P(n - 1, true), 0.48, paintC));
      for (let i = 1; i < n - 1; i += 1) k.c.add(bar(P(i, true), P(i + 1, true), 0.48, paintC, 0.42));
      // Verticals + diagonals (sloping down towards mid-span).
      for (let i = 1; i < n; i += 1) {
        k.c.add(bar(P(i, false), P(i, true), 0.26, paintC));
        if (i < n / 2) k.c.add(bar(P(i, true), P(i + 1, false), 0.2, paintDark));
        else if (i > n / 2) k.c.add(bar(P(i, true), P(i - 1, false), 0.2, paintDark));
        else {
          k.c.add(bar(P(i, true), P(i + 1, false), 0.2, paintDark));
          k.c.add(bar(P(i, true), P(i - 1, false), 0.2, paintDark));
        }
        // Rivet-plate gussets at the top joints.
        k.c.add(pbox(0.06, 0.6, 0.7, paintDark, x + s * 0.27, topY(i) - 0.35, pz(i)));
      }
      // Bearings on the supports.
      for (const i of [0, n]) k.c.add(pbox(0.7, 0.3, 0.7, "#2c3138", x, deckBase(pz(i)) - 0.95, pz(i)));
    }
    // Overhead lateral struts + X bracing.
    for (let i = 1; i < n; i += 1) {
      const y = topY(i) - 0.05;
      k.c.add(bar(v3(-tx, y, pz(i)), v3(tx, y, pz(i)), 0.24, paintC));
      if (i < n - 1) {
        const y2 = topY(i + 1) - 0.05;
        k.c.add(bar(v3(-tx, y, pz(i)), v3(tx, y2, pz(i + 1)), 0.1, paintDark));
        k.c.add(bar(v3(tx, y, pz(i)), v3(-tx, y2, pz(i + 1)), 0.1, paintDark));
      }
    }
    // Portal plates at both ends: arched lattice + plaque.
    for (const [i, dir] of [
      [1, -1],
      [n - 1, 1],
    ] as const) {
      const z = pz(i) + dir * 0.0;
      const y = topY(i) - 0.15;
      k.c.add(pbox(2 * tx, 0.5, 0.12, paintC, 0, y - 0.5, z));
      // Arch knee braces.
      for (const s of [-1, 1]) {
        for (let j = 0; j < 6; j += 1) {
          const t0 = j / 6;
          const t1 = (j + 1) / 6;
          const ax = s * (tx - 1.6 * (1 - Math.cos((t0 * Math.PI) / 2)));
          const bx = s * (tx - 1.6 * (1 - Math.cos((t1 * Math.PI) / 2)));
          const ay = y - 0.5 - 1.6 * (1 - Math.sin((t0 * Math.PI) / 2));
          const by = y - 0.5 - 1.6 * (1 - Math.sin((t1 * Math.PI) / 2));
          k.c.add(bar(v3(ax, ay, z), v3(bx, by, z), 0.14, paintC));
        }
      }
      // Lattice in the portal plate band.
      for (let j = 0; j < 10; j += 1) {
        const x0 = -tx + 0.3 + (j * (2 * tx - 0.6)) / 10;
        const x1 = x0 + (2 * tx - 0.6) / 10;
        k.c.add(bar(v3(x0, y - 0.5, z + dir * 0.05), v3(x1, y + 0.1, z + dir * 0.05), 0.05, cream));
      }
      k.c.add(pbox(1.8, 0.66, 0.06, cream, 0, y + 0.08, z + dir * 0.1));
      const txt = textGeometry("1902", 0.4, "#2f6f63", 0.3);
      if (dir < 0) txt.rotateY(Math.PI);
      k.c.add(txt.translate(0, y + 0.21, z + dir * 0.14));
    }
  }
  // Portal lamps on posts at the deck ends.
  for (const z of [0.3, k.L - 0.3]) for (const s of [-1, 1]) postLantern(k, s * (half + walk + 0.55), k.y(z) + 0.1, z);
  for (const z of [0.3, k.L - 0.3]) for (const s of [-1, 1]) k.c.add(pcyl(0.08, 0.1, 1.5, paintC, s * (half + walk + 0.55), k.y(z) + 0.1, z, 8));
  deckSurface(k, half, 0, "#5f6573", "#c8c2b2");
}

// ---------------------------------------------------------------------------

/** Local lateral offset (x) of a centreline at distance t along the chord (0 at both ends' nearest samples, linear between samples). */
function lateralOffset(line: { x: number; z: number }[], o: { x: number; z: number }, heading: number, L: number) {
  const c = Math.cos(heading);
  const s = Math.sin(heading);
  const pts = line
    .map((p) => {
      const dx = p.x - o.x;
      const dz = p.z - o.z;
      return { t: dx * s + dz * c, x: dx * c - dz * s };
    })
    // Only the stretch over the span (a loop road can come back past the chord further out).
    .filter((p) => p.t > -2 && p.t < L + 2 && Math.abs(p.x) < 6)
    .sort((a, b) => a.t - b.t);
  if (pts.length < 2) return null;
  return (t: number) => {
    if (t <= pts[0].t) return pts[0].x;
    for (let i = 1; i < pts.length; i += 1)
      if (t <= pts[i].t) {
        const a = pts[i - 1];
        const b = pts[i];
        return lerp(a.x, b.x, (t - a.t) / Math.max(1e-6, b.t - a.t));
      }
    return pts[pts.length - 1].x;
  };
}

/** Shear a local-frame part sideways by `off(z)` (a gentle bend: the road's own curve over the span). */
function bend(g: Geo, off: (t: number) => number) {
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i += 1) p.setX(i, p.getX(i) + off(p.getZ(i)));
  p.needsUpdate = true;
  g.computeBoundingSphere();
}

export function buildBridge(ctx: SiteContext, spec: BridgeSpec): BridgeBuild {
  const dx = spec.end.x - spec.start.x;
  const dz = spec.end.z - spec.start.z;
  const L = Math.hypot(dx, dz);
  const heading = Math.atan2(dx, dz);
  const f = frame(spec.start.x, spec.start.z, heading);
  const g = (x: number, z: number) => {
    const [wx, wz] = f.toWorld(x, z);
    return ctx.heightAt(wx, wz);
  };
  const dy = spec.deckY;
  const y0 = Array.isArray(dy) ? dy[0] : dy ?? spec.start.y ?? ctx.heightAt(spec.start.x, spec.start.z) + 0.15;
  const y1 = Array.isArray(dy) ? dy[1] : dy ?? spec.end.y ?? ctx.heightAt(spec.end.x, spec.end.z) + 0.15;
  const rise = spec.kind === "stone-arch" ? spec.rise ?? Math.min(1.4, L * 0.03) : spec.rise ?? 0;
  const profile = (t: number) => {
    const u = clamp(t / L, 0, 1);
    const s = Math.sin(Math.PI * u);
    return lerp(y0, y1, u) + rise * s * s;
  };
  let lowest = Infinity;
  for (let t = 0; t <= L; t += 1) lowest = Math.min(lowest, g(0, t));
  const water = spec.waterLevel ?? lowest + 1.1;
  const c = new Collector();
  const k: Ctx = {
    ctx,
    L,
    rw: spec.roadWidth,
    y: profile,
    g,
    rd: (x, z) => {
      if (!ctx.roadDistance) return Infinity;
      const [wx, wz] = f.toWorld(x, z);
      return ctx.roadDistance(wx, wz);
    },
    water,
    riverW: spec.riverWidth ?? Math.max(4, L - 8),
    surface: spec.surface !== false,
    rng: createRng(ctx.seed * 977 + 3),
    c,
  };
  if (spec.kind === "stone-arch") stoneArch(k);
  else if (spec.kind === "covered-wood") coveredWood(k);
  else ironTruss(k);
  const off = spec.centreline ? lateralOffset(spec.centreline, spec.start, heading, L) : null;
  if (off) for (const p of [...c.solid, ...c.glow]) bend(p.g, off);

  const built = c.build(`bridge:${spec.kind}`);
  built.group.applyMatrix4(f.matrix());
  built.window(-Infinity, Infinity);

  const path: { x: number; z: number; y: number }[] = [];
  const n = Math.max(2, Math.ceil(L));
  for (let i = 0; i <= n; i += 1) {
    const t = (L * i) / n;
    const [x, z] = f.toWorld(off ? off(t) : 0, t);
    path.push({ x, z, y: profile(t) });
  }
  const cosH = Math.cos(heading);
  const sinH = Math.sin(heading);
  const deck: BridgeDeck = {
    start: { x: spec.start.x, y: y0, z: spec.start.z },
    end: { x: spec.end.x, y: y1, z: spec.end.z },
    length: L,
    width: spec.roadWidth,
    heading,
    heightAt: profile,
    heightAtXZ: (x, z) => {
      const rx = x - spec.start.x;
      const rz = z - spec.start.z;
      const t = rx * sinH + rz * cosH;
      const lat = rx * cosH - rz * sinH;
      if (t < 0 || t > L || Math.abs(lat - (off ? off(t) : 0)) > spec.roadWidth / 2 + 0.5) return null;
      return profile(t);
    },
    path,
  };
  return {
    object: built.group,
    deck,
    dispose: () => built.meshes.forEach((m) => m.geometry.dispose()),
    stats: { drawCalls: built.meshes.length, triangles: Math.round(built.triangles) },
  };
}

// ---------------------------------------------------------------------------
// Footbridge

export type FootbridgeSpec = {
  start: P3;
  end: P3;
  /** Walkway width (m). Default 1.8. */
  width?: number;
  /** Hump at mid-span (m). Default min(1.2, span × 0.08). */
  rise?: number;
  /** Deck height at the ends. Default terrain + 0.3. */
  deckY?: number | [number, number];
  waterLevel?: number;
};

export function buildFootbridge(ctx: SiteContext, spec: FootbridgeSpec): BridgeBuild {
  const dx = spec.end.x - spec.start.x;
  const dz = spec.end.z - spec.start.z;
  const L = Math.hypot(dx, dz);
  const heading = Math.atan2(dx, dz);
  const f = frame(spec.start.x, spec.start.z, heading);
  const g = (x: number, z: number) => {
    const [wx, wz] = f.toWorld(x, z);
    return ctx.heightAt(wx, wz);
  };
  const dy = spec.deckY;
  const y0 = Array.isArray(dy) ? dy[0] : dy ?? spec.start.y ?? ctx.heightAt(spec.start.x, spec.start.z) + 0.3;
  const y1 = Array.isArray(dy) ? dy[1] : dy ?? spec.end.y ?? ctx.heightAt(spec.end.x, spec.end.z) + 0.3;
  const rise = spec.rise ?? Math.min(1.2, L * 0.08);
  const W = spec.width ?? 1.8;
  const profile = (t: number) => {
    const u = clamp(t / L, 0, 1);
    return lerp(y0, y1, u) + rise * Math.sin(Math.PI * u);
  };
  const c = new Collector();
  const wood = "#a8703f";
  const woodDark = "#7a4b2a";
  const zs = range(0, L, 0.8);
  // Stringers + planks.
  for (const s of [-1, 1]) c.add(sweep(zs, s * (W / 2) - 0.12, s * (W / 2) + 0.12, (z) => profile(z) - 0.55, (z) => profile(z) - 0.1, woodDark));
  for (let z = 0.15; z < L; z += 0.32) c.add(pbox(W + 0.3, 0.08, 0.28, Math.floor(z / 0.32) % 2 ? "#c08a55" : "#b07a45", 0, profile(z) - 0.08, z));
  // Posts, handrails, X railings.
  const nPost = Math.max(2, Math.round(L / 2.2));
  for (const s of [-1, 1]) {
    const x = s * (W / 2 + 0.1);
    for (let i = 0; i <= nPost; i += 1) {
      const z = (L * i) / nPost;
      c.add(pbox(0.14, 1.15, 0.14, woodDark, x, profile(z) - 0.1, z));
      if (i < nPost) {
        const z2 = (L * (i + 1)) / nPost;
        c.add(bar(v3(x, profile(z) + 0.2, z), v3(x, profile(z2) + 0.9, z2), 0.06, wood));
        c.add(bar(v3(x, profile(z) + 0.9, z), v3(x, profile(z2) + 0.2, z2), 0.06, wood));
      }
    }
    c.add(sweep(zs, x - 0.07, x + 0.07, (z) => profile(z) + 1.0, (z) => profile(z) + 1.1, "#d8a96a"));
  }
  // Timber trestle legs at the quarter points + stone footings at the ends.
  const water = spec.waterLevel ?? Math.min(g(0, L / 2), g(0, L / 3), g(0, (2 * L) / 3)) + 1;
  for (const u of L > 12 ? [0.33, 0.67] : [0.5]) {
    const z = L * u;
    const bottom = Math.min(g(0, z), water - 1.2) - 0.3;
    for (const s of [-1, 1]) c.add(bar(v3(s * (W / 2 + 0.2), bottom, z), v3(s * (W / 2 - 0.1), profile(z) - 0.5, z), 0.22, woodDark));
    c.add(bar(v3(-W / 2 - 0.1, water + 0.3, z), v3(W / 2 + 0.1, water + 0.3, z), 0.15, woodDark));
  }
  for (const z of [0, L]) c.add(pbox(W + 0.8, 1.2, 1.2, "#cbbd9f", 0, profile(z) - 1.45, z));
  const built = c.build("footbridge");
  built.group.applyMatrix4(f.matrix());
  built.window(-Infinity, Infinity);
  const path: { x: number; z: number; y: number }[] = [];
  for (let i = 0; i <= Math.ceil(L); i += 1) {
    const t = (L * i) / Math.ceil(L);
    const [x, z] = f.toWorld(0, t);
    path.push({ x, z, y: profile(t) });
  }
  const cosH = Math.cos(heading);
  const sinH = Math.sin(heading);
  return {
    object: built.group,
    deck: {
      start: { x: spec.start.x, y: y0, z: spec.start.z },
      end: { x: spec.end.x, y: y1, z: spec.end.z },
      length: L,
      width: W,
      heading,
      heightAt: profile,
      heightAtXZ: (x, z) => {
        const rx = x - spec.start.x;
        const rz = z - spec.start.z;
        const t = rx * sinH + rz * cosH;
        const lat = rx * cosH - rz * sinH;
        if (t < 0 || t > L || Math.abs(lat) > W / 2) return null;
        return profile(t);
      },
      path,
    },
    dispose: () => built.meshes.forEach((m) => m.geometry.dispose()),
    stats: { drawCalls: built.meshes.length, triangles: Math.round(built.triangles) },
  };
}

void mergeParts;
