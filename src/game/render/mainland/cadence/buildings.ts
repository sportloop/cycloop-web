import type { WindowQuad } from "../castle/windows";
import { Mesher, rgb, shade, type Col, type V } from "./mesher";

/**
 * Port Cadence city buildings — 3–6 storey apartment blocks with shops and
 * cafés at street level, in three looks: Haussmann stone with mansard roofs
 * and iron balconies, Riviera pastels with shutters and low tiled roofs, and
 * modern white blocks with ribbon windows and flat roofs — plus the business
 * district's glass towers (curtain walls, a set-back crown, big screens). Every building is
 * written straight into a `Mesher` in local space (front = +Z, ground floor
 * at y 0, centred on the footprint), twice: a near model (window quads,
 * shopfronts, awnings, cornices, dormers) and a cheap far impostor (the box,
 * the roof and one dark band per floor). Lit windows come back as local
 * records for the night overlay (castle/windows.ts).
 */

export type BuildingStyle = "haussmann" | "riviera" | "modern" | "tower";

export type BuildingSpec = {
  w: number;
  d: number;
  floors: number;
  style: BuildingStyle;
  wall: string;
  trim: string;
  roof: string;
  accent: string;
  /** Shops on the ground floor (else a residential base with doors). */
  shops: boolean;
  /** Which faces show windows: front always; left (−X) / right (+X) when exposed. */
  left: boolean;
  right: boolean;
  /** How far below 0 the plinth goes (sloping ground). */
  foundation: number;
  seed: number;
  /** A big screen on the front (towers along the course). */
  screen?: boolean;
};

export const GF_H = 4.4;
export const FLOOR_H = 3.15;

export const bodyHeight = (s: Pick<BuildingSpec, "floors">) => GF_H + (s.floors - 1) * FLOOR_H;

const HAUSS_WALLS = ["#efe3c9", "#ebdcbe", "#f3e9d6", "#e6d5b5", "#efe0c4"];
const RIVIERA_WALLS = ["#eab673", "#ef9f84", "#f3d48b", "#f2bcb0", "#de9363", "#d3e2c0", "#f6dcae", "#e9c49a", "#c9dce6", "#f0c48a"];
const MODERN_WALLS = ["#eef0f1", "#dfe3e6", "#f4efe6", "#d6dde3"];
/** Tower glass (the wall colour) and its spandrel / frame tones. */
const TOWER_GLASS = ["#5f8fa8", "#4f7894", "#7aa3b5", "#6d8796", "#3f6a83", "#86a9b0", "#5b7f8a"];
const TOWER_FRAME = ["#e4e8ec", "#c9d0d6", "#2f3a44", "#d9d2c4", "#9aa5ae"];
const SHUTTERS = ["#2f6f9f", "#3b8f6a", "#2a5b8a", "#5aa0b8", "#6b8f3a", "#8a3b3b", "#2d7f7a"];
const SIGNS = ["#2f5a4f", "#e2483d", "#26406e", "#7a4b2a", "#d08a2f", "#2aa69a", "#f27ba6", "#3b8f6a", "#1f2a44", "#8b2f4b"];
const AWNINGS: [string, string][] = [
  ["#d93b30", "#fbf6ec"],
  ["#2f6fd0", "#fbf6ec"],
  ["#2f8f5a", "#fbf6ec"],
  ["#f29f2a", "#fbf2dc"],
  ["#1f2a44", "#e9e4d8"],
  ["#8b2f4b", "#f4e6d0"],
  ["#2aa69a", "#fbf6ec"],
];
const GLASS = "#2c3846";
const GLASS_UP = "#3a4a5c";
const IRON = "#24272d";

const pick = <T>(rng: () => number, a: readonly T[]) => a[Math.floor(rng() * a.length) % a.length];

