import * as THREE from "three";
import { PROP_ENV } from "./kit";
import type { PropDefinition } from "./types";
import {
  at,
  blob,
  box,
  cached,
  faceted,
  limb,
  mergeParts,
  mesh,
  noise3,
  paint,
  paintBy,
  paintFaces,
  paintGradient,
  seeded,
  strokeGeometry,
  vertexMat,
  type Geo,
} from "./countryside-geo";

/** Farmland props: walls, fences, hay, animals, barn, windmill. */

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const geos = new Map<string, Geo>();

/** Stable per-instance phase for idle animations. */
const phaseOf = (o: THREE.Object3D) => (o.userData.phase as number | undefined) ?? (o.id * 1.618) % 6.283;

// ---------------------------------------------------------------------------
// Dry-stone field wall — 4 m segment along X
// ---------------------------------------------------------------------------

function stoneWallGeometry(variant: number): Geo {
  const rnd = seeded(100 + variant);
  const parts: Geo[] = [];
  const stoneColors = ["#b7ab97", "#a89c88", "#c9bfa9", "#9d927f", "#bfb29a"];
  const rows = [
    { y: 0.2, r: 0.3, n: 7 },
    { y: 0.52, r: 0.27, n: 8 },
    { y: 0.78, r: 0.22, n: 9 },
  ];
  rows.forEach((row, ri) => {
    const step = 4 / row.n;
    for (let i = 0; i < row.n; i += 1) {
      const x = -2 + step * (i + 0.5) + (rnd() - 0.5) * 0.12 + (ri % 2 ? step * 0.25 : 0);
      if (x > 1.95) continue;
      const s = new THREE.IcosahedronGeometry(1, 0);
      s.scale(step * 0.62 + rnd() * 0.06, row.r * (0.85 + rnd() * 0.3), 0.3 - ri * 0.03);
      s.rotateY((rnd() - 0.5) * 0.4);
      s.rotateZ((rnd() - 0.5) * 0.25);
      parts.push(paint(at(faceted(s), x, row.y, (rnd() - 0.5) * 0.06), stoneColors[Math.floor(rnd() * stoneColors.length)]));
    }
  });
  // Mossy tufts on the coping.
  for (let k = 0; k < 4; k += 1) {
    const x = -1.6 + k * 1.05 + rnd() * 0.3;
    parts.push(paintGradient(at(blob(0.18, 1, k + variant * 9, 0.15, [1.4, 0.6, 1]), x, 0.95, 0), "#4f9a36", "#93d055"));
  }
  return mergeParts(parts);
}

const stoneWall: PropDefinition = {
  id: "stone-wall",
  name: "Dry-stone field wall",
  // Walls only exist as planned parcel boundaries now (see farmstead.ts).
  zones: [],
  radius: 2.1,
  weight: 0.9,
  orient: "face-road",
  ground: "align",
  sink: 0.12,
  maxTilt: 0.25,
  build(rng) {
    const v = Math.floor(rng() * 3);
    const g = new THREE.Group();
    g.add(mesh(cached(geos, `wall${v}`, () => stoneWallGeometry(v))));
    return g;
  },
};

// ---------------------------------------------------------------------------
// Rustic wooden fence — 4 m segment along X
// ---------------------------------------------------------------------------

function fenceGeometry(): Geo {
  const parts: Geo[] = [];
  for (const x of [-1.9, 0, 1.9]) {
    parts.push(paint(faceted(limb(v3(x, -0.45, 0), v3(x, 1.05, 0), 0.08, 0.07, 6)), "#8a5f3a"));
    parts.push(paint(at(new THREE.ConeGeometry(0.075, 0.12, 6), x, 1.11, 0), "#8a5f3a"));
  }
  const rails: [number, number, number, number][] = [
    [-2.05, 0.82, 0.05, 0.86],
    [-0.05, 0.86, 2.05, 0.8],
    [-2.05, 0.42, 0.05, 0.4],
    [-0.05, 0.4, 2.05, 0.44],
  ];
  rails.forEach(([x1, y1, x2, y2], i) => {
    parts.push(paint(faceted(limb(v3(x1, y1, 0.09), v3(x2, y2, 0.09), 0.055, 0.05, 5)), i % 2 ? "#b8875a" : "#a87a4e"));
  });
  return mergeParts(parts);
}

