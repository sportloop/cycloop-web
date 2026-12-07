import * as THREE from "three";
import { at, paint, paintFaces, textGeometry, textWidth, type Geo } from "./countryside-geo";
import {
  FLOWERS,
  PAL,
  STRIPES,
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
  pick,
  place,
  prod,
  range,
  rbox,
  v3,
  vcMesh,
  withSway,
} from "./kit";
import type { PropDefinition } from "./types";

/**
 * Village life: café terraces, mailboxes, bannered lamp posts, garden walls
 * with gates, a well, bunting lines and a roadside fruit stand. Everything is
 * vertex-coloured (bakes into one draw call per chunk); fluttering cloth uses
 * the shared wind-animated cloth material.
 */

const group = (...o: THREE.Object3D[]) => {
  const g = new THREE.Group();
  g.add(...o);
  return g;
};

// ------------------------------------------------------------ café terrace

function bistroSet(rng: () => number, parts: Geo[], x: number, z: number, seat: string) {
  parts.push(pcyl(0.36, 0.36, 0.04, PAL.white, x, 0.72, z, 12));
  parts.push(pcyl(0.03, 0.03, 0.72, PAL.ironGreen, x, 0, z, 6));
  parts.push(pcyl(0.06, 0.22, 0.05, PAL.ironGreen, x, 0, z, 8));
  parts.push(pcyl(0.045, 0.04, 0.09, PAL.white, x + 0.12, 0.76, z + 0.04, 8));
  parts.push(pcyl(0.035, 0.035, 0.16, pick(rng, [PAL.green, PAL.red, PAL.orange]), x - 0.1, 0.76, z - 0.06, 6));
  parts.push(pcyl(0.08, 0.08, 0.02, PAL.white, x - 0.12, 0.76, z + 0.12, 10));
  for (let k = 0; k < 2 + (rng() < 0.5 ? 1 : 0); k++) {
    const a = (k / 3) * Math.PI * 2 + range(rng, -0.3, 0.3);
    const cx = x + Math.cos(a) * 0.68;
    const cz = z + Math.sin(a) * 0.68;
    const chair: Geo[] = [
      rbox(0.42, 0.06, 0.42, seat, 0, 0.42, 0, 0.03),
      rbox(0.42, 0.42, 0.05, seat, 0, 0.5, -0.2, 0.02),
      ...[-1, 1].flatMap((sx) => [pbox(0.035, 0.44, 0.035, PAL.ironGreen, sx * 0.18, 0, 0.17), pbox(0.035, 0.9, 0.035, PAL.ironGreen, sx * 0.18, 0, -0.19)]),
    ];
    const g = merge(chair);
    g.rotateY(-a - Math.PI / 2);
    parts.push(at(g, cx, 0, cz));
  }
}

function squareParasol(colours: readonly [string, string], s = 1.3): Geo {
  // Four-sided canopy with scalloped valance; sway weight grows to the edges.
  const parts: Geo[] = [];
  const canopy = new THREE.ConeGeometry(s * Math.SQRT2, 0.55, 4, 1, true);
  canopy.rotateY(Math.PI / 4);
  parts.push(
    paintFaces(at(canopy, 0, 2.55, 0), (f) => (f % 2 ? colours[0] : colours[1]))
  );
  for (let i = 0; i < 4; i++) {
    const v = new THREE.BoxGeometry(s * 2, 0.2, 0.03);
    v.translate(0, 2.18, s);
    v.rotateY((i * Math.PI) / 2);
    parts.push(paint(v, colours[i % 2]));
  }
  parts.push(pball(0.07, colours[0], 0, 2.88, 0));
  return withSway(merge(parts), (p) => (Math.hypot(p.x, p.z) / (s * 1.4)) ** 2 * 0.35, 0);
}

