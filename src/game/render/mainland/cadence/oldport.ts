import * as THREE from "three";
import { createRng } from "../../../core/math";
import { bakedGlowMaterial, bakedMaterial } from "../../props/kit";
import { KitBaker, kitLod, meshStats, type KitLamp } from "../castle/common";
import { nightFactor, trs } from "../plateau/common";
import type { KitSteps } from "../steps";
import type { KitBuild, SiteContext } from "../types";
import { CANAL, LIGHTHOUSE, PORT_CHANNEL, PORT_QUAY_Y, VIEUX_PORT, cityWaterSD, type XZ } from "../../../world/cadenceLayout";
import { MARINA } from "../../../world/terrain/cadence";
import { lighthouse } from "./landmarks";
import { Mesher, shade, type V } from "./mesher";
import { yacht } from "./waterfront";

/**
 * The Vieux Port and the canal (render side of world/cadenceLayout.ts):
 * stone quay walls round all the city's water with a coping and a quay
 * apron at quay level (it covers the terrain lattice's slope behind the
 * wall), bollards, the harbour light on the hairpin's island, a tall ship
 * moored opposite the finish, fishing boats along the finish quay, yachts
 * on pontoons in the north arm, barges along the canal, and the stone
 * bridges carrying the streets over the canal (arch faces, soffit,
 * balustraded parapets, abutments).
 */

/** A road's span over the city's water (the generic deck is hidden; this kit builds a stone bridge). */
export type CanalBridge = { name: string; path: { x: number; y: number; z: number }[]; half: number };
export type OldPortSpec = { seed: number; bridges: CanalBridge[] };
export type OldPortBuild = KitBuild & { lamps: KitLamp[] };

const STONE = "#d9c9a8";
const STONE_DK = "#a8977c";
const COPING = "#efe5d2";
const APRON = "#d8ccb4";
/** Wall top (the coping sits on it), apron level and the wall's foot under water. */
const TOP = PORT_QUAY_Y + 0.1;
const APRON_Y = PORT_QUAY_Y + 0.08;
const FOOT = -3;
const APRON_W = 9;

type Edge = { a: XZ; b: XZ; basin: boolean };

/** Sampled outlines of one primitive (closed or open) → kept wall edges (on the union's boundary). */
function edgesOf(pts: XZ[], closed: boolean, basin: boolean, out: Edge[]) {
  const keep = pts.map(([x, z]) => Math.abs(cityWaterSD(x, z)) < 0.35 && !(x > MARINA.x0 - 1 && x < MARINA.x1 + 1 && z > MARINA.z0 - 1 && z < MARINA.z1 + 1));
  const n = pts.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const j = (i + 1) % n;
    if (keep[i] && keep[j] && Math.hypot(pts[j][0] - pts[i][0], pts[j][1] - pts[i][1]) < 4) out.push({ a: pts[i], b: pts[j], basin });
  }
}

/** Rounded-rect perimeter every ~2 m. */
function roundRectLoop(r: { x0: number; x1: number; z0: number; z1: number }, rad: number): XZ[] {
  const out: XZ[] = [];
  const corners: [number, number, number][] = [
    [r.x1 - rad, r.z0 + rad, -Math.PI / 2],
    [r.x1 - rad, r.z1 - rad, 0],
    [r.x0 + rad, r.z1 - rad, Math.PI / 2],
    [r.x0 + rad, r.z0 + rad, Math.PI],
  ];
  for (let k = 0; k < 4; k++) {
    const [cx, cz, a0] = corners[k];
    for (let i = 0; i <= 8; i++) {
      const a = a0 + (i / 8) * (Math.PI / 2);
      out.push([cx + Math.cos(a) * rad, cz + Math.sin(a) * rad]);
    }
    const [nx, nz] = corners[(k + 1) % 4];
    const ex = cx + Math.cos(a0 + Math.PI / 2) * rad;
    const ez = cz + Math.sin(a0 + Math.PI / 2) * rad;
    const fx = nx + Math.cos(a0 + Math.PI / 2) * rad;
    const fz = nz + Math.sin(a0 + Math.PI / 2) * rad;
    const L = Math.hypot(fx - ex, fz - ez);
    const m = Math.floor(L / 2);
    for (let i = 1; i < m; i++) out.push([ex + ((fx - ex) * i) / m, ez + ((fz - ez) * i) / m]);
  }
  return out;
}

