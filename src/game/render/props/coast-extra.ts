import * as THREE from "three";
import { at, paint, paintFaces, type Geo } from "./countryside-geo";
import {
  PAL,
  STRIPES,
  clothMesh,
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
 * Coast props: lifeguard tower, kayaks, a fishing pier out over the water,
 * stacked lobster pots and striped deck chairs.
 */

const group = (...o: THREE.Object3D[]) => {
  const g = new THREE.Group();
  g.add(...o);
  return g;
};

// ------------------------------------------------------------ lifeguard tower

function lifeguardTower(): { solid: Geo; cloth: Geo } {
  const parts: Geo[] = [];
  const P = 2.2; // platform height
  // Splayed legs that run into the sand.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) parts.push(pbar(v3(sx * 0.95, -0.8, sz * 0.95), v3(sx * 0.7, P, sz * 0.7), 0.14, PAL.white));
    parts.push(pbar(v3(sx * 0.9, 0.5, -0.9), v3(sx * 0.75, 1.8, 0.75), 0.07, PAL.white));
  }
  parts.push(grain(at(new THREE.BoxGeometry(2.0, 0.12, 2.3, 6, 1, 1), 0, P + 0.06, 0.15), PAL.plank, PAL.woodLight, "x", 9));
  // Hut with red/white planks.
  const hut = new THREE.BoxGeometry(1.6, 1.5, 1.4, 6, 1, 1);
  parts.push(paintFaces(at(hut, 0, P + 0.87, -0.15), (_f, c) => (Math.floor((c.x + 0.8) * 3.75) % 2 ? PAL.red : PAL.white)));
  parts.push(pbox(1.0, 0.6, 0.06, PAL.glass, 0, P + 0.95, 0.56));
  parts.push(pbox(1.1, 0.08, 0.12, PAL.white, 0, P + 0.9, 0.58));
  // Roof.
  for (const s of [-1, 1]) {
    const r = new THREE.BoxGeometry(1.2, 0.08, 1.9);
    r.rotateZ(s * -0.45);
    parts.push(paint(at(r, s * 0.5, P + 1.86, -0.15), PAL.red));
  }
  parts.push(pbox(0.1, 0.1, 1.95, PAL.white, 0, P + 2.06, -0.15));
  // Railings + ladder + lifebuoy + rescue board.
  for (const sx of [-1, 1]) parts.push(pbox(0.05, 0.8, 0.05, PAL.white, sx * 0.95, P + 0.12, 1.25));
  parts.push(pbox(1.95, 0.06, 0.06, PAL.white, 0, P + 0.9, 1.25));
  parts.push(pbox(1.95, 0.05, 0.05, PAL.white, 0, P + 0.5, 1.25));
  for (const sx of [-1, 1]) parts.push(pbar(v3(sx * 0.3, -0.2, 2.6), v3(sx * 0.3, P + 0.1, 1.3), 0.06, PAL.woodLight));
  for (let i = 0; i < 6; i++) {
    const t = (i + 0.5) / 6;
    parts.push(pbox(0.62, 0.05, 0.1, PAL.woodLight, 0, -0.2 + t * (P + 0.3), 2.6 - t * 1.3));
  }
  const buoy = new THREE.TorusGeometry(0.26, 0.07, 6, 14);
  parts.push(paintFaces(at(buoy, 0.6, P + 1.05, 0.62), (_f, c) => (Math.atan2(c.y - P - 1.05, c.x - 0.6) * 2 > 0 === c.x > 0.6 ? PAL.red : PAL.white)));
  const board = new THREE.CapsuleGeometry(0.22, 1.6, 2, 8);
  board.scale(1, 1, 0.25);
  board.rotateZ(0.12);
  parts.push(paint(at(board, -1.25, 1.1, 0.4), PAL.yellow));
  // Flag on the roof (cloth).
  parts.push(pcyl(0.03, 0.03, 1.6, PAL.white, 0.7, P + 1.8, -0.15, 6));
  const flag = merge([pbox(0.7, 0.24, 0.03, PAL.red, 1.05, P + 3.04, -0.15), pbox(0.7, 0.24, 0.03, PAL.yellow, 1.05, P + 2.8, -0.15)]);
  const cloth = withSway(flag, (p) => (p.x - 0.7) * 0.9, 0.7);
  return { solid: merge(parts), cloth };
}