function cafeTerrace(variant: number): { solid: Geo; cloth: Geo } {
  const rng = seededRng(variant * 31 + 5);
  const parts: Geo[] = [];
  const [a, b] = STRIPES[variant % STRIPES.length];
  // Low timber deck with a plinth that runs into the ground.
  parts.push(pbox(4.2, 0.6, 2.8, PAL.stoneDark, 0, -0.5, 0));
  parts.push(grain(at(new THREE.BoxGeometry(4.3, 0.1, 2.9, 8, 1, 1), 0, 0.08, 0), PAL.plank, PAL.woodLight, "x", 7.5));
  // Planter border on the road side + ends.
  for (const x of [-1.6, 1.6]) {
    parts.push(rbox(0.9, 0.42, 0.36, PAL.white, x, 0.13, 1.26, 0.04));
    parts.push(...flowerClump(rng, 0.24, x - 0.2, 0.62, 1.26, 4), ...flowerClump(rng, 0.22, x + 0.22, 0.6, 1.26, 3));
  }
  bistroSet(rng, parts, -1.0, -0.1, a);
  bistroSet(rng, parts, 1.0, 0.1, b === PAL.white || b === PAL.cream ? a : b);
  // Parasol poles + bases.
  for (const x of [-1.0, 1.0]) {
    parts.push(pcyl(0.03, 0.03, 2.5, PAL.white, x, 0.13, x * 0.1, 6));
    parts.push(pcyl(0.18, 0.2, 0.08, PAL.iron, x, 0.13, x * 0.1, 8));
  }
  // Chalkboard A-frame menu.
  const board = merge([
    pbar(v3(-0.22, 0, 0.18), v3(-0.22, 0.8, 0), 0.04, PAL.wood),
    pbar(v3(0.22, 0, 0.18), v3(0.22, 0.8, 0), 0.04, PAL.wood),
    pbar(v3(-0.22, 0, -0.18), v3(-0.22, 0.8, 0), 0.04, PAL.wood),
    pbar(v3(0.22, 0, -0.18), v3(0.22, 0.8, 0), 0.04, PAL.wood),
    place(pbox(0.42, 0.6, 0.03, "#2d3530", 0, -0.3, 0), 0, 0.42, 0.09, 0, -0.22),
    place(pbox(0.3, 0.03, 0.01, "#f6f3e8", 0, 0, 0), 0, 0.55, 0.115, 0, -0.22),
    place(pbox(0.22, 0.03, 0.01, "#f6c945", 0, 0, 0), 0, 0.45, 0.095, 0, -0.22),
  ]);
  parts.push(at(board, 0, 0.13, 1.5));
  const cloth = merge([at(squareParasol([a, b]), -1.0, 0.13, -0.1), at(squareParasol([b === PAL.white ? a : b, a]), 1.0, 0.13, 0.1)].map((g) => g));
  return { solid: merge(parts), cloth };
}

/** Deterministic rng for cached geometry. */
function seededRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const cafeTerraceProp: PropDefinition = {
  id: "village-cafe-terrace",
  name: "Café terrace with parasols",
  zones: ["village", "harbour"],
  radius: 2.4,
  weight: 0.9,
  maxCount: 14,
  orient: "face-road",
  ground: "level",
  sink: 0.08,
  maxDrop: 0.9,
  build(rng) {
    const v = Math.floor(rng() * 4);
    const solid = geoCache(`terrace${v}`, () => cafeTerrace(v).solid);
    const cloth = geoCache(`terraceCloth${v}`, () => mergeCloth([cafeTerrace(v).cloth]));
    return group(vcMesh(solid), clothMesh(cloth));
  },
};

// ------------------------------------------------------------ mailbox

