import * as THREE from "three";
import { bakedGlowMaterial } from "../../props/kit";
import { paint, textGeometry, type Geo } from "../../props/countryside-geo";
import { toonColor, toonVertexColors } from "../../toon";
import type { KitBuild, PathXZ, SiteContext } from "../types";
import { runSteps, type KitSteps } from "../steps";
import { cumulative, finish, masonry, masonryMaterial, mergeVC, mergeVCSteps, pathLength, resample, rngFor, samplePath, Soup, type PathSample, type XZ } from "./common";

/**
 * Old stone railway: multi-arch viaduct, tunnel portal, disused ground track
 * and an optional vintage steam train that crosses on a loop.
 *
 * Elevations: a path's `y` is the RAIL TOP. Where `y` is missing the rail
 * top is `heightAt + RAIL_ON_GROUND` (what `buildRailTrack` builds).
 */
export const RAIL_ON_GROUND = 0.45;
const GAUGE = 1.435;

export type TrainSpec = {
  /** Seconds between crossings. Default 150. */
  period?: number;
  /** Cruise speed (m/s). Default 11. */
  speed?: number;
  /** Time offset (s). Default 0. */
  offset?: number;
  /** Carriages behind the tender. Default 3. */
  cars?: number;
  /** Ground track before / after the viaduct the train also runs along (it pops out / disappears at the ends — put a tunnel portal there). */
  extend?: { before?: PathXZ; after?: PathXZ };
};

export type ViaductSpec = {
  /** Centre line; `y` = rail top (required on every point). */
  path: PathXZ;
  /** Target pier spacing (m). Default 17. */
  span?: number;
  /** Deck width (m). Default 5.6. */
  width?: number;
  /** Steam train crossing (default on). */
  train?: false | TrainSpec;
};

const STONE = ["#c4b292", "#bba98a", "#cbb998"];
/** A pier footprint keeps this far (m) off the paved edge of any road passing under. */
export const PIER_ROAD_CLEAR = 1.5;
const RING = "#a8977a";
const CORNICE = "#dcd0b4";

/** Viaduct arch opening shape (local x along the span, y up) — outer contour incl. half-piers. */
function spanShape(d: number, bottom: number, top: number, r: number, spring: number, upper?: { spring: number; r: number }, ry = r) {
  const s = new THREE.Shape();
  s.moveTo(-d / 2, bottom);
  if (r > 0.5) {
    s.lineTo(-r, bottom);
    s.lineTo(-r, spring);
    s.absellipse(0, spring, r, ry, Math.PI, 0, true, 0);
    s.lineTo(r, bottom);
  }
  s.lineTo(d / 2, bottom);
  s.lineTo(d / 2, top);
  s.lineTo(-d / 2, top);
  s.closePath();
  if (upper) {
    const h = new THREE.Path();
    h.moveTo(-upper.r, upper.spring - upper.r * 0.25);
    h.lineTo(upper.r, upper.spring - upper.r * 0.25);
    h.lineTo(upper.r, upper.spring);
    h.absarc(0, upper.spring, upper.r, 0, Math.PI, false);
    h.closePath();
    s.holes.push(h);
  }
  return s;
}

/**
 * Half-annulus voussoir ring around an arch (extruded across the deck). Its
 * soffit stands `ARCH_RING_INSET` proud of the opening it lines: an intrados
 * coincident with the wall's own arch face z-fights (the soffit flickers).
 */
export const ARCH_RING_INSET = 0.08;
function archRing(r: number, spring: number, depth: number, thick = 0.75, ry = r) {
  const s = new THREE.Shape();
  const ri = r - ARCH_RING_INSET;
  const ryi = ry - ARCH_RING_INSET;
  s.absellipse(0, spring, r + thick, ry + thick, 0, Math.PI, false, 0);
  s.lineTo(-ri, spring);
  s.absellipse(0, spring, ri, ryi, Math.PI, 0, true, 0);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 14 });
  g.translate(0, 0, -depth / 2);
  return g;
}

/** Clearance (m) from a pier's footprint (battered pilasters included) at `p` (unit tangent tx, tz) to the nearest road edge. */
function pierClear(p: { x: number; z: number; tx: number; tz: number }, W: number, pw: number, rd: (x: number, z: number) => number) {
  const along = 0.55 * pw + 0.3;
  const across = W / 2 + 1.0;
  let m = Infinity;
  for (const a of [-along, 0, along]) for (const c of [-across, 0, across]) m = Math.min(m, rd(p.x + p.tx * a - p.tz * c, p.z + p.tz * a + p.tx * c));
  return m;
}

/** Does a road run under the span a → b (its paved surface anywhere across the viaduct's width)? */
function spanOverRoad(a: { x: number; z: number }, b: { x: number; z: number }, W: number, rd: (x: number, z: number) => number) {
  const d = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  const tx = (b.x - a.x) / d;
  const tz = (b.z - a.z) / d;
  for (let u = 1; u < d - 1; u += 1) for (const c of [-W / 2 - 0.5, 0, W / 2 + 0.5]) if (rd(a.x + tx * u - tz * c, a.z + tz * u + tx * c) < 0.5) return true;
  return false;
}

