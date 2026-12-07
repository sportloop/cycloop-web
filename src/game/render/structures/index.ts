import * as THREE from "three";
import { createRng } from "../../core/math";
import { ROAD_WIDTH, SEA_LEVEL, WORLD_SEED, type World } from "../../world/island";
import { isOnTrafficCorridor } from "../../world/traffic";
import type { Animated } from "../scenery";
import { at, mergeParts, paint, paintBy, textGeometry, textWidth, type Geo } from "../props/countryside-geo";
import { FLOWERS, PAL, PROP_ENV, bakedMaterial, pbox, pcyl, pick, rbox } from "../props/kit";
import { createSurfaceSampler } from "../props/surface";

/**
 * Harbour village (terraced rows of pastel houses, shops with awnings and
 * signs, balconies, flower boxes, chimneys) and the wind farm.
 *
 * The layout is a pure function of the world (`planVillage`) so placement can
 * keep props out of the houses and the smoke system can find the chimneys.
 * All houses are vertex-coloured and merged into a few chunked meshes.
 */

const WALLS = ["#f4efe6", "#f3e3c3", "#f6d7b0", "#e8eef2", "#f2cfc4", "#d9e7d0", "#fbe6a2", "#cfe3ef", "#f7c9a8"];
const ROOFS: [string, string][] = [
  ["#c4553b", "#a9432f"],
  ["#d0673f", "#b5502f"],
  ["#b9472f", "#9c3a27"],
  ["#4f6f8f", "#3f5a75"],
  ["#c9783f", "#ad6233"],
];
const SHUTTERS = ["#2f6f9f", "#3b8f6a", "#2a5b8a", "#8a3b3b", "#5aa0b8", "#d08a2f", "#6b8f3a"];
const TRIMS = ["#fbf8f1", "#efe4cf", "#e6d6b8"];
const SHOPS: { text: string; board: string; ink: string; awning: [string, string] }[] = [
  { text: "CAFE", board: "#2f5a4f", ink: "#fbe6a2", awning: [PAL.green, PAL.white] },
  { text: "BAR", board: "#26406e", ink: "#ffffff", awning: [PAL.blue, PAL.white] },
  { text: "FISH", board: "#2aa69a", ink: "#ffffff", awning: [PAL.teal, PAL.cream] },
  { text: "BAKERY", board: "#7a4b2a", ink: "#fbe6a2", awning: [PAL.orange, PAL.cream] },
  { text: "GELATO", board: "#f27ba6", ink: "#ffffff", awning: [PAL.pink, PAL.white] },
  { text: "BIKES", board: "#e2483d", ink: "#ffffff", awning: [PAL.red, PAL.white] },
  { text: "PIZZA", board: "#b9472f", ink: "#fbe6a2", awning: [PAL.red, PAL.cream] },
];

const FH = 2.8; // floor height

export type HouseSpec = {
  w: number;
  d: number;
  floors: number;
  extra: number;
  wall: string;
  trim: string;
  roof: [string, string];
  shutter: string;
  roofType: "gable" | "hip" | "flat";
  shop: (typeof SHOPS)[number] | null;
  balcony: boolean;
  flowers: number;
  chimney: number; // -1 none, else side (-1 | 1) encoded as 0 / 1
  doorX: number;
  seed: number;
};

export type HousePlan = {
  spec: HouseSpec;
  x: number;
  z: number;
  /** Floor level (world y). */
  y: number;
  /** Lowest terrain under the footprint. */
  low: number;
  rot: number;
  chimney: THREE.Vector3 | null;
};

// ---------------------------------------------------------------- house geometry