const woodenFence: PropDefinition = {
  id: "wooden-fence",
  name: "Wooden fence",
  zones: [],
  radius: 2.1,
  weight: 0.9,
  orient: "face-road",
  ground: "align",
  sink: 0.06,
  maxTilt: 0.2,
  build() {
    const g = new THREE.Group();
    g.add(mesh(cached(geos, "fence", fenceGeometry)));
    return g;
  },
};

// ---------------------------------------------------------------------------
// Hay bales — round bales (rounded edges, spiral ends, net wrap, tufts),
// wrapped silage bales and stacks of square bales. Origin at ground contact.
// ---------------------------------------------------------------------------

const BALE_R = 0.74;
const BALE_L = 1.22;

/** Round bale lying on its side, axis along X, resting on y = 0. */
function roundBaleGeometry(wrapped: string | null, seed: number): Geo {
  const R = BALE_R;
  const h = BALE_L / 2;
  const pts: THREE.Vector2[] = [new THREE.Vector2(0, -h)];
  for (const r of [0.16, 0.3, 0.44, 0.56]) pts.push(new THREE.Vector2(r * (R / 0.74), -h));
  pts.push(new THREE.Vector2(R - 0.1, -h), new THREE.Vector2(R - 0.025, -h + 0.035), new THREE.Vector2(R, -h + 0.12));
  for (let k = 1; k < 6; k++) pts.push(new THREE.Vector2(R + (k % 2) * 0.012, -h + 0.12 + (k * (BALE_L - 0.24)) / 6));
  pts.push(new THREE.Vector2(R, h - 0.12), new THREE.Vector2(R - 0.025, h - 0.035), new THREE.Vector2(R - 0.1, h));
  for (const r of [0.56, 0.44, 0.3, 0.16]) pts.push(new THREE.Vector2(r * (R / 0.74), h));
  pts.push(new THREE.Vector2(0, h));
  const lathe = new THREE.LatheGeometry(pts, 18);
  const g = faceted(lathe);
  const side = new THREE.Color(wrapped ?? PAL_STRAW.side);
  const sideDark = new THREE.Color(wrapped ? "#" + new THREE.Color(wrapped).multiplyScalar(0.86).getHexString() : PAL_STRAW.dark);
  const ends = [new THREE.Color(wrapped ? "#f4f4f0" : PAL_STRAW.end), new THREE.Color(wrapped ? "#e4e8e4" : PAL_STRAW.ring)];
  const out = paintFaces(g, (f, c) => {
    const r = Math.hypot(c.x, c.z);
    if (Math.abs(c.y) > h - 0.004) {
      if (wrapped) return "#" + ends[r < R * 0.2 ? 1 : 0].getHexString();
      return "#" + ends[Math.floor(r * 13.5) % 2].getHexString();
    }
    const band = Math.floor(((c.y + h) / BALE_L) * 6.0001);
    if (wrapped) return band === 2 || band === 3 ? "#" + sideDark.getHexString() : "#" + side.getHexString();
    void f;
    return band % 2 ? "#" + side.getHexString() : "#" + side.clone().lerp(sideDark, 0.45).getHexString();
  });
  out.rotateZ(Math.PI / 2);
  out.translate(0, R, 0);
  const parts: Geo[] = [out];
  if (!wrapped) {
    // Net-wrap twine lines + straw tufts escaping at the rims.
    for (const x of [-0.3, 0.05, 0.38]) {
      const t = new THREE.TorusGeometry(R + 0.012, 0.014, 3, 20);
      t.rotateY(Math.PI / 2);
      parts.push(paint(at(t, x, R, 0), "#efe2b8"));
    }
    const rnd = seeded(seed);
    for (let i = 0; i < 7; i++) {
      const a = rnd() * Math.PI * 2;
      const sx = rnd() < 0.5 ? -1 : 1;
      const tuft = new THREE.ConeGeometry(0.05, 0.22 + rnd() * 0.1, 4);
      tuft.rotateZ(-sx * (0.9 + rnd() * 0.5));
      tuft.rotateX(a);
      parts.push(paint(at(tuft, sx * (h - 0.02), R + Math.sin(a) * (R - 0.04), Math.cos(a) * (R - 0.04)), rnd() < 0.5 ? PAL_STRAW.light : PAL_STRAW.side));
    }
  }
  return mergeParts(parts);
}