/** A polyline offset by `o` (right of travel), sampled every ~2 m. */
function offsetLine(line: XZ[], o: number): XZ[] {
  const out: XZ[] = [];
  for (let k = 0; k + 1 < line.length; k++) {
    const [ax, az] = line[k];
    const [bx, bz] = line[k + 1];
    const L = Math.hypot(bx - ax, bz - az);
    const nx = -(bz - az) / L;
    const nz = (bx - ax) / L;
    const n = Math.max(1, Math.ceil(L / 2));
    for (let i = k ? 1 : 0; i <= n; i++) {
      const t = i / n;
      out.push([ax + (bx - ax) * t + nx * o, az + (bz - az) * t + nz * o]);
    }
  }
  return out;
}

/** Quad facing up (winding fixed from its normal). */
function upQuad(m: Mesher, a: V, b: V, c: V, d: V, col: string) {
  const ux = b[0] - a[0];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vz = c[2] - a[2];
  if (uz * vx - ux * vz > 0) m.quad(a, b, c, d, col);
  else m.quad(d, c, b, a, col);
}

/** Tall ship along local Z (bow +Z), waterline y 0: black hull with a white band, three masts with yards and furled sails, bowsprit. */
function tallShip(m: Mesher, glow: Mesher) {
  const L = 52;
  const B = 4.6;
  const s0 = m.pos.length;
  const sec = (z: number, w: number, y0: number, y1: number): [V, V, V, V] => [
    [w, y0, z],
    [-w, y0, z],
    [-w * 1.08, y1, z],
    [w * 1.08, y1, z],
  ];
  const zs = [-L / 2, -L / 2 + 4, -10, 8, L / 2 - 8, L / 2 - 2, L / 2];
  const ws = [B * 0.75, B, B, B, B * 0.8, B * 0.45, 0.05];
  for (let k = 0; k + 1 < zs.length; k++) {
    const a = sec(zs[k], ws[k], -2.2, 3.2);
    const b = sec(zs[k + 1], ws[k + 1], -2.2, 3.2 + (k >= 4 ? 0.8 : 0));
    m.quad(a[0], b[0], b[3], a[3], "#1d1f24");
    m.quad(b[1], a[1], a[2], b[2], "#25282e");
    // White band.
    m.quad([a[0][0] * 1.06 + 0.02, 2.0, zs[k]], [b[0][0] * 1.06 + 0.02, 2.0, zs[k + 1]], [b[0][0] * 1.07 + 0.03, 2.5, zs[k + 1]], [a[0][0] * 1.07 + 0.03, 2.5, zs[k]], "#f4f1ea");
    m.quad([-b[0][0] * 1.06 - 0.02, 2.0, zs[k + 1]], [-a[0][0] * 1.06 - 0.02, 2.0, zs[k]], [-a[0][0] * 1.07 - 0.03, 2.5, zs[k]], [-b[0][0] * 1.07 - 0.03, 2.5, zs[k + 1]], "#f4f1ea");
    // Deck.
    m.quad([-ws[k], 2.9, zs[k]], [ws[k], 2.9, zs[k]], [ws[k + 1], 2.9, zs[k + 1]], [-ws[k + 1], 2.9, zs[k + 1]], "#b48a5a");
  }
  m.quad([B * 0.75, -2.2, -L / 2], [-B * 0.75, -2.2, -L / 2], [-B * 0.8, 3.6, -L / 2], [B * 0.8, 3.6, -L / 2], "#2a2d33");
  void s0;
  // Deckhouse, bowsprit.
  m.box(-2, 2, 2.9, 5.0, -20, -12, "#8a5a36", 0b110111, "#6b4a32");
  m.bar([0, 4.2, L / 2 - 1], [0, 7.0, L / 2 + 12], 0.35, "#6b4a32");
  // Masts, yards, furled sails.
  for (const [z, h] of [
    [14, 34],
    [0, 38],
    [-14, 30],
  ] as [number, number][]) {
    m.prism(0, 2.9, z, 0.38, h, 8, "#6b4a32", true, 0.18);
    for (let k = 0; k < 4; k++) {
      const y = 2.9 + h * (0.35 + k * 0.17);
      const w = 9 - k * 1.8;
      m.bar([-w, y, z], [w, y, z], 0.22, "#5a3e2a");
      m.bar([-w * 0.95, y + 0.45, z + 0.1], [w * 0.95, y + 0.45, z + 0.1], 0.7, "#f2ece0");
    }
    // Stays down to the deck.
    m.bar([0, 2.9 + h, z], [0, 3.2, z + 11], 0.05, "#2a2d33");
    for (const s of [-1, 1]) m.bar([0, 2.9 + h * 0.8, z], [s * B, 3.1, z - 2], 0.05, "#2a2d33");
    // Flag on top.
    glow.quad([0.1, 2.9 + h + 0.2, z], [0.1, 2.9 + h + 0.2, z - 2.4], [0.1, 2.9 + h + 1.6, z - 2.4], [0.1, 2.9 + h + 1.6, z], "#e2483d");
  }
  for (let z = -18; z <= 18; z += 6) glow.prism(0, 3.0, z, 0.12, 0.3, 4, "#ffd9a0");
}