/**
 * Pier stations along a viaduct of length `L`: ends at the abutments, piers
 * about `span` apart, none within PIER_ROAD_CLEAR of a road: the stretches a
 * pier can't stand on become single spans with a pier just either side.
 */
export function pierStations(path: PathXZ, L: number, span: number, W: number, rd?: (x: number, z: number) => number): PathSample[] {
  const cum = cumulative(path);
  const pw = Math.min(3.2, span * 0.2);
  // Stretches where no pier may stand, widened by half a metre either side.
  const gaps: [number, number][] = [];
  if (rd) {
    let a = -1;
    for (let s = 2; s <= L - 2; s += 0.5) {
      const bad = pierClear(samplePath(path, s, cum), W, pw, rd) < PIER_ROAD_CLEAR;
      if (bad && a < 0) a = s;
      if (a >= 0 && (!bad || s + 0.5 > L - 2)) {
        gaps.push([a - 0.5, s + 0.5]);
        a = -1;
      }
    }
  }
  // Fixed piers either side of each gap (none crowding an abutment), even spacing between.
  const fixed = [0];
  for (const [lo, hi] of gaps) {
    if (lo > 6) fixed.push(lo);
    if (hi < L - 6) fixed.push(hi);
  }
  fixed.push(L);
  const out: number[] = [];
  for (let k = 0; k + 1 < fixed.length; k += 1) {
    const s0 = fixed[k];
    const s1 = fixed[k + 1];
    if (s1 - s0 < 0.5) continue;
    const overGap = gaps.some(([lo, hi]) => lo < s1 - 0.01 && hi > s0 + 0.01);
    const n = overGap ? 1 : Math.max(1, Math.round((s1 - s0) / span));
    for (let i = 0; i < n; i += 1) out.push(s0 + ((s1 - s0) * i) / n);
  }
  out.push(L);
  return out.map((s) => samplePath(path, s, cum));
}

function box(w: number, h: number, d: number, x: number, y: number, z: number, hex: string, mortar = 0) {
  const g = paint(new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z), hex);
  return mortar ? masonry(g, mortar) : g;
}

/** Ballast + sleepers + rails for a straight piece in local frame (x along, rail top at y). */
export function trackPiece(out: Geo[], len: number, y: number, rng: () => number, disused: boolean) {
  out.push(box(len, 0.28, 3.0, 0, y - 0.45, 0, disused ? "#8d8378" : "#7d7872"));
  const n = Math.max(1, Math.round(len / 0.7));
  for (let i = 0; i < n; i++) {
    if (disused && rng() < 0.12) continue;
    const g = paint(new THREE.BoxGeometry(0.24, 0.14, 2.5), disused ? (rng() < 0.5 ? "#6b5844" : "#5c4a3a") : "#5a4636");
    if (disused) g.rotateY((rng() - 0.5) * 0.12);
    out.push(g.translate(-len / 2 + (i + 0.5) * (len / n), y - 0.22, 0));
  }
  for (const s of [-1, 1]) out.push(box(len + 0.02, 0.16, 0.08, 0, y - 0.16, (s * GAUGE) / 2, disused ? "#7a4a32" : "#5b5560"));
  if (disused) {
    for (let i = 0; i < len / 1.6; i++) {
      if (rng() < 0.45) continue;
      const g = new THREE.ConeGeometry(0.16 + rng() * 0.12, 0.35 + rng() * 0.3, 4);
      out.push(paint(g.translate(-len / 2 + rng() * len, y - 0.15 + 0.15, (rng() - 0.5) * 2.8), rng() < 0.5 ? "#6fae46" : "#8cc456"));
    }
  }
}

/** Frame matrix: local x along a→b (yaw only), origin at mid, y offset. */
function frame(ax: number, az: number, bx: number, bz: number, y: number) {
  const yaw = Math.atan2(-(bz - az), bx - ax);
  return new THREE.Matrix4().makeRotationY(yaw).setPosition((ax + bx) / 2, y, (az + bz) / 2);
}

// ---------------------------------------------------------------------------
// Viaduct

export function buildRailwayViaduct(ctx: SiteContext, spec: ViaductSpec): KitBuild {
  return runSteps(railwayViaductSteps(ctx, spec));
}