/** Square bale 1.0 × 0.46 × 0.52 sitting on y = 0, long axis X, with twine. */
function squareBaleGeometry(seed: number): Geo {
  const rnd = seeded(seed);
  const parts: Geo[] = [];
  const b = new THREE.BoxGeometry(1.0, 0.46, 0.52, 4, 1, 1);
  const base = new THREE.Color(PAL_STRAW.side);
  parts.push(
    paintFaces(at(b, 0, 0.23, 0), (f, c) => {
      void f;
      const flake = Math.floor((c.x + 0.5) * 4) % 2;
      return "#" + base.clone().multiplyScalar(flake ? 1.0 : 0.9).getHexString();
    })
  );
  for (const x of [-0.25, 0.25]) parts.push(paint(box(0.035, 0.48, 0.54, x, 0.23, 0), "#c9853a"));
  for (let i = 0; i < 3; i++) {
    const tuft = new THREE.ConeGeometry(0.04, 0.16, 4);
    tuft.rotateZ((rnd() - 0.5) * 2.5);
    parts.push(paint(at(tuft, (rnd() - 0.5) * 0.9, 0.46, (rnd() - 0.5) * 0.45), PAL_STRAW.light));
  }
  return mergeParts(parts);
}

const PAL_STRAW = { side: "#eabd4e", dark: "#cf9b38", end: "#f6dc86", ring: "#d9ae52", light: "#fbe8a4" };

function hayGeometry(variant: number): Geo {
  const parts: Geo[] = [];
  const round = (x: number, y: number, z: number, ry: number, wrapped: string | null = null, stand = false, seed = 1) => {
    const g = roundBaleGeometry(wrapped, seed).clone();
    if (stand) {
      // Standing on its flat face.
      g.translate(0, -BALE_R, 0);
      g.rotateZ(Math.PI / 2);
      g.translate(0, BALE_L / 2, 0);
    }
    g.rotateY(ry);
    parts.push(at(g, x, y, z));
  };
  const square = (x: number, y: number, z: number, ry: number, seed: number) => {
    const g = squareBaleGeometry(seed);
    g.rotateY(ry);
    parts.push(at(g, x, y, z));
  };
  switch (variant) {
    case 0: // pyramid of three round bales
      round(-0.76, 0, 0, 0, null, false, 1);
      round(0.76, 0, 0.05, 0.04, null, false, 2);
      round(0, BALE_R * 1.62, 0.02, -0.03, null, false, 3);
      break;
    case 1: // one standing, one lying
      round(-0.5, 0, 0.2, 0.3, null, true, 4);
      round(0.9, 0, -0.3, 1.2, null, false, 5);
      break;
    case 2: // stack of square bales 3-2-1
      for (let i = 0; i < 3; i++) square(-1.02 + i * 1.02, 0, 0, (i - 1) * 0.03, 10 + i);
      for (let i = 0; i < 3; i++) square(-1.02 + i * 1.02, 0, 0.53, (i - 1) * -0.03, 20 + i);
      for (let i = 0; i < 2; i++) square(-0.5 + i * 1.02, 0.46, 0.25, 0.04, 30 + i);
      square(0.02, 0.92, 0.25, 1.57 + 0.05, 40);
      square(1.4, 0, 1.2, 0.7, 41);
      break;
    case 3: // row of wrapped silage bales
      round(-1.3, 0, 0, 0, "#f4f6f2", false, 6);
      round(0, 0, 0, 0, "#f4f6f2", false, 7);
      round(1.3, 0, 0.1, 0.05, "#7fc06a", false, 8);
      break;
    default: // single bale with a loose square one
      round(0, 0, 0, 0, null, false, 9);
      square(0.4, 0, 1.15, 0.4, 50);
  }
  // Loose straw on the grass (flat, tucked into the ground).
  parts.push(paint(at(blob(0.4, 1, 3 + variant, 0.3, [1.5, 0.12, 1]), 0.2, 0.0, 1.0), "#e9c662"));
  parts.push(paint(at(blob(0.3, 1, 9 + variant, 0.3, [1.4, 0.1, 1]), -1.0, 0.0, -0.8), "#f0d27a"));
  return mergeParts(parts);
}

