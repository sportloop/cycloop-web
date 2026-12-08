import * as THREE from "three";
import { textGeometry, textWidth } from "../../props/countryside-geo";
import { FLOWERS, PAL } from "../../props/kit";
import type { HouseSpec } from "../../structures";
import type { Geo } from "./common";

/**
 * Low-poly townhouses for the market town and the castle climb. Same look,
 * proportions and window layout as the island village's `houseGeometry`
 * (so `houseWindowsLocal` still lines up with the glass), but built from
 * single-sided quads: window frames, shutters, mullions and sills are flat
 * panels on the facade, hidden faces (backs, bottoms) are never emitted and
 * small round bits are octahedra. ≈ 500–900 triangles per house instead of
 * ≈ 4–5 k. A second, much cheaper `houseMidGeometry` (≈ 100 triangles) keeps
 * the silhouette, the window grid and the roof colours for the distance LOD.
 *
 * Local space: footprint centred on the origin, floor at y = 0, front +Z.
 */

const FH = 2.8;

// ---------------------------------------------------------------- mesher

type V = [number, number, number];

/** Collects flat-shaded, vertex-coloured triangles (non-indexed). */
export class Mesher {
  pos: number[] = [];
  col: number[] = [];
  nrm: number[] = [];
  private c = new THREE.Color();
  private e1 = new THREE.Vector3();
  private e2 = new THREE.Vector3();

  private rgb(hex: string | THREE.Color) {
    return typeof hex === "string" ? this.c.set(hex) : this.c.copy(hex);
  }

  /** Triangle a, b, c (counter-clockwise seen from the front). */
  tri(a: V, b: V, c: V, hex: string | THREE.Color, hexB?: string | THREE.Color, hexC?: string | THREE.Color) {
    this.e1.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    this.e2.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    this.e1.cross(this.e2).normalize();
    const cols = [hex, hexB ?? hex, hexC ?? hex];
    [a, b, c].forEach((p, i) => {
      this.pos.push(p[0], p[1], p[2]);
      this.nrm.push(this.e1.x, this.e1.y, this.e1.z);
      const k = this.rgb(cols[i]);
      this.col.push(k.r, k.g, k.b);
    });
  }

  /** Quad a, b, c, d (counter-clockwise seen from the front); optional per-corner colours. */
  quad(a: V, b: V, c: V, d: V, hex: string | THREE.Color, cols?: (string | THREE.Color)[]) {
    if (cols) {
      this.tri(a, b, c, cols[0], cols[1], cols[2]);
      this.tri(a, c, d, cols[0], cols[2], cols[3]);
    } else {
      this.tri(a, b, c, hex);
      this.tri(a, c, d, hex);
    }
  }

  /** Quad whose winding is fixed so its normal points along (nx, ny, nz). */
  quadFacing(a: V, b: V, c: V, d: V, nx: number, ny: number, nz: number, hex: string) {
    this.e1.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    this.e2.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    this.e1.cross(this.e2);
    if (this.e1.x * nx + this.e1.y * ny + this.e1.z * nz >= 0) this.quad(a, b, c, d, hex);
    else this.quad(d, c, b, a, hex);
  }

  /** Both windings (cloth-like thin pieces seen from either side). */
  quad2(a: V, b: V, c: V, d: V, hex: string) {
    this.quad(a, b, c, d, hex);
    this.quad(d, c, b, a, hex);
  }

  /** Flat panel facing +Z at depth z: centre x, bottom y. */
  panel(x: number, y: number, z: number, w: number, h: number, hex: string, cols?: (string | THREE.Color)[]) {
    const l = x - w / 2;
    const r = x + w / 2;
    this.quad([l, y, z], [r, y, z], [r, y + h, z], [l, y + h, z], hex, cols);
  }