/** `buildRailwayViaduct`, sliced (mainland/steps.ts): a span per step, then a bounded merge. */
export function* railwayViaductSteps(ctx: SiteContext, spec: ViaductSpec): KitSteps<KitBuild> {
  const rng = rngFor(ctx.seed, 31);
  const W = spec.width ?? 5.6;
  const span = spec.span ?? 17;
  const path = spec.path;
  const root = new THREE.Group();
  root.name = "viaduct";
  const L = pathLength(path);
  // Piers: evenly spaced, except that none may stand on (or within
  // PIER_ROAD_CLEAR of) a road passing under — measured at the corners of the
  // footprint, battered pilasters included. Where a road crosses, the piers
  // stand either side of it and that span is one wide (flattened) arch.
  const st = pierStations(path, L, span, W, ctx.roadDistance);
  const solid: Geo[] = [];
  const railY = (i: number) => st[i].y ?? ctx.heightAt(st[i].x, st[i].z) + RAIL_ON_GROUND;
  const pw = Math.min(3.2, span * 0.2);

  for (let i = 0; i < st.length - 1; i++) {
    const a = st[i];
    const b = st[i + 1];
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    const ya = railY(i);
    const yb = railY(i + 1);
    const ym = (ya + yb) / 2;
    const top = -0.62; // structure top below rail top
    // Lowest ground along the span (local).
    let gmin = Infinity;
    let gmax = -Infinity;
    for (let k = 0; k <= 6; k++) {
      const f = k / 6;
      const g = ctx.heightAt(a.x + (b.x - a.x) * f, a.z + (b.z - a.z) * f) - ym;
      gmin = Math.min(gmin, g);
      if (k > 0 && k < 6) gmax = Math.max(gmax, g);
    }
    const bottom = gmin - 2.5;
    const r = (d - pw) / 2;
    // A road passes under this span: always an opening, flattened (elliptical) so it springs clear of the ground.
    const overRoad = !!ctx.roadDistance && spanOverRoad(a, b, W, ctx.roadDistance);
    const ry = overRoad ? Math.max(3, Math.min(r, top - 1.4 - (gmax + 0.8))) : r;
    const spring = top - 1.4 - ry;
    const solidWall = !overRoad && spring < gmax + 0.8; // ground too high for an opening
    const tall = spring - gmin;
    let upper: { spring: number; r: number } | undefined;
    let lowerSpring = spring;
    if (!solidWall && !overRoad && tall > r + 16) {
      // Two tiers: a lower arcade and an upper one.
      lowerSpring = gmin + (tall - r) * 0.48;
      upper = { spring, r };
    }
    const shape = spanShape(d + 0.02, bottom, top, solidWall ? 0 : r, upper ? lowerSpring : spring, upper ? { spring: upper.spring, r: upper.r } : undefined, ry);
    if (upper) {
      // The upper hole sits fully inside the wall.
    }
    const body = new THREE.ExtrudeGeometry(shape, { depth: W, bevelEnabled: false, curveSegments: 14 });
    body.translate(0, 0, -W / 2);
    const parts: Geo[] = [masonry(paint(body, STONE[i % 3]), 1)];
    if (!solidWall) {
      parts.push(masonry(paint(archRing(r, upper ? lowerSpring : spring, W + 0.16, 0.75, ry), RING), 1));
      if (upper) {
        parts.push(masonry(paint(archRing(r, upper.spring, W + 0.16), RING), 1));
        // Band between the tiers.
        parts.push(box(d, 0.45, W + 0.5, 0, upper.spring - r * 0.25 - 0.45, 0, CORNICE));
      }
      // Springing bands on the piers.
      for (const s of [-1, 1]) parts.push(box(pw * 0.5 + 0.3, 0.35, W + 0.5, (s * d) / 2 - s * (pw * 0.25), (upper ? lowerSpring : spring) - 0.35, 0, CORNICE));
    }
    // Cornice, parapets, coping.
    parts.push(box(d + 0.04, 0.4, W + 0.6, 0, top - 0.4, 0, CORNICE));
    for (const s of [-1, 1]) {
      parts.push(box(d + 0.04, 0.95, 0.4, 0, top, (s * (W + 0.2)) / 2, STONE[(i + 1) % 3], 1));
      parts.push(box(d + 0.04, 0.12, 0.55, 0, top + 0.95, (s * (W + 0.2)) / 2, CORNICE));
    }
    // Pier pilasters (both faces) at the span start; last span adds the end one too.
    const pil = (x: number) => {
      for (const s of [-1, 1]) {
        const g = paint(new THREE.BoxGeometry(pw * 0.75, top - 0.4 - bottom, 0.5).translate(x, (top - 0.4 + bottom) / 2, s * (W / 2 + 0.25)), STONE[(i + 2) % 3]);
        // Batter: widen the base.
        const pos = g.attributes.position;
        for (let v = 0; v < pos.count; v++) {
          const t = (pos.getY(v) - bottom) / Math.max(1, top - bottom);
          const k = 1 + 0.35 * (1 - t);
          pos.setX(v, x + (pos.getX(v) - x) * k);
          pos.setZ(v, s * (W / 2) + (pos.getZ(v) - s * (W / 2)) * (1 + 0.8 * (1 - t)));
        }
        g.computeVertexNormals();
        parts.push(masonry(g, 1));
      }
    };
    if (!solidWall) {
      pil(-d / 2);
      if (i === st.length - 2) pil(d / 2);
    }
    trackPiece(parts, d + 0.05, 0, rng, false);
    // Shear for grade, then place.
    const grade = (yb - ya) / d;
    const m = frame(a.x, a.z, b.x, b.z, ym);
    for (const g of parts) {
      const pos = g.attributes.position;
      for (let v = 0; v < pos.count; v++) pos.setY(v, pos.getY(v) + pos.getX(v) * grade);
      g.applyMatrix4(m);
      solid.push(g);
    }
    yield;
  }
  // Abutments: solid wing blocks at both ends running into the hillside.
  for (const end of [0, st.length - 1]) {
    const p = st[end];
    const q = st[end === 0 ? 1 : end - 1];
    const dx = p.x - q.x;
    const dz = p.z - q.z;
    const l = Math.hypot(dx, dz) || 1;
    const y = railY(end);
    const g0 = ctx.heightAt(p.x, p.z) - y;
    const len = 8;
    const ax = p.x;
    const az = p.z;
    const bx = p.x + (dx / l) * len;
    const bz = p.z + (dz / l) * len;
    const parts: Geo[] = [box(len, -0.62 - (g0 - 3), W + 1.2, 0, g0 - 3, 0, STONE[1], 1)];
    for (const s of [-1, 1]) parts.push(box(len, 0.95, 0.4, 0, -0.62, (s * (W + 0.2)) / 2, STONE[0], 1));
    trackPiece(parts, len, 0, rng, false);
    const m = frame(ax, az, bx, bz, y);
    for (const g of parts) solid.push(g.applyMatrix4(m));
  }
  yield;
  const mesh = new THREE.Mesh(yield* mergeVCSteps(solid), masonryMaterial());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = "viaduct-stone";
  root.add(mesh);

  let update: KitBuild["update"];
  const owned: { dispose(): void }[] = [];
  if (spec.train !== false) {
    const t = spec.train ?? {};
    const full: { x: number; z: number; y?: number }[] = [...(t.extend?.before ?? []), ...path, ...(t.extend?.after ?? [])];
    // Drop duplicate joints.
    const line = full.filter((p, i) => i === 0 || Math.hypot(p.x - full[i - 1].x, p.z - full[i - 1].z) > 0.01);
    const train = createSteamTrain(ctx, line, t);
    root.add(train.object);
    update = train.update;
    owned.push(...train.owned);
  }
  return finish(root, update, owned);
}