const lifeguardProp: PropDefinition = {
  id: "beach-lifeguard-tower",
  name: "Lifeguard tower",
  zones: ["beach"],
  radius: 1.8,
  weight: 0.25,
  maxCount: 4,
  orient: "face-road",
  ground: "min",
  build() {
    // Face away from the road (toward the sea).
    const g = group(vcMesh(geoCache("lifeguard", () => lifeguardTower().solid)), clothMesh(geoCache("lifeguardC", () => mergeCloth([lifeguardTower().cloth]))));
    g.rotation.y = Math.PI;
    return group(g);
  },
};

// ------------------------------------------------------------ kayaks

function kayak(hex: string): Geo {
  const parts: Geo[] = [];
  const hull = new THREE.SphereGeometry(0.5, 12, 6);
  hull.scale(0.62, 0.42, 3.6);
  parts.push(
    paintFaces(at(hull, 0, 0.2, 0), (_f, c) => (c.y > 0.24 ? hex : c.y > 0.12 ? "#" + new THREE.Color(hex).multiplyScalar(0.85).getHexString() : PAL.white))
  );
  parts.push(pcyl(0.17, 0.2, 0.08, PAL.black, 0, 0.32, 0.1, 10));
  parts.push(pcyl(0.2, 0.2, 0.04, "#" + new THREE.Color(hex).multiplyScalar(0.7).getHexString(), 0, 0.37, 0.1, 10));
  parts.push(pbox(0.3, 0.03, 0.4, PAL.yellow, 0, 0.36, -0.6)); // hatch
  return merge(parts);
}

function kayaks(v: number): Geo {
  const cols = [PAL.orange, PAL.yellow, PAL.red, PAL.sky, PAL.green];
  const parts: Geo[] = [];
  const n = 2 + (v % 2);
  for (let i = 0; i < n; i++) {
    const g = kayak(cols[(i + v) % cols.length]);
    g.rotateY(0.15 * (i - 1));
    parts.push(at(g, (i - (n - 1) / 2) * 0.82, 0, i * 0.2));
  }
  // Paddle laid across.
  parts.push(prod(v3(-1.2, 0.48, 0.4), v3(1.2, 0.5, 0.2), 0.025, PAL.black, 5));
  for (const s of [-1, 1]) {
    const blade = new THREE.SphereGeometry(0.15, 6, 4);
    blade.scale(1.6, 0.18, 0.8);
    parts.push(paint(at(blade, s * 1.3, 0.49, 0.3 - s * 0.1), PAL.red));
  }
  parts.push(pcyl(0.18, 0.18, 0.26, PAL.orange, 1.4, 0, -0.9, 8)); // dry bag
  return merge(parts);
}

const kayakProp: PropDefinition = {
  id: "beach-kayaks",
  name: "Kayaks on the sand",
  zones: ["beach", "shore"],
  radius: 1.7,
  weight: 0.5,
  orient: "random",
  ground: "align",
  sink: 0.08,
  build(rng) {
    const v = Math.floor(rng() * 4);
    return group(vcMesh(geoCache(`kayaks${v}`, () => kayaks(v))));
  },
};

// ------------------------------------------------------------ fishing pier

const PIER_L = 11;
const DECK = 1.0;

