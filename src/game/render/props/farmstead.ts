import * as THREE from "three";
import { createRng } from "../../core/math";
import { ROAD_WIDTH, SEA_LEVEL, naturalHeight, type World } from "../../world/island";
import { LANE_HALF, getLandscape, landAt, polyLength, type FeatureKind } from "../../world/landscape";
import { isOnTrafficCorridor } from "../../world/traffic";
import { houseGeometry, type HouseSpec } from "../structures";
import { at, blob, paint, paintFaces, paintGradient, seeded, type Geo } from "./countryside-geo";
import { FARM_PROPS } from "./countryside-farm";
import { PAL, geoCache, merge, pball, pbar, pbox, pcyl, prod, rbox, v3, vcMesh } from "./kit";
import type { PropDefinition } from "./types";

/**
 * Farmstead + field-boundary props. These are never scattered at random:
 * `plannedFarmProps` reads the land-use plan (world/landscape.ts) and returns
 * exact placements — walls / fences along parcel edges with gates, and each
 * farmstead's buildings, vehicles and clutter.
 */

const group = (...o: THREE.Object3D[]) => {
  const g = new THREE.Group();
  g.add(...o);
  return g;
};
const one = (key: string, make: () => Geo, shadow = true) => group(vcMesh(geoCache(key, make), shadow));

// ------------------------------------------------------------ boundaries

/** Dry-stone wall run, 4 m along X, ~0.9 m tall (~100 tris). */
function wallRun(v: number): Geo {
  const rnd = seeded(500 + v);
  const stones = ["#c9bfa9", "#b7ab97", "#d6ccb6", "#a99d88", "#c2b59c"];
  const body = new THREE.BoxGeometry(4.04, 1.1, 0.56, 4, 1, 1);
  const pos = body.attributes.position;
  for (let i = 0; i < pos.count; i += 1) {
    const y = pos.getY(i);
    const x = pos.getX(i);
    // Batter (narrower at the top) + lumpy courses.
    const top = y > 0.2;
    pos.setZ(i, pos.getZ(i) * (top ? 0.78 : 1) + (Math.abs(x) < 2 ? (rnd() - 0.5) * 0.06 : 0));
    if (Math.abs(x) < 2 && top) pos.setY(i, y + (rnd() - 0.5) * 0.12);
  }
  const g = paintFaces(at(body, 0, 0.3, 0).toNonIndexed(), (f) => stones[Math.floor(seeded(f * 7 + v)() * stones.length)]);
  // Coping: a row of rounded stones on edge.
  const parts: Geo[] = [g];
  for (let k = 0; k < 3; k += 1) {
    const s = new THREE.IcosahedronGeometry(1, 0);
    s.scale(0.7, 0.17 + rnd() * 0.04, 0.27);
    s.rotateZ((rnd() - 0.5) * 0.3);
    parts.push(paint(at(s, -1.33 + k * 1.33 + (rnd() - 0.5) * 0.1, 0.9 + rnd() * 0.04, 0), k % 2 ? "#b4a891" : "#cfc4ad"));
  }
  if (v === 1) parts.push(paintGradient(at(blob(0.2, 0, 7, 0.2, [1.6, 0.5, 1]), 0.6, 1.0, 0.05), "#4f9a36", "#93d055"));
  return merge(parts);
}

/** Post-and-rail fence run, 4 m along X (~60 tris). */
function fenceRun(): Geo {
  const parts: Geo[] = [];
  for (const x of [-2, 2]) parts.push(pbox(0.13, 1.42, 0.13, PAL.woodDark, x, -0.35, 0));
  for (const [y, c] of [
    [0.88, "#b8875a"],
    [0.48, "#a87a4e"],
  ] as const) {
    parts.push(pbox(4.12, 0.1, 0.05, c, 0, y, 0.09));
  }
  return merge(parts);
}

/** Five-bar field gate between two posts, 4.2 m opening, swung half open. */
function fieldGate(open: number): Geo {
  const parts: Geo[] = [];
  for (const x of [-2.15, 2.15]) parts.push(pbox(0.2, 1.65, 0.2, PAL.woodDark, x, -0.4, 0), pcyl(0.1, 0.12, 0.08, PAL.woodDark, x, 1.25, 0, 6));
  const leaf: Geo[] = [];
  const L = 3.9;
  for (let k = 0; k < 5; k += 1) leaf.push(pbox(L, 0.08, 0.05, PAL.white, L / 2, 0.25 + k * 0.2, 0));
  leaf.push(pbox(0.1, 1.05, 0.06, PAL.white, 0.08, 0.2, 0), pbox(0.1, 1.05, 0.06, PAL.white, L - 0.08, 0.2, 0));
  leaf.push(pbar(v3(0.1, 0.25, 0.03), v3(L - 0.1, 1.05, 0.03), 0.07, PAL.white, 0.04));
  const lg = merge(leaf);
  lg.rotateY(open);
  parts.push(at(lg, -2.05, 0, 0));
  return merge(parts);
}