function windowGeo(parts: Geo[], spec: HouseSpec, x: number, y: number, z: number, tall: boolean, rng: () => number) {
  const ww = 0.95;
  const wh = tall ? 2.1 : 1.3;
  const glassA = new THREE.Color(PAL.glass);
  const glassB = new THREE.Color(PAL.glassLight);
  parts.push(pbox(ww + 0.2, wh + 0.2, 0.1, spec.trim, x, y - 0.1, z + 0.02));
  const glass = new THREE.BoxGeometry(ww - 0.06, wh - 0.06, 0.1);
  parts.push(
    paintBy(at(glass, x, y + wh / 2, z + 0.05), (p, _n, out) => {
      const t = (p.x - x) / ww + (p.y - y) / wh;
      out.copy(glassA).lerp(glassB, t > 0.9 ? 0.55 : 0.05);
    })
  );
  // Mullions.
  parts.push(pbox(0.06, wh - 0.06, 0.06, spec.trim, x, y + 0.03, z + 0.1));
  parts.push(pbox(ww - 0.06, 0.06, 0.06, spec.trim, x, y + wh * 0.62, z + 0.1));
  // Open shutters.
  for (const s of [-1, 1]) {
    parts.push(pbox(0.46, wh, 0.07, spec.shutter, x + s * (ww / 2 + 0.36), y, z + 0.06));
    parts.push(pbox(0.36, 0.05, 0.03, shade(spec.shutter, 0.75), x + s * (ww / 2 + 0.36), y + wh * 0.5, z + 0.1));
  }
  if (!tall) {
    parts.push(pbox(ww + 0.34, 0.08, 0.26, spec.trim, x, y - 0.14, z + 0.1));
    if (rng() < spec.flowers) {
      parts.push(rbox(ww + 0.1, 0.24, 0.26, pick(rng, [PAL.terracotta, "#8a5a34", spec.shutter]), x, y - 0.4, z + 0.18, 0.04));
      parts.push(paint(at(new THREE.IcosahedronGeometry(0.2, 0).scale(2.6, 0.7, 0.8), x, y - 0.12, z + 0.2), PAL.leaf));
      const col = pick(rng, FLOWERS);
      for (let i = 0; i < 5; i++) {
        parts.push(paint(at(new THREE.IcosahedronGeometry(0.075, 0), x - 0.4 + i * 0.2, y - 0.02 + (i % 2) * 0.06, z + 0.24 + (i % 2) * 0.04), col));
      }
      // Trailing ivy.
      parts.push(paint(at(new THREE.IcosahedronGeometry(0.1, 0).scale(1, 2.2, 0.7), x + 0.35, y - 0.55, z + 0.3), PAL.leafLight));
    }
  }
}

function shade(hex: string, k: number) {
  return "#" + new THREE.Color(hex).multiplyScalar(k).getHexString();
}