// ---------------------------------------------------------------------------
// Tunnel portal

export type TunnelPortalSpec = {
  position: XZ;
  /** Direction the portal faces (out of the hill, along the track leaving it). 0 = +z. */
  heading: number;
  /** Rail top at the portal (default ground + RAIL_ON_GROUND). */
  deckY?: number;
  /** Datestone text. Default "1887". */
  date?: string;
};

export function buildRailTunnelPortal(ctx: SiteContext, spec: TunnelPortalSpec): KitBuild {
  const root = new THREE.Group();
  root.name = "tunnel-portal";
  const rng = rngFor(ctx.seed, 41);
  const { position, heading } = spec;
  const y0 = spec.deckY ?? ctx.heightAt(position.x, position.z) + RAIL_ON_GROUND;
  const r = 3.4;
  const sp = 3.6; // springing above rail
  const FW = 17;
  const FH = 12;
  const T = 1.6;
  const solid: Geo[] = [];
  // Facade with the arched opening.
  const s = new THREE.Shape();
  s.moveTo(-FW / 2, -4);
  s.lineTo(-r, -4);
  s.lineTo(-r, sp);
  s.absarc(0, sp, r, Math.PI, 0, true);
  s.lineTo(r, -4);
  s.lineTo(FW / 2, -4);
  s.lineTo(FW / 2, FH);
  s.lineTo(-FW / 2, FH);
  s.closePath();
  const face = new THREE.ExtrudeGeometry(s, { depth: T, bevelEnabled: false, curveSegments: 16 });
  face.translate(0, 0, -T);
  solid.push(masonry(paint(face, STONE[0]), 1));
  const ring = archRing(r, sp, T + 0.2, 0.85);
  ring.translate(0, 0, -T / 2 + 0.1);
  solid.push(masonry(paint(ring, RING), 1));
  solid.push(box(1.0, 1.3, T + 0.4, 0, sp + r - 0.2, -T / 2 + 0.2, CORNICE)); // keystone
  // Cornice + parapet.
  solid.push(box(FW + 0.8, 0.5, T + 0.6, 0, FH - 1.6, -T / 2 + 0.3, CORNICE));
  solid.push(box(FW, 1.1, 0.6, 0, FH - 1.1, -0.3, STONE[1], 1));
  solid.push(box(FW + 0.3, 0.16, 0.8, 0, FH, -0.3, CORNICE));
  // Pilasters.
  for (const x of [-FW / 2 + 0.8, FW / 2 - 0.8]) solid.push(box(1.8, FH - 1.6 + 4, T + 1, x, -4, -T / 2 + 0.5, STONE[2], 1));
  // Datestone with carved year.
  solid.push(box(3.2, 1.1, 0.3, 0, FH - 3.3, 0.1, CORNICE));
  const text = textGeometry(spec.date ?? "1887", 0.7, "#6b5c48");
  text.computeBoundingBox();
  const tw = text.boundingBox!.max.x - text.boundingBox!.min.x;
  solid.push(text.translate(-tw / 2 - text.boundingBox!.min.x, FH - 3.1, 0.42));
  // Wing walls: sloping tops, splayed out to retain the cutting.
  for (const sgn of [-1, 1]) {
    const Lw = 12;
    const sh = new THREE.Shape();
    sh.moveTo(0, -4);
    sh.lineTo(Lw, -4);
    sh.lineTo(Lw, 0.6);
    sh.lineTo(0, FH - 2.2);
    sh.closePath();
    const wall = new THREE.ExtrudeGeometry(sh, { depth: 1.1, bevelEnabled: false });
    wall.translate(0, 0, -0.55);
    const cap = new THREE.ExtrudeGeometry(
      (() => {
        const c = new THREE.Shape();
        c.moveTo(-0.2, FH - 2.2);
        c.lineTo(Lw + 0.2, 0.6 - 0.05);
        c.lineTo(Lw + 0.2, 0.6 + 0.25);
        c.lineTo(-0.2, FH - 2.2 + 0.3);
        c.closePath();
        return c;
      })(),
      { depth: 1.4, bevelEnabled: false }
    );
    cap.translate(0, 0, -0.7);
    // Local x runs out from the facade edge, splayed ~35° from the track.
    const yaw = sgn > 0 ? -(Math.PI / 2 - 0.6) : Math.PI / 2 - 0.6 + Math.PI;
    for (const [g, hex, mor] of [
      [wall, STONE[2], 1],
      [cap, CORNICE, 0],
    ] as [THREE.BufferGeometry, string, number][]) {
      g.rotateY(yaw);
      g.translate(sgn * (FW / 2 - 0.4), 0, -0.6);
      solid.push(mor ? masonry(paint(g, hex), 1) : paint(g, hex));
    }
  }
  // Track into the tunnel (outside the portal the line's own track runs: one track, not two drawn over each other).
  const tr: Geo[] = [];
  trackPiece(tr, 10, 0, rng, false);
  for (const g of tr) solid.push(g.rotateY(Math.PI / 2).translate(0, 0, -5));
  // Old signal post by the portal.
  solid.push(box(0.25, 6, 0.25, r + 2.6, -0.4, 3.5, "#3a3236"));
  solid.push(box(0.2, 0.9, 1.4, r + 2.6, 4.6, 3.5, "#d8392f"));
  solid.push(box(0.21, 0.2, 1.42, r + 2.6, 4.9, 3.5, "#fbf6ec"));

  // Dark interior: hollow tube (unlit near-black), fades into darkness.
  const inner = new THREE.Shape();
  inner.moveTo(-r, -1.5);
  inner.lineTo(-r, sp);
  inner.absarc(0, sp, r, Math.PI, 0, true);
  inner.lineTo(r, -1.5);
  inner.closePath();
  const pts = inner.getPoints(16);
  const tube = new Soup();
  // Short reveal (inner walls) then an opaque dark plug: reads as a deep
  // tunnel and hides whatever the terrain does inside the hill.
  const depth = T + 2.6;
  const dark = new THREE.Color("#2a2630");
  const deep = new THREE.Color("#060508");
  const mid = new THREE.Color("#141218");
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const A0 = new THREE.Vector3(a.x, a.y, -T + 0.01);
    const B0 = new THREE.Vector3(b.x, b.y, -T + 0.01);
    const A1 = new THREE.Vector3(a.x, a.y, -depth);
    const B1 = new THREE.Vector3(b.x, b.y, -depth);
    tube.tri(A0, A1, B1, 0, dark, mid, mid);
    tube.tri(A0, B1, B0, 0, dark, mid, dark);
    const C = new THREE.Vector3(0, sp * 0.55, -depth);
    tube.tri(C, B1, A1, 0, deep, mid, mid);
  }
  {
    const a = pts[pts.length - 1];
    const b = pts[0];
    const C = new THREE.Vector3(0, sp * 0.55, -depth);
    tube.tri(C, new THREE.Vector3(b.x, b.y, -depth), new THREE.Vector3(a.x, a.y, -depth), 0, deep, mid, mid);
  }
  const tubeGeo = tube.geometry();
  const darkMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  darkMat.userData.outlineParameters = { thickness: 0, visible: false };

  const m = new THREE.Matrix4().makeRotationY(heading).setPosition(position.x, y0, position.z);
  for (const g of solid) g.applyMatrix4(m);
  tubeGeo.applyMatrix4(m);
  const mesh = new THREE.Mesh(mergeVC(solid), masonryMaterial());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = "portal-stone";
  root.add(mesh);
  const tm = new THREE.Mesh(tubeGeo, darkMat);
  tm.name = "portal-dark";
  root.add(tm);
  return finish(root, undefined, [darkMat]);
}