/** Wide yard entrance: stone piers and two leaves swung inward (7 m opening). */
function yardGate(): Geo {
  const parts: Geo[] = [];
  for (const x of [-3.6, 3.6]) {
    parts.push(rbox(0.7, 1.7, 0.7, PAL.stone, x, -0.3, 0, 0.06), rbox(0.85, 0.16, 0.85, PAL.stoneDark, x, 1.4, 0, 0.04));
    parts.push(pball(0.24, PAL.stone, x, 1.72, 0, 1, 8));
  }
  for (const s of [-1, 1]) {
    const leaf: Geo[] = [];
    for (let k = 0; k < 4; k += 1) leaf.push(pbox(3.1, 0.07, 0.05, "#2f5a4f", 1.55, 0.3 + k * 0.25, 0));
    for (const x of [0.05, 1.55, 3.05]) leaf.push(pbox(0.06, 0.9, 0.05, "#2f5a4f", x, 0.25, 0));
    const lg = merge(leaf);
    if (s < 0) lg.rotateY(Math.PI);
    lg.rotateY(s * -1.25);
    parts.push(at(lg, s * -3.2, 0, 0.1));
  }
  return merge(parts);
}

// ------------------------------------------------------------ buildings

/** Depth of the farmhouse's stone terrace / plinth below floor level (covers the steepest planned yards). */
const TERRACE_DEPTH = 4.6;

/**
 * Stone terrace (top at y = 0.12, footprint w × d centred at local z = dz),
 * battered: 0.6 m wider each side at the bottom. Coursed two-tone stone with
 * a flagstone cap.
 */
function terrace(w: number, d: number, dz: number, depth: number): Geo {
  const g = new THREE.BoxGeometry(1, 1, 1, 1, 4, 1).toNonIndexed();
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i += 1) {
    const t = 0.5 - pos.getY(i); // 0 top .. 1 bottom
    const grow = 1 + (1.2 * t) / Math.min(w, d);
    pos.setXYZ(i, pos.getX(i) * w * grow, 0.12 - t * (depth + 0.12), pos.getZ(i) * d * grow + dz);
  }
  g.computeVertexNormals();
  const body = paintFaces(g, (_f, c) => (Math.floor(-c.y / 0.55) % 2 ? "#a99d88" : "#b9ad97"));
  const cap = pbox(w + 0.2, 0.14, d + 0.2, "#cfc4ad", 0, 0.04, dz);
  return merge([body, cap]);
}

function farmhouse(v: number): Geo {
  const walls = ["#f3e3c3", "#f4efe6", "#f6d7b0", "#e9dcc4"];
  const roofs: [string, string][] = [
    ["#c4553b", "#a9432f"],
    ["#d0673f", "#b5502f"],
    ["#b9472f", "#9c3a27"],
  ];
  const spec: HouseSpec = {
    w: 10,
    d: 7.5,
    floors: 2,
    extra: 0.5,
    wall: walls[v % walls.length],
    trim: "#fbf8f1",
    roof: roofs[v % roofs.length],
    shutter: ["#2f6f9f", "#3b8f6a", "#8a3b3b"][v % 3],
    roofType: v % 2 ? "hip" : "gable",
    shop: null,
    balcony: false,
    flowers: 0.7,
    chimney: v % 2,
    doorX: 0,
    seed: 4100 + v,
  };
  const { geo } = houseGeometry(spec, TERRACE_DEPTH);
  const parts: Geo[] = [geo];
  // Farmhouses stand where the land-use plan puts them, often on a slope
  // ("level" placement seats the floor on the uphill side). A battered stone
  // terrace under the house *and* the porch reads as a built-up platform on
  // the downhill side (instead of a bare plinth with the porch on stilts) and
  // is just a low paved step round the house on flat ground.
  parts.push(terrace(11.4, 10.6, 0.9, TERRACE_DEPTH));
  // Lean-to porch with a bench.
  parts.push(pbox(4.2, 0.12, 2, PAL.woodDark, -2.6, 2.6, 4.6));
  for (const x of [-4.5, -0.7]) parts.push(pbox(0.14, 2.6, 0.14, PAL.woodDark, x, 0, 5.4));
  parts.push(pbox(1.6, 0.08, 0.4, PAL.plank, -3.2, 0.45, 4.2), pbox(0.08, 0.45, 0.35, PAL.woodDark, -3.9, 0, 4.2), pbox(0.08, 0.45, 0.35, PAL.woodDark, -2.5, 0, 4.2));
  return merge(parts);
}