  /**
   * Axis-aligned box, bottom at y. `faces`: which faces to emit
   * (default: all but the bottom). Optional top colour / vertical gradient.
   */
  box(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    hex: string,
    faces = "+x-x+y+z-z",
    opts: { top?: string; low?: string } = {}
  ) {
    const x0 = x - w / 2;
    const x1 = x + w / 2;
    const y1 = y + h;
    const z0 = z - d / 2;
    const z1 = z + d / 2;
    const lo = opts.low ?? hex;
    const side = opts.low ? [lo, lo, hex, hex] : undefined;
    if (faces.includes("+z")) this.quad([x0, y, z1], [x1, y, z1], [x1, y1, z1], [x0, y1, z1], hex, side);
    if (faces.includes("-z")) this.quad([x1, y, z0], [x0, y, z0], [x0, y1, z0], [x1, y1, z0], hex, side);
    if (faces.includes("+x")) this.quad([x1, y, z1], [x1, y, z0], [x1, y1, z0], [x1, y1, z1], hex, side);
    if (faces.includes("-x")) this.quad([x0, y, z0], [x0, y, z1], [x0, y1, z1], [x0, y1, z0], hex, side);
    if (faces.includes("+y")) this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], opts.top ?? hex);
    if (faces.includes("-y")) this.quad([x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], hex);
  }

  /** Octahedron blob (8 triangles), radii rx / ry / rz. */
  blob(x: number, y: number, z: number, rx: number, ry: number, rz: number, hex: string) {
    const px: V = [x + rx, y, z];
    const nx: V = [x - rx, y, z];
    const py: V = [x, y + ry, z];
    const ny: V = [x, y - ry, z];
    const pz: V = [x, y, z + rz];
    const nz: V = [x, y, z - rz];
    this.tri(px, py, pz, hex);
    this.tri(pz, py, nx, hex);
    this.tri(nx, py, nz, hex);
    this.tri(nz, py, px, hex);
    this.tri(pz, ny, px, hex);
    this.tri(nx, ny, pz, hex);
    this.tri(nz, ny, nx, hex);
    this.tri(px, ny, nz, hex);
  }

  /** Append a painted geometry (e.g. text strokes, cones). */
  geo(g: Geo) {
    const src = g.index ? g.toNonIndexed() : g;
    if (!src.attributes.normal) src.computeVertexNormals();
    const p = src.attributes.position;
    const n = src.attributes.normal;
    const c = src.attributes.color;
    for (let i = 0; i < p.count; i++) {
      this.pos.push(p.getX(i), p.getY(i), p.getZ(i));
      this.nrm.push(n.getX(i), n.getY(i), n.getZ(i));
      if (c) this.col.push(c.getX(i), c.getY(i), c.getZ(i));
      else this.col.push(1, 1, 1);
    }
  }

  build(): Geo {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    return g;
  }
}

// ---------------------------------------------------------------- helpers

const shade = (hex: string, k: number) => "#" + new THREE.Color(hex).multiplyScalar(k).getHexString();

/** Small deterministic rng from the spec seed (independent of the caller's stream). */
function seeded(seed: number) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const pickR = <T>(rng: () => number, arr: readonly T[]) => arr[Math.floor(rng() * arr.length) % arr.length];

/** Window (frame, two-tone glass, mullion cross, open shutters, sill + flower box). */
function windowLite(m: Mesher, spec: HouseSpec, x: number, y: number, fz: number, tall: boolean, rng: () => number) {
  const ww = 0.95;
  const wh = tall ? 2.1 : 1.3;
  m.panel(x, y - 0.1, fz + 0.04, ww + 0.2, wh + 0.2, spec.trim);
  const ga = PAL.glass;
  const gb = PAL.glassLight;
  m.panel(x, y + 0.03, fz + 0.06, ww - 0.06, wh - 0.06, ga, [ga, ga, gb, ga]);
  m.panel(x, y + 0.03, fz + 0.08, 0.06, wh - 0.06, spec.trim);
  m.panel(x, y + wh * 0.62, fz + 0.08, ww - 0.06, 0.06, spec.trim);
  const slat = shade(spec.shutter, 0.75);
  for (const s of [-1, 1]) {
    const sx = x + s * (ww / 2 + 0.36);
    m.panel(sx, y, fz + 0.07, 0.46, wh, spec.shutter);
    m.panel(sx, y + wh * 0.5, fz + 0.085, 0.36, 0.05, slat);
  }
  if (tall) return;
  m.box(x, y - 0.14, fz + 0.1, ww + 0.34, 0.08, 0.26, spec.trim, "+z+y-y+x-x");
  if (rng() < spec.flowers) {
    m.box(x, y - 0.4, fz + 0.18, ww + 0.1, 0.24, 0.26, pickR(rng, [PAL.terracotta, "#8a5a34", spec.shutter]), "+z+y-y+x-x");
    m.blob(x, y - 0.1, fz + 0.2, 0.52, 0.15, 0.17, PAL.leaf);
    const col = pickR(rng, FLOWERS);
    for (let i = 0; i < 3; i++) m.blob(x - 0.32 + i * 0.32, y + 0.02 + (i % 2) * 0.05, fz + 0.26, 0.09, 0.08, 0.08, col);
  }
}