export function buildingSpec(rng: () => number, w: number, d: number, floors: number, style: BuildingStyle, shops: boolean): BuildingSpec {
  const walls = style === "haussmann" ? HAUSS_WALLS : style === "riviera" ? RIVIERA_WALLS : style === "tower" ? TOWER_GLASS : MODERN_WALLS;
  return {
    w,
    d,
    floors,
    style,
    wall: pick(rng, walls),
    trim: style === "riviera" ? pick(rng, ["#fbf6ec", "#f4ead8", "#efe2cc"]) : style === "haussmann" ? "#f7efe0" : style === "tower" ? pick(rng, TOWER_FRAME) : "#c9d0d6",
    roof: style === "haussmann" ? pick(rng, ["#6f7c8c", "#7d8898", "#66717f"]) : style === "riviera" ? pick(rng, ["#c4553b", "#cf6a43", "#b9472f", "#d27b4a"]) : "#8d939a",
    accent: style === "riviera" ? pick(rng, SHUTTERS) : style === "haussmann" ? IRON : pick(rng, ["#3d6fa8", "#2f8f8a", "#d9673c", "#4a5a6b"]),
    shops,
    left: false,
    right: false,
    foundation: 0,
    seed: Math.floor(rng() * 1e9),
  };
}

type Face = { o: V; r: V; n: V; L: number };

/** Faces of the body in local space: origin = bottom-left seen from outside, r = rightwards, n = outward. */
function faces(s: BuildingSpec): { front: Face; back: Face; left: Face; right: Face } {
  const hw = s.w / 2;
  const hd = s.d / 2;
  return {
    front: { o: [-hw, 0, hd], r: [1, 0, 0], n: [0, 0, 1], L: s.w },
    back: { o: [hw, 0, -hd], r: [-1, 0, 0], n: [0, 0, -1], L: s.w },
    right: { o: [hw, 0, hd], r: [0, 0, -1], n: [1, 0, 0], L: s.d },
    left: { o: [-hw, 0, -hd], r: [0, 0, 1], n: [-1, 0, 0], L: s.d },
  };
}

/** Quad on a face: u along the face, y up, `out` off the wall. */
function fq(m: Mesher, f: Face, u0: number, u1: number, y0: number, y1: number, out: number, c: Col) {
  const p = (u: number, y: number): V => [f.o[0] + f.r[0] * u + f.n[0] * out, y, f.o[2] + f.r[2] * u + f.n[2] * out];
  m.quad(p(u0, y0), p(u1, y0), p(u1, y1), p(u0, y1), c);
}

/** Box stuck on a face (balcony slab, cornice, sign): u range, y range, depth off the wall. */
function fbox(m: Mesher, f: Face, u0: number, u1: number, y0: number, y1: number, d0: number, d1: number, c: Col, top?: Col) {
  const p = (u: number, y: number, o: number): V => [f.o[0] + f.r[0] * u + f.n[0] * o, y, f.o[2] + f.r[2] * u + f.n[2] * o];
  // Front, top, bottom, both ends.
  m.quad(p(u0, y0, d1), p(u1, y0, d1), p(u1, y1, d1), p(u0, y1, d1), c);
  m.quad(p(u0, y1, d1), p(u1, y1, d1), p(u1, y1, d0), p(u0, y1, d0), top ?? c);
  m.quad(p(u0, y0, d0), p(u1, y0, d0), p(u1, y0, d1), p(u0, y0, d1), shade(typeof c === "string" ? c : "#888888", 0.7));
  m.quad(p(u1, y0, d1), p(u1, y0, d0), p(u1, y1, d0), p(u1, y1, d1), c);
  m.quad(p(u0, y0, d0), p(u0, y0, d1), p(u0, y1, d1), p(u0, y1, d0), c);
}

/** Ledge / cornice / balcony slab: front, top and underside only (6 tris). */
function slab(m: Mesher, f: Face, u0: number, u1: number, y0: number, y1: number, d: number, c: string) {
  const p = (u: number, y: number, o: number): V => [f.o[0] + f.r[0] * u + f.n[0] * o, y, f.o[2] + f.r[2] * u + f.n[2] * o];
  m.quad(p(u0, y0, d), p(u1, y0, d), p(u1, y1, d), p(u0, y1, d), c);
  m.quad(p(u0, y1, d), p(u1, y1, d), p(u1, y1, 0), p(u0, y1, 0), c);
  m.quad(p(u0, y0, 0), p(u1, y0, 0), p(u1, y0, d), p(u0, y0, d), shade(c, 0.7));
}

/** Window bays along a face of length L. */
function bays(L: number, bay = 3.3) {
  const n = Math.max(1, Math.round(L / bay));
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push((L * (i + 0.5)) / n);
  return { n, us: out, step: L / n };
}

