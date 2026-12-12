import * as THREE from "three";
import type { World } from "../../../world/island";
import { mainlandPadded } from "../../../world/mainland";
import { TUNNEL_BORE } from "../../../world/roads/ashcrownPlan";
import { TUNNEL_WINDOW, ridgeGround, ridgeWindowAt, ridgeWindowCut, ridgeWindowPoint, ridgeWindowZone, ridgeWindows, type RidgeWindow } from "../../../world/terrain/ashcrown";
import { ATMO_UNIFORMS } from "../../atmosphere/uniforms";
import { bakedMaterial, pbox } from "../../props/kit";
import { createAsphaltTexture } from "../../textures";
import { addShaderPatch, toonVertexColors } from "../../toon";
import { GALLERY_CLIP, PORTAL_CLIP } from "../../tunnelClip";
import { createPainter } from "../../workers/terrainNode";
import { Builder, edgeOf, Facets, hashN, kitOf, Pacer, type Frame, type P3 } from "../features/common";
import type { KitSteps } from "../steps";
import type { KitBuild, SiteContext } from "../types";

/**
 * The Ridge Tunnel (world/roads/ashcrownPlan.ts): a real bore through the
 * mountain, ~1 km, the drawn hillside its roof (world/terrain/ashcrown.ts
 * keeps the cover over the crown; the terrain shader opens the portals and
 * the window galleries, render/tunnelClip.ts).
 *
 * Lighting. Nothing inside the bore is lit by the sun or the sky (the shadow
 * map only reaches ~70 m: past that a sun-lit material would light the far
 * tunnel as if outdoors). Every interior surface — lining, walkways, kerbs,
 * the carriageway itself (laid over the road network's: same markings, same
 * dash phase) — uses one unlit material whose light is baked per vertex at
 * build time from the tunnel's own sources, in two terms:
 *  - lamps: a luminaire every `LAMP.every` m along each haunch, staggered,
 *    with a wide downward lobe and inverse-square-ish falloff (+ a little
 *    bounce) — warm, the same day and night;
 *  - daylight: each window opening and each portal mouth as an area light
 *    (form factor of a grid of samples on the opening), times the sky's
 *    colour now (`atmoSky`) — so the galleries throw bright bands across the
 *    road by day and go dark at night.
 * The rings are 1.5 m apart, so the gradients are smooth (no decals, no
 * additive pools).
 *
 * Window galleries (world/terrain/ashcrown.ts ridgeWindows): on the valley
 * side the bore's wall stands straight up to the openings' head, opening
 * between piers onto the valley; a sheer dressed face outside, a bench at its
 * foot, the hillside dropping away. The lattice can't draw that step, so the
 * terrain shader clips the ground round each gallery and this kit draws it
 * itself on a 1 m grid (painted like the terrain), easing into the drawn
 * ground at the clip's edge.
 */

const R = TUNNEL_BORE.r;
const SPRING = TUNNEL_BORE.spring;
const CROWN = SPRING + R;
const W = TUNNEL_WINDOW;
/** Ring spacing (m): the light's resolution along the bore; divides the centre line's 4.5 m dashes. */
const RING = 1.5;
/** Walkways: kerb line, top. */
const WALK = { edge: 4.15, top: 0.22 };
/** The tunnel's carriageway over the road line: on the network's asphalt (+0.06), drawn over it by polygon offset (the obstruction audit allows no step). */
const DECK = 0.062;
/** Luminaires: spacing along each haunch, where on the arch (u, v), length. */
const LAMP = { every: 12, u: 4.45, len: 2.4 };
/** The gallery wall's profile eases from the arch to straight over this many m at each end. */
const EASE = 1.5;
/** The openings' head where it meets the arch. */
const HEAD_U = Math.sqrt(R * R - (W.head - SPRING) ** 2);
/** Portal cut face: half width and the height (over the road) it stands at least. */
const FACE = { half: 17, min: CROWN + TUNNEL_BORE.cover + 1.5, depth: 5 };
/** Gallery ground: over the drawn ground at its edge (the drawn lattice stays under it there). */
const PATCH_LIFT = 0.12;

// ---------------------------------------------------------------------------
// Light: the tunnel's own (lamps + daylight through the openings)
// ---------------------------------------------------------------------------

/** Shared light levels (linear): lamps' colour × intensity, the floor, daylight's gain on the sky colour. */
export const TUNNEL_LIGHT = {
  uTunLamp: { value: new THREE.Color(1.0, 0.8, 0.58).multiplyScalar(2.6) },
  uTunAmb: { value: new THREE.Color(0.075, 0.075, 0.085) },
  uTunDay: { value: 2.6 },
};