/** House in local space: footprint centred on the origin, floor at y = 0, front facing +Z. */
export function houseGeometry(spec: HouseSpec, foundationDepth: number): { geo: Geo; chimney: THREE.Vector3 | null } {
  const rng = createRng(spec.seed);
  const parts: Geo[] = [];
  const { w, d } = spec;
  const H = spec.floors * FH + spec.extra;
  const fz = d / 2;

  // Foundation down to the lowest terrain point + stone base band.
  parts.push(pbox(w + 0.24, foundationDepth + 0.45, d + 0.24, PAL.stoneDark, 0, -foundationDepth, 0));
  // Walls (ground floor of shops a little darker).
  parts.push(pbox(w, H, d, spec.wall, 0, 0, 0));
  if (spec.shop) parts.push(pbox(w + 0.06, FH - 0.1, d + 0.06, shade(spec.wall, 0.9), 0, 0.4, 0));
  // Corner quoins + floor band + cornice.
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push(pbox(0.3, H - 0.4, 0.3, spec.trim, sx * w / 2, 0.4, sz * d / 2));
  if (spec.floors > 1) parts.push(pbox(w + 0.12, 0.14, d + 0.12, spec.trim, 0, FH - 0.05, 0));
  parts.push(rbox(w + 0.36, 0.24, d + 0.36, spec.trim, 0, H - 0.12, 0, 0.06));

  // Door.
  const dx = spec.doorX;
  parts.push(pbox(1.36, 2.42, 0.12, spec.trim, dx, 0, fz + 0.02));
  parts.push(
    paintBy(at(new THREE.BoxGeometry(1.08, 2.2, 0.1), dx, 1.1, fz + 0.06), (p, _n, out) => {
      out.set(spec.shutter).multiplyScalar(p.y > 1.7 ? 1.08 : 0.88);
    })
  );
  parts.push(pbox(0.07, 0.07, 0.08, PAL.yellow, dx + 0.36, 1.05, fz + 0.12));
  parts.push(rbox(1.7, 0.18, 0.7, PAL.stone, dx, -0.12, fz + 0.32, 0.04)); // step
  parts.push(pbox(1.6, 0.08, 0.5, spec.trim, dx, 2.5, fz + 0.24)); // canopy
  parts.push(pcyl(0.08, 0.1, 0.22, PAL.yellow, dx + 0.85, 2.0, fz + 0.15, 6)); // lamp

  // Ground floor: shop front or windows.
  const nWin = Math.max(1, Math.floor((w - 1.4) / 2.3));
  const slots: number[] = [];
  for (let i = 0; i < nWin + 1; i++) slots.push(-w / 2 + ((i + 0.5) * w) / (nWin + 1));
  if (spec.shop) {
    const sw = Math.min(w - 2.4, 3.2);
    const sx = dx > 0 ? dx - 0.9 - sw / 2 - 0.2 : dx + 0.9 + sw / 2 + 0.2;
    parts.push(pbox(sw + 0.24, 1.9, 0.12, spec.trim, sx, 0.4, fz + 0.02));
    parts.push(pbox(sw, 1.7, 0.12, PAL.glass, sx, 0.5, fz + 0.06));
    parts.push(pbox(sw, 0.1, 0.1, PAL.glassLight, sx, 1.75, fz + 0.1));
    parts.push(pbox(sw + 0.3, 0.4, 0.3, shade(spec.wall, 0.75), sx, 0, fz + 0.05)); // stall base
    // Goods in the window.
    for (let i = 0; i < 4; i++) parts.push(paint(at(new THREE.IcosahedronGeometry(0.16, 0), sx - sw / 2 + 0.4 + i * (sw - 0.8) / 3, 0.75, fz + 0.12), pick(rng, FLOWERS)));
    // Striped awning.
    const [a, b] = spec.shop.awning;
    const n = Math.max(6, Math.round(w / 0.6));
    const aw = w - 0.3;
    for (let i = 0; i < n; i++) {
      const g = new THREE.BoxGeometry(aw / n + 0.002, 0.06, 1.5);
      g.rotateX(0.42);
      parts.push(paint(at(g, -aw / 2 + (i + 0.5) * (aw / n), 2.68, fz + 0.7 + (i % 2) * 0.004), i % 2 ? b : a));
      const v = new THREE.BoxGeometry(aw / n + 0.002, 0.26, 0.05);
      parts.push(paint(at(v, -aw / 2 + (i + 0.5) * (aw / n), 2.24, fz + 1.38), i % 2 ? b : a));
    }
    // Sign board with lettering.
    const tw = textWidth(spec.shop.text, 0.34) + 0.6;
    parts.push(rbox(tw, 0.62, 0.12, spec.shop.board, 0, 3.0, fz + 0.04, 0.05));
    parts.push(at(textGeometry(spec.shop.text, 0.34, spec.shop.ink, 0.5), 0, 3.14, fz + 0.111));
  } else {
    for (const x of slots) if (Math.abs(x - dx) > 1.3) windowGeo(parts, spec, x, 1.0, fz, false, rng);
  }

  // Upper floors.
  for (let f = 1; f < spec.floors; f++) {
    const y = f * FH + 0.75;
    const balconyHere = spec.balcony && f === 1;
    for (const x of slots) {
      const centre = Math.abs(x) < w / 4 + 0.2;
      windowGeo(parts, spec, x, balconyHere && centre ? f * FH + 0.1 : y, fz, balconyHere && centre, rng);
    }
    if (balconyHere) {
      const bw = Math.min(w - 1.2, 3.2);
      const by = f * FH;
      parts.push(rbox(bw, 0.16, 0.95, spec.trim, 0, by - 0.08, fz + 0.45, 0.04));
      parts.push(pbox(bw, 0.07, 0.07, PAL.iron, 0, by + 0.92, fz + 0.88));
      parts.push(pbox(bw, 0.05, 0.05, PAL.iron, 0, by + 0.2, fz + 0.88));
      for (const s of [-1, 1]) parts.push(pbox(0.07, 0.07, 0.9, PAL.iron, s * bw / 2, by + 0.92, fz + 0.45));
      const nb = Math.round(bw / 0.22);
      for (let i = 0; i <= nb; i++) parts.push(pbox(0.035, 0.92, 0.035, PAL.iron, -bw / 2 + (i * bw) / nb, by, fz + 0.88));
      for (const s of [-1, 1]) {
        parts.push(pcyl(0.16, 0.12, 0.3, PAL.terracotta, s * (bw / 2 - 0.3), by + 0.08, fz + 0.6, 8));
        parts.push(paint(at(new THREE.IcosahedronGeometry(0.24, 0), s * (bw / 2 - 0.3), by + 0.5, fz + 0.6), PAL.leafLight));
        parts.push(paint(at(new THREE.IcosahedronGeometry(0.08, 0), s * (bw / 2 - 0.3) + 0.1, by + 0.66, fz + 0.72), pick(rng, FLOWERS)));
      }
    }
  }

  // Side windows (small) on each floor.
  for (let f = 0; f < spec.floors; f++) {
    for (const s of [-1, 1]) {
      const g = new THREE.BoxGeometry(0.12, 0.9, 0.7);
      parts.push(paint(at(g, s * (w / 2 + 0.02), f * FH + 1.5, -d * 0.1), spec.trim));
      const gl = new THREE.BoxGeometry(0.12, 0.7, 0.5);
      parts.push(paint(at(gl, s * (w / 2 + 0.05), f * FH + 1.5, -d * 0.1), PAL.glass));
    }
  }

  // Roof.
  let chimney: THREE.Vector3 | null = null;
  const [roofA, roofB] = spec.roof;
  if (spec.roofType === "flat") {
    for (const sx of [-1, 1]) parts.push(pbox(0.25, 0.55, d + 0.36, spec.trim, sx * (w / 2 + 0.05), H + 0.1, 0));
    parts.push(pbox(w + 0.36, 0.55, 0.25, spec.trim, 0, H + 0.1, fz + 0.05));
    parts.push(pbox(w + 0.36, 0.55, 0.25, spec.trim, 0, H + 0.1, -fz - 0.05));
    parts.push(pbox(w - 0.1, 0.06, d - 0.1, "#d8cbb5", 0, H + 0.1, 0));
    // Roof terrace: pergola + plants or a water tank.
    if (rng() < 0.5) {
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push(pbox(0.1, 2.0, 0.1, PAL.wood, sx * (w / 2 - 0.8), H + 0.16, sz * (d / 2 - 1)));
      for (let i = 0; i < 5; i++) parts.push(pbox(w - 1.3, 0.08, 0.12, PAL.woodLight, 0, H + 2.14, -d / 2 + 1 + (i * (d - 2)) / 4));
      parts.push(paint(at(new THREE.IcosahedronGeometry(0.6, 1).scale(1.6, 0.4, 1), w / 2 - 1, H + 2.3, 0), PAL.leafLight));
      for (let i = 0; i < 4; i++) parts.push(paint(at(new THREE.IcosahedronGeometry(0.1, 0), w / 2 - 1.6 + i * 0.35, H + 2.42, 0.2 * (i % 2)), PAL.pink));
    } else {
      parts.push(pcyl(0.55, 0.55, 1.1, PAL.white, -w / 4, H + 0.3, -d / 4, 10));
      parts.push(pcyl(0.6, 0.6, 0.1, PAL.steel, -w / 4, H + 1.4, -d / 4, 10));
      for (const sx of [-1, 1]) parts.push(pbox(0.1, 0.24, 1.0, PAL.steel, -w / 4 + sx * 0.4, H + 0.1, -d / 4));
    }
  } else if (spec.roofType === "hip") {
    const rh = Math.min(w, d) * 0.36;
    const g = new THREE.ConeGeometry(Math.SQRT1_2, 1, 4, 1);
    g.rotateY(Math.PI / 4);
    g.scale(w + 0.7, rh, d + 0.7);
    parts.push(
      paintBy(at(g, 0, H + 0.12 + rh / 2, 0), (p, _n, out) => {
        out.set(Math.floor((p.y - H) * 3.2) % 2 ? roofA : roofB);
      })
    );
    parts.push(rbox(0.3, 0.28, 0.3, roofB, 0, H + rh, 0, 0.06));
    if (spec.chimney >= 0) {
      const cx = (spec.chimney ? 1 : -1) * w * 0.22;
      const cz = -d * 0.18;
      const top = H + rh + 0.4;
      parts.push(pbox(0.6, top - H, 0.6, spec.wall, cx, H, cz));
      parts.push(rbox(0.8, 0.16, 0.8, spec.trim, cx, top, cz, 0.04));
      parts.push(pcyl(0.12, 0.14, 0.3, PAL.terracotta, cx, top + 0.16, cz, 6));
      chimney = new THREE.Vector3(cx, top + 0.6, cz);
    }
  } else {
    // Gable roof, ridge parallel to the street, tiled in overlapping rows.
    const rh = d * 0.3;
    const ov = 0.45;
    const shape = new THREE.Shape([new THREE.Vector2(-d / 2, 0), new THREE.Vector2(d / 2, 0), new THREE.Vector2(0, rh)]);
    const gable = new THREE.ExtrudeGeometry(shape, { depth: w - 0.02, bevelEnabled: false });
    gable.rotateY(Math.PI / 2);
    parts.push(paint(at(gable, -w / 2 + 0.01, H + 0.12, 0), spec.wall));
    const theta = Math.atan2(rh, d / 2);
    const L = Math.hypot(d / 2, rh) + ov;
    const rows = 6;
    for (const s of [-1, 1]) {
      for (let k = 0; k < rows; k++) {
        const len = L / rows + 0.14;
        const dist = (L * (k + 0.5)) / rows; // from ridge
        const lift = 0.1 + (k % 2) * 0.035 + k * 0.012;
        const g = new THREE.BoxGeometry(w + 0.7, 0.1, len);
        g.rotateX(s * theta);
        const y = H + 0.12 + rh - Math.sin(theta) * dist + Math.cos(theta) * lift;
        const z = s * (Math.cos(theta) * dist + Math.sin(theta) * lift);
        parts.push(paint(at(g, 0, y, z), k % 2 ? roofB : roofA));
      }
    }
    // Ridge tiles + gable barge boards.
    const ridge = new THREE.CylinderGeometry(0.17, 0.17, w + 0.8, 6);
    ridge.rotateZ(Math.PI / 2);
    parts.push(paint(at(ridge, 0, H + 0.12 + rh + 0.12, 0), roofB));
    if (spec.chimney >= 0) {
      const cx = (spec.chimney ? 1 : -1) * (w / 2 - 0.9);
      const cz = -d * 0.16;
      const top = H + rh + 0.9;
      parts.push(pbox(0.65, top - H, 0.65, spec.wall, cx, H, cz));
      parts.push(pbox(0.7, 0.2, 0.7, spec.trim, cx, top - 0.5, cz));
      parts.push(rbox(0.85, 0.16, 0.85, spec.trim, cx, top, cz, 0.04));
      parts.push(pcyl(0.12, 0.14, 0.32, PAL.terracotta, cx - 0.12, top + 0.16, cz, 6));
      parts.push(pcyl(0.1, 0.12, 0.24, PAL.terracotta, cx + 0.16, top + 0.16, cz, 6));
      chimney = new THREE.Vector3(cx - 0.12, top + 0.6, cz);
    }
  }
  return { geo: mergeParts(parts), chimney };
}