export type LocalLit = { x: number; y: number; z: number; yaw: number; w: number; h: number; kind: WindowQuad["kind"] };

/** Face yaw (window faces (sin yaw, 0, cos yaw)). */
const faceYaw = (f: Face) => Math.atan2(f.n[0], f.n[2]);

function litAt(f: Face, u: number, y: number, w: number, h: number, kind: WindowQuad["kind"], out: LocalLit[]) {
  out.push({ x: f.o[0] + f.r[0] * u + f.n[0] * 0.02, y, z: f.o[2] + f.r[2] * u + f.n[2] * 0.02, yaw: faceYaw(f), w, h, kind });
}

/** Upper-floor windows on one face. */
function upperWindows(m: Mesher, s: BuildingSpec, f: Face, lit: LocalLit[], rng: () => number) {
  const { us, step } = bays(f.L, s.style === "modern" ? 3.6 : 3.2);
  const H = bodyHeight(s);
  const wall = s.wall;
  for (let fl = 1; fl < s.floors; fl++) {
    const y0 = GF_H + (fl - 1) * FLOOR_H;
    if (s.style === "modern") {
      // Ribbon window + a light spandrel band.
      fq(m, f, 0.5, f.L - 0.5, y0 + 0.9, y0 + 2.6, 0.03, GLASS_UP);
      for (const u of us) if (rng() < 0.75) litAt(f, u, y0 + 1.75, Math.min(step - 0.6, 3.0), 1.6, "window", lit);
      continue;
    }
    const tall = s.style === "haussmann";
    const ww = Math.min(step - 1.2, tall ? 1.25 : 1.1);
    const wh = tall ? 2.15 : 1.65;
    const wy = y0 + (tall ? 0.35 : 0.75);
    for (const u of us) {
      fq(m, f, u - ww / 2, u + ww / 2, wy, wy + wh, 0.04, GLASS_UP);
      if (s.style === "riviera") {
        // Open shutters either side.
        fq(m, f, u - ww / 2 - 0.16 - ww / 2, u - ww / 2 - 0.16, wy, wy + wh, 0.05, s.accent);
        fq(m, f, u + ww / 2 + 0.16, u + ww / 2 + 0.16 + ww / 2, wy, wy + wh, 0.05, s.accent);
      }
      litAt(f, u, wy + wh / 2, ww - 0.08, wh - 0.08, "window", lit);
    }
    // Haussmann: continuous iron balcony on the 2nd and the top floor; Riviera: a few little ones.
    if (tall && (fl === 2 || fl === s.floors - 1) && f.L > 5) {
      slab(m, f, 0.3, f.L - 0.3, y0 - 0.1, y0 + 0.08, 0.75, s.trim);
      fq(m, f, 0.3, f.L - 0.3, y0 + 0.08, y0 + 1.05, 0.72, shade(IRON, 0.85));
    } else if (s.style === "riviera" && fl === 1 && f.L > 6) {
      const u = us[Math.floor(us.length / 2)];
      slab(m, f, u - 1.1, u + 1.1, y0 - 0.1, y0 + 0.08, 0.8, s.trim);
      fq(m, f, u - 1.1, u + 1.1, y0 + 0.08, y0 + 0.95, 0.78, IRON);
    }
  }
  // String course over the ground floor and the cornice.
  if (s.style !== "modern") {
    slab(m, f, -0.15, f.L + 0.15, GF_H - 0.25, GF_H + 0.05, 0.3, s.trim);
    slab(m, f, -0.25, f.L + 0.25, H - 0.35, H, 0.55, s.trim);
  } else {
    fbox(m, f, -0.1, f.L + 0.1, H - 0.2, H + 0.9, 0, 0.12, wall);
  }
}