/** Open-fronted machinery shed (front = +Z), 9 × 6 m, mono-pitch tin roof. */
function shed(): Geo {
  const parts: Geo[] = [];
  const W = 9;
  const D = 6;
  for (const x of [-W / 2, 0, W / 2]) parts.push(pbox(0.22, 4.1, 0.22, PAL.woodDark, x, -0.3, D / 2 - 0.2));
  // Plank back + side walls.
  parts.push(paintFaces(at(new THREE.BoxGeometry(W, 3.4, 0.15, 9, 1, 1), 0, 1.4, -D / 2).toNonIndexed(), (f) => (Math.floor(f / 2) % 2 ? "#a8703f" : "#9a6436")));
  for (const s of [-1, 1]) parts.push(pbox(0.15, 3.6, D, "#a8703f", (s * W) / 2, -0.3, 0));
  const roof = new THREE.BoxGeometry(W + 0.8, 0.12, D + 1.2, 6, 1, 1);
  roof.rotateX(0.16);
  parts.push(paintFaces(at(roof, 0, 3.75, 0).toNonIndexed(), (f) => (Math.floor(f / 2) % 2 ? "#8b96a3" : "#a3adb8")));
  // Straw on the floor, a workbench and oil drums.
  parts.push(paint(at(blob(0.9, 0, 3, 0.3, [2.4, 0.12, 1.2]), -2.4, 0.02, -1.2), PAL.straw));
  parts.push(pbox(2.2, 0.08, 0.7, PAL.plank, 2.6, 0.95, -2.4), pbox(0.08, 0.95, 0.6, PAL.woodDark, 1.6, 0, -2.4), pbox(0.08, 0.95, 0.6, PAL.woodDark, 3.6, 0, -2.4));
  for (const [x, c] of [
    [-4, PAL.red],
    [-3.35, PAL.blue],
  ] as const)
    parts.push(pcyl(0.3, 0.3, 0.9, c, x, 0, -2.4, 10), pcyl(0.31, 0.31, 0.05, "#30333f", x, 0.62, -2.4, 10));
  return merge(parts);
}

/** Feed silo: ribbed galvanised tower with a cone cap and ladder (~9 m). */
function silo(v: number): Geo {
  const parts: Geo[] = [];
  const body = new THREE.CylinderGeometry(1.55, 1.55, 7.6, 14, 6);
  parts.push(paintFaces(at(body, 0, 4.0, 0).toNonIndexed(), (_f, c) => (Math.floor((c.y + 0.4) / 1.27) % 2 ? (v ? "#d9dde3" : "#e8473b") : v ? "#c4cad3" : "#cf3d33")));
  parts.push(pcyl(1.62, 1.62, 0.25, "#8b96a3", 0, 7.7, 0, 14));
  const cap = new THREE.ConeGeometry(1.7, 1.2, 14);
  parts.push(paint(at(cap, 0, 8.55, 0), v ? "#8b96a3" : "#f6f1e7"));
  parts.push(pcyl(1.75, 1.85, 0.4, PAL.stoneGrey, 0, -0.2, 0, 14));
  for (const s of [-0.22, 0.22]) parts.push(pbar(v3(s, 0.2, 1.6), v3(s, 7.7, 1.6), 0.05, "#5a6470"));
  for (let y = 0.6; y < 7.6; y += 0.6) parts.push(pbar(v3(-0.22, y, 1.62), v3(0.22, y, 1.62), 0.035, "#5a6470"));
  // Auger chute down to the yard.
  parts.push(prod(v3(0, 6.8, -1.4), v3(0, 1.8, -3.4), 0.14, "#8b96a3", 6));
  return merge(parts);
}