function mailbox(v: number): Geo {
  if (v === 0) {
    // Red pillar box.
    return merge([
      pcyl(0.27, 0.3, 0.12, PAL.black, 0, -0.1, 0, 12),
      pcyl(0.25, 0.25, 1.15, PAL.red, 0, 0, 0, 12),
      pcyl(0.29, 0.29, 0.1, PAL.red, 0, 1.15, 0, 12),
      pball(0.27, PAL.red, 0, 1.25, 0, 0.55, 10),
      pbox(0.3, 0.05, 0.06, PAL.black, 0, 0.98, 0.24),
      pbox(0.22, 0.18, 0.04, PAL.white, 0, 0.7, 0.24),
      pbox(0.08, 0.06, 0.03, "#f6c945", 0, 1.06, 0.26),
    ]);
  }
  // Yellow wall-style box on a post.
  return merge([
    pbox(0.1, 1.05, 0.1, PAL.woodDark, 0, -0.2, -0.05),
    rbox(0.46, 0.5, 0.32, "#f6c945", 0, 0.85, 0.03, 0.06),
    pbox(0.3, 0.04, 0.04, PAL.black, 0, 1.2, 0.2),
    pbox(0.12, 0.12, 0.03, PAL.blue, 0, 1.02, 0.2),
    pball(0.08, "#f6c945", 0, 1.36, 0.03, 0.5, 8),
    ...flowerClump(seededRng(v), 0.2, 0.18, 0.06, 0.1, 3),
  ]);
}

const mailboxProp: PropDefinition = {
  id: "village-mailbox",
  name: "Post box",
  zones: ["village", "roadside"],
  radius: 0.4,
  weight: 0.35,
  maxCount: 16,
  orient: "face-road",
  build(rng) {
    const v = rng() < 0.5 ? 0 : 1;
    return group(vcMesh(geoCache(`mailbox${v}`, () => mailbox(v))));
  },
};

// ------------------------------------------------------------ lamp + banners

function bannerLamp(v: number): { solid: Geo; cloth: Geo; glow: Geo } {
  const [a, b] = STRIPES[v % STRIPES.length];
  const solid = merge([
    pcyl(0.12, 0.18, 0.5, PAL.iron, 0, -0.1, 0, 8),
    pcyl(0.06, 0.07, 3.9, PAL.iron, 0, 0.4, 0, 8),
    pcyl(0.09, 0.09, 0.12, "#e0b443", 0, 1.2, 0, 8),
    pball(0.1, "#e0b443", 0, 4.4, 0, 1, 8),
    // Twin lantern arms.
    pbar(v3(-0.75, 4.05, 0), v3(0.75, 4.05, 0), 0.05, PAL.iron),
    ...[-1, 1].flatMap((s) => [
      pcyl(0.17, 0.02, 0.18, PAL.iron, s * 0.75, 3.98, 0, 6),
      pcyl(0.02, 0.17, 0.12, PAL.iron, s * 0.75, 3.48, 0, 6),
      pcyl(0.012, 0.012, 0.42, PAL.iron, s * 0.75, 3.58, 0, 4),
    ]),
    // Banner brackets.
    pbar(v3(0, 3.25, -0.62), v3(0, 3.25, 0.62), 0.04, PAL.iron),
    pbar(v3(0, 1.85, -0.62), v3(0, 1.85, 0.62), 0.04, PAL.iron),
    // Flower basket.
    pcyl(0.24, 0.14, 0.2, PAL.woodLight, 0, 1.15, 0, 8),
    ...flowerClump(seededRng(v + 9), 0.3, 0, 1.42, 0, 6),
  ]);
  const banner = merge([
    pbox(0.56, 1.36, 0.03, a, 0.34, 1.88, 0),
    pbox(0.56, 0.18, 0.035, b, 0.34, 2.75, 0),
    pball(0.11, b, 0.34, 2.3, 0.02, 1, 8),
    // Notched tail.
    paint(place(new THREE.ConeGeometry(0.2, 0.25, 3).scale(1, 1, 0.1).rotateZ(Math.PI), 0.34, 1.78, 0), a),
  ]);
  const cloth = withSway(
    banner.rotateY(-Math.PI / 2),
    (p) => ((3.25 - p.y) / 1.5) * 0.55,
    v * 1.3
  );
  const glow = merge([-1, 1].map((s) => pcyl(0.13, 0.13, 0.32, "#ffe08a", s * 0.75, 3.62, 0, 6)));
  return { solid, cloth, glow };
}