/** Ground floor of the front: shops (glass, sign band, awnings) or a residential base with doors. */
function groundFloor(m: Mesher, s: BuildingSpec, f: Face, lit: LocalLit[], rng: () => number, shopNames: (u: number, w: number) => void) {
  const { us, step } = bays(f.L, s.shops ? 4.2 : 3.3);
  const base = s.style === "haussmann" ? shade(s.wall, 0.86) : s.style === "modern" ? shade(s.wall, 0.8) : shade(s.wall, 0.92);
  fq(m, f, 0, f.L, -s.foundation, GF_H - 0.25, 0.015, base);
  const door = Math.floor(rng() * us.length);
  for (let i = 0; i < us.length; i++) {
    const u = us[i];
    const ww = step - 0.9;
    if (i === door || !s.shops) {
      // Doorway / residential window.
      if (i === door) {
        fq(m, f, u - 0.8, u + 0.8, 0, 3.0, 0.03, s.style === "modern" ? GLASS : "#5a3a24");
        fq(m, f, u - 0.95, u + 0.95, 3.0, 3.35, 0.03, s.trim);
        litAt(f, u, 3.6, 0.3, 0.3, "lantern", lit);
      } else {
        fq(m, f, u - 0.6, u + 0.6, 1.0, 3.1, 0.03, GLASS_UP);
        if (rng() < 0.6) litAt(f, u, 2.05, 1.1, 2.0, "window", lit);
      }
      continue;
    }
    fq(m, f, u - ww / 2, u + ww / 2, 0.25, 3.0, 0.04, GLASS);
    const sign = pick(rng, SIGNS);
    fq(m, f, u - ww / 2 - 0.1, u + ww / 2 + 0.1, 3.05, 3.75, 0.05, sign);
    litAt(f, u, 1.6, ww - 0.1, 2.6, "shop", lit);
    shopNames(u, ww);
    if (rng() < 0.55) {
      // Striped awning: sloping out over the pavement + valance.
      const [a, b] = pick(rng, AWNINGS);
      const n = 3;
      const out = 1.5;
      const p = (uu: number, y: number, o: number): V => [f.o[0] + f.r[0] * uu + f.n[0] * o, y, f.o[2] + f.r[2] * uu + f.n[2] * o];
      for (let k = 0; k < n; k++) {
        const u0 = u - ww / 2 + (ww * k) / n;
        const u1 = u - ww / 2 + (ww * (k + 1)) / n;
        m.quad(p(u0, 2.55, out), p(u1, 2.55, out), p(u1, 3.0, 0.05), p(u0, 3.0, 0.05), k % 2 ? b : a);
      }
      m.quad(p(u - ww / 2, 2.3, out), p(u + ww / 2, 2.3, out), p(u + ww / 2, 2.55, out), p(u - ww / 2, 2.55, out), a);
    }
  }
}