/** Dutch barn: steel posts, curved roof, stacked square bales (front = +Z). */
function haystore(): Geo {
  const parts: Geo[] = [];
  const W = 7;
  const D = 9;
  for (const x of [-W / 2, W / 2]) for (const z of [-D / 2, 0, D / 2]) parts.push(pbox(0.22, 5.3, 0.22, "#2f5a4f", x, -0.3, z));
  const roof = new THREE.CylinderGeometry(W / 2 + 0.4, W / 2 + 0.4, D + 1, 12, 1, true, -Math.PI / 2, Math.PI);
  roof.rotateX(-Math.PI / 2);
  roof.scale(1, 0.45, 1);
  const r = roof.toNonIndexed();
  // Inside of the roof (visible from below). Cloned before `at` translates
  // `r` in place — cloning after it lifted the underside 5 m above the roof.
  const under = r.clone();
  parts.push(paintFaces(at(r, 0, 5, 0), (f) => (Math.floor(f / 2) % 2 ? "#3f7a6a" : "#4c8b7a")));
  const idx = under.attributes.position;
  for (let i = 0; i < idx.count; i += 3) {
    for (const a of ["position", "normal"]) {
      const at3 = under.attributes[a] as THREE.BufferAttribute;
      const t = [at3.getX(i + 1), at3.getY(i + 1), at3.getZ(i + 1)];
      at3.setXYZ(i + 1, at3.getX(i + 2), at3.getY(i + 2), at3.getZ(i + 2));
      at3.setXYZ(i + 2, t[0], t[1], t[2]);
    }
  }
  under.computeVertexNormals();
  parts.push(paint(at(under, 0, 4.96, 0), "#2b4f47"));
  // Bale stack.
  const rnd = seeded(41);
  for (let layer = 0; layer < 4; layer += 1) {
    for (let i = 0; i < 6; i += 1) {
      for (let j = 0; j < 5; j += 1) {
        if (layer === 3 && (i + j) % 3 === 0) continue;
        const c = rnd() < 0.5 ? PAL.straw : "#e3b84c";
        parts.push(pbox(1.0, 0.5, 1.4, c, -2.6 + i * 1.04, layer * 0.5, -3.3 + j * 1.45));
      }
    }
  }
  return merge(parts);
}

// ------------------------------------------------------------ vehicles & kit

const wheelGeo = (r: number, w: number, x: number, y: number, z: number, hub: string = PAL.yellow) => {
  const g = new THREE.CylinderGeometry(r, r, w, 12);
  g.rotateZ(Math.PI / 2);
  const h = new THREE.CylinderGeometry(r * 0.5, r * 0.5, w + 0.04, 8);
  h.rotateZ(Math.PI / 2);
  return [paint(at(g, x, y, z), "#26272e"), paint(at(h, x, y, z), hub)];
};

/** Classic farm tractor (front = +Z). */
export function tractorGeometry(body = "#3fae4a", trim = "#ffd23f"): Geo {
  return merge([
    pbox(1.1, 0.8, 2.2, body, 0, 0.9, 0.8),
    pbox(1.12, 0.1, 2.22, trim, 0, 1.7, 0.8),
    pbox(1.5, 0.4, 1.5, "#30333f", 0, 0.75, -0.6),
    rbox(1.45, 1.5, 1.35, "#2c3b5a", 0, 1.35, -0.7, 0.06),
    pbox(1.5, 0.12, 1.5, body, 0, 2.85, -0.7),
    pbox(1.2, 0.8, 0.06, "#9fd8ff", 0, 1.9, 0.0),
    pbox(0.06, 0.8, 1.1, "#9fd8ff", 0.73, 1.9, -0.7),
    pbox(0.06, 0.8, 1.1, "#9fd8ff", -0.73, 1.9, -0.7),
    pcyl(0.07, 0.07, 1.1, "#30333f", 0.35, 1.7, 1.3, 6),
    pbox(0.95, 0.3, 0.2, "#d9dde3", 0, 0.75, 1.95),
    pbox(1.9, 0.1, 0.9, body, 0, 1.6, -0.8),
    ...wheelGeo(0.85, 0.5, 0.98, 0.85, -0.7, trim),
    ...wheelGeo(0.85, 0.5, -0.98, 0.85, -0.7, trim),
    ...wheelGeo(0.45, 0.3, 0.72, 0.45, 1.35, trim),
    ...wheelGeo(0.45, 0.3, -0.72, 0.45, 1.35, trim),
  ]);
}

/** Pickup truck (front = +Z). */
function pickup(v: number): Geo {
  const body = ["#e2483d", "#2f7fd1", "#f6f1e7", "#5fae4a"][v % 4];
  return merge([
    rbox(1.9, 0.7, 4.8, body, 0, 0.55, 0, 0.12),
    rbox(1.8, 0.85, 1.9, body, 0, 1.2, 0.5, 0.15),
    pbox(1.84, 0.55, 0.06, "#9fd8ff", 0, 1.38, 1.45),
    pbox(0.06, 0.45, 1.5, "#9fd8ff", 0.91, 1.45, 0.5),
    pbox(0.06, 0.45, 1.5, "#9fd8ff", -0.91, 1.45, 0.5),
    pbox(1.7, 0.08, 1.8, "#30333f", 0, 1.22, -1.4),
    pbox(1.94, 0.2, 0.15, "#d9dde3", 0, 0.5, 2.42),
    pbox(0.3, 0.14, 0.05, PAL.cream, 0.6, 0.85, 2.41),
    pbox(0.3, 0.14, 0.05, PAL.cream, -0.6, 0.85, 2.41),
    // Load: a few sacks and a crate.
    pbox(0.7, 0.45, 0.6, PAL.woodLight, 0.35, 1.26, -1.6),
    pball(0.3, "#e9dcc4", -0.45, 1.5, -1.2, 0.7, 7),
    ...wheelGeo(0.42, 0.3, 0.9, 0.42, 1.45, "#d9dde3"),
    ...wheelGeo(0.42, 0.3, -0.9, 0.42, 1.45, "#d9dde3"),
    ...wheelGeo(0.42, 0.3, 0.9, 0.42, -1.5, "#d9dde3"),
    ...wheelGeo(0.42, 0.3, -0.9, 0.42, -1.5, "#d9dde3"),
  ]);
}