/** Small Provençal fishing boat ("pointu") along local Z, waterline y 0. */
function pointu(m: Mesher, hull: string, band: string) {
  const s0 = m.pos.length;
  const L = 3.6;
  m.quad([1.1, -0.3, -L], [1.1, -0.3, L - 1], [1.2, 0.8, L - 0.8], [1.2, 0.8, -L + 0.4], hull);
  m.quad([-1.1, -0.3, L - 1], [-1.1, -0.3, -L], [-1.2, 0.8, -L + 0.4], [-1.2, 0.8, L - 0.8], shade(hull, 0.88));
  m.quad([1.1, -0.3, L - 1], [0, -0.3, L], [0, 1.2, L + 0.6], [1.2, 0.8, L - 0.8], hull);
  m.quad([0, -0.3, L], [-1.1, -0.3, L - 1], [-1.2, 0.8, L - 0.8], [0, 1.2, L + 0.6], shade(hull, 0.88));
  m.quad([1.1, -0.3, -L], [0, -0.3, -L - 1], [0, 1.2, -L - 1.6], [1.2, 0.8, -L + 0.4], hull);
  m.quad([0, -0.3, -L - 1], [-1.1, -0.3, -L], [-1.2, 0.8, -L + 0.4], [0, 1.2, -L - 1.6], shade(hull, 0.88));
  m.flip(s0);
  m.quad([-1.2, 0.7, -L + 0.4], [1.2, 0.7, -L + 0.4], [1.2, 0.7, L - 0.8], [-1.2, 0.7, L - 0.8], "#c9a56a");
  m.box(-1.23, 1.23, 0.55, 0.8, -L + 0.4, L - 0.8, band, 0b000011);
  m.box(-0.6, 0.6, 0.7, 1.7, -1.5, 0.2, "#f4f1ea", 0b110111, "#2f6fd0");
}