/** Roof on top of the body (local, body top at H). */
function roof(m: Mesher, s: BuildingSpec, lit: LocalLit[], rng: () => number, far: boolean) {
  const H = bodyHeight(s);
  const hw = s.w / 2;
  const hd = s.d / 2;
  if (s.style === "haussmann") {
    // Mansard: steep zinc slope up 2.9 m, inset 1.3 m, flat top.
    const t = 2.9;
    const i = 1.3;
    const c = s.roof;
    const cs = shade(s.roof, 0.82);
    const b: V[] = [
      [-hw, H, hd],
      [hw, H, hd],
      [hw, H, -hd],
      [-hw, H, -hd],
    ];
    const u: V[] = [
      [-hw + i, H + t, hd - i],
      [hw - i, H + t, hd - i],
      [hw - i, H + t, -hd + i],
      [-hw + i, H + t, -hd + i],
    ];
    for (let k = 0; k < 4; k++) m.quad(b[k], b[(k + 1) % 4], u[(k + 1) % 4], u[k], k % 2 ? cs : c);
    m.quad(u[0], u[1], u[2], u[3], shade(s.roof, 0.7));
    if (far) return;
    // Dormers on the front slope + chimney stacks on the party walls.
    const { us } = bays(s.w, 3.2);
    let dormers = 0;
    for (let k = 0; k < us.length; k++) {
      if ((us.length > 2 && k % 2) || dormers >= 3) continue;
      dormers++;
      const x = -hw + us[k];
      if (Math.abs(x) > hw - 1.0) continue;
      m.box(x - 0.55, x + 0.55, H + 0.4, H + 2.2, hd - 1.05, hd - 0.35, s.trim, 0b010111);
      m.quad([x - 0.4, H + 0.6, hd - 0.33], [x + 0.4, H + 0.6, hd - 0.33], [x + 0.4, H + 1.8, hd - 0.33], [x - 0.4, H + 1.8, hd - 0.33], GLASS_UP);
      m.quad([x - 0.7, H + 2.2, hd - 0.25], [x + 0.7, H + 2.2, hd - 0.25], [x, H + 2.75, hd - 0.7], [x, H + 2.75, hd - 0.7], c);
      m.tri([x - 0.7, H + 2.2, hd - 0.25], [x, H + 2.75, hd - 0.7], [x - 0.7, H + 2.2, hd - 1.1], cs);
      m.tri([x + 0.7, H + 2.2, hd - 1.1], [x, H + 2.75, hd - 0.7], [x + 0.7, H + 2.2, hd - 0.25], cs);
      if (rng() < 0.45) lit.push({ x, y: H + 1.2, z: hd - 0.31, yaw: 0, w: 0.75, h: 1.1, kind: "window" });
    }
    for (const sx of [-1, 1]) {
      if (rng() < 0.55) continue;
      const x = sx * (hw - 0.6);
      m.box(x - 0.45, x + 0.45, H + 1.5, H + 4.2, -1.6, 1.6, "#d8c7aa", 0b110111);
    }
  } else if (s.style === "riviera") {
    // Low hip roof with an overhang (ridge along the longer side).
    const o = 0.45;
    const rise = Math.min(s.w, s.d) * 0.28;
    const c = s.roof;
    const cs = shade(s.roof, 0.8);
    const ax = s.w >= s.d;
    const ridge = (ax ? s.w - s.d : s.d - s.w) / 2;
    const b: V[] = [
      [-hw - o, H - 0.15, hd + o],
      [hw + o, H - 0.15, hd + o],
      [hw + o, H - 0.15, -hd - o],
      [-hw - o, H - 0.15, -hd - o],
    ];
    const r0: V = ax ? [-ridge, H + rise, 0] : [0, H + rise, ridge];
    const r1: V = ax ? [ridge, H + rise, 0] : [0, H + rise, -ridge];
    if (ax) {
      m.quad(b[0], b[1], r1, r0, c);
      m.quad(b[2], b[3], r0, r1, cs);
      m.tri(b[1], b[2], r1, cs);
      m.tri(b[3], b[0], r0, c);
    } else {
      m.quad(b[1], b[2], r1, r0, c);
      m.quad(b[3], b[0], r0, r1, cs);
      m.tri(b[0], b[1], r0, c);
      m.tri(b[2], b[3], r1, cs);
    }
    // Soffit (underside of the overhang) so it isn't see-through from the street.
    m.quad([-hw - o, H - 0.15, hd + o], [-hw - o, H - 0.15, -hd - o], [hw + o, H - 0.15, -hd - o], [hw + o, H - 0.15, hd + o], shade(s.trim, 0.8));
    if (!far && rng() < 0.6) m.box(hw * 0.3 - 0.4, hw * 0.3 + 0.4, H + rise * 0.4, H + rise + 1.0, -0.6, 0.2, s.wall, 0b110111, "#8a5a44");
  } else {
    // Flat roof inside a parapet (the walls run 0.9 m higher), rooftop plant.
    const p = 0.25;
    m.quad([-hw + p, H + 0.05, hd - p], [hw - p, H + 0.05, hd - p], [hw - p, H + 0.05, -hd + p], [-hw + p, H + 0.05, -hd + p], "#8d939a");
    const cap = s.trim;
    m.quad([-hw, H + 0.9, hd], [hw, H + 0.9, hd], [hw - p, H + 0.9, hd - p], [-hw + p, H + 0.9, hd - p], cap);
    m.quad([hw, H + 0.9, -hd], [-hw, H + 0.9, -hd], [-hw + p, H + 0.9, -hd + p], [hw - p, H + 0.9, -hd + p], cap);
    m.quad([hw, H + 0.9, hd], [hw, H + 0.9, -hd], [hw - p, H + 0.9, -hd + p], [hw - p, H + 0.9, hd - p], cap);
    m.quad([-hw, H + 0.9, -hd], [-hw, H + 0.9, hd], [-hw + p, H + 0.9, hd - p], [-hw + p, H + 0.9, -hd + p], cap);
    if (far) return;
    const n = 1 + Math.floor(rng() * 3);
    for (let k = 0; k < n; k++) {
      const x = (rng() - 0.5) * (s.w - 4);
      const z = (rng() - 0.5) * (s.d - 4);
      if (rng() < 0.3) m.prism(x, H, z, 1.1, 2.6, 6, "#8a6a4a", true, 1.1);
      else m.cbox(x, H, z, 2.2, 1.3, 1.6, "#b8bec4");
    }
  }
}