const hayBales: PropDefinition = {
  id: "hay-bales",
  name: "Hay bales",
  // Placed in hay fields / farmyards by the land-use plan.
  zones: [],
  radius: 1.9,
  weight: 0.8,
  orient: "random",
  ground: "align",
  sink: 0.09,
  maxTilt: 0.22,
  build(rng) {
    const v = Math.floor(rng() * 5);
    const g = new THREE.Group();
    g.add(mesh(cached(geos, `hay${v}`, () => hayGeometry(v))));
    return g;
  },
};

// ---------------------------------------------------------------------------
// Cow — chibi grazing cow; head nods
// ---------------------------------------------------------------------------

const COW_SCHEMES = [
  { base: "#fbf8f1", patch: "#2a2627", muzzle: "#f3a7a5" }, // Holstein
  { base: "#c98a4f", patch: "#f6efe2", muzzle: "#e8b28d" }, // Jersey brown
];

function cowBody(scheme: (typeof COW_SCHEMES)[number]): Geo {
  const parts: Geo[] = [];
  const body = new THREE.CapsuleGeometry(0.46, 0.85, 4, 12, 3);
  body.rotateX(Math.PI / 2);
  body.scale(1, 0.95, 1);
  parts.push(
    paintFaces(at(body, 0, 1.0, 0), (_f, c) => (noise3(c.x * 2.4, c.y * 2.4, c.z * 2.4, 4) > 0.18 ? scheme.patch : scheme.base))
  );
  for (const [x, z] of [
    [0.25, 0.48],
    [-0.25, 0.48],
    [0.25, -0.5],
    [-0.25, -0.5],
  ]) {
    parts.push(paint(limb(v3(x, 0.8, z), v3(x, 0.12, z), 0.12, 0.1, 7), scheme.base));
    parts.push(paint(limb(v3(x, 0.14, z), v3(x, 0, z), 0.105, 0.11, 7), "#4a3a32"));
  }
  parts.push(paint(at(blob(0.17, 1, 2, 0.05, [1, 0.8, 1.1]), 0, 0.6, -0.32), scheme.muzzle)); // udder
  parts.push(paint(limb(v3(0, 1.3, -0.88), v3(0.05, 0.62, -1.02), 0.035, 0.03, 5), scheme.base));
  parts.push(paint(at(blob(0.08, 1, 6, 0.2, [1, 1.5, 1]), 0.05, 0.58, -1.02), scheme.patch));
  return mergeParts(parts);
}