// ---------------------------------------------------------------------------
// Disused ground track

export type RailTrackSpec = {
  path: PathXZ;
  /** Overgrown / rusty (default true). */
  disused?: boolean;
  /** Telegraph poles every N metres on the left (0 = none). Default 45. */
  poles?: number;
};

export function buildRailTrack(ctx: SiteContext, spec: RailTrackSpec): KitBuild {
  const root = new THREE.Group();
  root.name = "rail-track";
  const rng = rngFor(ctx.seed, 51);
  const disused = spec.disused ?? true;
  const pts = resample(spec.path, 4);
  const yAt = (p: { x: number; z: number; y?: number }) => p.y ?? ctx.heightAt(p.x, p.z) + RAIL_ON_GROUND;
  const out: Geo[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const ya = yAt(a);
    const yb = yAt(b);
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    const parts: Geo[] = [];
    trackPiece(parts, d + 0.06, 0, rng, disused);
    // Ballast shoulder down to the ground.
    parts.push(box(d + 0.06, 0.6, 3.6, 0, -1.0, 0, disused ? "#9a8f80" : "#8a847a"));
    const grade = (yb - ya) / d;
    const m = frame(a.x, a.z, b.x, b.z, (ya + yb) / 2);
    for (const g of parts) {
      const pos = g.attributes.position;
      for (let v = 0; v < pos.count; v++) pos.setY(v, pos.getY(v) + pos.getX(v) * grade);
      out.push(g.applyMatrix4(m));
    }
  }
  const every = spec.poles ?? 45;
  if (every > 0) {
    const cum = cumulative(spec.path);
    const total = cum[cum.length - 1];
    for (let s = every * 0.5; s < total; s += every) {
      const q = samplePath(spec.path, s, cum);
      const x = q.x - q.tz * 4;
      const z = q.z + q.tx * 4;
      const y = ctx.heightAt(x, z) - 0.3;
      const lean = (rng() - 0.5) * 0.12;
      const pole = paint(new THREE.CylinderGeometry(0.12, 0.16, 7.5, 6).translate(0, 3.75, 0), "#6b4a30");
      const arm = paint(new THREE.BoxGeometry(0.14, 0.14, 1.8).translate(0, 6.9, 0), "#6b4a30");
      const ins = [-0.7, 0.7].map((o) => paint(new THREE.CylinderGeometry(0.06, 0.08, 0.2, 5).translate(0, 7.07, o), "#e9eef2"));
      const yaw = Math.atan2(-q.tz, q.tx);
      for (const g of [pole, arm, ...ins]) {
        g.rotateZ(lean);
        g.rotateY(yaw);
        out.push(g.translate(x, y, z));
      }
    }
  }
  const mesh = new THREE.Mesh(mergeVC(out), masonryMaterial());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = "rail-track";
  root.add(mesh);
  return finish(root);
}