const bannerLampProp: PropDefinition = {
  id: "village-banner-lamp",
  name: "Lamp post with banners",
  zones: ["village", "harbour"],
  radius: 0.6,
  weight: 1.0,
  orient: "along-road",
  build(rng) {
    const v = Math.floor(rng() * 5);
    const parts = () => bannerLamp(v);
    return group(
      vcMesh(geoCache(`bl${v}`, () => parts().solid)),
      clothMesh(geoCache(`blc${v}`, () => {
        const c = parts().cloth;
        // Second banner on the far side.
        const c2 = c.clone();
        c2.rotateY(Math.PI);
        return mergeCloth([c, c2]);
      })),
      glowMesh(geoCache(`blg${v}`, () => parts().glow))
    );
  },
};

// ------------------------------------------------------------ garden wall + gate

function gardenWall(v: number): Geo {
  const rng = seededRng(v * 17 + 3);
  const parts: Geo[] = [];
  const wall = pick(rng, ["#f6f0e1", "#f3e3c3", "#f2d8c6"]);
  const L = 5;
  const H = 1.35;
  const gate = 1.1;
  const gx = range(rng, -0.8, 0.8);
  // Two wall runs either side of the gate, extending below ground.
  const left = gx - gate / 2 + L / 2;
  const right = L / 2 - (gx + gate / 2);
  parts.push(rbox(left, H + 0.5, 0.34, wall, -L / 2 + left / 2, -0.5, 0, 0.05));
  parts.push(rbox(right, H + 0.5, 0.34, wall, L / 2 - right / 2, -0.5, 0, 0.05));
  // Terracotta coping (two-tone rows).
  parts.push(rbox(left + 0.1, 0.1, 0.46, PAL.terracotta, -L / 2 + left / 2, H, 0, 0.03));
  parts.push(rbox(right + 0.1, 0.1, 0.46, PAL.terracotta, L / 2 - right / 2, H, 0, 0.03));
  parts.push(pbox(left, 0.06, 0.3, "#b9532f", -L / 2 + left / 2, H + 0.1, 0));
  parts.push(pbox(right, 0.06, 0.3, "#b9532f", L / 2 - right / 2, H + 0.1, 0));
  // Gate piers with ball finials + arch.
  for (const s of [-1, 1]) {
    const px = gx + s * (gate / 2 + 0.2);
    parts.push(rbox(0.44, H + 0.95, 0.46, PAL.white, px, -0.5, 0, 0.05));
    parts.push(pball(0.14, PAL.white, px, H + 0.6, 0, 1, 8));
  }
  const arch = new THREE.TorusGeometry(gate / 2 + 0.2, 0.1, 6, 12, Math.PI);
  parts.push(paint(at(arch, gx, H + 0.4, 0), PAL.white));
  // Wooden gate (planks) slightly ajar.
  const door = grain(new THREE.BoxGeometry(gate - 0.06, H - 0.1, 0.06, 5, 1, 1), PAL.blue, "#3a8fe0", "x", 16);
  door.translate((gate - 0.06) / 2, (H - 0.1) / 2 + 0.05, 0);
  door.rotateY(-0.35);
  parts.push(at(door, gx - gate / 2 + 0.03, 0, 0.05));
  // Bougainvillea spilling over + pots at the foot.
  const bloom = pick(rng, ["#e0408a", "#c9369b", "#f27ba6"]);
  for (let i = 0; i < 4; i++) {
    const x = -L / 2 + 0.5 + rng() * (L - 1);
    if (Math.abs(x - gx) < gate / 2 + 0.4) continue;
    parts.push(pball(0.42, PAL.leaf, x, H + 0.15, -0.05, 0.55, 8));
    for (let k = 0; k < 4; k++) parts.push(pball(0.12, bloom, x + range(rng, -0.35, 0.35), H + 0.28 + rng() * 0.12, range(rng, -0.2, 0.25), 1, 5));
    parts.push(pball(0.2, PAL.leafLight, x + 0.1, H - 0.3, 0.2, 1.6, 6));
  }
  for (const s of [-1, 1]) {
    const x = gx + s * (gate / 2 + 0.75);
    parts.push(pcyl(0.2, 0.14, 0.36, PAL.terracotta, x, 0, 0.42, 10));
    parts.push(pcyl(0.23, 0.23, 0.06, "#c35a30", x, 0.34, 0.42, 10));
    parts.push(...flowerClump(rng, 0.24, x, 0.46, 0.42, 4));
  }
  // House number tile.
  parts.push(pbox(0.22, 0.16, 0.03, "#2f7fd1", gx + gate / 2 + 0.2, H + 0.1, 0.235));
  return merge(parts);
}