/** Two-wheel farm trailer with a few bales (front/drawbar = +Z). */
function trailer(): Geo {
  const parts: Geo[] = [
    pbox(2.1, 0.18, 4, "#c7552f", 0, 0.75, 0),
    pbox(0.08, 0.5, 4, "#c7552f", 1.02, 0.93, 0),
    pbox(0.08, 0.5, 4, "#c7552f", -1.02, 0.93, 0),
    pbox(2.1, 0.5, 0.08, "#c7552f", 0, 0.93, -1.98),
    pbar(v3(0, 0.7, 2), v3(0, 0.55, 3.3), 0.12, "#30333f"),
    pbox(0.15, 0.55, 0.15, "#30333f", 0, 0, 3.0),
    ...wheelGeo(0.48, 0.3, 1.2, 0.48, 0, "#d9dde3"),
    ...wheelGeo(0.48, 0.3, -1.2, 0.48, 0, "#d9dde3"),
  ];
  for (const z of [-1.2, 0.2]) {
    const b = new THREE.CylinderGeometry(0.62, 0.62, 1.5, 12);
    b.rotateZ(Math.PI / 2);
    parts.push(paint(at(b, 0, 1.55, z), PAL.straw));
  }
  return merge(parts);
}

/** Three-furrow plough on its stand (hitch = +Z). */
function plough(): Geo {
  const parts: Geo[] = [pbar(v3(0, 0.75, 1.4), v3(0.6, 0.75, -1.6), 0.14, "#e2483d"), pbox(1.4, 0.12, 0.14, "#e2483d", 0, 0.75, 1.4)];
  for (let k = 0; k < 3; k += 1) {
    const z = 0.9 - k * 1.0;
    const x = 0.2 * k;
    parts.push(pbar(v3(x, 0.75, z), v3(x, 0.15, z - 0.3), 0.08, "#30333f"));
    const blade = new THREE.CylinderGeometry(0.35, 0.35, 0.06, 10, 1, false, 0, Math.PI);
    blade.rotateZ(Math.PI / 2 + 0.4);
    parts.push(paint(at(blade, x + 0.12, 0.25, z - 0.35), "#b9c2cc"));
  }
  parts.push(...wheelGeo(0.32, 0.18, 0.95, 0.32, -1.4, "#d9dde3"));
  return merge(parts);
}

/** Drum mower / tedder parked on the grass (hitch = +Z). */
function mower(): Geo {
  const parts: Geo[] = [pbox(2.6, 0.12, 0.3, "#f08a2b", 0, 0.65, 0), pbar(v3(0, 0.7, 0.1), v3(0, 0.75, 1.5), 0.12, "#f08a2b")];
  for (const x of [-0.9, 0, 0.9]) {
    parts.push(pcyl(0.38, 0.42, 0.28, "#f08a2b", x, 0.12, -0.35, 10), pcyl(0.1, 0.1, 0.4, "#30333f", x, 0.35, -0.35, 6));
  }
  parts.push(...wheelGeo(0.3, 0.16, 1.4, 0.3, 0, "#d9dde3"), ...wheelGeo(0.3, 0.16, -1.4, 0.3, 0, "#d9dde3"));
  return merge(parts);
}

function trough(): Geo {
  return merge([
    rbox(2.4, 0.55, 0.8, "#9aa3ad", 0, 0, 0, 0.08),
    pbox(2.2, 0.04, 0.6, "#5aa0d8", 0, 0.48, 0),
    pbox(0.1, 0.8, 0.1, "#8b96a3", 1.3, 0, 0.3),
    prod(v3(1.3, 0.8, 0.3), v3(1.05, 0.75, 0.2), 0.03, "#8b96a3", 5),
  ]);
}