function cowHead(scheme: (typeof COW_SCHEMES)[number]): Geo {
  // Local origin = neck pivot; head extends toward +Z.
  const parts: Geo[] = [];
  parts.push(paint(at(blob(0.3, 2, 8, 0.03, [0.9, 0.95, 1.15]), 0, 0.02, 0.22), scheme.base));
  parts.push(paint(at(blob(0.21, 2, 9, 0.02, [1.15, 0.8, 0.85]), 0, -0.12, 0.48), scheme.muzzle));
  for (const s of [-1, 1]) {
    parts.push(paint(at(new THREE.SphereGeometry(0.035, 6, 4), s * 0.08, -0.1, 0.66), "#7a4a48")); // nostril
    parts.push(paint(at(new THREE.SphereGeometry(0.05, 8, 6), s * 0.15, 0.1, 0.43), "#1b1718")); // eye
    parts.push(paint(at(new THREE.SphereGeometry(0.018, 5, 4), s * 0.135, 0.125, 0.475), "#ffffff")); // sparkle
    parts.push(paint(limb(v3(s * 0.12, 0.22, 0.12), v3(s * 0.25, 0.36, 0.08), 0.045, 0.018, 6), "#f1e6c8")); // horn
    const ear = blob(0.12, 1, 12, 0.02, [1.3, 0.45, 0.8]);
    ear.rotateZ(s * -0.35);
    parts.push(paint(at(ear, s * 0.33, 0.1, 0.12), scheme.base === "#fbf8f1" ? scheme.patch : scheme.base));
  }
  return mergeParts(parts);
}

const cow: PropDefinition = {
  id: "cow",
  name: "Grazing cow",
  // Cattle live in pasture parcels (fauna herds).
  zones: [],
  radius: 1.4,
  weight: 0.45,
  orient: "random",
  sink: 0.03,
  build(rng) {
    const v = rng() < 0.65 ? 0 : 1;
    const scheme = COW_SCHEMES[v];
    const g = new THREE.Group();
    g.add(mesh(cached(geos, `cowBody${v}`, () => cowBody(scheme))));
    const head = mesh(cached(geos, `cowHead${v}`, () => cowHead(scheme)), vertexMat(), true);
    head.position.set(0, 1.2, 0.78);
    g.add(head);
    g.userData.head = head;
    g.userData.phase = rng() * 6.283;
    return g;
  },
  animate(object, time) {
    const head = object.userData.head as THREE.Object3D | undefined;
    if (!head) return;
    const p = phaseOf(object);
    // Long graze (head down), brief look up, repeat.
    const s = Math.sin(time * 0.35 + p);
    const graze = THREE.MathUtils.smoothstep(s, -0.3, 0.3);
    head.rotation.x = -0.1 + graze * 0.75 + Math.sin(time * 3 + p) * 0.04 * graze;
    head.rotation.y = Math.sin(time * 0.5 + p * 2) * 0.25 * (1 - graze);
  },
};

// ---------------------------------------------------------------------------
// Sheep — woolly cloud on legs
// ---------------------------------------------------------------------------

function sheepBody(): Geo {
  const parts: Geo[] = [];
  const puffs: [number, number, number, number][] = [
    [0, 0.72, 0, 0.42],
    [0.22, 0.78, 0.25, 0.3],
    [-0.22, 0.78, 0.25, 0.3],
    [0.24, 0.76, -0.25, 0.3],
    [-0.24, 0.76, -0.25, 0.3],
    [0, 0.95, 0.05, 0.3],
    [0, 0.72, -0.42, 0.26],
  ];
  puffs.forEach(([x, y, z, r], i) => {
    parts.push(paintGradient(at(blob(r, 1, 60 + i, 0.12), x, y, z), "#d9d0bd", "#fffaf0", 0.35, 1.25));
  });
  for (const [x, z] of [
    [0.16, 0.25],
    [-0.16, 0.25],
    [0.16, -0.28],
    [-0.16, -0.28],
  ]) {
    parts.push(paint(limb(v3(x, 0.45, z), v3(x, 0, z), 0.055, 0.05, 6), "#2f2a2b"));
  }
  return mergeParts(parts);
}