// ---------------------------------------------------------------- layout

function makeSpec(rng: () => number, w: number, d: number, shopChance: number): HouseSpec {
  const floors = 1 + Math.floor(rng() * 3) + (rng() < 0.15 ? 1 : 0);
  const shop = rng() < shopChance ? pick(rng, SHOPS) : null;
  const r = rng();
  return {
    w,
    d,
    floors: Math.min(3, Math.max(shop ? 2 : 1, floors)),
    extra: 0.4 + rng() * 0.45,
    wall: pick(rng, WALLS),
    trim: pick(rng, TRIMS),
    roof: pick(rng, ROOFS),
    shutter: pick(rng, SHUTTERS),
    roofType: r < 0.62 ? "gable" : r < 0.82 ? "hip" : "flat",
    shop,
    balcony: rng() < 0.4,
    flowers: 0.25 + rng() * 0.6,
    chimney: rng() < 0.75 ? (rng() < 0.5 ? 0 : 1) : -1,
    doorX: (rng() < 0.5 ? -1 : 1) * (w > 6.5 ? w * 0.16 : 0) * (rng() < 0.3 ? 0 : 1),
    seed: Math.floor(rng() * 1e9),
  };
}

const plans = new WeakMap<World, HousePlan[]>();

/** Deterministic village layout: terraced rows on both sides of the start straight. */
export function planVillage(world: World): HousePlan[] {
  const cached = plans.get(world);
  if (cached) return cached;
  const rng = createRng(WORLD_SEED + 7);
  const route = world.route;
  const surface = createSurfaceSampler(world);
  const out: HousePlan[] = [];
  for (const side of [-1, 1]) {
    let d = route.length - 500 + rng() * 6;
    while (d < route.length + 320) {
      if (rng() < 0.12) {
        d += 8 + rng() * 10;
        continue;
      }
      const n = 1 + Math.floor(rng() * rng() * 4.5);
      const widths: number[] = [];
      for (let i = 0; i < n; i++) widths.push(n > 1 ? 5.2 + rng() * 2.2 : 6 + rng() * 3);
      const total = widths.reduce((a, b) => a + b, 0);
      const s = route.sample(d + total / 2);
      const nx = -s.tz * side;
      const nz = s.tx * side;
      const rot = Math.atan2(s.tz * side, -s.tx * side);
      // Local +X of a house with this rotation.
      const lx = Math.cos(rot);
      const lz = -Math.sin(rot);
      const front = ROAD_WIDTH / 2 + 7.6 + rng() * 1.8;
      const depth = 6 + rng() * 2;
      let u = -total / 2;
      const shopChance = Math.abs(((d - route.length + 60) % route.length)) < 260 ? 0.45 : 0.15;
      widths.forEach((w, i) => {
        const cu = u + w / 2;
        u += w;
        const hd = depth + (i % 2) * 0.35 - 0.15 + rng() * 0.1;
        const off = front + hd / 2 + (i % 2) * 0.12;
        const x = s.x + nx * off + lx * cu;
        const z = s.z + nz * off + lz * cu;
        if (world.route.nearest(x, z, off - 1.5 - 0.2)) return;
        // Side streets (route roads leaving the village) run between the terraces.
        if (isOnTrafficCorridor(x, z, Math.hypot(w, hd) / 2 + 1.5)) return;
        let hi = -1e9;
        let lo = 1e9;
        const c = Math.cos(rot);
        const sn = Math.sin(rot);
        for (const [px, pz] of [
          [0, 0],
          [-w / 2, -hd / 2],
          [w / 2, -hd / 2],
          [-w / 2, hd / 2],
          [w / 2, hd / 2],
          [0, hd / 2],
          [0, -hd / 2],
        ]) {
          const h = surface(x + px * c + pz * sn, z - px * sn + pz * c);
          hi = Math.max(hi, h);
          lo = Math.min(lo, h);
        }
        if (lo < SEA_LEVEL + 1.0 || hi - lo > 3.5) return;
        const spec = makeSpec(rng, w - 0.02, hd, shopChance);
        out.push({ spec, x, z, y: hi + 0.12, low: lo, rot, chimney: null });
      });
      d += total + 3 + rng() * 7;
    }
  }
  plans.set(world, out);
  return out;
}