export function* oldPortSteps(ctx: SiteContext, spec: OldPortSpec): KitSteps<OldPortBuild> {
  const rng = createRng(spec.seed);
  const baker = new KitBaker(900, 900);
  const lamps: KitLamp[] = [];
  const H = ctx.heightAt;
  const walls = new Mesher();
  const detail = new Mesher();
  const glow = new Mesher();

  // --- Outlines (on the water's union boundary).
  const edges: Edge[] = [];
  for (const r of VIEUX_PORT.rects) edgesOf(roundRectLoop(r, VIEUX_PORT.round), true, true, edges);
  edgesOf(offsetLine(PORT_CHANNEL.line, PORT_CHANNEL.half), false, true, edges);
  edgesOf(offsetLine(PORT_CHANNEL.line, -PORT_CHANNEL.half), false, true, edges);
  edgesOf(offsetLine(CANAL.line, CANAL.half), false, false, edges);
  edgesOf(offsetLine(CANAL.line, -CANAL.half), false, false, edges);
  {
    const h = CANAL.head;
    const ring: XZ[] = [];
    for (let i = 0; i < 64; i++) ring.push([h.x + Math.cos((i / 64) * Math.PI * 2) * h.r, h.z + Math.sin((i / 64) * Math.PI * 2) * h.r]);
    edgesOf(ring, true, false, edges);
  }
  yield;

  // --- Walls, coping, apron, bollards.
  let bollardAcc = 0;
  for (const e of edges) {
    const [ax, az] = e.a;
    const [bx, bz] = e.b;
    const mx = (ax + bx) / 2;
    const mz = (az + bz) / 2;
    // Land side: up the water's distance field.
    const g = 0.5;
    let nx = cityWaterSD(mx + g, mz) - cityWaterSD(mx - g, mz);
    let nz = cityWaterSD(mx, mz + g) - cityWaterSD(mx, mz - g);
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl;
    nz /= nl;
    // Face the water: the quad faces right of a → b, so order the ends so that right = −n.
    const dx = bx - ax;
    const dz = bz - az;
    const rightIsWater = -dz * nx + dx * nz < 0;
    const [p, q] = rightIsWater ? [e.a, e.b] : [e.b, e.a];
    // 2 cm out into the water: the city's paving skirt comes down the same edge (flush, they'd z-fight).
    const ox = -nx * 0.02;
    const oz = -nz * 0.02;
    walls.quad([p[0] + ox, FOOT, p[1] + oz], [q[0] + ox, FOOT, q[1] + oz], [q[0] + ox, TOP, q[1] + oz], [p[0] + ox, TOP, p[1] + oz], (Math.floor(mx / 3) + Math.floor(mz / 3)) % 2 ? STONE : shade(STONE, 0.95));
    // Coping (a slab on the wall head, lipping over the water a little).
    const c0: V = [p[0] - nx * 0.25, TOP + 0.16, p[1] - nz * 0.25];
    const c1: V = [q[0] - nx * 0.25, TOP + 0.16, q[1] - nz * 0.25];
    const c2: V = [q[0] + nx * 0.75, TOP + 0.16, q[1] + nz * 0.75];
    const c3: V = [p[0] + nx * 0.75, TOP + 0.16, p[1] + nz * 0.75];
    upQuad(walls, c0, c1, c2, c3, COPING);
    walls.quad([p[0] - nx * 0.25, TOP - 0.1, p[1] - nz * 0.25], [q[0] - nx * 0.25, TOP - 0.1, q[1] - nz * 0.25], c1, c0, STONE_DK);
    // Apron (quay level, covers the lattice's slope down to the wall).
    upQuad(walls, [p[0] + nx * 0.7, APRON_Y, p[1] + nz * 0.7], [q[0] + nx * 0.7, APRON_Y, q[1] + nz * 0.7], [q[0] + nx * APRON_W, APRON_Y, q[1] + nz * APRON_W], [p[0] + nx * APRON_W, APRON_Y, p[1] + nz * APRON_W], APRON);
    // Bollards (port only).
    if (e.basin) {
      bollardAcc += Math.hypot(dx, dz);
      if (bollardAcc > 9) {
        bollardAcc = 0;
        detail.prism(mx + nx * 1.1, APRON_Y, mz + nz * 1.1, 0.22, 0.55, 8, "#24272d", true, 0.28);
      }
    }
  }
  baker.geo(walls.geometry(), undefined, "solid", bakedMaterial(), false);
  yield;

  // --- Harbour light on the hairpin's island.
  {
    const m = new Mesher();
    const gl = new Mesher();
    const y = H(LIGHTHOUSE.x, LIGHTHOUSE.z) + 0.05;
    // Round island: grass + a kerb.
    m.prism(0, -0.4, 0, 9.4, 0.62, 24, "#b5aea2");
    m.prism(0, 0.22, 0, 9.0, 0.02, 24, "#7fae5a");
    const top = lighthouse(m, gl, LIGHTHOUSE.r, LIGHTHOUSE.h);
    const M = trs(LIGHTHOUSE.x, y, LIGHTHOUSE.z, 0);
    baker.geo(m.geometry(M), undefined, "solid");
    baker.geo(gl.geometry(M), undefined, "solid", bakedGlowMaterial(), false);
    lamps.push({ id: "cadence-lighthouse", x: LIGHTHOUSE.x, y, z: LIGHTHOUSE.z, yaw: 0, head: { x: LIGHTHOUSE.x, y: y + top, z: LIGHTHOUSE.z }, range: 34, intensity: 3.2 });
  }
  yield;

  // --- Tall ship on the east quay, opposite the finish.
  {
    const m = new Mesher();
    const gl = new Mesher();
    tallShip(m, gl);
    const B = VIEUX_PORT.rects[0];
    const M = trs(B.x1 - 9, 0, -7420, Math.PI);
    baker.geo(m.geometry(M), undefined, "solid");
    baker.geo(gl.geometry(M), undefined, "solid", bakedGlowMaterial(), false);
  }
  // Fishing boats along the finish quay (moored stern-to the wall? — alongside, bows north).
  {
    const m = new Mesher();
    const HULLS = ["#2f6fd0", "#e2483d", "#f4f1ea", "#2aa69a", "#f6c945", "#3b8f6a"];
    const BANDS = ["#f6c945", "#f4f1ea", "#e2483d", "#1f2a44"];
    const x = VIEUX_PORT.quayX + 3.2;
    for (let z = -7600; z < -7270; z += 9 + rng() * 6) {
      if (rng() < 0.25) continue;
      const b = new Mesher();
      pointu(b, HULLS[Math.floor(rng() * HULLS.length)], BANDS[Math.floor(rng() * BANDS.length)]);
      const g = b.geometry(trs(x + (rng() - 0.5) * 0.6, 0.05, z, Math.PI + (rng() - 0.5) * 0.08));
      baker.geo(g, undefined, "detail");
    }
    // A pontoon row in the north arm with yachts either side.
    const R = VIEUX_PORT.rects[1];
    for (let px = R.x0 + 90; px < R.x1 - 30; px += 46) {
      const z0 = R.z0 + 6;
      const z1 = R.z1 - 30;
      m.box(px - 1.4, px + 1.4, 0.2, 0.6, z0, z1, "#9a7a56", 0b110111);
      for (let z = z0 + 6; z < z1 - 4; z += 6.5) {
        for (const s of [-1, 1]) {
          if (rng() < 0.2) continue;
          const b = new Mesher();
          yacht(b, ["#f4f1ea", "#f4f1ea", "#1f2a44", "#d9e4ea", "#8b2f4b"][Math.floor(rng() * 5)], rng() < 0.7 ? 9 + rng() * 6 : 0);
          baker.geo(b.geometry(trs(px + s * 8, 0.1, z, s > 0 ? Math.PI / 2 : -Math.PI / 2)), undefined, "detail");
        }
      }
    }
    if (!m.isEmpty()) baker.geo(m.geometry(), undefined, "solid");
  }
  yield;

  // --- Barges along the canal (moored against the walls).
  {
    for (let x = CANAL.line[0][0] + 60; x < 9540; x += 70 + rng() * 60) {
      if (rng() < 0.35) continue;
      const z = canalAt(x);
      const s = rng() < 0.5 ? -1 : 1;
      const zz = z + s * (CANAL.half - 2.6);
      if (cityWaterSD(x - 12, zz) > -1.5 || cityWaterSD(x + 12, zz) > -1.5) continue;
      const m = new Mesher();
      barge(m, ["#2f5a4f", "#8b2f4b", "#26406e", "#7a4b2a"][Math.floor(rng() * 4)]);
      baker.geo(m.geometry(trs(x, 0.05, zz, Math.PI / 2)), undefined, "detail");
    }
  }
  // --- Stone bridges over the canal (the streets' generic decks are hidden).
  for (const b of spec.bridges) {
    const m = new Mesher();
    stoneBridge(m, b, H);
    baker.geo(m.geometry(), undefined, "solid");
  }
  if (!detail.isEmpty()) baker.geo(detail.geometry(), undefined, "detail", bakedMaterial(), false);
  if (!glow.isEmpty()) baker.geo(glow.geometry(), undefined, "solid", bakedGlowMaterial(), false);
  yield;

  const built = yield* baker.buildSteps("cadence-oldport");
  const root = built.root;
  const lod = kitLod(built, 420, 9999);
  const stats = meshStats(root);
  return {
    object: root,
    update: (_t, camera) => {
      lod(camera);
      void nightFactor;
    },
    dispose() {
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.geometry.dispose();
      });
    },
    stats,
    lamps,
  };
}

