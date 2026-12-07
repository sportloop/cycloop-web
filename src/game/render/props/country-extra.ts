import * as THREE from "three";
import { at, paint, paintFaces, textGeometry, type Geo } from "./countryside-geo";
import {
  PAL,
  clothMesh,
  flowerClump,
  geoCache,
  glowMesh,
  grain,
  merge,
  mergeCloth,
  pball,
  pbar,
  pbox,
  pcyl,
  prod,
  rbox,
  v3,
  vcMesh,
  withSway,
} from "./kit";
import { buntingCloth } from "./village-extra";
import type { PropDefinition } from "./types";

/**
 * Countryside extras: picnic spots, vineyard rows, summit shrine lanterns,
 * the KOM water-station table and polka-dot summit bunting.
 */

const group = (...o: THREE.Object3D[]) => {
  const g = new THREE.Group();
  g.add(...o);
  return g;
};

function rngOf(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------ picnic

const BLANKETS: [string, string][] = [
  [PAL.red, PAL.white],
  [PAL.blue, PAL.white],
  [PAL.green, PAL.cream],
  [PAL.orange, PAL.cream],
];

function picnic(v: number): Geo {
  const rng = rngOf(v + 70);
  const parts: Geo[] = [];
  const [a, b] = BLANKETS[v % BLANKETS.length];
  // Gingham blanket: thin slab with checker faces.
  const blanket = new THREE.BoxGeometry(1.8, 0.04, 1.5, 8, 1, 7);
  const ca = new THREE.Color(a);
  const mid = "#" + ca.clone().lerp(new THREE.Color(b), 0.5).getHexString();
  parts.push(
    paintFaces(at(blanket, 0, 0.02, 0.4), (_f, c) => {
      const i = Math.floor((c.x + 0.9) * 4.44);
      const j = Math.floor((c.z - 0.4 + 0.75) * 4.67);
      return i % 2 && j % 2 ? a : i % 2 || j % 2 ? mid : b;
    })
  );
  // Wicker basket with lid + loaf + bottle + apples.
  parts.push(grain(at(new THREE.BoxGeometry(0.5, 0.3, 0.34, 1, 4, 1), 0.4, 0.19, 0.2), "#c9954f", "#a8733a", "y", 40));
  parts.push(pbox(0.52, 0.04, 0.36, "#a8733a", 0.4, 0.34, 0.2));
  const handle = new THREE.TorusGeometry(0.18, 0.02, 4, 10, Math.PI);
  parts.push(paint(at(handle, 0.4, 0.36, 0.2), "#a8733a"));
  parts.push(pcyl(0.045, 0.05, 0.28, "#3f8f3d", -0.3, 0.04, 0.6, 8), pcyl(0.02, 0.025, 0.08, "#3f8f3d", -0.3, 0.32, 0.6, 6));
  const loaf = new THREE.CapsuleGeometry(0.08, 0.3, 2, 8);
  loaf.rotateZ(Math.PI / 2);
  parts.push(paint(at(loaf, -0.2, 0.12, 0.25), "#d9a050"));
  for (let i = 0; i < 3; i++) parts.push(pball(0.06, i % 2 ? PAL.red : "#9ed24a", 0.05 + i * 0.12, 0.1, 0.7 + (i % 2) * 0.08, 1, 6));
  parts.push(pcyl(0.09, 0.09, 0.02, PAL.white, -0.55, 0.04, 0.25, 10), pcyl(0.09, 0.09, 0.02, PAL.white, -0.4, 0.04, 0.85, 10));
  // Wooden bench behind.
  parts.push(grain(at(new THREE.BoxGeometry(1.6, 0.07, 0.38, 5, 1, 1), 0, 0.44, -0.7), PAL.plank, PAL.woodLight, "x", 8));
  parts.push(grain(at(new THREE.BoxGeometry(1.6, 0.26, 0.06, 5, 1, 1), 0, 0.72, -0.88), PAL.plank, PAL.woodLight, "x", 8));
  for (const s of [-1, 1]) {
    parts.push(pbox(0.07, 0.45, 0.34, PAL.woodDark, s * 0.7, -0.05, -0.7));
    parts.push(pbar(v3(s * 0.7, 0.4, -0.88), v3(s * 0.7, 0.86, -0.88), 0.07, PAL.woodDark));
  }
  // Wildflowers around.
  for (let i = 0; i < 3; i++) parts.push(...flowerClump(rng, 0.18, -1.1 + i * 1.1, 0.05, -1.2 + (i % 2) * 2.6, 4));
  return merge(parts);
}

const picnicProp: PropDefinition = {
  id: "meadow-picnic",
  name: "Picnic blanket & bench",
  zones: ["meadow", "beach", "summit"],
  radius: 1.5,
  weight: 0.5,
  orient: "face-road",
  ground: "align",
  sink: 0.02,
  maxTilt: 0.2,
  build(rng) {
    const v = Math.floor(rng() * 4);
    return group(vcMesh(geoCache(`picnic${v}`, () => picnic(v))));
  },
};

// ------------------------------------------------------------ vineyard rows

function vineyard(v: number): Geo {
  const rng = rngOf(v + 90);
  const parts: Geo[] = [];
  const rows = 4;
  const L = 7;
  for (let r = 0; r < rows; r++) {
    const z = (r - (rows - 1) / 2) * 1.9;
    // Posts (into the ground) + wires.
    for (let k = 0; k <= 3; k++) parts.push(pbox(0.09, 1.9, 0.09, PAL.woodDark, -L / 2 + (k * L) / 3, -0.4, z));
    for (const y of [0.75, 1.25]) parts.push(prod(v3(-L / 2, y, z), v3(L / 2, y, z), 0.01, "#c9ced6", 3));
    // Vines: knotty trunks + leafy canopy blobs + purple grape bunches.
    for (let k = 0; k < 7; k++) {
      const x = -L / 2 + 0.5 + k * ((L - 1) / 6) + (rng() - 0.5) * 0.2;
      parts.push(prod(v3(x, -0.1, z), v3(x + 0.05, 0.8, z), 0.045, "#6b4a30", 5));
      const leaf = new THREE.IcosahedronGeometry(0.38, 0);
      leaf.scale(1.35, 0.8, 0.75);
      parts.push(paint(at(leaf, x, 1.1 + rng() * 0.1, z), rng() < 0.5 ? "#4f9a36" : "#5fae4a"));
      parts.push(paint(at(new THREE.IcosahedronGeometry(0.24, 0).scale(1.3, 0.7, 0.8), x + 0.25, 1.35, z + 0.05), "#7cc855"));
      if (rng() < 0.75) {
        const bunch = new THREE.ConeGeometry(0.09, 0.2, 6);
        bunch.rotateX(Math.PI);
        parts.push(paint(at(bunch, x - 0.15, 0.78, z + 0.2), v % 2 ? "#6c3c8f" : "#9ed24a"));
      }
    }
  }
  // End-post sign + a crate of picked grapes.
  parts.push(rbox(0.9, 0.4, 0.05, PAL.cream, -L / 2 - 0.4, 1.0, 2.9, 0.03), pbox(0.08, 1.4, 0.08, PAL.woodDark, -L / 2 - 0.4, -0.3, 2.86));
  parts.push(at(textGeometry("VINO", 0.18, "#6c3c8f", 0.55), -L / 2 - 0.4, 1.11, 2.93));
  parts.push(pbox(0.55, 0.25, 0.4, PAL.woodLight, L / 2 + 0.5, 0, 2.6));
  for (let k = 0; k < 5; k++) parts.push(pball(0.08, "#6c3c8f", L / 2 + 0.35 + (k % 3) * 0.14, 0.3, 2.5 + Math.floor(k / 3) * 0.15, 1, 5));
  return merge(parts);
}

const vineyardProp: PropDefinition = {
  id: "meadow-vineyard",
  name: "Vineyard rows",
  // Vineyards are planned parcels now (flora "vine" rows).
  zones: [],
  radius: 4.6,
  weight: 0.35,
  maxCount: 10,
  orient: "face-road",
  ground: "align",
  sink: 0.05,
  maxTilt: 0.32,
  maxDrop: 3,
  build(rng) {
    const v = Math.floor(rng() * 2);
    return group(vcMesh(geoCache(`vine${v}`, () => vineyard(v))));
  },
};

// ------------------------------------------------------------ summit shrine lanterns

function shrine(): { solid: Geo; cloth: Geo; glow: Geo } {
  const parts: Geo[] = [];
  // Small vermilion frame with a tiled cap.
  for (const s of [-1, 1]) parts.push(pcyl(0.09, 0.11, 2.6, "#e2482f", s * 0.9, -0.3, 0, 8), pcyl(0.14, 0.16, 0.2, PAL.black, s * 0.9, -0.05, 0, 8));
  parts.push(rbox(2.4, 0.16, 0.34, PAL.black, 0, 2.3, 0, 0.04), rbox(2.1, 0.14, 0.22, "#e2482f", 0, 1.95, 0, 0.03));
  parts.push(pbox(0.36, 0.3, 0.06, PAL.yellow, 0, 2.05, 0.12));
  // Offering box, stone step, little stone fox statues.
  parts.push(grain(at(new THREE.BoxGeometry(0.7, 0.45, 0.42, 3, 1, 1), 0, 0.22, -0.2), PAL.wood, PAL.woodDark, "x", 20));
  parts.push(rbox(1.2, 0.15, 0.6, PAL.stoneGrey, 0, -0.05, 0.35, 0.04));
  for (const s of [-1, 1]) {
    parts.push(rbox(0.3, 0.3, 0.3, PAL.stoneGrey, s * 0.6, 0, 0.9, 0.04));
    parts.push(pball(0.12, PAL.white, s * 0.6, 0.45, 0.9, 1.3, 8));
    parts.push(pball(0.08, PAL.white, s * 0.6, 0.63, 0.96, 1, 6));
    parts.push(pbox(0.1, 0.05, 0.03, "#e2482f", s * 0.6, 0.48, 1.03));
  }
  // Hanging paper lanterns: cords (solid) + lantern bodies (cloth, they swing).
  const cl: Geo[] = [];
  for (const s of [-1, 0, 1]) {
    const x = s * 0.6;
    parts.push(prod(v3(x, 1.95, 0), v3(x, 1.7, 0), 0.01, PAL.black, 3));
    const lantern = merge([
      paintFaces(at(new THREE.SphereGeometry(0.2, 10, 6).scale(1, 1.3, 1), x, 1.42, 0), (_f, c) => (Math.abs(c.y - 1.42) < 0.07 ? PAL.white : "#e2482f")),
      pcyl(0.1, 0.1, 0.06, PAL.black, x, 1.66, 0, 8),
      pcyl(0.1, 0.1, 0.05, PAL.black, x, 1.13, 0, 8),
      pbox(0.02, 0.18, 0.02, PAL.yellow, x, 0.95, 0),
    ]);
    cl.push(withSway(lantern, (p) => (1.72 - p.y) * 0.35, s));
  }
  const glow = merge([-1, 0, 1].map((s) => pball(0.12, "#ffcf6e", s * 0.6, 1.42, 0.12, 1, 6)));
  return { solid: merge(parts), cloth: mergeCloth(cl), glow };
}

const shrineProp: PropDefinition = {
  id: "summit-shrine-lanterns",
  name: "Summit shrine with lanterns",
  zones: ["summit", "hillside"],
  radius: 1.3,
  weight: 0.6,
  maxCount: 6,
  orient: "face-road",
  build() {
    return group(
      vcMesh(geoCache("shrine", () => shrine().solid)),
      clothMesh(geoCache("shrineC", () => shrine().cloth)),
      glowMesh(geoCache("shrineG", () => shrine().glow))
    );
  },
};

// ------------------------------------------------------------ KOM water station

function waterStation(): { solid: Geo; cloth: Geo } {
  const parts: Geo[] = [];
  // Folding table with white cloth.
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push(pbox(0.05, 0.76, 0.05, PAL.steel, sx * 0.85, -0.05, sz * 0.32));
  parts.push(rbox(1.9, 0.05, 0.8, PAL.white, 0, 0.72, 0, 0.02));
  parts.push(pbox(1.9, 0.3, 0.02, PAL.white, 0, 0.45, 0.41));
  for (let i = 0; i < 6; i++) parts.push(pball(0.07, PAL.red, -0.75 + i * 0.3, 0.6, 0.43, 1, 6)); // polka dots on skirt
  // Paper cups, bottles, bananas.
  for (let i = 0; i < 10; i++) parts.push(pcyl(0.045, 0.035, 0.1, i % 3 ? PAL.white : PAL.sky, -0.7 + (i % 5) * 0.16, 0.77, 0.15 + Math.floor(i / 5) * 0.14, 6));
  for (let i = 0; i < 4; i++) {
    parts.push(pcyl(0.04, 0.04, 0.2, i % 2 ? PAL.blue : PAL.teal, 0.25 + i * 0.12, 0.77, -0.1, 6));
    parts.push(pcyl(0.02, 0.02, 0.04, PAL.white, 0.25 + i * 0.12, 0.97, -0.1, 5));
  }
  for (let i = 0; i < 3; i++) {
    const ban = new THREE.TorusGeometry(0.12, 0.035, 4, 8, Math.PI * 0.7);
    ban.rotateX(-Math.PI / 2);
    parts.push(paint(at(ban, 0.75, 0.8 + i * 0.035, 0.1), PAL.yellow));
  }
  // Water jerrycans + crate under the table.
  parts.push(rbox(0.35, 0.45, 0.25, PAL.blue, -0.5, 0, -0.1, 0.05), rbox(0.35, 0.45, 0.25, PAL.blue, -0.1, 0, -0.1, 0.05));
  parts.push(pbox(0.5, 0.3, 0.35, PAL.yellow, 0.5, 0, -0.05));
  // Gazebo tent: four poles + polka-dot roof.
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push(pcyl(0.035, 0.035, 2.3, PAL.white, sx * 1.25, -0.1, sz * 1.0 - 0.1, 6));
  parts.push(rbox(0.8, 0.4, 0.05, PAL.white, 1.6, 1.6, 0.9, 0.03));
  parts.push(at(textGeometry("KOM", 0.22, PAL.red, 0.55), 1.6, 1.69, 0.93));
  parts.push(pbox(0.06, 1.8, 0.06, PAL.white, 1.6, -0.2, 0.86));
  const roof = new THREE.ConeGeometry(1.95, 0.6, 4, 1, true);
  roof.rotateY(Math.PI / 4);
  roof.scale(1, 1, 0.8);
  const cloth: Geo[] = [paintFaces(at(roof, 0, 2.5, -0.1), (f) => (f % 3 === 0 ? PAL.red : PAL.white))];
  for (let i = 0; i < 4; i++) {
    const val = new THREE.BoxGeometry(2.5, 0.22, 0.03);
    val.translate(0, 2.1, 1.0);
    if (i % 2) val.scale(0.8, 1, 1.25);
    val.rotateY((i * Math.PI) / 2);
    val.translate(0, 0, -0.1);
    cloth.push(paint(val, i % 2 ? PAL.white : PAL.red));
  }
  for (let i = 0; i < 6; i++) cloth.push(pball(0.08, PAL.red, -1.0 + i * 0.4, 2.1, 0.92, 1, 6));
  return { solid: merge(parts), cloth: withSway(merge(cloth), (p) => Math.max(0, 2.6 - p.y) * 0.12, 0.3) };
}

const waterStationProp: PropDefinition = {
  id: "summit-water-station",
  name: "KOM water station",
  zones: ["summit"],
  radius: 1.8,
  weight: 0.5,
  maxCount: 2,
  orient: "face-road",
  build() {
    return group(vcMesh(geoCache("ws", () => waterStation().solid)), clothMesh(geoCache("wsC", () => mergeCloth([waterStation().cloth]))));
  },
};

// ------------------------------------------------------------ polka-dot summit flags

function komFlags(): { solid: Geo; cloth: Geo } {
  const parts: Geo[] = [];
  const cl: Geo[] = [];
  for (let i = 0; i < 3; i++) {
    const x = (i - 1) * 1.1;
    const h = 3.2 + (i % 2) * 0.5;
    parts.push(pcyl(0.035, 0.045, h + 0.5, PAL.white, x, -0.5, 0, 6), pball(0.07, PAL.red, x, h + 0.05, 0, 1, 6));
    // Feather flag: tall curved banner.
    const flag = new THREE.BoxGeometry(0.6, 1.9, 0.03, 1, 4, 1);
    const pos = flag.attributes.position;
    for (let k = 0; k < pos.count; k++) {
      const y = pos.getY(k);
      pos.setX(k, pos.getX(k) * (0.75 + 0.25 * Math.cos((y / 1.9) * 2)) + 0.3 + Math.max(0, y) * 0.15);
    }
    const g = paintFaces(at(flag, x, h - 1.0, 0), (f, c) => ((Math.floor(c.y * 3.2) + Math.floor((c.x - x) * 5)) % 3 === 0 ? PAL.red : PAL.white));
    cl.push(withSway(g, (p) => (p.x - x) * 0.6, i));
  }
  void buntingCloth;
  void grain;
  return { solid: merge(parts), cloth: mergeCloth(cl) };
}

const komFlagsProp: PropDefinition = {
  id: "summit-kom-flags",
  name: "Polka-dot feather flags",
  zones: ["summit"],
  radius: 1.0,
  weight: 0.35,
  maxCount: 12,
  orient: "face-road",
  build() {
    return group(vcMesh(geoCache("komf", () => komFlags().solid)), clothMesh(geoCache("komfC", () => komFlags().cloth)));
  },
};

export const COUNTRY_EXTRA_PROPS: PropDefinition[] = [picnicProp, vineyardProp, shrineProp, waterStationProp, komFlagsProp];