/** Circles approximating every house footprint (for prop placement). */
export function villageFootprints(world: World): { x: number; z: number; r: number }[] {
  const res: { x: number; z: number; r: number }[] = [];
  for (const h of planVillage(world)) {
    const { w, d } = h.spec;
    const r = d / 2 + 0.3;
    const n = Math.max(1, Math.ceil(w / d));
    const lx = Math.cos(h.rot);
    const lz = -Math.sin(h.rot);
    for (let i = 0; i < n; i++) {
      const u = n === 1 ? 0 : -w / 2 + r * 0.8 + (i * (w - r * 1.6)) / (n - 1);
      res.push({ x: h.x + lx * u, z: h.z + lz * u, r: Math.max(r, n === 1 ? w / 2 : r) });
    }
  }
  return res;
}

export type VillageWindow = {
  /** Centre of the glass front face (world). */
  x: number;
  y: number;
  z: number;
  /** House rotation (front faces local +Z). */
  rot: number;
  w: number;
  h: number;
  kind: "window" | "shop" | "doorLamp";
  /** Stable per-house 0..1 value. */
  seed: number;
};

/**
 * Front-facing glass of every village house (and the lamp by each door),
 * mirroring the window layout in `houseGeometry` — for the lit-window
 * overlay at night.
 */