function sheepHead(): Geo {
  const parts: Geo[] = [];
  parts.push(paint(at(blob(0.18, 2, 70, 0.02, [0.85, 0.95, 1.25]), 0, 0, 0.14), "#2f2a2b"));
  parts.push(paintGradient(at(blob(0.14, 1, 71, 0.15, [1.2, 0.7, 1]), 0, 0.15, 0.08), "#e6dccb", "#fffaf0"));
  for (const s of [-1, 1]) {
    const ear = blob(0.08, 1, 72, 0.02, [1.6, 0.4, 0.8]);
    ear.rotateZ(s * 0.4);
    parts.push(paint(at(ear, s * 0.2, 0.03, 0.06), "#2f2a2b"));
    parts.push(paint(at(new THREE.SphereGeometry(0.032, 6, 4), s * 0.09, 0.05, 0.3), "#ffffff"));
    parts.push(paint(at(new THREE.SphereGeometry(0.018, 5, 4), s * 0.095, 0.05, 0.325), "#111111"));
  }
  return mergeParts(parts);
}

const sheep: PropDefinition = {
  id: "sheep",
  name: "Sheep",
  zones: ["hillside"],
  radius: 0.8,
  weight: 0.7,
  orient: "random",
  build(rng) {
    const g = new THREE.Group();
    g.add(mesh(cached(geos, "sheepBody", sheepBody)));
    const head = mesh(cached(geos, "sheepHead", sheepHead), vertexMat(), true);
    head.position.set(0, 0.82, 0.48);
    g.add(head);
    g.userData.head = head;
    g.userData.phase = rng() * 6.283;
    const s = 0.85 + rng() * 0.3;
    g.scale.setScalar(s);
    return g;
  },
  animate(object, time) {
    const head = object.userData.head as THREE.Object3D | undefined;
    if (!head) return;
    const p = phaseOf(object);
    const graze = THREE.MathUtils.smoothstep(Math.sin(time * 0.45 + p), -0.2, 0.4);
    head.rotation.x = graze * 0.9 + Math.sin(time * 4 + p) * 0.05 * graze;
    head.rotation.y = Math.sin(time * 0.7 + p) * 0.3 * (1 - graze);
  },
};

// ---------------------------------------------------------------------------
// Barn — red gambrel barn, gable end (big doors) facing +Z
// ---------------------------------------------------------------------------