function washingLine(): Geo {
  const parts: Geo[] = [];
  for (const x of [-3.5, 3.5]) parts.push(pbox(0.1, 2.1, 0.1, PAL.woodDark, x, 0, 0), pbox(0.08, 0.08, 0.9, PAL.woodDark, x, 2.0, 0));
  for (const z of [-0.35, 0.35]) parts.push(prod(v3(-3.5, 2.02, z), v3(3.5, 1.95, z), 0.012, "#efe9dd", 3));
  const cloth = [PAL.white, PAL.sky, PAL.pink, PAL.yellow, PAL.white, PAL.red, PAL.blue];
  let x = -3;
  const rnd = seeded(66);
  for (let k = 0; k < 7; k += 1) {
    const w = 0.5 + rnd() * 0.5;
    const h = 0.5 + rnd() * 0.5;
    parts.push(pbox(w, h, 0.03, cloth[k], x + w / 2, 2.0 - h, k % 2 ? 0.35 : -0.35));
    x += w + 0.2;
  }
  return merge(parts);
}

function mailbox(): Geo {
  return merge([
    pbox(0.1, 1.15, 0.1, PAL.woodDark, 0, -0.2, 0),
    rbox(0.42, 0.34, 0.55, "#e2483d", 0, 0.95, 0, 0.12),
    pbox(0.04, 0.22, 0.04, PAL.yellow, 0.23, 1.15, -0.1),
    pbox(0.06, 0.12, 0.12, PAL.yellow, 0.23, 1.3, -0.12),
  ]);
}

/** Kitchen garden: raised beds in rows behind a white picket fence (12 × 6 m). */
function gardenBeds(): Geo {
  const parts: Geo[] = [];
  const rnd = seeded(77);
  for (let k = 0; k < 4; k += 1) {
    const x = -4.2 + k * 2.8;
    parts.push(pbox(1.6, 0.25, 4.6, "#7a5236", x, 0, 0), pbox(1.7, 0.08, 4.7, PAL.plank, x, 0.2, 0));
    for (let j = 0; j < 5; j += 1) {
      const z = -1.8 + j * 0.9;
      const kind = (k + j) % 3;
      if (kind === 0) parts.push(pball(0.28, "#5fae4a", x, 0.4, z, 0.7, 6));
      else if (kind === 1) parts.push(pball(0.22, "#3f8f3d", x, 0.42, z, 1, 5), pball(0.07, PAL.red, x + 0.12, 0.5, z + 0.1, 1, 4));
      else parts.push(pbox(0.08, 0.5 + rnd() * 0.3, 0.08, "#8fd04a", x - 0.3, 0.25, z), pbox(0.08, 0.5, 0.08, "#8fd04a", x + 0.3, 0.25, z));
    }
  }
  // Picket fence round three sides (open toward the house at −Z).
  const picket = (x0: number, z0: number, x1: number, z1: number) => {
    const n = Math.round(Math.hypot(x1 - x0, z1 - z0) / 0.5);
    parts.push(pbar(v3(x0, 0.55, z0), v3(x1, 0.55, z1), 0.05, PAL.white, 0.04));
    for (let i = 0; i <= n; i += 1) {
      const t = i / n;
      parts.push(pbox(0.09, 0.8, 0.04, PAL.white, x0 + (x1 - x0) * t, -0.1, z0 + (z1 - z0) * t));
    }
  };
  picket(-6, 3, 6, 3);
  picket(-6, -3, -6, 3);
  picket(6, -3, 6, 3);
  picket(-6, -3, -1, -3);
  picket(1, -3, 6, -3);
  return merge(parts);
}

function coop(): Geo {
  const parts: Geo[] = [
    pbox(2, 1.3, 1.6, "#c4553b", 0, 0.45, 0),
    ...[-0.9, 0.9].flatMap((x) => [-0.7, 0.7].map((z) => pbox(0.1, 0.5, 0.1, PAL.woodDark, x, 0, z))),
    pbar(v3(0, 0.6, 0.85), v3(0, 0, 1.6), 0.4, PAL.plank, 0.04),
    pbox(0.5, 0.5, 0.05, "#3a2320", 0, 0.7, 0.81),
  ];
  const roof = new THREE.ConeGeometry(1.7, 0.8, 4);
  roof.rotateY(Math.PI / 4);
  roof.scale(1, 1, 0.85);
  parts.push(paint(at(roof, 0, 2.15, 0), PAL.woodDark));
  // Chickens pecking about.
  for (const [x, z, c] of [
    [1.6, 1.4, PAL.white],
    [-1.3, 1.9, "#c98a4f"],
    [0.4, 2.6, PAL.white],
  ] as const) {
    parts.push(pball(0.18, c, x, 0.25, z, 0.85, 7), pball(0.1, c, x, 0.45, z + 0.14, 1, 6), pbox(0.05, 0.06, 0.06, PAL.red, x, 0.55, z + 0.15), pbox(0.04, 0.03, 0.06, PAL.orange, x, 0.43, z + 0.25));
  }
  return merge(parts);
}