export function villageWindows(world: World): VillageWindow[] {
  const out: VillageWindow[] = [];
  const m = new THREE.Matrix4();
  const p = new THREE.Vector3();
  for (const h of planVillage(world)) {
    const spec = h.spec;
    const { w } = spec;
    const fz = spec.d / 2;
    const seed = (spec.seed % 1000) / 1000;
    m.makeRotationY(h.rot).setPosition(h.x, h.y, h.z);
    const push = (x: number, y: number, z: number, ww: number, wh: number, kind: VillageWindow["kind"]) => {
      p.set(x, y, z).applyMatrix4(m);
      out.push({ x: p.x, y: p.y, z: p.z, rot: h.rot, w: ww, h: wh, kind, seed });
    };
    const glass = (x: number, y: number, tall: boolean) => {
      const wh = tall ? 2.1 : 1.3;
      push(x, y + wh / 2, fz + 0.1, 0.95 - 0.06, wh - 0.06, "window");
    };
    const dx = spec.doorX;
    push(dx + 0.85, 2.11, fz + 0.15, 0.2, 0.22, "doorLamp");
    const nWin = Math.max(1, Math.floor((w - 1.4) / 2.3));
    const slots: number[] = [];
    for (let i = 0; i < nWin + 1; i++) slots.push(-w / 2 + ((i + 0.5) * w) / (nWin + 1));
    if (spec.shop) {
      const sw = Math.min(w - 2.4, 3.2);
      const sx = dx > 0 ? dx - 0.9 - sw / 2 - 0.2 : dx + 0.9 + sw / 2 + 0.2;
      push(sx, 0.5 + 0.85, fz + 0.12, sw, 1.7, "shop");
    } else {
      for (const x of slots) if (Math.abs(x - dx) > 1.3) glass(x, 1.0, false);
    }
    for (let f = 1; f < spec.floors; f++) {
      const y = f * FH + 0.75;
      const balconyHere = spec.balcony && f === 1;
      for (const x of slots) {
        const centre = Math.abs(x) < w / 4 + 0.2;
        glass(x, balconyHere && centre ? f * FH + 0.1 : y, balconyHere && centre);
      }
    }
  }
  return out;
}