function fishingPier(): { solid: Geo; cloth: Geo; glow: Geo } {
  const parts: Geo[] = [];
  const W = 2.2;
  // Planks with grain, starting on the land (z = -2) and running out to sea (+Z).
  const n = Math.round((PIER_L + 2) / 0.4);
  for (let i = 0; i < n; i++) {
    const z = -2 + (i + 0.5) * 0.4;
    const plank = grain(new THREE.BoxGeometry(W + ((i * 7) % 3) * 0.04, 0.08, 0.36, 3, 1, 1), PAL.plank, PAL.woodLight, "x", 6 + (i % 3));
    parts.push(at(plank, ((i * 13) % 5) * 0.01, DECK, z));
  }
  for (const s of [-1, 1]) parts.push(pbox(0.14, 0.24, PIER_L + 2, PAL.woodDark, s * (W / 2 - 0.2), DECK - 0.28, PIER_L / 2 - 1));
  // Piles into the sea bed; tall ones become mooring posts.
  for (let z = 0; z <= PIER_L; z += 2.75) {
    for (const s of [-1, 1]) parts.push(pcyl(0.14, 0.16, (z % 5.5 === 0 ? 1.0 : 0.1) + DECK + 3.2, PAL.woodDark, s * (W / 2 + 0.05), -3.2, z, 8));
    parts.push(pbar(v3(-W / 2, -0.6, z), v3(W / 2, DECK - 0.3, z), 0.08, PAL.wood));
  }
  // T-head platform at the end with a bench and a lamp.
  parts.push(grain(at(new THREE.BoxGeometry(4.4, 0.1, 2.0, 6, 1, 1), 0, DECK + 0.01, PIER_L + 0.6), PAL.plank, PAL.woodLight, "x", 7));
  for (const sx of [-1, 1]) parts.push(pcyl(0.14, 0.16, DECK + 3.4, PAL.woodDark, sx * 2.1, -3.2, PIER_L + 1.5, 8));
  for (const sx of [-1, 1]) parts.push(pbox(0.06, 1.0, 0.06, PAL.white, sx * 2.15, DECK, PIER_L + 1.55));
  parts.push(pbox(4.36, 0.06, 0.06, PAL.white, 0, DECK + 0.95, PIER_L + 1.55));
  parts.push(pbox(4.36, 0.05, 0.05, PAL.white, 0, DECK + 0.5, PIER_L + 1.55));
  parts.push(rbox(1.4, 0.08, 0.4, PAL.sky, -1.1, DECK + 0.45, PIER_L + 0.2, 0.03));
  for (const sx of [-1, 1]) parts.push(pbox(0.06, 0.45, 0.35, PAL.iron, -1.1 + sx * 0.6, DECK + 0.05, PIER_L + 0.2));
  parts.push(pcyl(0.05, 0.06, 2.8, PAL.iron, 1.8, DECK, PIER_L - 0.2, 6));
  parts.push(pcyl(0.18, 0.04, 0.16, PAL.iron, 1.8, DECK + 3.08, PIER_L - 0.2, 6));
  // Fishing rods leaning on the rail + lines into the water + tackle.
  for (const [x, ang] of [
    [-0.6, 0.5],
    [0.9, -0.35],
  ]) {
    const base = v3(x, DECK + 0.1, PIER_L + 1.2);
    const tip = v3(x + Math.sin(ang) * 1.4, DECK + 2.2, PIER_L + 1.2 + 2.0);
    parts.push(prod(base, tip, 0.022, PAL.black, 4));
    parts.push(prod(tip, v3(tip.x, 0.0, tip.z + 0.5), 0.006, "#f6f3e8", 3));
    parts.push(pball(0.06, PAL.red, tip.x, 0.08, tip.z + 0.5, 1, 6));
    parts.push(pcyl(0.06, 0.06, 0.08, PAL.steel, base.x, base.y + 0.25, base.z + 0.2, 6).rotateX(0));
  }
  parts.push(pcyl(0.16, 0.13, 0.3, PAL.blue, 0.2, DECK + 0.05, PIER_L + 0.9, 8)); // bucket
  parts.push(rbox(0.5, 0.3, 0.32, PAL.red, -0.3, DECK + 0.05, PIER_L + 0.7, 0.05)); // tackle box
  parts.push(pbox(0.52, 0.04, 0.12, PAL.white, -0.3, DECK + 0.35, PIER_L + 0.7));
  // Lifebuoy.
  const buoy = new THREE.TorusGeometry(0.28, 0.07, 6, 14);
  buoy.rotateY(Math.PI / 2);
  parts.push(paint(at(buoy, -W / 2 - 0.12, DECK + 0.6, 3), PAL.orange));
  // Pennant bunting on the T-head rail.
  const cloth = buntingCloth(4.2, DECK + 1.9, 0.25, [PAL.red, PAL.white, PAL.blue], 2.1);
  cloth.translate(0, 0, PIER_L + 1.55);
  parts.push(pcyl(0.03, 0.03, 1.0, PAL.white, -2.15, DECK + 0.95, PIER_L + 1.55, 5), pcyl(0.03, 0.03, 1.0, PAL.white, 2.15, DECK + 0.95, PIER_L + 1.55, 5));
  const glow = pcyl(0.14, 0.14, 0.3, "#ffe08a", 1.8, DECK + 2.78, PIER_L - 0.2, 6);
  return { solid: merge(parts), cloth, glow };
}