/** A pair of round bales left on a mown field (light: ~120 tris). */
function fieldBales(v: number): Geo {
  const parts: Geo[] = [];
  const spots: [number, number, number][] = v ? [[0, 0, 0.2], [1.7, 0.6, -0.3]] : [[0, 0, 0], [0.2, 1.55, 1.4]];
  for (const [x, z, ry] of spots) {
    const g = new THREE.CylinderGeometry(0.72, 0.72, 1.2, 10, 1).toNonIndexed();
    g.rotateZ(Math.PI / 2);
    g.rotateY(ry);
    parts.push(paintFaces(at(g, x, 0.7, z), (_f, c) => (Math.abs(c.x * Math.cos(ry) - c.z * Math.sin(ry)) > 0.55 ? "#f6dc86" : "#e7b84c")));
  }
  return merge(parts);
}

function logpile(): Geo {
  const parts: Geo[] = [];
  const rnd = seeded(91);
  for (let row = 0; row < 3; row += 1) {
    for (let i = 0; i < 6 - row; i += 1) {
      const g = new THREE.CylinderGeometry(0.17, 0.17, 1.4, 7);
      g.rotateX(Math.PI / 2);
      const x = -0.9 + i * 0.36 + row * 0.18;
      parts.push(paintFaces(at(g.toNonIndexed(), x, 0.17 + row * 0.3, (rnd() - 0.5) * 0.1), (_f, c) => (Math.abs(c.z) > 0.68 ? "#e9c98f" : "#7a5236")));
    }
  }
  parts.push(rbox(0.5, 0.4, 0.5, "#8a6038", 1.6, 0, 0.3, 0.05));
  return merge(parts);
}

// ------------------------------------------------------------ definitions

const def = (id: string, name: string, radius: number, make: () => THREE.Object3D, extra: Partial<PropDefinition> = {}): PropDefinition => ({
  id,
  name,
  zones: [],
  radius,
  weight: 0,
  orient: "random",
  build: () => make(),
  ...extra,
});

const barn = FARM_PROPS.find((d) => d.id === "barn")!;
const bales = FARM_PROPS.find((d) => d.id === "hay-bales")!;

export const FARMSTEAD_PROPS: PropDefinition[] = [
  def("farm-wall", "Dry-stone field wall (run)", 0.5, () => one("fWall0", () => wallRun(0)), { ground: "align", maxTilt: 0.35, sink: 0.1 }),
  def("farm-wall-b", "Dry-stone field wall (mossy run)", 0.5, () => one("fWall1", () => wallRun(1)), { ground: "align", maxTilt: 0.35, sink: 0.1 }),
  def("farm-fence", "Post-and-rail fence (run)", 0.5, () => one("fFence", fenceRun), { ground: "align", maxTilt: 0.35, sink: 0.05 }),
  def("farm-gate", "Five-bar field gate", 0.6, () => one("fGate", () => fieldGate(-0.5)), { ground: "min", sink: 0.05 }),
  def("farm-yard-gate", "Farmyard gateway", 0.8, () => one("fYardGate", yardGate), { ground: "min", sink: 0.08 }),
  {
    ...def("farm-house", "Farmhouse", 6.5, () => new THREE.Group()),
    ground: "level",
    build(rng) {
      const v = Math.floor(rng() * 6);
      return one(`fHouse${v}`, () => farmhouse(v));
    },
  },
  { ...barn, id: "farm-barn", zones: [], weight: 0, maxCount: undefined },
  def("farm-shed", "Machinery shed", 5.4, () => one("fShed", shed), { ground: "level", foundation: { shape: "box", w: 9.3, d: 6.2, color: "#a39886" } }),
  {
    ...def("farm-silo", "Feed silo", 1.9, () => new THREE.Group(), { ground: "level", foundation: { shape: "round", w: 3.7, d: 3.7, color: "#a99f93" } }),
    build(rng) {
      const v = rng() < 0.5 ? 0 : 1;
      return one(`fSilo${v}`, () => silo(v));
    },
  },
  def("farm-haystore", "Dutch hay barn", 5.6, () => one("fHay", haystore), { ground: "level", foundation: { shape: "box", w: 7.4, d: 9.4, color: "#a39886" } }),
  def("farm-tractor", "Parked tractor", 1.8, () => one("fTractor", () => tractorGeometry()), { ground: "align", maxTilt: 0.15 }),
  {
    ...def("farm-pickup", "Pickup truck", 2.2, () => new THREE.Group(), { ground: "align", maxTilt: 0.12 }),
    build(rng) {
      const v = Math.floor(rng() * 4);
      return one(`fPickup${v}`, () => pickup(v));
    },
  },
  def("farm-trailer", "Farm trailer with bales", 2.2, () => one("fTrailer", trailer), { ground: "align", maxTilt: 0.15 }),
  def("farm-plough", "Plough", 1.6, () => one("fPlough", plough), { ground: "align", maxTilt: 0.2 }),
  def("farm-mower", "Drum mower", 1.5, () => one("fMower", mower), { ground: "align", maxTilt: 0.2 }),
  def("farm-trough", "Water trough", 1.2, () => one("fTrough", trough), { ground: "min", sink: 0.08 }),
  def("farm-washing", "Washing line", 1, () => one("fWash", washingLine, false), { ground: "min" }),
  def("farm-mailbox", "Mailbox", 0.4, () => one("fMail", mailbox), { ground: "min" }),
  def("farm-garden", "Kitchen garden", 4, () => one("fGarden", gardenBeds, false), { ground: "align", maxTilt: 0.12, sink: 0.06 }),
  def("farm-coop", "Chicken coop", 1.4, () => one("fCoop", coop), { ground: "min" }),
  def("farm-logs", "Log pile", 1.2, () => one("fLogs", logpile), { ground: "align", maxTilt: 0.2 }),
  { ...bales, id: "farm-bales", zones: [], weight: 0 },
  {
    ...def("farm-field-bales", "Round bales in a field", 1.6, () => new THREE.Group(), { ground: "align", maxTilt: 0.2, sink: 0.08 }),
    build(rng) {
      const v = rng() < 0.5 ? 0 : 1;
      return one(`fFieldBales${v}`, () => fieldBales(v));
    },
  },
];