/** World positions of chimney tops (smoke sources). */
export function getChimneys(world: World): THREE.Vector3[] {
  const res: THREE.Vector3[] = [];
  const m = new THREE.Matrix4();
  for (const h of planVillage(world)) {
    if (h.spec.chimney < 0 || h.spec.roofType === "flat") continue;
    // Recompute the chimney offset deterministically without building geometry.
    const { w, d } = h.spec;
    const H = h.spec.floors * FH + h.spec.extra;
    const local =
      h.spec.roofType === "hip"
        ? new THREE.Vector3((h.spec.chimney ? 1 : -1) * w * 0.22, H + Math.min(w, d) * 0.36 + 1.0, -d * 0.18)
        : new THREE.Vector3((h.spec.chimney ? 1 : -1) * (w / 2 - 0.9) - 0.12, H + d * 0.3 + 1.5, -d * 0.16);
    m.makeRotationY(h.rot).setPosition(h.x, h.y, h.z);
    res.push(local.applyMatrix4(m));
  }
  return res;
}

const VILLAGE_CHUNK = 160;

export function createVillage(world: World) {
  const group = new THREE.Group();
  group.name = "village";
  const chunks = new Map<string, Geo[]>();
  const m = new THREE.Matrix4();
  for (const h of planVillage(world)) {
    const { geo } = houseGeometry(h.spec, h.y - h.low + 0.4);
    m.makeRotationY(h.rot).setPosition(h.x, h.y, h.z);
    geo.applyMatrix4(m);
    const key = `${Math.floor(h.x / VILLAGE_CHUNK)},${Math.floor(h.z / VILLAGE_CHUNK)}`;
    const list = chunks.get(key) ?? [];
    list.push(geo);
    chunks.set(key, list);
  }
  chunks.forEach((list) => {
    const mesh = new THREE.Mesh(mergeParts(list), bakedMaterial());
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  });
  return group;
}