// ---------------------------------------------------------------------------
// Steam train

export function locoGeometry(): Geo {
  const P: Geo[] = [];
  const add = (g: Geo, hex: string) => P.push(paint(g, hex));
  const BLACK = "#2a2830";
  const RED = "#c0392b";
  const GREEN = "#2f6a4f";
  const BRASS = "#e9b43c";
  // Frame + buffer beams (x forward).
  add(new THREE.BoxGeometry(10.5, 0.4, 2.3).translate(0, 1.05, 0), BLACK);
  add(new THREE.BoxGeometry(0.3, 0.7, 2.7).translate(5.3, 1.1, 0), RED);
  for (const s of [-0.8, 0.8]) add(new THREE.CylinderGeometry(0.18, 0.18, 0.4, 8).rotateZ(Math.PI / 2).translate(5.6, 1.15, s), BLACK);
  // Boiler, smokebox, chimney, dome.
  add(new THREE.CylinderGeometry(1.0, 1.0, 6.2, 16).rotateZ(Math.PI / 2).translate(1.4, 2.35, 0), GREEN);
  add(new THREE.CylinderGeometry(1.06, 1.06, 1.3, 16).rotateZ(Math.PI / 2).translate(4.4, 2.35, 0), BLACK);
  add(new THREE.CylinderGeometry(1.0, 1.0, 0.1, 16).rotateZ(Math.PI / 2).translate(5.08, 2.35, 0), "#3a3842");
  for (const x of [-0.6, 1.6, 3.4]) add(new THREE.CylinderGeometry(1.04, 1.04, 0.12, 16).rotateZ(Math.PI / 2).translate(x, 2.35, 0), BRASS);
  add(new THREE.CylinderGeometry(0.32, 0.26, 1.2, 10).translate(4.5, 3.75, 0), BLACK);
  add(new THREE.CylinderGeometry(0.42, 0.42, 0.18, 10).translate(4.5, 4.38, 0), BLACK);
  add(new THREE.SphereGeometry(0.42, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(1.8, 3.25, 0), BRASS);
  add(new THREE.CylinderGeometry(0.4, 0.42, 0.3, 10).translate(1.8, 3.2, 0), GREEN);
  // Headlamp.
  add(new THREE.CylinderGeometry(0.18, 0.18, 0.3, 8).rotateZ(Math.PI / 2).translate(5.25, 3.0, 0), "#fff2b3");
  // Cab.
  add(new THREE.BoxGeometry(2.6, 2.6, 2.7).translate(-3.0, 2.55, 0), GREEN);
  add(new THREE.BoxGeometry(3.0, 0.22, 3.0).translate(-3.0, 3.95, 0), BLACK);
  for (const s of [-1, 1]) add(new THREE.BoxGeometry(1.0, 0.9, 0.05).translate(-2.8, 3.0, s * 1.37), "#1c1a22");
  add(new THREE.BoxGeometry(0.05, 0.7, 0.6).translate(-1.68, 3.1, 0.7), "#a8d4ee");
  add(new THREE.BoxGeometry(0.05, 0.7, 0.6).translate(-1.68, 3.1, -0.7), "#a8d4ee");
  // Running boards + red valance.
  for (const s of [-1, 1]) add(new THREE.BoxGeometry(8.4, 0.12, 0.5).translate(1.0, 1.55, s * 1.25), RED);
  // Driving wheels (red, big) + leading wheels.
  for (const x of [-1.6, 0.4, 2.4]) for (const s of [-1, 1]) add(new THREE.CylinderGeometry(0.85, 0.85, 0.16, 16).rotateX(Math.PI / 2).translate(x, 0.85, s * 0.82), RED);
  for (const x of [4.2]) for (const s of [-1, 1]) add(new THREE.CylinderGeometry(0.45, 0.45, 0.14, 12).rotateX(Math.PI / 2).translate(x, 0.45, s * 0.8), RED);
  for (const s of [-1, 1]) add(new THREE.BoxGeometry(4.2, 0.12, 0.08).translate(0.4, 0.85, s * 0.95), "#c7ccd6");
  // Cylinders.
  for (const s of [-1, 1]) add(new THREE.CylinderGeometry(0.35, 0.35, 1.1, 10).rotateZ(Math.PI / 2).translate(3.7, 1.25, s * 1.15), BLACK);
  // Cowcatcher.
  add(new THREE.ConeGeometry(1.2, 1.2, 4, 1).rotateZ(-Math.PI / 2).rotateX(Math.PI / 4).scale(0.5, 0.45, 1).translate(5.75, 0.55, 0), BLACK);
  return mergeVC(P);
}

export function tenderGeometry(): Geo {
  const P: Geo[] = [];
  const add = (g: Geo, hex: string) => P.push(paint(g, hex));
  add(new THREE.BoxGeometry(5.6, 2.0, 2.6).translate(0, 2.0, 0), "#2f6a4f");
  add(new THREE.BoxGeometry(5.7, 0.14, 2.7).translate(0, 3.0, 0), "#2a2830");
  add(new THREE.BoxGeometry(5.0, 0.4, 2.2).translate(0, 3.15, 0), "#1c1a22"); // coal
  for (let i = 0; i < 6; i++) add(new THREE.IcosahedronGeometry(0.4, 0).translate(-2 + i * 0.8, 3.35, (i % 2) * 0.4 - 0.2), "#26232a");
  add(new THREE.BoxGeometry(5.8, 0.36, 2.3).translate(0, 0.9, 0), "#2a2830");
  for (const x of [-1.8, 0, 1.8]) for (const s of [-1, 1]) add(new THREE.CylinderGeometry(0.5, 0.5, 0.14, 12).rotateX(Math.PI / 2).translate(x, 0.5, s * 0.8), "#c0392b");
  add(new THREE.BoxGeometry(5.0, 0.12, 0.05).translate(0, 2.3, 1.32), "#e9b43c");
  add(new THREE.BoxGeometry(5.0, 0.12, 0.05).translate(0, 2.3, -1.32), "#e9b43c");
  return mergeVC(P);
}

export const CAR_LEN = 12;
export function carGeometry(): { body: Geo; windows: Geo } {
  const P: Geo[] = [];
  const Wn: Geo[] = [];
  const add = (g: Geo, hex: string) => P.push(paint(g, hex));
  add(new THREE.BoxGeometry(CAR_LEN, 1.5, 2.7).translate(0, 1.95, 0), "#7a2e3a");
  add(new THREE.BoxGeometry(CAR_LEN, 1.1, 2.7).translate(0, 3.25, 0), "#f1e3c2");
  add(new THREE.BoxGeometry(CAR_LEN + 0.1, 0.12, 2.75).translate(0, 2.7, 0), "#e9b43c");
  // Curved roof.
  const roof = new THREE.CylinderGeometry(1.6, 1.6, CAR_LEN + 0.3, 14, 1, false, -Math.PI * 0.32, Math.PI * 0.64);
  roof.rotateZ(Math.PI / 2).rotateX(Math.PI / 2);
  roof.scale(1, 0.5, 1);
  add(roof.translate(0, 3.6, 0), "#3a3842");
  add(new THREE.BoxGeometry(CAR_LEN - 0.6, 0.35, 2.2).translate(0, 1.0, 0), "#2a2830");
  for (const x of [-4, 4]) for (const s of [-1, 1]) for (const dx of [-0.75, 0.75]) add(new THREE.CylinderGeometry(0.45, 0.45, 0.14, 12).rotateX(Math.PI / 2).translate(x + dx, 0.45, s * 0.8), "#2a2830");
  for (let i = 0; i < 6; i++)
    for (const s of [-1, 1]) Wn.push(paint(new THREE.BoxGeometry(1.2, 0.75, 0.05).translate(-4.75 + i * 1.9, 3.25, s * 1.37), "#ffe39a"));
  for (const s of [-1, 1]) add(new THREE.BoxGeometry(0.4, 2.6, 2.75).translate(s * (CAR_LEN / 2 - 0.2), 1.85, 0), "#5e2330");
  return { body: mergeVC(P), windows: mergeVC(Wn) };
}

function createSteamTrain(ctx: SiteContext, line: PathXZ, spec: TrainSpec) {
  const period = spec.period ?? 150;
  const speed = spec.speed ?? 11;
  const offset = spec.offset ?? 0;
  const nCars = spec.cars ?? 3;
  const cum = cumulative(line);
  const total = cum[cum.length - 1];
  const group = new THREE.Group();
  group.name = "steam-train";
  const mat = toonVertexColors();
  // Loco + tender share one mesh (tender rigidly coupled 8.8 m behind).
  const locoGeo = locoGeometry();
  const tenderGeo = tenderGeometry().translate(-8.8, 0, 0);
  const loco = new THREE.Mesh(mergeVC([locoGeo, tenderGeo]), mat);
  locoGeo.dispose();
  tenderGeo.dispose();
  const car = carGeometry();
  const cars = new THREE.InstancedMesh(car.body, mat, nCars);
  const carWin = new THREE.InstancedMesh(car.windows, bakedGlowMaterial(), nCars);
  for (const m of [loco, cars]) {
    m.castShadow = true;
    m.receiveShadow = true;
    m.frustumCulled = false;
  }
  carWin.frustumCulled = false;
  group.add(loco, cars, carWin);
  // Couplings: (centre offset behind the loco front, half length).
  const vehicles: { back: number; half: number }[] = [{ back: 5.6, half: 5 }, { back: 5.6 + 5.6 + 3.2, half: 2.8 }];
  for (let i = 0; i < nCars; i++) vehicles.push({ back: 5.6 + 5.6 + 6.0 + 0.5 + CAR_LEN / 2 + i * (CAR_LEN + 0.6), half: CAR_LEN / 2 - 1 });
  const trainLen = vehicles[vehicles.length - 1].back + CAR_LEN / 2 + 1;
  const runTime = (total + trainLen) / speed;

  const railY = (s: number) => {
    const q = samplePath(line, s, cum);
    return { q, y: q.y ?? ctx.heightAt(q.x, q.z) + RAIL_ON_GROUND };
  };
  /** Head arc length at time t (or null when the train is off the line). */
  const headAt = (t: number) => {
    const ph = (((t + offset) % period) + period) % period;
    if (ph > runTime) return null;
    return ph * speed;
  };
  const pa = new THREE.Vector3();
  const pb = new THREE.Vector3();
  const tmpM = new THREE.Matrix4();
  const tmpQ = new THREE.Quaternion();
  const ex = new THREE.Vector3();
  const ey = new THREE.Vector3();
  const ez = new THREE.Vector3();
  const place = (s: number, half: number, out: THREE.Matrix4) => {
    const f = railY(Math.min(total, s + half));
    const b = railY(Math.max(0, s - half));
    pa.set(f.q.x, f.y, f.q.z);
    pb.set(b.q.x, b.y, b.q.z);
    ex.subVectors(pa, pb).normalize();
    ez.crossVectors(ex, ey.set(0, 1, 0)).normalize();
    ey.crossVectors(ez, ex);
    out.makeBasis(ex, ey, ez);
    out.setPosition((pa.x + pb.x) / 2, (pa.y + pb.y) / 2, (pa.z + pb.z) / 2);
    return out;
  };
  const visibleAt = (s: number, half: number) => s - half > 0 && s + half < total;

  // Steam puffs (toon blobs, instanced): history from the analytic motion.
  const PUFFS = 9;
  const DT = 0.5;
  const puffGeo = new THREE.IcosahedronGeometry(1, 1);
  const puffMat = toonColor("#f4f1ec", { thickness: 0.0025 });
  const puffs = new THREE.InstancedMesh(puffGeo, puffMat, PUFFS);
  puffs.frustumCulled = false;
  puffs.castShadow = false;
  group.add(puffs);
  const chimney = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const hidden = new THREE.Matrix4().makeScale(0, 0, 0);

  const update = (time: number) => {
    const head = headAt(time);
    const on = head !== null;
    group.visible = on || true;
    if (head === null) {
      loco.visible = cars.visible = carWin.visible = false;
    } else {
      const s0 = head - vehicles[0].back;
      loco.visible = visibleAt(s0, vehicles[0].half) || visibleAt(head - vehicles[1].back, vehicles[1].half);
      place(s0, vehicles[0].half, tmpM);
      loco.matrix.copy(tmpM);
      loco.matrixAutoUpdate = false;
      cars.visible = carWin.visible = true;
      for (let i = 0; i < nCars; i++) {
        const v = vehicles[i + 2];
        const s = head - v.back;
        const m = visibleAt(s, v.half) ? place(s, v.half, tmpM) : hidden;
        cars.setMatrixAt(i, m);
        carWin.setMatrixAt(i, m);
      }
      cars.instanceMatrix.needsUpdate = true;
      carWin.instanceMatrix.needsUpdate = true;
    }
    // Puffs born every DT at the chimney position of that moment.
    const nowSlot = Math.floor(time / DT);
    for (let k = 0; k < PUFFS; k++) {
      const born = (nowSlot - k) * DT;
      const age = time - born;
      const h = headAt(born);
      const s = h === null ? -1 : h - vehicles[0].back;
      if (h === null || !visibleAt(s, vehicles[0].half)) {
        puffs.setMatrixAt(k, hidden);
        continue;
      }
      place(s, vehicles[0].half, tmpM);
      chimney.set(4.5, 4.4, 0).applyMatrix4(tmpM);
      const life = age / (PUFFS * DT);
      const r = 0.45 + 1.25 * Math.sqrt(age);
      chimney.y += age * 2.6;
      chimney.x += age * 1.1;
      chimney.z += age * 0.5;
      const shrink = life > 0.75 ? 1 - (life - 0.75) / 0.25 : 1;
      scale.setScalar(Math.max(0.001, r * shrink));
      tmpQ.identity();
      puffs.setMatrixAt(k, tmpM.compose(chimney, tmpQ, scale));
    }
    puffs.instanceMatrix.needsUpdate = true;
  };
  update(0);
  return { object: group, update, owned: [mat, puffGeo] as { dispose(): void }[] };
}