const FEATURE_PROP: Partial<Record<FeatureKind, string>> = {
  farmhouse: "farm-house",
  barn: "farm-barn",
  shed: "farm-shed",
  silo: "farm-silo",
  haystore: "farm-haystore",
  tractor: "farm-tractor",
  pickup: "farm-pickup",
  trailer: "farm-trailer",
  plough: "farm-plough",
  mower: "farm-mower",
  trough: "farm-trough",
  washing: "farm-washing",
  mailbox: "farm-mailbox",
  bales: "farm-bales",
  fieldbales: "farm-field-bales",
  gardenbeds: "farm-garden",
  coop: "farm-coop",
  logpile: "farm-logs",
};

export type PlannedProp = { id: string; x: number; z: number; yaw: number };

/**
 * Exact placements from the land-use plan: farmstead features, then walls /
 * fences along parcel edges (4 m runs, skipping gate openings) and a gate in
 * every opening.
 */
export function plannedFarmProps(world: World): PlannedProp[] {
  const plan = getLandscape();
  const out: PlannedProp[] = [];
  for (const f of plan.features) {
    const id = FEATURE_PROP[f.kind];
    if (id) out.push({ id, x: f.x, z: f.z, yaw: f.yaw });
  }
  const rng = createRng(4711);
  const clear = (x: number, z: number) =>
    !world.route.nearest(x, z, ROAD_WIDTH / 2 + 2.5) &&
    !isOnTrafficCorridor(x, z, 0.5) &&
    landAt(x, z).dirt > LANE_HALF + 0.4 &&
    naturalHeight(x, z) > SEA_LEVEL + 1;
  for (const b of plan.boundaries) {
    const P = b.pts;
    const total = polyLength(P);
    const at = (t: number) => {
      let s = 0;
      for (let i = 0; i + 3 < P.length; i += 2) {
        const l = Math.hypot(P[i + 2] - P[i], P[i + 3] - P[i + 1]);
        if (s + l >= t || i + 4 >= P.length) {
          const f = Math.min(1, Math.max(0, (t - s) / (l || 1)));
          return { x: P[i] + (P[i + 2] - P[i]) * f, z: P[i + 1] + (P[i + 3] - P[i + 1]) * f, yaw: Math.atan2(-(P[i + 3] - P[i + 1]), P[i + 2] - P[i]) };
        }
        s += l;
      }
      return { x: P[0], z: P[1], yaw: 0 };
    };
    for (const g of b.gates) {
      const p = at(g.t);
      if (clear(p.x, p.z)) out.push({ id: g.width > 5 ? "farm-yard-gate" : "farm-gate", x: p.x, z: p.z, yaw: p.yaw });
    }
    if (b.kind !== "wall" && b.kind !== "fence") continue;
    // Runs are 4 m long: never stretch them (overlap a little instead).
    const n = Math.max(1, Math.ceil(total / 3.9));
    const step = total / n;
    for (let k = 0; k < n; k += 1) {
      const t = (k + 0.5) * step;
      if (b.gates.some((g) => Math.abs(t - g.t) < g.width / 2 + step / 2 - 0.1)) continue;
      const p = at(t);
      if (!clear(p.x, p.z)) continue;
      const id = b.kind === "fence" ? "farm-fence" : rng() < 0.3 ? "farm-wall-b" : "farm-wall";
      out.push({ id, x: p.x, z: p.z, yaw: p.yaw });
    }
  }
  return out;
}