// ---------------------------------------------------------------- detailed

/**
 * Detailed (near) townhouse. `frontStep`: height of the front ground below
 * the floor (m) — adds a short flight of steps at the door when > 0.3.
 */
export function houseLiteGeometry(spec: HouseSpec, foundation: number, frontStep = 0): Geo {
  const rng = seeded(spec.seed);
  const m = new Mesher();
  const { w, d } = spec;
  const H = spec.floors * FH + spec.extra;
  const fz = d / 2;
  const stoneDark = PAL.stoneDark;

  // Foundation (stone base band) down to the lowest terrain.
  m.box(0, -foundation, 0, w + 0.24, foundation + 0.45, d + 0.24, stoneDark, "+x-x+y+z-z", { low: shade(stoneDark, 0.8) });
  // Walls (+ darker shop ground floor).
  m.box(0, 0, 0, w, H, d, spec.wall, "+x-x+z-z");
  if (spec.shop) m.box(0, 0.4, 0, w + 0.06, FH - 0.1, d + 0.06, shade(spec.wall, 0.9), "+x-x+z-z");
  // Quoins (outer faces only), floor band, cornice.
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const qx = (sx * w) / 2;
      const qz = (sz * d) / 2;
      m.box(qx, 0.4, qz, 0.3, H - 0.4, 0.3, spec.trim, `${sx > 0 ? "+x" : "-x"}${sz > 0 ? "+z" : "-z"}`);
    }
  if (spec.floors > 1) m.box(0, FH - 0.05, 0, w + 0.12, 0.14, d + 0.12, spec.trim, "+x-x+z-z-y+y");
  m.box(0, H - 0.12, 0, w + 0.36, 0.24, d + 0.36, spec.trim, "+x-x+z-z-y+y");

  // Door, step, canopy, lamp.
  const dx = spec.doorX;
  m.panel(dx, 0, fz + 0.04, 1.36, 2.42, spec.trim);
  const dLo = shade(spec.shutter, 0.88);
  const dHi = shade(spec.shutter, 1.08);
  m.panel(dx, 0, fz + 0.07, 1.08, 1.7, dLo);
  m.panel(dx, 1.7, fz + 0.07, 1.08, 0.5, dHi);
  m.box(dx, -0.12, fz + 0.32, 1.7, 0.18, 0.7, PAL.stone, "+z+y+x-x");
  if (frontStep > 0.3) {
    const n = Math.min(6, Math.ceil(frontStep / 0.2));
    const rise = frontStep / n;
    for (let i = 1; i < n; i++) m.box(dx, -0.12 - i * rise, fz + 0.32 + i * 0.32, 1.7, rise + 0.02, 0.36, PAL.stone, "+z+y+x-x");
  }
  m.box(dx, 2.5, fz + 0.24, 1.6, 0.08, 0.5, spec.trim, "+z+y-y+x-x");
  m.box(dx + 0.85, 2.0, fz + 0.15, 0.18, 0.22, 0.18, PAL.yellow, "+z+y-y+x-x");

  // Ground floor: shop front or windows.
  const nWin = Math.max(1, Math.floor((w - 1.4) / 2.3));
  const slots: number[] = [];
  for (let i = 0; i < nWin + 1; i++) slots.push(-w / 2 + ((i + 0.5) * w) / (nWin + 1));
  if (spec.shop) {
    const sw = Math.min(w - 2.4, 3.2);
    const sx = dx > 0 ? dx - 0.9 - sw / 2 - 0.2 : dx + 0.9 + sw / 2 + 0.2;
    m.panel(sx, 0.4, fz + 0.08, sw + 0.24, 1.9, spec.trim);
    m.panel(sx, 0.5, fz + 0.1, sw, 1.7, PAL.glass, [PAL.glass, PAL.glass, PAL.glassLight, PAL.glass]);
    m.panel(sx, 1.75, fz + 0.12, sw, 0.1, PAL.glassLight);
    m.box(sx, 0, fz + 0.05, sw + 0.3, 0.4, 0.3, shade(spec.wall, 0.75), "+z+y+x-x");
    for (let i = 0; i < 4; i++) m.blob(sx - sw / 2 + 0.4 + (i * (sw - 0.8)) / 3, 0.75, fz + 0.16, 0.14, 0.14, 0.06, pickR(rng, FLOWERS));
    // Striped awning (double-sided: seen from below too) + valance.
    const [a, b] = spec.shop.awning;
    const n = Math.max(4, Math.round(w / 0.75));
    const aw = w - 0.3;
    const y0 = 2.95;
    const y1 = 2.38;
    const z0 = fz + 0.05;
    const z1 = fz + 1.38;
    for (let i = 0; i < n; i++) {
      const l = -aw / 2 + (i * aw) / n;
      const r = l + aw / n;
      const hex = i % 2 ? b : a;
      m.quad2([l, y1, z1], [r, y1, z1], [r, y0, z0], [l, y0, z0], hex);
      m.quad2([l, y1 - 0.26, z1], [r, y1 - 0.26, z1], [r, y1, z1], [l, y1, z1], hex);
    }
    // Sign board with lettering.
    const tw = textWidth(spec.shop.text, 0.34) + 0.6;
    m.box(0, 3.0, fz + 0.04, tw, 0.62, 0.12, spec.shop.board, "+z+y-y+x-x");
    const txt = textGeometry(spec.shop.text, 0.34, spec.shop.ink, 0.5);
    txt.translate(0, 3.14, fz + 0.111);
    m.geo(txt);
  } else {
    for (const x of slots) if (Math.abs(x - dx) > 1.3) windowLite(m, spec, x, 1.0, fz, false, rng);
  }

  // Upper floors (+ first-floor balcony).
  for (let f = 1; f < spec.floors; f++) {
    const y = f * FH + 0.75;
    const balconyHere = spec.balcony && f === 1;
    for (const x of slots) {
      const centre = Math.abs(x) < w / 4 + 0.2;
      windowLite(m, spec, x, balconyHere && centre ? f * FH + 0.1 : y, fz, balconyHere && centre, rng);
    }
    if (balconyHere) {
      const bw = Math.min(w - 1.2, 3.2);
      const by = f * FH;
      m.box(0, by - 0.08, fz + 0.45, bw, 0.16, 0.95, spec.trim, "+z+y-y+x-x");
      m.box(0, by + 0.92, fz + 0.88, bw, 0.07, 0.07, PAL.iron, "+z+y-y");
      m.panel(0, by + 0.2, fz + 0.9, bw, 0.05, PAL.iron);
      for (const s of [-1, 1]) m.box((s * bw) / 2, by + 0.92, fz + 0.45, 0.07, 0.07, 0.9, PAL.iron, "+y+x-x");
      const nb = Math.round(bw / 0.26);
      for (let i = 0; i <= nb; i++) m.panel(-bw / 2 + (i * bw) / nb, by, fz + 0.89, 0.04, 0.92, PAL.iron);
      for (const s of [-1, 1]) {
        const px = s * (bw / 2 - 0.3);
        m.box(px, by + 0.08, fz + 0.6, 0.28, 0.3, 0.28, PAL.terracotta, "+z+x-x+y-z");
        m.blob(px, by + 0.52, fz + 0.6, 0.25, 0.22, 0.25, PAL.leafLight);
        m.blob(px + 0.1, by + 0.68, fz + 0.72, 0.09, 0.08, 0.08, pickR(rng, FLOWERS));
      }
    }
  }

  // Small side windows on each floor.
  for (let f = 0; f < spec.floors; f++) {
    for (const s of [-1, 1]) {
      const x = s * (w / 2 + 0.03);
      const y = f * FH + 1.5;
      const z = -d * 0.1;
      const q = (hw: number, hh: number, off: number, hex: string) =>
        s > 0
          ? m.quad([x + off, y, z + hw], [x + off, y, z - hw], [x + off, y + hh, z - hw], [x + off, y + hh, z + hw], hex)
          : m.quad([-Math.abs(x) - off, y, z - hw], [-Math.abs(x) - off, y, z + hw], [-Math.abs(x) - off, y + hh, z + hw], [-Math.abs(x) - off, y + hh, z - hw], hex);
      q(0.35, 0.9, 0, spec.trim);
      q(0.25, 0.7, 0.02, PAL.glass);
    }
  }

  roofLite(m, spec, H, rng);
  return m.build();
}