const gardenWallProp: PropDefinition = {
  id: "village-garden-wall",
  name: "Garden wall with gate",
  zones: ["village"],
  radius: 2.5,
  weight: 0.8,
  orient: "face-road",
  ground: "min",
  sink: 0.05,
  build(rng) {
    const v = Math.floor(rng() * 4);
    return group(vcMesh(geoCache(`gwall${v}`, () => gardenWall(v))));
  },
};

// ------------------------------------------------------------ well

function wellGeometry(): Geo {
  const parts: Geo[] = [];
  const stones = new THREE.CylinderGeometry(0.85, 0.9, 1.4, 14, 3);
  parts.push(
    paintFaces(at(stones, 0, 0.2, 0), (f, c) => {
      const row = Math.floor((c.y + 0.6) * 2.2);
      const k = Math.floor(Math.atan2(c.z, c.x) * 2.2 + row * 0.5);
      return (k + row) % 3 === 0 ? "#cfc2a8" : (k + row) % 3 === 1 ? "#e3d6bf" : "#bfb196";
    })
  );
  parts.push(pcyl(0.95, 0.95, 0.14, PAL.stone, 0, 0.9, 0, 14));
  parts.push(pcyl(0.66, 0.66, 0.02, "#2f6f8a", 0, 0.7, 0, 14));
  for (const s of [-1, 1]) parts.push(pbox(0.14, 1.75, 0.14, PAL.woodDark, s * 0.78, 0.9, 0));
  const roofL = new THREE.BoxGeometry(1.0, 0.07, 2.0);
  for (const s of [-1, 1]) {
    const r = roofL.clone();
    r.rotateZ(s * -0.62);
    parts.push(paint(at(r, s * 0.4, 2.95, 0), s < 0 ? PAL.terracotta : "#c35a30"));
  }
  parts.push(pcyl(0.06, 0.06, 1.8, PAL.wood, 0, 0, 0).rotateZ(Math.PI / 2).translate(0, 2.15, 0));
  parts.push(pcyl(0.14, 0.14, 0.6, PAL.rope, 0, 0, 0).rotateZ(Math.PI / 2).translate(0, 2.15, 0));
  parts.push(pbar(v3(0.95, 2.15, 0), v3(0.95, 1.85, 0.1), 0.04, PAL.iron));
  parts.push(prod(v3(0, 2.05, 0), v3(0, 1.45, 0), 0.012, PAL.rope, 4));
  parts.push(pcyl(0.17, 0.13, 0.26, PAL.wood, 0, 1.2, 0, 8));
  parts.push(pcyl(0.18, 0.18, 0.03, PAL.iron, 0, 1.38, 0, 8));
  // Bucket on the rim + flowers.
  parts.push(pcyl(0.15, 0.12, 0.24, "#8b96a3", 0.65, 1.0, 0.55, 8));
  parts.push(...flowerClump(seededRng(4), 0.3, -0.9, 0.12, 0.7, 5), ...flowerClump(seededRng(5), 0.26, 1.0, 0.1, -0.6, 4));
  return merge(parts);
}