const LIT_PATCH = {
  key: "tunnel-lit",
  apply(shader: THREE.WebGLProgramParametersWithUniforms) {
    Object.assign(shader.uniforms, TUNNEL_LIGHT, { atmoSky: ATMO_UNIFORMS.atmoSky, atmoGlow: ATMO_UNIFORMS.atmoGlow });
    shader.vertexShader = shader.vertexShader.replace("void main() {", "attribute vec2 aLight;\nvarying vec2 vTunLight;\nvoid main() {\n  vTunLight = aLight;");
    shader.fragmentShader = shader.fragmentShader
      .replace("void main() {", "uniform vec3 uTunLamp;\nuniform vec3 uTunAmb;\nuniform float uTunDay;\nuniform vec3 atmoSky;\nuniform float atmoGlow;\nvarying vec2 vTunLight;\nvoid main() {")
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
  {
    // Night (atmoGlow 1 by day → 3.2): the lamps hold their warmth against the night grade, the openings go dark.
    float night = clamp((atmoGlow - 1.0) / 2.2, 0.0, 1.0);
    vec3 lamp = uTunLamp * mix(vec3(1.0), vec3(1.35, 1.12, 0.85), night);
    diffuseColor.rgb *= uTunAmb * (1.0 - 0.5 * night) + lamp * vTunLight.x + atmoSky * (uTunDay * (1.0 - 0.6 * night) * vTunLight.y);
  }`
      );
  },
};

let litMats: { plain: THREE.MeshBasicMaterial; asphalt: THREE.MeshBasicMaterial; paint: THREE.MeshBasicMaterial } | null = null;
/** The interior's materials: albedo (vertex colour, × asphalt for the carriageway) × the baked light; the deck's drawn a little proud of the road under it. */
function litMaterials() {
  if (litMats) return litMats;
  const make = (map: THREE.Texture | null, deck: boolean) => {
    const m = new THREE.MeshBasicMaterial({ vertexColors: true, map, polygonOffset: deck, polygonOffsetFactor: -4, polygonOffsetUnits: -12 });
    addShaderPatch(m, LIT_PATCH);
    return m;
  };
  litMats = { plain: make(null, false), asphalt: make(createAsphaltTexture(4), true), paint: make(null, true) };
  return litMats;
}

type Lamp = { s: number; x: number; y: number; z: number; dx: number; dy: number; dz: number };
type Emitter = { s: number; x: number; y: number; z: number; nx: number; ny: number; nz: number; a: number };

/** Baked light at a point: [lamps, daylight]. */
class TunnelLight {
  lamps: Lamp[] = [];
  emitters: Emitter[] = [];
  sort() {
    this.lamps.sort((a, b) => a.s - b.s);
    this.emitters.sort((a, b) => a.s - b.s);
  }
  private static from<T extends { s: number }>(list: T[], s: number) {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (list[m].s < s) lo = m + 1;
      else hi = m;
    }
    return lo;
  }
  at(p: P3, nx: number, ny: number, nz: number, s: number): [number, number] {
    let lamp = 0;
    const L = this.lamps;
    for (let i = TunnelLight.from(L, s - 26); i < L.length && L[i].s < s + 26; i += 1) {
      const q = L[i];
      const dx = q.x - p.x;
      const dy = q.y - p.y;
      const dz = q.z - p.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > 26 * 26) continue;
      const d = Math.sqrt(d2) || 1e-3;
      const ndl = (nx * dx + ny * dy + nz * dz) / d;
      if (ndl <= 0) continue;
      // Wide downward lobe (a diffuser), soft inverse square, windowed to 0 at 26 m.
      const lobe = 0.3 + 0.7 * Math.max(0, -(q.dx * dx + q.dy * dy + q.dz * dz) / d);
      const win = 1 - d2 / (26 * 26);
      lamp += (ndl * lobe * win * win) / (1 + d2 / 9);
    }
    let day = 0;
    const E = this.emitters;
    for (let i = TunnelLight.from(E, s - 70); i < E.length && E[i].s < s + 70; i += 1) {
      const e = E[i];
      const dx = e.x - p.x;
      const dy = e.y - p.y;
      const dz = e.z - p.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      const d = Math.sqrt(d2) || 1e-3;
      const cr = (nx * dx + ny * dy + nz * dz) / d;
      const ce = -(e.nx * dx + e.ny * dy + e.nz * dz) / d;
      if (cr <= 0 || ce <= 0) continue;
      day += (e.a * cr * ce) / (Math.PI * (d2 + 0.8));
    }
    // A little bounce off the pale walls wherever the lamps reach.
    // Daylight with a soft knee: the walls right by an opening are bright, not blown out.
    return [lamp + 0.05, (1.1 * day) / (0.45 + day)];
  }
}

/** Unlit-material triangle soup: position, albedo, baked light (+ world-planar uv for the asphalt). */
class LitSoup {
  pos: number[] = [];
  col: number[] = [];
  lit: number[] = [];
  uv: number[] = [];
  private c = new THREE.Color();
  constructor(private uvs = false) {}
  get empty() {
    return this.pos.length === 0;
  }
  private v(p: P3, l: [number, number]) {
    this.pos.push(p.x, p.y, p.z);
    this.col.push(this.c.r, this.c.g, this.c.b);
    this.lit.push(l[0], l[1]);
    if (this.uvs) this.uv.push(p.x / 8, p.z / 8);
  }
  /** Quad a b c d (a ring, round its edge), turned to face `o`; light per corner. */
  quad(a: P3, b: P3, c: P3, d: P3, col: string | THREE.Color, la: [number, number], lb: [number, number], lc: [number, number], ld: [number, number], o: P3) {
    if (typeof col === "string") this.c.set(col);
    else this.c.copy(col);
    const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z;
    const vx = d.x - a.x, vy = d.y - a.y, vz = d.z - a.z;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const flip = nx * o.x + ny * o.y + nz * o.z < 0;
    const [P, Q] = flip ? [d, b] : [b, d];
    const [lP, lQ] = flip ? [ld, lb] : [lb, ld];
    this.v(a, la);
    this.v(P, lP);
    this.v(c, lc);
    this.v(a, la);
    this.v(c, lc);
    this.v(Q, lQ);
  }
  mesh(mat: THREE.Material, name: string) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute("aLight", new THREE.Float32BufferAttribute(this.lit, 2));
    if (this.uvs) g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mat);
    m.name = name;
    return m;
  }
}

// ---------------------------------------------------------------------------
// The bore's cross-section
// ---------------------------------------------------------------------------

/** Half-profile point: u (out from the axis), v (up from the road), inward normal (nu, nv). */
type PP = [number, number, number, number];
const arch = (deg: number): PP => {
  const a = (deg * Math.PI) / 180;
  return [R * Math.cos(a), SPRING + R * Math.sin(a), -Math.cos(a), -Math.sin(a)];
};
const WALL: PP = [R, WALK.top, -1, 0];
/** The arch: wall foot, sill line, springing, round over to the crown (11 points, 10 segments). */
const NORMAL: PP[] = [WALL, [R, W.sill, -1, 0], [R, SPRING, -1, 0], arch(11.25), arch(22.5), arch(33.75), arch(45), arch(56.25), arch(67.5), arch(78.75), [0, CROWN, 0, -1]];
/** At a gallery: the wall straight up to the openings' head, a soffit back to the arch (same point count). */
const GALLERY: PP[] = [WALL, [R, W.sill, -1, 0], [R, SPRING, -1, 0], [R, (SPRING + W.head) / 2, -1, 0], [R, W.head, -1, 0], [HEAD_U, W.head, 0, -1], arch(45), arch(56.25), arch(67.5), arch(78.75), [0, CROWN, 0, -1]];
/** Segments open onto the valley in a gallery's openings (sill → head). */
const OPEN = new Set([1, 2, 3]);
/** Lining colours per segment: a grey-teal dado, pale tiles to the lamp line, dark sprayed concrete over the crown. */
const LINING = ["#6f7f84", "#e4ded2", "#e4ded2", "#e4ded2", "#dcd5c7", "#bfb7a8", "#57524c", "#57524c", "#57524c", "#57524c"];

const lerpPP = (a: PP, b: PP, k: number): PP => {
  const nu = a[2] + (b[2] - a[2]) * k;
  const nv = a[3] + (b[3] - a[3]) * k;
  const l = Math.hypot(nu, nv) || 1;
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, nu / l, nv / l];
};

type Ring = Frame & { k: [number, number] };

/** Frame at edge distance s (y = road surface; r = (−tz, tx), as edgeFrames). */
function frameOn(L: { xs: ArrayLike<number>; ys: ArrayLike<number>; zs: ArrayLike<number>; count: number; step: number }, s: number): Frame {
  const at = (q: number) => {
    const f = Math.max(0, Math.min(L.count - 1, q / L.step));
    const i = Math.min(L.count - 2, Math.floor(f));
    const t = f - i;
    return [L.xs[i] + (L.xs[i + 1] - L.xs[i]) * t, L.ys[i] + (L.ys[i + 1] - L.ys[i]) * t, L.zs[i] + (L.zs[i + 1] - L.zs[i]) * t];
  };
  const p = at(s);
  const a = at(s - 1);
  const b = at(s + 1);
  const l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
  const tx = (b[0] - a[0]) / l;
  const tz = (b[2] - a[2]) / l;
  return { s, x: p[0], y: p[1], z: p[2], tx, tz, rx: -tz, rz: tx };
}

/** Local point: u across (+ = `side`), v up from the frame's road surface. */
const lp = (f: Frame, side: number, u: number, v: number): P3 => ({ x: f.x + f.rx * u * side, y: f.y + v, z: f.z + f.rz * u * side });

/** A gallery on this edge: its windows' frame, edge distance of its t = 0, the frame side (±1) it opens on, its openings (t ranges). */
type Gallery = { w: RidgeWindow; s0: number; side: number; openings: [number, number][]; piers: number[] };

function galleriesOn(L: { xs: ArrayLike<number>; ys: ArrayLike<number>; zs: ArrayLike<number>; count: number; step: number }): Gallery[] {
  const out: Gallery[] = [];
  for (const w of ridgeWindows(mainlandPadded)) {
    let best = Infinity;
    let s0 = NaN;
    for (let i = 0; i < L.count; i += 1) {
      const r = ridgeWindowAt(w, L.xs[i], L.zs[i]);
      if (Math.abs(r.u) > 3 || Math.abs(r.t) > best) continue;
      best = Math.abs(r.t);
      s0 = i * L.step - r.t;
    }
    if (!(best < L.step * 2)) continue;
    const f = frameOn(L, s0);
    const side = Math.sign(f.rx * w.sx + f.rz * w.sz) || 1;
    const n = Math.max(1, Math.round(w.L / W.bay));
    const piers = Array.from({ length: n + 1 }, (_, j) => (j * w.L) / n);
    const openings = piers.slice(0, -1).map((t, j): [number, number] => [t + W.pier / 2, piers[j + 1] - W.pier / 2]);
    out.push({ w, s0, side, openings, piers });
  }
  return out;
}

/** 0 → 1: how far the gallery profile has eased in at gallery-frame t. */
function galleryEase(g: Gallery, t: number) {
  return Math.max(0, Math.min(1, (t + W.end) / EASE, (g.w.L + W.end - t) / EASE));
}

// ---------------------------------------------------------------------------
// The kit
// ---------------------------------------------------------------------------

export function* ridgeTunnelSteps(ctx: SiteContext, world: World, edgeId: string): KitSteps<KitBuild> {
  const root = new THREE.Group();
  root.name = "ashcrown-tunnel";
  const pace = new Pacer(1);
  const H = (x: number, z: number) => ctx.heightAt(x, z);
  const line = edgeOf(world, edgeId).line;
  const len = (line.count - 1) * line.step;
  const gals = galleriesOn(line);
  const galAt = (s: number, side: number) => gals.find((g) => g.side === side && s > g.s0 - W.end - 0.01 && s < g.s0 + g.w.L + W.end + 0.01) ?? null;

  // Rings: every RING m, plus each gallery's ease points and opening edges.
  const marks = new Set<number>();
  for (let s = 0; s < len - 0.05; s += RING) marks.add(Math.round(s * 1000) / 1000);
  marks.add(len);
  for (const g of gals) {
    const ts = [-W.end, -W.end + EASE, g.w.L + W.end - EASE, g.w.L + W.end, ...g.openings.flat()];
    for (const t of ts) {
      const s = g.s0 + t;
      if ([...marks].every((m) => Math.abs(m - s) > 0.05)) marks.add(s);
    }
  }
  const ss = [...marks].filter((s) => s >= 0 && s <= len).sort((a, b) => a - b);
  const rings: Ring[] = ss.map((s) => {
    const f = frameOn(line, s);
    const k = [1, -1].map((side) => {
      const g = galAt(s, side);
      return g ? galleryEase(g, s - g.s0) : 0;
    }) as [number, number];
    return { ...f, k };
  });
  const sideIdx = (side: number) => (side === 1 ? 0 : 1);

  // --- Light sources ------------------------------------------------------------
  const light = new TunnelLight();
  const b = new Builder();
  const lampParts = new Builder();
  const housings = new LitSoup();
  for (const side of [1, -1]) {
    for (let s = side === 1 ? 6 : 6 + LAMP.every / 2; s < len - 5; s += LAMP.every) {
      const g = galAt(s, side) ?? galAt(s - LAMP.len, side) ?? galAt(s + LAMP.len, side);
      if (g) continue; // the gallery side has the daylight (and its lintel where the lamp would be)
      const f = frameOn(line, s);
      const vA = SPRING + Math.sqrt(R * R - LAMP.u * LAMP.u);
      const nu = -LAMP.u / R;
      const nv = -(vA - SPRING) / R;
      const n = { x: f.rx * side * nu, y: nv, z: f.rz * side * nu };
      const c = lp(f, side, LAMP.u, vA);
      const along = { x: f.tx, y: 0, z: f.tz };
      // Across the arch's tangent (up-and-in).
      const across = { x: n.y * along.z - n.z * along.y, y: n.z * along.x - n.x * along.z, z: n.x * along.y - n.y * along.x };
      const box = (d0: number, d1: number, hw: number, hl: number) => {
        const P = (a: number, w: number, l: number): P3 => ({ x: c.x + n.x * a + across.x * w + along.x * l, y: c.y + n.y * a + across.y * w + along.y * l, z: c.z + n.z * a + across.z * w + along.z * l });
        return { P, d0, d1, hw, hl };
      };
      // Housing (dark, lit by its neighbours only), and the diffuser (glows).
      const h = box(-0.02, 0.12, 0.3, LAMP.len / 2);
      const dim: [number, number] = [0.5, 0];
      const faces: [number, number, number][][] = [
        [[h.d1, -1, -1], [h.d1, 1, -1], [h.d1, 1, 1], [h.d1, -1, 1]],
        [[h.d0, -1, -1], [h.d1, -1, -1], [h.d1, -1, 1], [h.d0, -1, 1]],
        [[h.d0, 1, -1], [h.d1, 1, -1], [h.d1, 1, 1], [h.d0, 1, 1]],
        [[h.d0, -1, -1], [h.d1, -1, -1], [h.d1, 1, -1], [h.d0, 1, -1]],
        [[h.d0, -1, 1], [h.d1, -1, 1], [h.d1, 1, 1], [h.d0, 1, 1]],
      ];
      for (const q of faces) {
        const pts = q.map(([a, w, l]) => h.P(a, w * h.hw, l * h.hl));
        const mx = (pts[0].x + pts[2].x) / 2 - c.x;
        const my = (pts[0].y + pts[2].y) / 2 - c.y;
        const mz = (pts[0].z + pts[2].z) / 2 - c.z;
        housings.quad(pts[0], pts[1], pts[2], pts[3], "#8b8f96", dim, dim, dim, dim, { x: mx, y: my, z: mz });
      }
      const lens = pbox(0.5, 0.05, LAMP.len - 0.16, "#fff3d6", 0, 0, 0);
      const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(across.x, across.y, across.z), new THREE.Vector3(-n.x, -n.y, -n.z), new THREE.Vector3(along.x, along.y, along.z));
      m.setPosition(c.x + n.x * 0.15, c.y + n.y * 0.15, c.z + n.z * 0.15);
      lens.applyMatrix4(m);
      lampParts.glow(lens);
      light.lamps.push({ s, x: c.x + n.x * 0.3, y: c.y + n.y * 0.3, z: c.z + n.z * 0.3, dx: n.x, dy: n.y, dz: n.z });
    }
  }
  // Daylight: the portals' mouths and the galleries' openings, as grids of area samples.
  for (const [s, dir] of [
    [0, 1],
    [len, -1],
  ] as const) {
    const f = frameOn(line, s);
    const pts: [number, number][] = [];
    for (let u = -4.5; u <= 4.51; u += 1.5) for (let v = 0.8; v < CROWN; v += 1.5) if (v < SPRING + Math.sqrt(Math.max(0, R * R - u * u)) - 0.3) pts.push([u, v]);
    const area = 2 * R * SPRING + (Math.PI * R * R) / 2;
    for (const [u, v] of pts) {
      const p = lp(f, 1, u, v);
      light.emitters.push({ s, ...p, nx: f.tx * dir, ny: 0, nz: f.tz * dir, a: area / pts.length });
    }
  }
  for (const g of gals) {
    for (const [ta, tb] of g.openings) {
      const NT = 4;
      const NV = 3;
      for (let i = 0; i < NT; i += 1)
        for (let j = 0; j < NV; j += 1) {
          const t = ta + ((i + 0.5) / NT) * (tb - ta);
          const v = W.sill + ((j + 0.5) / NV) * (W.head - W.sill);
          const q = ridgeWindowPoint(g.w, t, W.wall);
          light.emitters.push({ s: g.s0 + t, x: q.x, y: g.w.ay + g.w.grade * t + v, z: q.z, nx: -q.ox, ny: 0, nz: -q.oz, a: ((tb - ta) * (W.head - W.sill)) / (NT * NV) });
        }
    }
  }
  light.sort();
  const lit = (p: P3, n: P3, s: number) => light.at(p, n.x, n.y, n.z, s);

  // --- Lining, walkways, carriageway --------------------------------------------
  const LINING_LEN = 100;
  const linings: LitSoup[] = [];
  const decks: LitSoup[] = [];
  const paints: LitSoup[] = [];
  const piece = <T>(list: T[], s: number, make: () => T) => (list[Math.floor(s / LINING_LEN)] ??= make());
  const tile = new THREE.Color();
  const kerbW = new THREE.Color("#e6e1d7");
  const kerbR = new THREE.Color("#c4463a");
  const asphalt = new THREE.Color(1, 1, 1);
  const tyre = new THREE.Color(0.9, 0.9, 0.93);
  // Carriageway strips (u0, u1, kind): the route style's edge lines, tyre bands and dashed centre line.
  const strips: [number, number, "a" | "t" | "w" | "c"][] = [];
  {
    const cuts: [number, number, "a" | "t" | "w" | "c"][] = [
      [-WALK.edge, -3.72, "a"],
      [-3.72, -3.44, "w"],
      [-3.44, -2.625, "a"],
      [-2.625, -1.625, "t"],
      [-1.625, -0.125, "a"],
      [-0.125, 0.125, "c"],
      [0.125, 1.625, "a"],
      [1.625, 2.625, "t"],
      [2.625, 3.44, "a"],
      [3.44, 3.72, "w"],
      [3.72, WALK.edge, "a"],
    ];
    for (const [a, c, k] of cuts) {
      const n = Math.max(1, Math.ceil((c - a) / 0.8));
      for (let i = 0; i < n; i += 1) strips.push([a + ((c - a) * i) / n, a + ((c - a) * (i + 1)) / n, k]);
    }
  }
  const UP = { x: 0, y: 1, z: 0 };
  for (let i = 0; i + 1 < rings.length; i += 1) {
    yield* pace.tick();
    const f = rings[i];
    const g = rings[i + 1];
    const sm = (f.s + g.s) / 2;
    const L = piece(linings, sm, () => new LitSoup());
    for (const side of [1, -1]) {
      const kf = f.k[sideIdx(side)];
      const kg = g.k[sideIdx(side)];
      const gal = galAt(sm, side);
      const tm = gal ? sm - gal.s0 : 0;
      const open = !!gal && gal.openings.some(([a, c]) => tm > a && tm < c);
      const pf = NORMAL.map((p, q) => lerpPP(p, GALLERY[q], kf));
      const pg = NORMAL.map((p, q) => lerpPP(p, GALLERY[q], kg));
      for (let q = 0; q + 1 < pf.length; q += 1) {
        if (open && OPEN.has(q)) continue;
        const P = (fr: Frame, pp: PP) => lp(fr, side, pp[0], pp[1]);
        const N = (fr: Frame, pp: PP): P3 => ({ x: fr.rx * side * pp[2], y: pp[3], z: fr.rz * side * pp[2] });
        const A = P(f, pf[q]);
        const B = P(f, pf[q + 1]);
        const C = P(g, pg[q + 1]);
        const D = P(g, pg[q]);
        const nA = N(f, pf[q]);
        const nB = N(f, pf[q + 1]);
        const nC = N(g, pg[q + 1]);
        const nD = N(g, pg[q]);
        // Tiles in courses: every other ring a shade lighter.
        tile.set(LINING[q]).multiplyScalar(i % 2 ? 1 : 0.965);
        L.quad(A, B, C, D, tile, lit(A, nA, f.s), lit(B, nB, f.s), lit(C, nC, g.s), lit(D, nD, g.s), { x: nA.x + nC.x, y: nA.y + nC.y, z: nA.z + nC.z });
      }
      // Walkway: top, and its kerb down to the carriageway.
      const a = lp(f, side, WALK.edge, WALK.top);
      const c = lp(g, side, WALK.edge, WALK.top);
      const d = lp(f, side, R + 0.02, WALK.top);
      const e = lp(g, side, R + 0.02, WALK.top);
      L.quad(a, c, e, d, "#a9a59c", lit(a, UP, f.s), lit(c, UP, g.s), lit(e, UP, g.s), lit(d, UP, f.s), UP);
      const inward = { x: -f.rx * side, y: 0, z: -f.rz * side };
      const a0 = lp(f, side, WALK.edge, 0);
      const c0 = lp(g, side, WALK.edge, 0);
      L.quad(a0, c0, c, a, Math.floor(sm / 2) % 2 ? kerbW : kerbR, lit(a0, inward, f.s), lit(c0, inward, g.s), lit(c, inward, g.s), lit(a, inward, f.s), inward);
    }
    // The carriageway: asphalt strips (world-planar uv, as the network's), paint strips beside them.
    const dash = ((sm % 9) + 9) % 9 < 4.5;
    for (const [u0, u1, kind] of strips) {
      const A = lp(f, 1, u0, DECK);
      const B = lp(f, 1, u1, DECK);
      const C = lp(g, 1, u1, DECK);
      const D = lp(g, 1, u0, DECK);
      const paint = kind === "w" || (kind === "c" && dash);
      const S = paint ? piece(paints, sm, () => new LitSoup()) : piece(decks, sm, () => new LitSoup(true));
      const col = kind === "w" ? "#f2f2ee" : kind === "c" ? (dash ? "#ffd84a" : asphalt) : kind === "t" ? tyre : asphalt;
      S.quad(A, B, C, D, col, lit(A, UP, f.s), lit(B, UP, f.s), lit(C, UP, g.s), lit(D, UP, g.s), UP);
    }
    // The invert under it all (nothing to see through below the road).
    L.quad(lp(f, 1, -R, -0.7), lp(g, 1, -R, -0.7), lp(g, 1, R, -0.7), lp(f, 1, R, -0.7), "#2b2927", [0.1, 0], [0.1, 0], [0.1, 0], [0.1, 0], UP);
  }

  // --- Galleries: the face, the openings' reveals, the ground round them ----------
  const face = new Facets();
  const soffits = new LitSoup();
  const ground = new THREE.Group();
  ground.name = "tunnel-gallery-ground";
  const groundMat = toonVertexColors({ thickness: 0 });
  groundMat.userData.nightLit = true;
  const paint = createPainter(world);
  for (const gal of gals) {
    yield* gallerySteps(gal, H, face, soffits, ground, groundMat, paint, pace);
  }

  // --- Portals ---------------------------------------------------------------------
  const rock = new Facets();
  const ends = [frameOn(line, 0), frameOn(line, len)];
  for (const [fi, flip] of [
    [0, false],
    [1, true],
  ] as const) {
    yield* pace.tick();
    portal(ends[fi], fi, flip, H, rock, b);
  }

  // --- Meshes ------------------------------------------------------------------------
  const mats = litMaterials();
  const add = (m: THREE.Mesh, cast: boolean) => {
    m.castShadow = cast;
    m.receiveShadow = false;
    root.add(m);
  };
  for (const L of linings) {
    if (!L || L.empty) continue;
    yield;
    // The lining is the road's roof for the sun too (riders inside are in its shade).
    add(L.mesh(mats.plain, "tunnel-lining"), true);
  }
  for (const L of decks) {
    if (!L || L.empty) continue;
    yield;
    add(L.mesh(mats.asphalt, "tunnel-deck"), false);
  }
  for (const L of paints) {
    if (!L || L.empty) continue;
    yield;
    add(L.mesh(mats.paint, "tunnel-deck-paint"), false);
  }
  if (!housings.empty) add(housings.mesh(mats.plain, "tunnel-lamp-housings"), false);
  if (!soffits.empty) add(soffits.mesh(mats.plain, "tunnel-gallery-soffits"), true);
  for (const [fc, name] of [
    [rock, "tunnel-portal-rock"],
    [face, "tunnel-gallery-face"],
  ] as const) {
    if (fc.empty) continue;
    yield;
    const m = new THREE.Mesh(yield* fc.geometrySteps(), bakedMaterial());
    m.name = name;
    m.castShadow = true;
    m.receiveShadow = true;
    root.add(m);
  }
  root.add(ground);
  yield;
  yield* b.buildSteps(root);
  yield* lampParts.buildSteps(root, false);
  return kitOf(root);
}

// ---------------------------------------------------------------------------
// A gallery's face, reveals and ground
// ---------------------------------------------------------------------------

function* gallerySteps(
  gal: Gallery,
  H: (x: number, z: number) => number,
  face: Facets,
  soffits: LitSoup,
  group: THREE.Group,
  mat: THREE.Material,
  paint: ReturnType<typeof createPainter>,
  pace: Pacer
): KitSteps<void> {
  const { w } = gal;
  const G = GALLERY_CLIP;
  const T0 = G.t0;
  const T1 = w.L + G.t1;
  const yAt = (t: number) => w.ay + w.grade * t;
  const P = (t: number, u: number, v: number): P3 => {
    const q = ridgeWindowPoint(w, t, u);
    return { x: q.x, y: yAt(t) + v, z: q.z };
  };
  // Stations: t every metre plus the openings' edges and the solid ends; u every metre, the face exactly.
  const tset = new Set<number>();
  for (let t = T0; t < T1; t += 1) tset.add(t);
  tset.add(T1);
  for (const t of [-W.end, w.L + W.end, ...gal.openings.flat()]) tset.add(t);
  const ts = [...tset].sort((a, b) => a - b).filter((t, i, a) => i === 0 || t - a[i - 1] > 0.05);
  const uRoof: number[] = [];
  for (let u = G.u0; u < W.face - 0.3; u += 1) uRoof.push(u);
  uRoof.push(W.face);
  const uGround: number[] = [W.face];
  for (let u = Math.ceil(W.face + 0.3); u < G.u1; u += 1) uGround.push(u);
  uGround.push(G.u1);

  // The hillside with and without the cover, on a 2 m grid (the analytic terrain is dear), interpolated.
  const CT = Math.ceil((T1 - T0) / 2);
  const CU = Math.ceil((G.u1 - G.u0) / 2);
  const bare = new Float32Array((CT + 1) * (CU + 1));
  const cov = new Float32Array((CT + 1) * (CU + 1));
  for (let i = 0; i <= CT; i += 1) {
    yield* pace.tick();
    for (let j = 0; j <= CU; j += 1) {
      const t = Math.min(T1, T0 + i * 2);
      const u = Math.min(G.u1, G.u0 + j * 2);
      const q = ridgeWindowPoint(w, t, u);
      const r = ridgeGround(q.x, q.z, mainlandPadded);
      bare[i * (CU + 1) + j] = r.bare;
      cov[i * (CU + 1) + j] = r.covered;
    }
  }
  const coarse = (A: Float32Array, t: number, u: number) => {
    const fi = Math.max(0, Math.min(CT, (t - T0) / 2));
    const fj = Math.max(0, Math.min(CU, (u - G.u0) / 2));
    const i = Math.min(CT - 1, Math.floor(fi));
    const j = Math.min(CU - 1, Math.floor(fj));
    const a = fi - i;
    const c = fj - j;
    const k = (ii: number, jj: number) => A[ii * (CU + 1) + jj];
    return (k(i, j) * (1 - c) + k(i, j + 1) * c) * (1 - a) + (k(i + 1, j) * (1 - c) + k(i + 1, j + 1) * c) * a;
  };
  /** The ground as the kit draws it: the gallery's design, easing into the drawn ground at the edge. */
  const height = (t: number, u: number, roofSide: boolean) => {
    const y = yAt(t);
    const k = ridgeWindowZone(w, t);
    const covered = coarse(cov, t, u);
    let ideal: number;
    if (roofSide) {
      // Over the bore: the cover, eased down towards the face (a shoulder over the lintel).
      const low = y + W.head + 3.4;
      ideal = covered + Math.min(0, low - covered) * k * smoothstep(-3, W.face, u);
    } else ideal = covered + (Math.min(coarse(bare, t, u), ridgeWindowCut(u, y)) - covered) * k;
    const e = Math.min(t - T0, T1 - t, u - G.u0, G.u1 - u);
    const q = ridgeWindowPoint(w, t, u);
    const drawn = H(q.x, q.z) + PATCH_LIFT;
    return drawn + (ideal - drawn) * smoothstep(G.inset, G.inset + 5, e);
  };

  // Two grids (the roof over the bore up to the face, the ground from the face out), each painted like the terrain.
  const colour = new THREE.Color();
  const kind = [0];
  const tops: number[] = [];
  const foots: number[] = [];
  for (const [us, roofSide] of [
    [uRoof, true],
    [uGround, false],
  ] as const) {
    const nu = us.length;
    const pos = new Float32Array(ts.length * nu * 3);
    for (let i = 0; i < ts.length; i += 1) {
      yield* pace.tick();
      for (let j = 0; j < nu; j += 1) {
        const t = ts[i];
        const u = us[j];
        const q = ridgeWindowPoint(w, t, u);
        const y = height(t, u, roofSide);
        pos.set([q.x, y, q.z], (i * nu + j) * 3);
        if (u === W.face) (roofSide ? tops : foots)[i] = y;
      }
    }
    const idx: number[] = [];
    for (let i = 0; i + 1 < ts.length; i += 1)
      for (let j = 0; j + 1 < nu; j += 1) {
        const a = i * nu + j;
        const c = a + nu;
        idx.push(a, a + 1, c + 1, a, c + 1, c);
      }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    // Facing up: flip if the winding came out downward.
    const nrm = geo.getAttribute("normal") as THREE.BufferAttribute;
    let upSum = 0;
    for (let k = 0; k < nrm.count; k += 1) upSum += nrm.getY(k);
    if (upSum < 0) {
      for (let k = 0; k < idx.length; k += 3) [idx[k + 1], idx[k + 2]] = [idx[k + 2], idx[k + 1]];
      geo.setIndex(idx);
      geo.computeVertexNormals();
    }
    const col = new Float32Array(pos.length);
    for (let k = 0; k < nrm.count; k += 1) {
      paint(pos[k * 3], pos[k * 3 + 2], pos[k * 3 + 1], 1 - Math.abs(nrm.getY(k)), colour, kind);
      col.set([colour.r, colour.g, colour.b], k * 3);
    }
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, mat);
    m.name = roofSide ? "tunnel-gallery-roof" : "tunnel-gallery-ground";
    m.receiveShadow = true;
    group.add(m);
  }

  // The face: from the ground's edge up to the roof's, cut by the openings; dressed stone round them, rock over.
  const out = (t: number) => {
    const q = ridgeWindowPoint(w, t, W.face);
    return { x: q.ox, y: 0, z: q.oz };
  };
  const isOpen = (t: number) => gal.openings.some(([a, c]) => t > a && t < c);
  const rockCols = ["#7a7168", "#70675f", "#847a70"];
  for (let i = 0; i + 1 < ts.length; i += 1) {
    const t0 = ts[i];
    const t1 = ts[i + 1];
    const b0 = foots[i];
    const b1 = foots[i + 1];
    const h0 = tops[i];
    const h1 = tops[i + 1];
    if (h0 - b0 < 0.02 && h1 - b1 < 0.02) continue;
    const o = out((t0 + t1) / 2);
    const solid = t0 > -W.end - 0.01 && t1 < w.L + W.end + 0.01;
    const open = isOpen((t0 + t1) / 2);
    const rock = rockCols[Math.abs(Math.floor((t0 + t1) / 7.3 + 0.5 * hashN(Math.floor((t0 + t1) / 7.3), 5))) % 3];
    // Bands (absolute levels over the road at each end): below the sill course, the piers, the lintel, the rock over.
    const bands: [number, number, string][] = solid
      ? [
          [-99, W.sill - 0.35, "#8f877c"],
          [W.sill - 0.35, W.sill, "#ddd3bf"],
          [W.sill, W.head, open ? "" : i % 2 ? "#cfc4ae" : "#d3c8b2"],
          [W.head, W.head + 1.1, "#ddd3bf"],
          [W.head + 1.1, 99, rock],
        ]
      : [[-99, 99, rock]];
    for (const [v0, v1, c] of bands) {
      if (!c) continue;
      const y0 = yAt(t0);
      const y1 = yAt(t1);
      const lo0 = Math.max(b0, y0 + v0);
      const lo1 = Math.max(b1, y1 + v0);
      const hi0 = Math.min(h0, y0 + v1);
      const hi1 = Math.min(h1, y1 + v1);
      if (hi0 - lo0 < 0.01 && hi1 - lo1 < 0.01) continue;
      const A = P(t0, W.face, lo0 - y0);
      const B = P(t1, W.face, lo1 - y1);
      const C = P(t1, W.face, Math.max(lo1, hi1) - y1);
      const D = P(t0, W.face, Math.max(lo0, hi0) - y0);
      faceTo(face, A, B, C, D, c, o);
    }
  }
  // Reveals: the sill's top, the lintel's soffit, the jambs (in daylight: the kit's lit lining is inside them).
  for (const [ta, tb] of gal.openings) {
    const N = Math.max(1, Math.ceil((tb - ta) / 2));
    for (let k = 0; k < N; k += 1) {
      const t0 = ta + ((tb - ta) * k) / N;
      const t1 = ta + ((tb - ta) * (k + 1)) / N;
      // Reveals in the opening's daylight (not the toon's sun + green ground bounce): skylight, baked like the lining's.
      const sky: [number, number] = [0.05, 0.42];
      soffits.quad(P(t0, W.wall - 0.03, W.sill), P(t1, W.wall - 0.03, W.sill), P(t1, W.face, W.sill), P(t0, W.face, W.sill), "#d6ccb6", [0.05, 0.55], [0.05, 0.55], [0.05, 0.55], [0.05, 0.55], { x: 0, y: 1, z: 0 });
      soffits.quad(P(t0, W.wall - 0.03, W.head), P(t1, W.wall - 0.03, W.head), P(t1, W.face, W.head), P(t0, W.face, W.head), "#d9cfba", sky, sky, sky, sky, { x: 0, y: -1, z: 0 });
    }
    for (const [t, sg] of [
      [ta, 1],
      [tb, -1],
    ] as const) {
      const q = ridgeWindowPoint(w, t, W.face);
      const side: [number, number] = [0.05, 0.36];
      soffits.quad(P(t, W.wall - 0.03, W.sill), P(t, W.face, W.sill), P(t, W.face, W.head), P(t, W.wall - 0.03, W.head), "#cfc4ae", side, side, side, side, { x: q.tx * sg, y: 0, z: q.tz * sg });
    }
  }
}

// ---------------------------------------------------------------------------
// Portals
// ---------------------------------------------------------------------------

/** A portal: the hillside dressed back square round it (a cut rock face), the masonry arch, jambs, cornice, name band. */
function portal(f: Frame, fi: number, flip: boolean, H: (x: number, z: number) => number, rock: Facets, b: Builder) {
  const out = flip ? 1 : -1;
  // Points on the face: u across, v up, w out of the face (towards the approach).
  const fp = (u: number, v: number, w = 0): P3 => ({ x: f.x + f.rx * u + f.tx * out * w, y: f.y + v, z: f.z + f.rz * u + f.tz * out * w });
  const NU = 18;
  const us = Array.from({ length: NU + 1 }, (_, k) => -FACE.half + (2 * FACE.half * k) / NU);
  // Top of the face: over the hillside behind it (it stands proud of the drawn ramp), at least FACE.min.
  const top = us.map((u, k) => {
    const back = fp(u, 0, -FACE.depth);
    const edge = Math.abs(u) / FACE.half;
    return Math.max(FACE.min * (1 - 0.45 * edge * edge), H(back.x, back.z) - f.y + 0.8) + hashN(k, fi) * 0.6;
  });
  const foot = us.map((u) => {
    const p = fp(u, 0, 0.5);
    return Math.min(-0.4, H(p.x, p.z) - f.y - 0.6);
  });
  const arch = (u: number) => (Math.abs(u) >= R + 0.6 ? null : SPRING + Math.sqrt(Math.max(0, (R + 0.6) ** 2 - u * u)));
  const cols = ["#7a7168", "#70675f", "#847a70"];
  const OUTW = { x: f.tx * out, y: 0, z: f.tz * out };
  for (let k = 0; k < NU; k += 1) {
    const u0 = us[k];
    const u1 = us[k + 1];
    const lo0 = arch(u0) ?? foot[k];
    const lo1 = arch(u1) ?? foot[k + 1];
    const jit = (q: number) => 0.35 * hashN(q * 3.1, fi * 7);
    // Front (facing out), and the cap back into the hill.
    const A = fp(u0, lo0, jit(k));
    const B = fp(u1, lo1, jit(k + 1));
    const C = fp(u1, top[k + 1], jit(k + 1) - 0.4);
    const D = fp(u0, top[k], jit(k) - 0.4);
    faceTo(rock, A, B, C, D, cols[(k + fi) % cols.length], OUTW);
    faceTo(rock, D, C, fp(u1, top[k + 1] - 1.2, -FACE.depth), fp(u0, top[k] - 1.2, -FACE.depth), "#6b6259", { x: 0, y: 1, z: 0 });
  }
  for (const [k, sg] of [
    [0, -1],
    [NU, 1],
  ] as const) {
    const u = us[k];
    faceTo(rock, fp(u, foot[k], 0), fp(u, top[k], -0.4), fp(u, top[k] - 1.2, -FACE.depth), fp(u, foot[k], -FACE.depth), "#655d55", { x: f.rx * sg, y: 0, z: f.rz * sg });
  }
  // Wing walls along the approach, either side: the terrain shader clears the drawn ramp over the road
  // for PORTAL_CLIP.out m in front of the portal (render/tunnelClip.ts), out to PORTAL_CLIP.half either
  // side; these retain the cutting there (stepping down with the hillside away from the face).
  const WING = { inner: PORTAL_CLIP.half - 0.05, outer: PORTAL_CLIP.half + 0.75, len: PORTAL_CLIP.out + 0.6, step: 1.5 };
  const wingCols = ["#cfc4ae", "#c6bba5"];
  for (const sg of [-1, 1]) {
    const ws: number[] = [];
    for (let w = 0; w < WING.len; w += WING.step) ws.push(w);
    ws.push(WING.len);
    const topAt = (w: number) => {
      // The hillside just outside the wall (behind it), at least a parapet's height; never above the face.
      const p = fp(sg * (WING.outer + 0.8), 0, w);
      return Math.min(FACE.min, Math.max(0.9, H(p.x, p.z) - f.y + 0.35));
    };
    const BOT = -0.6;
    const tops = ws.map(topAt);
    const IN = { x: -f.rx * sg, y: 0, z: -f.rz * sg };
    const OUTS = { x: f.rx * sg, y: 0, z: f.rz * sg };
    for (let q = 0; q + 1 < ws.length; q += 1) {
      const [w0, w1] = [ws[q], ws[q + 1]];
      const [t0, t1] = [tops[q], tops[q + 1]];
      const col = wingCols[q % 2];
      faceTo(rock, fp(sg * WING.inner, BOT, w0), fp(sg * WING.inner, BOT, w1), fp(sg * WING.inner, t1, w1), fp(sg * WING.inner, t0, w0), col, IN);
      faceTo(rock, fp(sg * WING.outer, BOT, w0), fp(sg * WING.outer, BOT, w1), fp(sg * WING.outer, t1, w1), fp(sg * WING.outer, t0, w0), "#b5aa94", OUTS);
      faceTo(rock, fp(sg * WING.inner, t0, w0), fp(sg * WING.inner, t1, w1), fp(sg * WING.outer, t1, w1), fp(sg * WING.outer, t0, w0), "#ddd2bc", { x: 0, y: 1, z: 0 });
    }
    // The verge between the carriageway's edge and the wall (the terrain is cleared here), and its end.
    const VERGE = 0.035;
    const ve = WING.len + 0.4;
    faceTo(rock, fp(sg * WALK.edge, VERGE, 0), fp(sg * WALK.edge, VERGE, ve), fp(sg * WING.inner, VERGE, ve), fp(sg * WING.inner, VERGE, 0), "#a39b8f", { x: 0, y: 1, z: 0 });
    faceTo(rock, fp(sg * WALK.edge, VERGE, ve), fp(sg * WING.inner, VERGE, ve), fp(sg * WING.inner, BOT, ve), fp(sg * WALK.edge, BOT, ve), "#8d857a", OUTW);
    // The walkway's end in the portal's mouth (closed down to the road).
    faceTo(rock, fp(sg * WALK.edge, 0, 0.02), fp(sg * (R + 0.02), 0, 0.02), fp(sg * (R + 0.02), WALK.top, 0.02), fp(sg * WALK.edge, WALK.top, 0.02), "#a9a59c", OUTW);
    // The wall's end, away from the portal.
    const wl = WING.len;
    const te = tops[tops.length - 1];
    faceTo(rock, fp(sg * WING.inner, BOT, wl), fp(sg * WING.outer, BOT, wl), fp(sg * WING.outer, te, wl), fp(sg * WING.inner, te, wl), "#b5aa94", OUTW);
  }
  // The arch ring (voussoirs, a keystone), between the face and the lining's mouth.
  const fx = f.x + f.tx * out * 0.4;
  const fz = f.z + f.tz * out * 0.4;
  const yaw = Math.atan2(f.tx, f.tz);
  const m = new THREE.Matrix4();
  const X = new THREE.Vector3();
  const Y = new THREE.Vector3();
  const Z = new THREE.Vector3();
  for (let k = 0; k <= 14; k += 1) {
    const a = (k / 14) * Math.PI;
    const ru = Math.cos(a);
    const rv = Math.sin(a);
    const r = R + 0.55;
    const key = k === 7;
    const g = pbox(1.25, key ? 1.6 : 1.1, 1.1, key ? "#efe6d2" : k % 2 ? "#cfc4ae" : "#ddd2bc", 0, -(key ? 1.6 : 1.1) / 2, 0);
    X.set(-Math.sin(a) * f.rx, Math.cos(a), -Math.sin(a) * f.rz).normalize();
    Y.set(ru * f.rx, rv, ru * f.rz).normalize();
    Z.crossVectors(X, Y).normalize();
    m.makeBasis(X, Y, Z).setPosition(fx + f.rx * ru * r, f.y + SPRING + rv * r, fz + f.rz * ru * r);
    g.applyMatrix4(m);
    b.stone(g, 1);
  }
  for (const sg of [-1, 1]) {
    const g = pbox(1.3, SPRING + 0.3, 1.2, "#cfc4ae", 0, -0.3, 0);
    g.rotateY(yaw);
    g.translate(fx + f.rx * sg * (R + 0.55), f.y, fz + f.rz * sg * (R + 0.55));
    b.stone(g, 1);
  }
  // Cornice + name band above the arch.
  const ctop = CROWN + 1.3;
  const g = pbox(2 * (R + 2.4), 1.1, 1.3, "#d9cfba", 0, ctop, 0);
  g.rotateY(yaw);
  g.translate(fx, f.y, fz);
  b.stone(g, 1);
  const band = pbox(7.2, 0.7, 0.2, "#2f3b4f", 0, ctop + 0.2, flip ? 0.72 : -0.72);
  band.rotateY(yaw);
  band.translate(fx, f.y, fz);
  b.vc(band);
}

/** A quad turned to face `o`. */
function faceTo(F: Facets, A: P3, B: P3, C: P3, D: P3, col: string, o: P3) {
  const ux = B.x - A.x, uy = B.y - A.y, uz = B.z - A.z;
  const vx = D.x - A.x, vy = D.y - A.y, vz = D.z - A.z;
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  if (nx * o.x + ny * o.y + nz * o.z < 0) F.quad(A, D, C, B, col);
  else F.quad(A, B, C, D, col);
}

function smoothstep(a: number, b: number, x: number) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