function roofLite(m: Mesher, spec: HouseSpec, H: number, rng: () => number) {
  const { w, d } = spec;
  const fz = d / 2;
  const [roofA, roofB] = spec.roof;
  if (spec.roofType === "flat") {
    for (const sx of [-1, 1]) m.box(sx * (w / 2 + 0.05), H + 0.1, 0, 0.25, 0.55, d + 0.36, spec.trim, "+x-x+y");
    m.box(0, H + 0.1, fz + 0.05, w + 0.36, 0.55, 0.25, spec.trim, "+z-z+y");
    m.box(0, H + 0.1, -fz - 0.05, w + 0.36, 0.55, 0.25, spec.trim, "+z-z+y");
    m.box(0, H + 0.1, 0, w - 0.1, 0.06, d - 0.1, "#d8cbb5", "+y");
    if (rng() < 0.5) {
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) m.box(sx * (w / 2 - 0.8), H + 0.16, sz * (d / 2 - 1), 0.1, 2.0, 0.1, PAL.wood, "+x-x+z-z");
      for (let i = 0; i < 5; i++) m.box(0, H + 2.14, -d / 2 + 1 + (i * (d - 2)) / 4, w - 1.3, 0.08, 0.12, PAL.woodLight, "+y-y+z-z");
      m.blob(w / 2 - 1, H + 2.3, 0, 0.95, 0.25, 0.6, PAL.leafLight);
    } else {
      m.box(-w / 4, H + 0.3, -d / 4, 1.0, 1.1, 1.0, PAL.white, "+x-x+z-z", { top: PAL.steel });
    }
    return;
  }
  if (spec.roofType === "hip") {
    const rh = Math.min(w, d) * 0.36;
    const g = new THREE.ConeGeometry(Math.SQRT1_2, 1, 4, 1);
    g.rotateY(Math.PI / 4);
    g.scale(w + 0.7, rh, d + 0.7);
    g.translate(0, H + 0.12 + rh / 2, 0);
    const ng = g.toNonIndexed();
    ng.computeVertexNormals();
    const pos = ng.attributes.position;
    const col = new Float32Array(pos.count * 3);
    const ca = new THREE.Color(roofA);
    const cb = new THREE.Color(roofB);
    for (let i = 0; i < pos.count; i++) {
      const c = pos.getY(i) > H + 0.12 + rh * 0.9 ? cb : ca;
      col.set([c.r, c.g, c.b], i * 3);
    }
    ng.setAttribute("color", new THREE.BufferAttribute(col, 3));
    m.geo(ng);
    if (spec.chimney >= 0) {
      const cx = (spec.chimney ? 1 : -1) * w * 0.22;
      const cz = -d * 0.18;
      const top = H + rh + 0.4;
      m.box(cx, H, cz, 0.6, top - H, 0.6, spec.wall, "+x-x+z-z");
      m.box(cx, top, cz, 0.8, 0.16, 0.8, spec.trim, "+x-x+z-z+y-y");
      m.box(cx, top + 0.16, cz, 0.22, 0.3, 0.22, PAL.terracotta, "+x-x+z-z+y");
    }
    return;
  }
  // Gable roof: ridge parallel to the street, six tile courses a side.
  const rh = d * 0.3;
  const ov = 0.45;
  const y0 = H + 0.12;
  // Gable-end wall triangles.
  for (const sx of [-1, 1]) {
    const x = (sx * w) / 2;
    if (sx > 0) m.tri([x, y0, fz], [x, y0, -fz], [x, y0 + rh, 0], spec.wall);
    else m.tri([x, y0, -fz], [x, y0, fz], [x, y0 + rh, 0], spec.wall);
  }
  const L = Math.hypot(fz, rh) + ov;
  const cosT = fz / Math.hypot(fz, rh);
  const sinT = rh / Math.hypot(fz, rh);
  const rows = 6;
  const xw = (w + 0.7) / 2;
  for (const s of [-1, 1]) {
    for (let k = 0; k < rows; k++) {
      // Distances from the ridge down the slope.
      const a = (L * k) / rows - (k ? 0.07 : 0);
      const b = (L * (k + 1)) / rows;
      const lift = 0.1 + (k % 2) * 0.035 + k * 0.012;
      const P = (dist: number, up: number): [number, number] => [s * (cosT * dist + sinT * up), y0 + rh - sinT * dist + cosT * up];
      const [za, ya] = P(a, lift + 0.05);
      const [zb, yb] = P(b, lift + 0.05);
      const [zc, yc] = P(b, lift - 0.05);
      const hex = k % 2 ? roofB : roofA;
      if (s > 0) {
        m.quad([-xw, yb, zb], [xw, yb, zb], [xw, ya, za], [-xw, ya, za], hex);
        m.quad([-xw, yc, zc], [xw, yc, zc], [xw, yb, zb], [-xw, yb, zb], shade(hex, 0.85));
      } else {
        m.quad([xw, yb, zb], [-xw, yb, zb], [-xw, ya, za], [xw, ya, za], hex);
        m.quad([xw, yc, zc], [-xw, yc, zc], [-xw, yb, zb], [xw, yb, zb], shade(hex, 0.85));
      }
    }
    // Underside of the eave overhang (seen from the street).
    const [zo, yo] = [s * (cosT * L + sinT * 0.05), y0 + rh - sinT * L + cosT * 0.05];
    const [zi, yi] = [s * (fz + 0.02), y0 + rh - sinT * (L - ov) + cosT * 0.05];
    if (s > 0) m.quad([xw, yo, zo], [-xw, yo, zo], [-xw, yi, zi], [xw, yi, zi], shade(roofB, 0.7));
    else m.quad([-xw, yo, zo], [xw, yo, zo], [xw, yi, zi], [-xw, yi, zi], shade(roofB, 0.7));
    // Roof edge (barge) at each gable end.
    for (const ex of [-xw, xw]) {
      const [zt, yt] = [0, y0 + rh + 0.15];
      const ze = s * (cosT * L);
      const ye = y0 + rh - sinT * L + 0.15;
      m.quadFacing([ex, yt, zt], [ex, ye, ze], [ex, ye - 0.18, ze], [ex, yt - 0.18, zt], Math.sign(ex), 0, 0, shade(roofB, 0.8));
    }
  }
  // Ridge (triangular prism).
  const ry = y0 + rh + 0.12;
  m.quad([-xw - 0.05, ry - 0.05, 0.17], [xw + 0.05, ry - 0.05, 0.17], [xw + 0.05, ry + 0.17, 0], [-xw - 0.05, ry + 0.17, 0], roofB);
  m.quad([xw + 0.05, ry - 0.05, -0.17], [-xw - 0.05, ry - 0.05, -0.17], [-xw - 0.05, ry + 0.17, 0], [xw + 0.05, ry + 0.17, 0], roofB);
  if (spec.chimney >= 0) {
    const cx = (spec.chimney ? 1 : -1) * (w / 2 - 0.9);
    const cz = -d * 0.16;
    const top = H + rh + 0.9;
    m.box(cx, H, cz, 0.65, top - H, 0.65, spec.wall, "+x-x+z-z");
    m.box(cx, top - 0.5, cz, 0.7, 0.2, 0.7, spec.trim, "+x-x+z-z");
    m.box(cx, top, cz, 0.85, 0.16, 0.85, spec.trim, "+x-x+z-z+y-y");
    m.box(cx - 0.12, top + 0.16, cz, 0.22, 0.32, 0.22, PAL.terracotta, "+x-x+z-z+y");
    m.box(cx + 0.16, top + 0.16, cz, 0.2, 0.24, 0.2, PAL.terracotta, "+x-x+z-z+y");
  }
}