function canalAt(x: number) {
  const L = CANAL.line;
  for (let i = 0; i + 1 < L.length; i++) if (x <= L[i + 1][0]) return L[i][1] + ((L[i + 1][1] - L[i][1]) * (x - L[i][0])) / (L[i + 1][0] - L[i][0]);
  return L[L.length - 1][1];
}

/** Canal barge (péniche) along local Z, ~22 m, waterline y 0. */
function barge(m: Mesher, hull: string) {
  m.box(-2.4, 2.4, -0.8, 1.2, -11, 11, hull, 0b111111, "#3a3f46");
  m.box(-2.45, 2.45, 0.9, 1.15, -11.05, 11.05, "#f4f1ea", 0b110011);
  m.box(-1.6, 1.6, 1.2, 3.2, -10, -5, "#f4f1ea", 0b110111, hull);
  m.box(-1.9, 1.9, 1.2, 1.9, -4, 9, "#4a3a2a", 0b110111);
  for (let z = -3; z < 9; z += 2.6) m.cbox(1.2, 1.9, z, 0.6, 0.45, 0.6, ["#e2483d", "#f6c945", "#6aa84f"][Math.abs(Math.round(z)) % 3]);
}

/**
 * Stone bridge under a road span: fascia faces from the deck down to an
 * arch over the water (springing from the quay walls), the arch's soffit,
 * balustraded parapets on both sides and abutment faces down into the banks.
 */