const fishingPierProp: PropDefinition = {
  id: "shore-fishing-pier",
  name: "Fishing pier",
  zones: ["shore"],
  radius: 3.2,
  weight: 0.6,
  maxCount: 6,
  orient: "face-road",
  ground: "water",
  build() {
    return group(
      vcMesh(geoCache("pier", () => fishingPier().solid)),
      clothMesh(geoCache("pierC", () => mergeCloth([fishingPier().cloth]))),
      glowMesh(geoCache("pierG", () => fishingPier().glow))
    );
  },
};

// ------------------------------------------------------------ lobster pots

function lobsterPot(hex: string): Geo {
  const parts: Geo[] = [];
  parts.push(pbox(0.7, 0.06, 0.5, PAL.woodDark, 0, 0, 0));
  // Hooped cage: half-cylinder frame + netting body.
  const body = new THREE.CylinderGeometry(0.25, 0.25, 0.68, 10, 1, false, -Math.PI / 2, Math.PI);
  body.rotateZ(Math.PI / 2);
  parts.push(paint(at(body, 0, 0.06, 0), "#5b7f6a"));
  for (const x of [-0.3, 0, 0.3]) {
    const hoop = new THREE.TorusGeometry(0.26, 0.02, 3, 10, Math.PI);
    hoop.rotateY(Math.PI / 2);
    parts.push(paint(at(hoop, x, 0.06, 0), hex));
  }
  parts.push(pcyl(0.08, 0.08, 0.03, PAL.rope, 0.35, 0.18, 0, 8).rotateZ(Math.PI / 2).translate(0, 0, 0));
  return merge(parts);
}

function lobsterStack(v: number): Geo {
  const parts: Geo[] = [];
  const cols = [PAL.yellow, PAL.orange, PAL.blue, PAL.red];
  const pot = (x: number, y: number, z: number, ry: number, c: number) => {
    const g = lobsterPot(cols[(c + v) % cols.length]);
    g.rotateY(ry);
    parts.push(at(g, x, y, z));
  };
  pot(-0.38, 0, 0, 0.03, 0);
  pot(0.38, 0, 0.04, -0.04, 1);
  pot(0, 0.33, 0.02, 0.06, 2);
  if (v % 2) pot(1.15, 0, 0.3, 0.6, 3);
  // Floats + rope coil + a crate.
  for (let i = 0; i < 3; i++) parts.push(pball(0.13, i % 2 ? PAL.red : PAL.white, -0.9 + i * 0.15, 0.12, 0.55 - i * 0.12, 1, 8));
  const coil = new THREE.TorusGeometry(0.22, 0.05, 5, 12);
  coil.rotateX(Math.PI / 2);
  parts.push(paint(at(coil, 0.5, 0.05, 0.65), PAL.rope));
  parts.push(paint(at(new THREE.TorusGeometry(0.14, 0.05, 5, 10).rotateX(Math.PI / 2), 0.5, 0.13, 0.65), PAL.rope));
  return merge(parts);
}