function barnGeometry(): Geo {
  const parts: Geo[] = [];
  const W = 3; // half width
  const H = 3.2;
  const knee = v3(2.15, 4.6, 0);
  const ridge = v3(0, 5.45, 0);
  const shape = new THREE.Shape();
  shape.moveTo(-W, 0);
  shape.lineTo(W, 0);
  shape.lineTo(W, H);
  shape.lineTo(knee.x, knee.y);
  shape.lineTo(0, ridge.y);
  shape.lineTo(-knee.x, knee.y);
  shape.lineTo(-W, H);
  shape.closePath();
  const walls = new THREE.ExtrudeGeometry(shape, { depth: 8, bevelEnabled: false });
  walls.translate(0, 0, -4);
  parts.push(paintGradient(faceted(walls), "#a8352a", "#cf4a35", 0, 5.5));
  // Stone plinth.
  parts.push(paint(box(6.2, 0.35, 8.2, 0, 0.12, 0), "#a39886"));
  // Roof panels (overhanging).
  const panel = (a: THREE.Vector3, b: THREE.Vector3, color: string) => {
    const len = a.distanceTo(b);
    const g = new THREE.BoxGeometry(len + 0.25, 0.16, 8.7);
    g.rotateZ(Math.atan2(b.y - a.y, b.x - a.x));
    const m = a.clone().add(b).multiplyScalar(0.5);
    // Push the panel outward along its normal so it sits on the wall.
    const nx = -(b.y - a.y) / len;
    const ny = (b.x - a.x) / len;
    const sgn = ny < 0 ? -1 : 1;
    parts.push(paint(at(g, m.x + nx * 0.08 * sgn, m.y + ny * 0.08 * sgn, 0), color));
  };
  for (const s of [-1, 1]) {
    panel(v3(s * (W + 0.15), H - 0.1, 0), v3(s * knee.x, knee.y, 0), "#4c6274");
    panel(v3(s * knee.x, knee.y, 0), v3(0, ridge.y + 0.02, 0), "#566d80");
  }
  parts.push(paint(at(new THREE.BoxGeometry(0.3, 0.2, 8.8), 0, ridge.y + 0.12, 0), "#3e5161"));
  // White trim: corner boards.
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push(paint(box(0.2, H, 0.2, sx * (W - 0.05), H / 2, sz * 3.95), "#f6f1e7"));
  // Front: sliding doors with white X-bracing (flat strokes), loft door, hay.
  const front = 4.02;
  parts.push(paint(box(2.6, 2.7, 0.08, 0, 1.45, front), "#8c2b22"));
  const dw = 1.3;
  const dh = 2.7;
  const y0 = 0.1;
  const trim: [number, number, number, number][] = [
    [-dw, y0, dw, y0],
    [-dw, y0 + dh, dw, y0 + dh],
    [-dw, y0, -dw, y0 + dh],
    [dw, y0, dw, y0 + dh],
    [0, y0, 0, y0 + dh],
    [-dw, y0, 0, y0 + dh],
    [0, y0, -dw, y0 + dh],
    [0, y0, dw, y0 + dh],
    [dw, y0, 0, y0 + dh],
  ];
  parts.push(at(strokeGeometry(trim, 0.14, "#f8f4ea"), 0, 0, front + 0.045));
  // Loft opening + hay peeking out.
  parts.push(paint(box(1.1, 1.0, 0.06, 0, 4.0, front), "#3a2320"));
  parts.push(
    at(
      strokeGeometry(
        [
          [-0.55, 3.5, 0.55, 3.5],
          [-0.55, 4.5, 0.55, 4.5],
          [-0.55, 3.5, -0.55, 4.5],
          [0.55, 3.5, 0.55, 4.5],
        ],
        0.12,
        "#f8f4ea"
      ),
      0,
      0,
      front + 0.04
    )
  );
  parts.push(paint(at(blob(0.42, 1, 15, 0.25, [1.1, 0.6, 0.5]), 0, 3.68, front), "#eac45e"));
  // Side windows.
  for (const sx of [-1, 1]) {
    for (const z of [-2, 1.5]) parts.push(paint(box(0.08, 0.7, 0.9, sx * (W + 0.02), 2.0, z), "#f6f1e7"));
    for (const z of [-2, 1.5]) parts.push(paint(box(0.1, 0.5, 0.7, sx * (W + 0.03), 2.0, z), "#2c3442"));
  }
  return mergeParts(parts);
}

const barn: PropDefinition = {
  id: "barn",
  name: "Red farm barn",
  // Barns belong to farmsteads (land-use plan).
  zones: [],
  radius: 5.5,
  weight: 0.12,
  maxCount: 6,
  orient: "face-road",
  ground: "level",
  foundation: { shape: "box", w: 6.4, d: 8.4, color: "#a39886" },
  build() {
    const g = new THREE.Group();
    g.add(mesh(cached(geos, "barn", barnGeometry)));
    return g;
  },
};

// ---------------------------------------------------------------------------
// Windmill — Mediterranean whitewashed stone mill with 8 triangular sails
// ---------------------------------------------------------------------------

const HUB_Y = 6.45;
const HUB_Z = 2.05;