/** Body walls (+ the plinth below 0). Modern bodies run up into the parapet. */
function body(m: Mesher, s: BuildingSpec, far: boolean) {
  const H = bodyHeight(s) + (s.style === "modern" ? 0.9 : 0);
  const hw = s.w / 2;
  const hd = s.d / 2;
  m.box(-hw, hw, -s.foundation, H, -hd, hd, s.wall, s.style === "modern" ? 0b110011 : 0b110011);
  if (far) {
    // Impostor facade: dark bands where the window rows are (front + exposed sides).
    const F = faces(s);
    const band = shade(s.wall, 0.55);
    const list = [F.front, ...(s.left ? [F.left] : []), ...(s.right ? [F.right] : [])];
    for (const f of list) {
      fq(m, f, 0.3, f.L - 0.3, 0.3, 3.0, 0.02, s.shops ? shade(GLASS, 1.2) : band);
      for (let fl = 1; fl < s.floors; fl++) {
        const y0 = GF_H + (fl - 1) * FLOOR_H;
        fq(m, f, 0.6, f.L - 0.6, y0 + 0.55, y0 + 2.3, 0.02, band);
      }
    }
  }
}

/** Big screen on a tower's front: local quad corners (bottom-left, bottom-right, top-right, top-left) + which panel. */
export type ScreenQuad = { q: [V, V, V, V]; panel: number };