// ---------------------------------------------------------------- distance LOD

/** Cheap mid-distance house: silhouette, window grid, roof colours (≈ 100 tris). */
export function houseMidGeometry(spec: HouseSpec, foundation: number): Geo {
  const m = new Mesher();
  const { w, d } = spec;
  const H = spec.floors * FH + spec.extra;
  const fz = d / 2;
  m.box(0, -foundation, 0, w + 0.24, foundation + 0.45, d + 0.24, PAL.stoneDark, "+x-x+z-z+y");
  m.box(0, 0, 0, w, H + 0.12, d, spec.wall, "+x-x+z-z");
  m.box(0, H - 0.12, 0, w + 0.36, 0.24, d + 0.36, spec.trim, "+x-x+z-z-y");
  const nWin = Math.max(1, Math.floor((w - 1.4) / 2.3));
  const slots: number[] = [];
  for (let i = 0; i < nWin + 1; i++) slots.push(-w / 2 + ((i + 0.5) * w) / (nWin + 1));
  const win = (x: number, y: number, tall: boolean) => {
    const wh = tall ? 2.1 : 1.3;
    m.panel(x, y, fz + 0.03, 1.87, wh, spec.shutter);
    m.panel(x, y - 0.1, fz + 0.05, 1.15, wh + 0.2, spec.trim);
    m.panel(x, y + 0.03, fz + 0.07, 0.89, wh - 0.06, PAL.glass);
  };
  m.panel(spec.doorX, 0, fz + 0.05, 1.2, 2.3, shade(spec.shutter, 0.9));
  if (spec.shop) {
    const sw = Math.min(w - 2.4, 3.2);
    const sx = spec.doorX > 0 ? spec.doorX - 0.9 - sw / 2 - 0.2 : spec.doorX + 0.9 + sw / 2 + 0.2;
    m.panel(sx, 0.5, fz + 0.05, sw, 1.7, PAL.glass);
    m.quad2([-w / 2 + 0.15, 2.38, fz + 1.38], [w / 2 - 0.15, 2.38, fz + 1.38], [w / 2 - 0.15, 2.95, fz + 0.05], [-w / 2 + 0.15, 2.95, fz + 0.05], spec.shop.awning[0]);
    m.panel(0, 2.12, fz + 1.39, w - 0.3, 0.26, spec.shop.awning[1]);
  } else for (const x of slots) if (Math.abs(x - spec.doorX) > 1.3) win(x, 1.0, false);
  for (let f = 1; f < spec.floors; f++) {
    const balconyHere = spec.balcony && f === 1;
    for (const x of slots) {
      const tall = balconyHere && Math.abs(x) < w / 4 + 0.2;
      win(x, tall ? f * FH + 0.1 : f * FH + 0.75, tall);
    }
  }
  const [roofA, roofB] = spec.roof;
  if (spec.roofType === "flat") {
    m.box(0, H + 0.1, 0, w + 0.36, 0.55, d + 0.36, spec.trim, "+x-x+z-z", { top: "#d8cbb5" });
  } else if (spec.roofType === "hip") {
    const rh = Math.min(w, d) * 0.36;
    const xw = (w + 0.7) / 2;
    const zw = (d + 0.7) / 2;
    const y0 = H + 0.12;
    const top: V = [0, y0 + rh, 0];
    m.tri([-xw, y0, zw], [xw, y0, zw], top, roofA, roofA, roofB);
    m.tri([xw, y0, -zw], [-xw, y0, -zw], top, roofA, roofA, roofB);
    m.tri([xw, y0, zw], [xw, y0, -zw], top, roofA, roofA, roofB);
    m.tri([-xw, y0, -zw], [-xw, y0, zw], top, roofA, roofA, roofB);
    m.quad([-xw, y0, -zw], [xw, y0, -zw], [xw, y0, zw], [-xw, y0, zw], shade(roofB, 0.7));
  } else {
    const rh = d * 0.3;
    const y0 = H + 0.12;
    const xw = (w + 0.7) / 2;
    const ze = fz + 0.45;
    const ye = y0 - (0.45 * rh) / fz;
    for (const sx of [-1, 1]) {
      const x = (sx * w) / 2;
      if (sx > 0) m.tri([x, y0, fz], [x, y0, -fz], [x, y0 + rh, 0], spec.wall);
      else m.tri([x, y0, -fz], [x, y0, fz], [x, y0 + rh, 0], spec.wall);
    }
    m.quad([-xw, ye, ze], [xw, ye, ze], [xw, y0 + rh + 0.1, 0], [-xw, y0 + rh + 0.1, 0], roofA, [roofA, roofA, roofB, roofB]);
    m.quad([xw, ye, -ze], [-xw, ye, -ze], [-xw, y0 + rh + 0.1, 0], [xw, y0 + rh + 0.1, 0], roofA, [roofA, roofA, roofB, roofB]);
    m.quad([xw, ye, ze], [-xw, ye, ze], [-xw, ye + 0.05, fz], [xw, ye + 0.05, fz], shade(roofB, 0.7));
    m.quad([-xw, ye, -ze], [xw, ye, -ze], [xw, ye + 0.05, -fz], [-xw, ye + 0.05, -fz], shade(roofB, 0.7));
  }
  return m.build();
}