const lobsterPotsProp: PropDefinition = {
  id: "harbour-lobster-pots",
  name: "Stacked lobster pots",
  zones: ["harbour", "shore", "beach"],
  radius: 1.2,
  weight: 0.7,
  orient: "random",
  ground: "align",
  sink: 0.05,
  build(rng) {
    const v = Math.floor(rng() * 4);
    return group(vcMesh(geoCache(`lob${v}`, () => lobsterStack(v))));
  },
};

// ------------------------------------------------------------ deck chairs

function deckChairs(v: number): { solid: Geo; cloth: Geo } {
  const parts: Geo[] = [];
  const cl: Geo[] = [];
  for (let i = 0; i < 2; i++) {
    const x = (i - 0.5) * 1.0;
    const [a, b] = STRIPES[(v + i) % STRIPES.length];
    const frame: Geo[] = [];
    for (const s of [-1, 1]) {
      frame.push(pbar(v3(s * 0.28, 0, -0.55), v3(s * 0.28, 0.95, 0.15), 0.04, PAL.woodLight));
      frame.push(pbar(v3(s * 0.3, 0, 0.45), v3(s * 0.3, 0.45, -0.25), 0.04, PAL.woodLight));
      frame.push(pbar(v3(s * 0.3, 0.42, 0.42), v3(s * 0.3, 0.42, -0.1), 0.035, PAL.woodLight));
    }
    frame.push(pbox(0.6, 0.04, 0.04, PAL.woodLight, 0, 0.93, 0.13));
    parts.push(...frame.map((g) => at(g, x, 0, 0)));
    // Canvas sling: striped strips from the top bar sagging to the front.
    const n = 5;
    for (let k = 0; k < n; k++) {
      const sx = -0.25 + ((k + 0.5) * 0.5) / n;
      const strip = merge([
        pbar(v3(sx, 0.9, 0.12), v3(sx, 0.36, -0.1), 0.1, k % 2 ? a : b, 0.02),
        pbar(v3(sx, 0.36, -0.1), v3(sx, 0.4, -0.38), 0.1, k % 2 ? a : b, 0.02),
      ]);
      cl.push(at(strip, x, 0, 0));
    }
  }
  // Cool box + towel.
  parts.push(rbox(0.5, 0.34, 0.34, PAL.blue, 0, 0, -0.9, 0.05), rbox(0.52, 0.06, 0.36, PAL.white, 0, 0.34, -0.9, 0.03));
  parts.push(pbox(0.7, 0.025, 1.3, STRIPES[v % STRIPES.length][0], 1.3, 0, -0.2));
  const cloth = withSway(merge(cl), (p) => Math.max(0, 0.45 - Math.abs(p.y - 0.45)) * 0.3, v);
  return { solid: merge(parts), cloth };
}

const deckChairProp: PropDefinition = {
  id: "beach-deck-chairs",
  name: "Striped deck chairs",
  zones: ["beach"],
  radius: 1.5,
  weight: 0.7,
  orient: "face-road",
  ground: "align",
  sink: 0.03,
  build(rng) {
    const v = Math.floor(rng() * 4);
    const g = group(vcMesh(geoCache(`dc${v}`, () => deckChairs(v).solid)), clothMesh(geoCache(`dcc${v}`, () => mergeCloth([deckChairs(v).cloth]))));
    // Chairs face the sea (away from the road).
    g.rotation.y = Math.PI;
    return group(g);
  },
};

export const COAST_PROPS: PropDefinition[] = [lifeguardProp, kayakProp, fishingPierProp, lobsterPotsProp, deckChairProp];