const wellProp: PropDefinition = {
  id: "village-well",
  name: "Stone well",
  zones: ["village", "meadow"],
  radius: 1.2,
  weight: 0.25,
  maxCount: 5,
  orient: "random",
  sink: 0.15,
  build() {
    return group(vcMesh(geoCache("well", wellGeometry)));
  },
};

// ------------------------------------------------------------ bunting line

const BUNTING = [PAL.red, PAL.yellow, PAL.blue, PAL.green, PAL.pink, PAL.orange, PAL.white];

export function buntingCloth(span: number, H: number, sag: number, colours: readonly string[], phase: number, dots = false): Geo {
  const parts: Geo[] = [];
  const n = Math.round(span / 0.45);
  const lineY = (x: number) => H - sag * (1 - ((2 * x) / span) ** 2);
  for (let i = 0; i < n; i++) {
    const x = -span / 2 + ((i + 0.5) * span) / n;
    const y = lineY(x);
    const tri = new THREE.ConeGeometry(0.17, 0.34, 3, 1);
    tri.rotateZ(Math.PI);
    tri.scale(1, 1, 0.12);
    const col = colours[i % colours.length];
    const g = paint(at(tri, x, y - 0.17, 0), col);
    parts.push(g);
    if (dots && i % 2 === 0) parts.push(pball(0.04, PAL.red, x, y - 0.13, 0.03, 1, 4));
  }
  const cloth = merge(parts);
  return withSway(cloth, (p) => Math.max(0, lineY(p.x) - p.y) * 1.4 + 0.08 * (1 - Math.abs((2 * p.x) / span)), phase);
}

function buntingPoles(span: number, H: number, sag: number): Geo {
  const parts: Geo[] = [];
  const lineY = (x: number) => H - sag * (1 - ((2 * x) / span) ** 2);
  for (const s of [-1, 1]) {
    parts.push(pcyl(0.06, 0.07, H + 0.6, PAL.white, (s * span) / 2, -0.4, 0, 6));
    parts.push(pball(0.09, PAL.red, (s * span) / 2, H + 0.25, 0, 1, 6));
  }
  const k = 8;
  for (let i = 0; i < k; i++) {
    const x0 = -span / 2 + (i * span) / k;
    const x1 = -span / 2 + ((i + 1) * span) / k;
    parts.push(prod(v3(x0, lineY(x0), 0), v3(x1, lineY(x1), 0), 0.012, PAL.white, 3));
  }
  return merge(parts);
}

const buntingProp: PropDefinition = {
  id: "village-bunting",
  name: "Bunting line",
  zones: ["village", "harbour", "summit"],
  radius: 2.6,
  weight: 0.55,
  orient: "along-road",
  ground: "min",
  build(rng) {
    const v = Math.floor(rng() * 3);
    return group(
      vcMesh(geoCache("buntPoles", () => buntingPoles(5, 3.2, 0.5))),
      clothMesh(geoCache(`bunt${v}`, () => buntingCloth(5, 3.2, 0.5, v === 2 ? [PAL.white] : v ? BUNTING.slice().reverse() : BUNTING, v, v === 2)))
    );
  },
};

// ------------------------------------------------------------ fruit stand