function windmillTower(): Geo {
  const parts: Geo[] = [];
  const tower = new THREE.CylinderGeometry(1.5, 1.8, 6.2, 16, 3);
  parts.push(paintGradient(at(tower, 0, 3.0, 0), "#e3ddd0", "#fbf8f2", 0, 6));
  parts.push(paint(at(new THREE.CylinderGeometry(1.95, 2.05, 0.4, 16), 0, 0.1, 0), "#b9ad98"));
  const roof = new THREE.ConeGeometry(1.85, 1.7, 16, 2);
  parts.push(paintGradient(at(roof, 0, 6.95, 0), "#7a4b2a", "#a8703f", 6.1, 7.8));
  parts.push(paint(at(new THREE.SphereGeometry(0.16, 8, 6), 0, 7.85, 0), "#7a4b2a"));
  // Blue door + windows (Cycladic accents).
  parts.push(paint(box(0.85, 1.6, 0.3, 0, 0.9, 1.68), "#2f6db3"));
  parts.push(paint(box(1.05, 0.14, 0.32, 0, 1.75, 1.7), "#f6f2ea"));
  for (const [x, y, z, ry] of [
    [0, 3.7, 1.62, 0],
    [-1.6, 2.6, 0.3, -Math.PI / 2 + 0.2],
    [1.55, 4.4, -0.5, Math.PI / 2 + 0.3],
  ]) {
    const w = new THREE.BoxGeometry(0.45, 0.55, 0.25);
    w.rotateY(ry);
    parts.push(paint(at(w, x, y, z), "#2f6db3"));
  }
  // Axle stub.
  parts.push(paint(faceted(limb(v3(0, HUB_Y, 1.2), v3(0, HUB_Y, HUB_Z), 0.14, 0.12, 8)), "#6b4a30"));
  return mergeParts(parts);
}

function windmillRotor(): Geo {
  // Local origin at hub, sails in the XY plane facing +Z.
  const parts: Geo[] = [];
  parts.push(paint(at(new THREE.SphereGeometry(0.22, 10, 6), 0, 0, 0.05), "#6b4a30"));
  const n = 8;
  for (let k = 0; k < n; k += 1) {
    const a = (k / n) * Math.PI * 2;
    const dir = v3(Math.cos(a), Math.sin(a), 0);
    parts.push(paint(faceted(limb(v3(0, 0, 0), dir.clone().multiplyScalar(3.9), 0.05, 0.035, 5)), "#7b5536"));
    // Triangular cloth sail trailing the spar.
    const side = v3(-dir.y, dir.x, 0);
    const p0 = dir.clone().multiplyScalar(0.7);
    const p1 = dir.clone().multiplyScalar(3.75);
    const p2 = dir.clone().multiplyScalar(1.4).addScaledVector(side, 1.05);
    const sh = new THREE.Shape([new THREE.Vector2(p0.x, p0.y), new THREE.Vector2(p1.x, p1.y), new THREE.Vector2(p2.x, p2.y)]);
    const cloth = new THREE.ExtrudeGeometry(sh, { depth: 0.03, bevelEnabled: false });
    parts.push(paint(at(faceted(cloth), 0, 0, -0.02), k % 2 ? "#fbf6ea" : "#f2ead8"));
  }
  return mergeParts(parts);
}

const windmill: PropDefinition = {
  id: "windmill",
  name: "Stone windmill",
  zones: ["meadow", "hillside"],
  radius: 4.2,
  weight: 0.08,
  maxCount: 3,
  orient: "face-road",
  ground: "level",
  foundation: { shape: "round", w: 4.2, d: 4.2, color: "#b9ad98" },
  build(rng) {
    const g = new THREE.Group();
    g.add(mesh(cached(geos, "millTower", windmillTower)));
    const rotor = mesh(cached(geos, "millRotor", windmillRotor), vertexMat(), true);
    rotor.position.set(0, HUB_Y, HUB_Z);
    g.add(rotor);
    g.userData.rotor = rotor;
    g.userData.phase = rng() * 6.283;
    return g;
  },
  animate(object, time) {
    const rotor = object.userData.rotor as THREE.Object3D | undefined;
    void time;
    if (rotor) rotor.rotation.z = -(PROP_ENV.spin * 0.6 + phaseOf(object));
  },
};

export const FARM_PROPS: PropDefinition[] = [stoneWall, woodenFence, hayBales, cow, sheep, barn, windmill];