// ---------------------------------------------------------------- wind farm

function bladeGeometry(): Geo {
  const s = new THREE.Shape();
  s.moveTo(-0.35, 0);
  s.quadraticCurveTo(-0.9, 2.5, -0.55, 6);
  s.lineTo(-0.12, 19);
  s.lineTo(0.12, 19);
  s.quadraticCurveTo(0.45, 8, 0.35, 0);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.28, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.06, bevelSegments: 1, curveSegments: 4 });
  g.translate(0, 0, -0.14);
  g.rotateY(0.18); // pitch
  return paintBy(g, (p, _n, out) => out.set(p.y > 16.2 && p.y < 17.6 ? "#e2483d" : "#f6f8fb"));
}

export function createWindTurbines(world: World, animated: Animated[]) {
  const group = new THREE.Group();
  group.name = "turbines";
  const sites = [
    [-700, 250],
    [-600, 150],
    [-770, 390],
    [-520, 330],
  ];
  const surface = createSurfaceSampler(world);
  const towerGeo = mergeParts([
    paintBy(at(new THREE.CylinderGeometry(0.75, 1.5, 44, 12), 0, 22, 0), (p, _n, out) => out.set(p.y < 4 ? "#dfe5ec" : p.y > 6.2 && p.y < 7 ? "#5fae4a" : "#f6f8fb")),
    pcyl(2.4, 2.6, 1.2, PAL.stoneDark, 0, -0.8, 0, 14),
    pbox(0.9, 2.0, 0.3, PAL.steel, 0, 0.3, 1.38),
  ]);
  const nacelleGeo = mergeParts([
    rbox(2.2, 2.2, 5.6, "#f6f8fb", 0, -1.1, 0, 0.6),
    pbox(0.6, 0.12, 2.0, PAL.steel, 0, 1.06, -1.4),
  ]);
  const hubGeo = mergeParts([
    paint(at(new THREE.ConeGeometry(1.0, 2.2, 10).rotateX(Math.PI / 2), 0, 0, 0.9), "#f6f8fb"),
    pcyl(0.9, 0.9, 0.5, "#dfe5ec", 0, -0.25, 0, 10).rotateX(Math.PI / 2),
  ]);
  const blade = bladeGeometry();
  sites.forEach(([x, z], i) => {
    if (world.route.nearest(x, z, 35) || isOnTrafficCorridor(x, z, 20)) return;
    const y = Math.min(surface(x, z), surface(x + 2, z), surface(x - 2, z), surface(x, z + 2), surface(x, z - 2));
    const turbine = new THREE.Group();
    const tower = new THREE.Mesh(towerGeo, bakedMaterial());
    tower.castShadow = true;
    const head = new THREE.Group();
    head.position.y = 44.5;
    const nacelle = new THREE.Mesh(nacelleGeo, bakedMaterial());
    nacelle.position.z = -0.3;
    const rotor = new THREE.Group();
    rotor.position.set(0, 0, 2.9);
    rotor.add(new THREE.Mesh(hubGeo, bakedMaterial()));
    for (let b = 0; b < 3; b += 1) {
      const bm = new THREE.Mesh(blade, bakedMaterial());
      bm.rotation.z = (b / 3) * Math.PI * 2;
      bm.castShadow = true;
      rotor.add(bm);
    }
    head.add(nacelle, rotor);
    turbine.add(tower, head);
    turbine.position.set(x, y - 0.3, z);
    group.add(turbine);
    const speed = 0.9 + i * 0.07;
    let yaw = Math.atan2(-PROP_ENV.windX, -PROP_ENV.windZ);
    head.rotation.y = yaw;
    animated.push({
      update: () => {
        // Rotor faces upwind; spin integrates wind strength.
        const target = Math.atan2(-PROP_ENV.windX, -PROP_ENV.windZ);
        let dy = target - yaw;
        dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        yaw += dy * 0.01;
        head.rotation.y = yaw;
        rotor.rotation.z = PROP_ENV.spin * speed + i;
      },
    });
  });
  return group;
}