/** Tower: glass curtain wall with a spandrel per floor and mullions, a set-back crown, lobby + canopy. */
function tower(m: Mesher, s: BuildingSpec, rng: () => number, lit: LocalLit[] | null, screens: ScreenQuad[] | null) {
  const H = bodyHeight(s);
  const hw = s.w / 2;
  const hd = s.d / 2;
  const far = !lit;
  const frame = s.trim;
  const glass = s.wall;
  // Plinth + body (the crown sets back above `top`).
  const crownFloors = s.floors >= 14 ? 2 : 0;
  const top = H - crownFloors * FLOOR_H;
  m.box(-hw, hw, -s.foundation, 0.3, -hd, hd, shade(frame, 0.7), 0b110011);
  m.box(-hw, hw, 0.3, top, -hd, hd, glass, 0b110011);
  const F = faces(s);
  for (const f of [F.front, F.back, F.left, F.right]) {
    // Spandrel band per floor (every other floor on the impostor).
    for (let fl = 1; fl < s.floors - crownFloors; fl += far ? 2 : 1) {
      const y = GF_H + (fl - 1) * FLOOR_H;
      fq(m, f, 0, f.L, y - 0.35, y + 0.35, 0.03, frame);
    }
    if (far) continue;
    // Mullions (full height) every ~3 m.
    const n = Math.max(2, Math.round(f.L / 3));
    for (let k = 1; k < n; k++) {
      const u = (f.L * k) / n;
      fq(m, f, u - 0.09, u + 0.09, GF_H, top, 0.05, frame);
    }
    // Corner fins.
    fq(m, f, 0, 0.35, 0.3, top, 0.06, frame);
    fq(m, f, f.L - 0.35, f.L, 0.3, top, 0.06, frame);
    // Lobby: tall dark glass + a canopy (front only).
    if (f === F.front) {
      fq(m, f, 1, f.L - 1, 0.3, GF_H - 0.4, 0.04, GLASS);
      fbox(m, f, f.L / 2 - 4, f.L / 2 + 4, GF_H - 0.6, GF_H - 0.3, 0, 3.2, frame);
      litAt(f, f.L / 2, 2.2, Math.min(8, f.L - 2), 3.4, "shop", lit!);
    }
    // Lit office floors (a strip per floor, ~60 % lit).
    for (let fl = 1; fl < s.floors - crownFloors; fl++) {
      if (rng() < 0.4) continue;
      const y = GF_H + (fl - 1) * FLOOR_H;
      const a = rng() * 0.4;
      const b = 0.6 + rng() * 0.4;
      litAt(f, f.L * ((a + b) / 2), y + 1.55, f.L * (b - a) - 0.4, 2.3, "window", lit!);
    }
  }
  // Crown: set back 2 m, a frame band, then the roof plant and a mast.
  let roofY = top;
  if (crownFloors) {
    const i = Math.min(2.2, hw * 0.25, hd * 0.25);
    m.box(-hw + i, hw - i, top, H, -hd + i, hd - i, shade(glass, 1.08), 0b110011);
    // Proud of the curtain wall (it laps the body's top 10 cm: flush, they'd z-fight).
    m.box(-hw - 0.04, hw + 0.04, top - 0.1, top + 0.35, -hd - 0.04, hd + 0.04, frame, 0b110111);
    roofY = H;
    m.box(-hw + i, hw - i, H, H + 1.2, -hd + i, hd - i, frame, 0b110011);
    m.quad([-hw + i + 0.2, H + 0.3, hd - i - 0.2], [hw - i - 0.2, H + 0.3, hd - i - 0.2], [hw - i - 0.2, H + 0.3, -hd + i + 0.2], [-hw + i + 0.2, H + 0.3, -hd + i + 0.2], "#8d939a");
  } else {
    m.box(-hw, hw, top, top + 1.0, -hd, hd, frame, 0b110011);
    m.quad([-hw + 0.3, top + 0.3, hd - 0.3], [hw - 0.3, top + 0.3, hd - 0.3], [hw - 0.3, top + 0.3, -hd + 0.3], [-hw + 0.3, top + 0.3, -hd + 0.3], "#8d939a");
  }
  if (!far) {
    m.cbox(hw * 0.25, roofY, -hd * 0.2, Math.min(8, s.w * 0.35), 3.2, Math.min(7, s.d * 0.35), "#b8bec4");
    if (s.floors >= 18) m.prism(-hw * 0.3, roofY, hd * 0.2, 0.25, 14, 5, "#d9dde2", true, 0.06);
  }
  // Big screen on the front, a few floors up (framed; the panel itself is drawn by the caller).
  if (s.screen) {
    const f = F.front;
    const sw = Math.min(f.L - 4, 18);
    const sh = sw * 0.5625;
    const u0 = (f.L - sw) / 2;
    const y0 = GF_H + 3;
    fbox(m, f, u0 - 0.4, u0 + sw + 0.4, y0 - 0.4, y0 + sh + 0.4, 0.05, 0.45, "#1d1f24");
    const p = (u: number, y: number): V => [f.o[0] + f.r[0] * u + f.n[0] * 0.5, y, f.o[2] + f.r[2] * u + f.n[2] * 0.5];
    const panel = s.seed % 4;
    screens?.push({ q: [p(u0, y0), p(u0 + sw, y0), p(u0 + sw, y0 + sh), p(u0, y0 + sh)], panel });
  }
}

/** Near model: local geometry is appended to `m`; lit windows to `lit`; big screens to `screens`. */
export function buildingNear(m: Mesher, s: BuildingSpec, rng: () => number, lit: LocalLit[], screens: ScreenQuad[] | null = null) {
  if (s.style === "tower") return tower(m, s, rng, lit, screens);
  body(m, s, false);
  const F = faces(s);
  groundFloor(m, s, F.front, lit, rng, () => {});
  upperWindows(m, s, F.front, lit, rng);
  if (s.left) upperWindows(m, s, F.left, lit, rng);
  if (s.right) upperWindows(m, s, F.right, lit, rng);
  if (s.left && s.shops) groundFloor(m, { ...s, shops: rng() < 0.5 }, F.left, lit, rng, () => {});
  if (s.right && s.shops) groundFloor(m, { ...s, shops: rng() < 0.5 }, F.right, lit, rng, () => {});
  roof(m, s, lit, rng, false);
}

/** Far impostor. */
export function buildingFar(m: Mesher, s: BuildingSpec, rng: () => number) {
  if (s.style === "tower") return tower(m, s, rng, null, null);
  body(m, s, true);
  roof(m, s, [], rng, true);
}

export { rgb };