function stoneBridge(m: Mesher, b: CanalBridge, H: (x: number, z: number) => number) {
  const P = b.path;
  const n = P.length;
  if (n < 2) return;
  const half = b.half + 0.45;
  // Where the water is under the centreline (the arch's springings).
  let ia = -1;
  let ib = -1;
  for (let i = 0; i < n; i++) {
    if (cityWaterSD(P[i].x, P[i].z) < 0.5) {
      if (ia < 0) ia = i;
      ib = i;
    }
  }
  const tan = (i: number) => {
    const a = P[Math.max(0, i - 1)];
    const c = P[Math.min(n - 1, i + 1)];
    const l = Math.hypot(c.x - a.x, c.z - a.z) || 1;
    return [(c.x - a.x) / l, (c.z - a.z) / l];
  };
  const bottom = (i: number) => {
    const p = P[i];
    if (ia < 0 || i < ia || i > ib) return H(p.x, p.z) - 0.6;
    const t = ib > ia ? (i - ia) / (ib - ia) : 0.5;
    const crown = Math.min(p.y - 1.1, TOP + 1.2);
    return TOP - 0.6 + (crown - (TOP - 0.6)) * Math.sin(Math.PI * t) ** 0.6;
  };
  for (let i = 0; i + 1 < n; i++) {
    const a = P[i];
    const c = P[i + 1];
    const [tax, taz] = tan(i);
    const [tcx, tcz] = tan(i + 1);
    const ba = bottom(i);
    const bc = bottom(i + 1);
    for (const side of [1, -1]) {
      const o = half * side;
      const ax = a.x - taz * o;
      const az = a.z + tax * o;
      const cx = c.x - tcz * o;
      const cz = c.z + tcx * o;
      // Fascia (faces outwards: right of travel for side +1).
      const f0: V = [ax, ba, az];
      const f1: V = [cx, bc, cz];
      const f2: V = [cx, c.y - 0.02, cz];
      const f3: V = [ax, a.y - 0.02, az];
      if (side > 0) m.quad(f1, f0, f3, f2, STONE);
      else m.quad(f0, f1, f2, f3, STONE);
      // Arch ring (a darker band just above the intrados).
      if (i >= ia && i < ib) {
        const r0: V = [ax - taz * side * 0.02, ba, az + tax * side * 0.02];
        const r1: V = [cx - tcz * side * 0.02, bc, cz + tcx * side * 0.02];
        const r2: V = [r1[0], bc + 0.6, r1[2]];
        const r3: V = [r0[0], ba + 0.6, r0[2]];
        if (side > 0) m.quad(r1, r0, r3, r2, STONE_DK);
        else m.quad(r0, r1, r2, r3, STONE_DK);
      }
      // Balustraded parapet: plinth, balusters, a handrail.
      const px = a.x - taz * (half - 0.25) * side;
      const pz = a.z + tax * (half - 0.25) * side;
      const qx = c.x - tcz * (half - 0.25) * side;
      const qz = c.z + tcx * (half - 0.25) * side;
      const beam = (y0: number, y1: number, w: number, col: string) => {
        const nx = -(qz - pz);
        const nz = qx - px;
        const l = Math.hypot(nx, nz) || 1;
        const ux = (nx / l) * w;
        const uz = (nz / l) * w;
        const ya = a.y;
        const yc = c.y;
        m.quad([px + ux, ya + y0, pz + uz], [qx + ux, yc + y0, qz + uz], [qx + ux, yc + y1, qz + uz], [px + ux, ya + y1, pz + uz], col);
        m.quad([qx - ux, yc + y0, qz - uz], [px - ux, ya + y0, pz - uz], [px - ux, ya + y1, pz - uz], [qx - ux, yc + y1, qz - uz], col);
        m.quad([px - ux, ya + y1, pz - uz], [px + ux, ya + y1, pz + uz], [qx + ux, yc + y1, qz + uz], [qx - ux, yc + y1, qz - uz], col);
      };
      beam(-0.05, 0.28, 0.24, STONE_DK);
      beam(0.85, 1.02, 0.26, COPING);
      for (const t of [0.25, 0.75]) {
        const x = px + (qx - px) * t;
        const z = pz + (qz - pz) * t;
        const y = a.y + (c.y - a.y) * t;
        m.prism(x, y + 0.28, z, 0.11, 0.57, 6, COPING, false, 0.07);
      }
    }
    // Soffit under the arch (faces down).
    if (i >= ia && i < ib) {
      const pa: V = [a.x - taz * half, ba, a.z + tax * half];
      const pb: V = [c.x - tcz * half, bc, c.z + tcx * half];
      const pc: V = [c.x + tcz * half, bc, c.z - tcx * half];
      const pd: V = [a.x + taz * half, ba, a.z - tax * half];
      const ux = pb[0] - pa[0];
      const uz = pb[2] - pa[2];
      const vx = pc[0] - pa[0];
      const vz = pc[2] - pa[2];
      if (uz * vx - ux * vz < 0) m.quad(pa, pb, pc, pd, shade(STONE, 0.7));
      else m.quad(pd, pc, pb, pa, shade(STONE, 0.7));
    }
  }
}