function fruitStand(v: number): { solid: Geo; cloth: Geo } {
  const rng = seededRng(v * 7 + 1);
  const parts: Geo[] = [];
  const W = 2.2;
  // Plank counter on legs.
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push(pbox(0.09, 1.0, 0.09, PAL.woodDark, sx * (W / 2 - 0.08), -0.2, sz * 0.32));
  parts.push(grain(at(new THREE.BoxGeometry(W, 0.08, 0.9, 6, 1, 1), 0, 0.82, 0), PAL.plank, PAL.woodLight, "x", 8));
  parts.push(grain(at(new THREE.BoxGeometry(W, 0.5, 0.05, 1, 3, 1), 0, 0.5, 0.44), PAL.woodLight, PAL.plank, "y", 14));
  // Back posts + little roof.
  for (const sx of [-1, 1]) parts.push(pbox(0.08, 2.2, 0.08, PAL.woodDark, sx * (W / 2 - 0.08), 0, -0.4));
  for (const sx of [-1, 1]) parts.push(pbox(0.08, 1.4, 0.08, PAL.woodDark, sx * (W / 2 - 0.08), 0.85, 0.4));
  // Crates of fruit, tilted toward the road.
  const fruits = [PAL.orange, PAL.red, PAL.yellow, "#7cc855", PAL.purple, "#f2a03d"];
  for (let i = 0; i < 3; i++) {
    const x = -0.7 + i * 0.7;
    const crate = merge([
      pbox(0.62, 0.2, 0.5, PAL.woodLight, 0, 0, 0),
      pbox(0.64, 0.05, 0.52, PAL.wood, 0, 0.12, 0),
      ...Array.from({ length: 7 }, (_, k) => pball(0.09, fruits[(i * 2 + v) % fruits.length], -0.2 + (k % 4) * 0.13, 0.2 + Math.floor(k / 4) * 0.06, -0.1 + Math.floor(k / 4) * 0.12 + (k % 2) * 0.05, 1, 6)),
    ]);
    crate.rotateX(0.25);
    parts.push(at(crate, x, 0.9, 0.05));
  }
  // Watermelons + basket on the ground.
  parts.push(pball(0.22, "#3f8f3d", 0.7, 0.2, 0.75, 0.85, 8), pball(0.2, "#4fa84a", 0.35, 0.18, 0.85, 0.85, 8));
  parts.push(pcyl(0.25, 0.2, 0.25, "#b98845", -0.7, 0, 0.75, 10));
  for (let k = 0; k < 5; k++) parts.push(pball(0.08, PAL.red, -0.7 + range(rng, -0.12, 0.12), 0.28, 0.75 + range(rng, -0.12, 0.12), 1, 5));
  // Hand-painted sign.
  parts.push(rbox(1.3, 0.38, 0.05, PAL.cream, 0, 2.15, 0.45, 0.03));
  parts.push(at(textGeometry("FRUIT", 0.2, PAL.red, 0.55), 0, 2.24, 0.48));
  void textWidth;
  // Striped canopy (cloth).
  const [a, b] = STRIPES[v % STRIPES.length];
  const n = 6;
  const cl: Geo[] = [];
  for (let i = 0; i < n; i++) {
    const g = new THREE.BoxGeometry(W / n + 0.005, 0.04, 1.2);
    g.rotateX(0.22);
    cl.push(paint(at(g, -W / 2 + ((i + 0.5) * W) / n, 2.38 + (i % 2) * 0.002, 0.08), i % 2 ? a : b));
    const val = new THREE.BoxGeometry(W / n + 0.005, 0.18, 0.03);
    cl.push(paint(at(val, -W / 2 + ((i + 0.5) * W) / n, 2.17, 0.68), i % 2 ? b : a));
  }
  const cloth = withSway(merge(cl), (p) => Math.max(0, p.z) * 0.18, v);
  return { solid: merge(parts), cloth };
}

const fruitStandProp: PropDefinition = {
  id: "roadside-fruit-stand",
  name: "Roadside fruit stand",
  zones: ["roadside", "village", "meadow"],
  radius: 1.4,
  weight: 0.3,
  maxCount: 10,
  orient: "face-road",
  build(rng) {
    const v = Math.floor(rng() * 4);
    return group(vcMesh(geoCache(`fs${v}`, () => fruitStand(v).solid)), clothMesh(geoCache(`fsc${v}`, () => mergeCloth([fruitStand(v).cloth]))));
  },
};

void FLOWERS;

export const VILLAGE_EXTRA_PROPS: PropDefinition[] = [
  cafeTerraceProp,
  mailboxProp,
  bannerLampProp,
  gardenWallProp,
  wellProp,
  buntingProp,
  fruitStandProp,
];
