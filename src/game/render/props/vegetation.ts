import * as THREE from "three";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { at, blob, doubleSided, faceted, limb, mergeParts, noise3, paint, paintBy, paintFaces, paintGradient, seeded, type Geo } from "./countryside-geo";

/**
 * Anime-style (Ghibli countryside) vegetation archetypes.
 *
 * Drop-in replacements for the private tree builders in `scenery.ts`: each
 * returns ONE merged, non-indexed BufferGeometry with `position`, `normal`
 * and `color` attributes (no uv), origin at the ground, sized like the
 * originals. They are meant for InstancedMesh with a vertex-coloured toon
 * material — the per-instance colour multiplies the vertex colours, so the
 * palette here is a touch brighter than the target look.
 *
 * Canopies are smooth-normalled lumpy blobs so the 3-band toon ramp gives
 * big, clean, painterly light shapes; trunks are faceted.
 */

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Canopy colouring: shadowy underside → sunlit crown, with a gentle hue drift per blob. */
function paintCanopy(geo: Geo, dark: string, light: string, y0: number, y1: number, rim = "#c4ea6a") {
  const a = new THREE.Color(dark);
  const b = new THREE.Color(light);
  const r = new THREE.Color(rim);
  return paintBy(geo, (p, n, out) => {
    const t = THREE.MathUtils.clamp((p.y - y0) / (y1 - y0), 0, 1);
    out.copy(a).lerp(b, t * t * (3 - 2 * t));
    // Sun-kissed tops of each puff.
    if (n.y > 0.55) out.lerp(r, (n.y - 0.55) * 0.5 * t);
  });
}

function trunk(parts: Geo[], segs: [THREE.Vector3, THREE.Vector3, number, number][], dark: string, light: string) {
  for (const [a, b, ra, rb] of segs) {
    parts.push(paintGradient(faceted(limb(a, b, ra, rb, 7)), dark, light, 0, 4));
  }
}

// ---------------------------------------------------------------------------
// Puffy anime trees — shared builder
// ---------------------------------------------------------------------------

/** A canopy puff: centre, radius, icosahedron detail, squash (y scale). */
export type Puff = [x: number, y: number, z: number, r: number, detail: number, squash?: number];

export type TreeGeometry = {
  /** Full-detail model (≈ 0.7–1.4k tris). */
  hi: Geo;
  /**
   * Mid-distance model (≈ 150–350 tris): the same puffs / limbs at lower
   * tessellation, so the hand-over from `hi` is a change of facets, not of shape.
   */
  mid?: Geo;
  /** Distant impostor matching the silhouette (≈ 60–120 tris). */
  lo: Geo;
  /** Height where the canopy starts (sway is baked from here up). */
  canopyBase: number;
  /** Total height. */
  height: number;
};

type Palette = { dark: string; light: string; rim: string; bark: [string, string]; accent?: string[]; accentSize?: number; accentCount?: number };

/**
 * Gnarled trunk: a bent main stem plus branch stubs reaching into the puffs.
 * `segs` are [from, to, rFrom, rTo]. Faceted so bark reads chunky.
 */
type Seg = [THREE.Vector3, THREE.Vector3, number, number];

/** Trunk + limbs of a puffy tree: full detail, and a plain low-poly copy for the mid LOD. */
type Trunk = { hi: Geo[]; mid: Geo[] };

function gnarledTrunk(segs: Seg[], bark: [string, string], top: number): Trunk {
  return { hi: gnarledParts(segs, bark, top), mid: plainLimbs(segs, bark, top) };
}

/** Mid-LOD limbs: 5-sided, no bark jitter; twigs thinner than `minR` are dropped. */
function plainLimbs(segs: Seg[], bark: [string, string], top: number, minR = 0.12): Geo[] {
  return segs.filter(([, , ra]) => ra >= minR).map(([a, b, ra, rb]) => paintGradient(limb(a, b, ra, rb, 5, true), bark[0], bark[1], 0, top));
}

function gnarledParts(segs: Seg[], bark: [string, string], top: number) {
  const parts: Geo[] = [];
  for (const [a, b, ra, rb] of segs) {
    const g = limb(a, b, ra, rb, 6);
    // Knobbly bark: jitter the rings a touch.
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i += 1) {
      const n = noise3(pos.getX(i) * 3, pos.getY(i) * 2, pos.getZ(i) * 3, 3) * 0.06;
      pos.setXYZ(i, pos.getX(i) * (1 + n), pos.getY(i), pos.getZ(i) * (1 + n));
    }
    parts.push(paintGradient(faceted(g), bark[0], bark[1], 0, top));
  }
  return parts;
}

/** Puffs with flattened, shadowed bottoms and bumpy silhouettes. */
function canopy(puffs: Puff[], pal: Palette, y0: number, y1: number, seed: number) {
  const parts: Geo[] = [];
  puffs.forEach(([x, y, z, r, d, squash = 0.86], i) => {
    const g = at(blob(r, d, seed + i * 7, 0.13, [1, squash, 1], -r * 0.42 * squash), x, y, z);
    parts.push(paintCanopy(g, pal.dark, pal.light, y0, y1, pal.rim));
  });
  // Accent dots (blossom / fruit / flowers) sprinkled on the puff surfaces.
  if (pal.accent) {
    const rnd = seeded(seed + 5);
    const size = pal.accentSize ?? 0.13;
    for (let k = 0; k < (pal.accentCount ?? 14); k += 1) {
      const [x, y, z, r] = puffs[k % puffs.length];
      const a = rnd() * Math.PI * 2;
      const el = 0.1 + rnd() * 1.1;
      const p = v3(Math.cos(a) * Math.cos(el), Math.sin(el) * 0.8, Math.sin(a) * Math.cos(el)).multiplyScalar(r * 1.02).add(v3(x, y, z));
      parts.push(paint(at(new THREE.IcosahedronGeometry(size * (1 + rnd() * 0.45), 0), p.x, p.y, p.z), pal.accent[k % pal.accent.length]));
    }
  }
  return parts;
}

/** Mid LOD canopy: every puff one tessellation level down; accents as a few octahedra. */
function midCanopy(puffs: Puff[], pal: Palette, y0: number, y1: number, seed: number) {
  const parts: Geo[] = [];
  const biggest = Math.max(...puffs.map((p) => p[3]));
  puffs.forEach(([x, y, z, r, d, squash = 0.86], i) => {
    // Keep the dominant puff round (it carries the silhouette), the rest go low-poly.
    const detail = r >= biggest * 0.99 ? Math.max(1, d - 1) : Math.max(0, d - 1);
    const g = at(blob(r * 1.03, detail, seed + i * 7, 0.11, [1, squash, 1], -r * 0.42 * squash), x, y, z);
    parts.push(paintCanopy(g, pal.dark, pal.light, y0, y1, pal.rim));
  });
  if (pal.accent) {
    const rnd = seeded(seed + 5);
    const size = (pal.accentSize ?? 0.13) * 1.5;
    const n = Math.ceil((pal.accentCount ?? 14) / 2);
    for (let k = 0; k < n; k += 1) {
      const [x, y, z, r] = puffs[k % puffs.length];
      const a = rnd() * Math.PI * 2;
      const el = 0.1 + rnd() * 1.1;
      const p = v3(Math.cos(a) * Math.cos(el), Math.sin(el) * 0.8, Math.sin(a) * Math.cos(el)).multiplyScalar(r * 1.04).add(v3(x, y, z));
      parts.push(paint(at(new THREE.OctahedronGeometry(size, 0), p.x, p.y, p.z), pal.accent[k % pal.accent.length]));
    }
  }
  return parts;
}

/**
 * Impostor: detail-0 blobs for the biggest puffs and a 5-sided trunk that
 * runs up *into* the crown over it (the off-axis blobs overlap that one), so
 * no crown ever hovers above a bare pole.
 */
function impostor(puffs: Puff[], pal: Palette, trunkTop: number, trunkR: number, y0: number, y1: number) {
  const parts: Geo[] = [];
  const big = [...puffs].sort((a, b) => b[3] - a[3]).slice(0, 3);
  // Underside (flattened bottom) of each crown blob, and whether it sits over the trunk.
  const crowns = big.map(([x, y, z, r, , squash = 0.86]) => {
    const rr = r * 1.08;
    return { x, y, z, rr, bottom: y - rr * 0.4 * squash, overAxis: Math.hypot(x, z) < rr * 0.55 };
  });
  big.forEach(([x, y, z, r, , squash = 0.86], i) => {
    const g = at(blob(r * 1.08, 0, 900 + i, 0.08, [1, squash, 1], -r * 0.4 * squash), x, y, z);
    parts.push(paintCanopy(g, pal.dark, pal.light, y0, y1, pal.rim));
  });
  const axis = crowns.filter((c) => c.overAxis);
  const reach = (axis.length ? axis : crowns).reduce((m, c) => Math.min(m, c.bottom + Math.min(0.6, c.rr * 0.35)), Infinity);
  const top = Math.max(trunkTop, reach);
  parts.push(paint(limb(v3(0, -0.2, 0), v3(0, top, 0), trunkR, trunkR * 0.6, 5, true), pal.bark[0]));
  return mergeParts(parts);
}

const BROADLEAF: Palette = { dark: "#3b8a2c", light: "#9fd84a", rim: "#c4ea6a", bark: ["#5a3a22", "#8a6038"] };
const AUTUMN: Palette = { dark: "#b8461f", light: "#ffb02e", rim: "#ffe07a", bark: ["#4f3322", "#7d5636"] };
const AUTUMN_RED: Palette = { dark: "#9c2a26", light: "#f2643a", rim: "#ffb06a", bark: ["#4f3322", "#7d5636"] };
const CHERRY: Palette = { dark: "#e07aa6", light: "#ffd6e6", rim: "#fff2f7", bark: ["#3f2a2a", "#6e4a46"], accent: ["#ffffff", "#ff9cc4"], accentSize: 0.09, accentCount: 10 };
const OLIVE: Palette = { dark: "#5d7a4a", light: "#b9cc8e", rim: "#dfe8b8", bark: ["#5e5244", "#9a8a72"], accent: ["#6f8a3a", "#a8bf6a"], accentSize: 0.07, accentCount: 14 };

const BROADLEAF_PUFFS: Puff[] = [
  [0, 4.8, 0, 2.0, 2],
  [0.4, 6.3, 0.2, 1.35, 1],
  [1.65, 4.4, 0.55, 1.4, 1],
  [-1.55, 4.55, -0.35, 1.45, 1],
  [0.3, 4.3, -1.6, 1.35, 1],
  [-0.5, 4.25, 1.55, 1.3, 1],
  [-0.95, 5.85, 0.8, 1.0, 1],
  [1.15, 5.75, -0.85, 0.95, 1],
];

function broadleafTrunk(bark: [string, string]) {
  return gnarledTrunk(
    [
      [v3(0, -0.25, 0), v3(0.18, 1.6, 0.05), 0.46, 0.34],
      [v3(0.18, 1.6, 0.05), v3(-0.05, 3.4, 0.1), 0.34, 0.24],
      [v3(0.1, 2.2, 0), v3(1.35, 3.8, 0.5), 0.18, 0.08],
      [v3(0.05, 2.6, 0), v3(-1.2, 4.0, -0.5), 0.17, 0.08],
      [v3(0.05, 2.9, 0.05), v3(0.2, 3.9, -1.3), 0.14, 0.07],
      // Stub poking out under the canopy.
      [v3(0.15, 1.9, 0.05), v3(-0.6, 2.3, 0.55), 0.1, 0.05],
    ],
    bark,
    4
  );
}

function puffyTree(puffs: Puff[], pal: Palette, trunk: Trunk, seed: number, trunkTop: number, trunkR: number): TreeGeometry {
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const [, y, , r] of puffs) {
    y0 = Math.min(y0, y - r * 0.5);
    y1 = Math.max(y1, y + r);
  }
  const hi = mergeParts([...trunk.hi, ...canopy(puffs, pal, y0, y1, seed)]);
  const mid = mergeParts([...trunk.mid, ...midCanopy(puffs, pal, y0, y1, seed)]);
  return { hi, mid, lo: impostor(puffs, pal, trunkTop, trunkR, y0, y1), canopyBase: y0 - 0.6, height: y1 };
}

/** Big puffy cumulus broadleaf (≈ 6.5 m wide, 7.4 m tall). */
export function broadleafTree(): TreeGeometry {
  return puffyTree(BROADLEAF_PUFFS, BROADLEAF, broadleafTrunk(BROADLEAF.bark), 11, 3.6, 0.4);
}

/** Back-compat: hi-detail broadleaf geometry. */
export function broadleafGeometry(): Geo {
  return broadleafTree().hi;
}

/** Autumn maple — broadleaf silhouette in orange / crimson. */
export function autumnTree(red = false): TreeGeometry {
  const puffs: Puff[] = BROADLEAF_PUFFS.map(([x, y, z, r, d]) => [x * 0.85, y + 0.3, z * 0.85, r * 0.9, d, 0.95]);
  return puffyTree(puffs, red ? AUTUMN_RED : AUTUMN, broadleafTrunk(AUTUMN.bark), red ? 61 : 53, 3.8, 0.36);
}

/** Cherry blossom — wide, spreading, flat-topped pink cloud (≈ 7.5 m wide, 6 m tall). */
export function cherryTree(): TreeGeometry {
  const trunk = gnarledTrunk(
    [
      [v3(0, -0.25, 0), v3(0.35, 1.5, 0.1), 0.38, 0.3],
      [v3(0.35, 1.5, 0.1), v3(1.9, 3.4, 0.6), 0.22, 0.1],
      [v3(0.35, 1.5, 0.1), v3(-1.6, 3.3, -0.4), 0.22, 0.1],
      [v3(0.3, 1.7, 0.1), v3(0.1, 3.6, -1.6), 0.18, 0.08],
      [v3(0.3, 1.7, 0.1), v3(-0.2, 3.7, 1.5), 0.16, 0.07],
    ],
    CHERRY.bark,
    3.5
  );
  const puffs: Puff[] = [
    [0, 4.3, 0, 1.75, 2, 0.75],
    [2.1, 3.8, 0.6, 1.35, 1, 0.72],
    [-1.9, 3.85, -0.4, 1.4, 1, 0.72],
    [0.3, 3.9, -1.9, 1.3, 1, 0.72],
    [-0.3, 3.85, 1.9, 1.3, 1, 0.72],
    [1.3, 4.7, -1.0, 1.0, 1, 0.8],
    [-1.1, 4.75, 1.0, 1.05, 1, 0.8],
  ];
  return puffyTree(puffs, CHERRY, trunk, 71, 3, 0.34);
}

/** Olive — short, twisted split trunk, silvery small puffs (≈ 5 m wide, 4.6 m tall). */
export function oliveTree(): TreeGeometry {
  const trunk = gnarledTrunk(
    [
      [v3(0, -0.25, 0), v3(0.25, 0.9, 0.1), 0.5, 0.42],
      [v3(0.25, 0.9, 0.1), v3(0.9, 2.3, 0.35), 0.28, 0.16],
      [v3(0.2, 0.9, 0.05), v3(-0.7, 2.2, -0.3), 0.27, 0.15],
      [v3(0.9, 2.3, 0.35), v3(1.5, 3.0, -0.2), 0.14, 0.07],
      [v3(-0.7, 2.2, -0.3), v3(-1.0, 3.1, 0.6), 0.13, 0.06],
    ],
    OLIVE.bark,
    3
  );
  const puffs: Puff[] = [
    [0.9, 3.2, 0.3, 1.2, 1, 0.7],
    [-0.8, 3.1, -0.3, 1.2, 1, 0.7],
    [0.0, 3.8, 0.1, 1.15, 1, 0.75],
    [1.7, 2.7, -0.6, 0.85, 1, 0.7],
    [-1.4, 2.8, 0.9, 0.85, 1, 0.7],
    [0.2, 2.9, 1.3, 0.8, 1, 0.7],
    [-0.1, 2.8, -1.3, 0.8, 1, 0.7],
  ];
  return puffyTree(puffs, OLIVE, trunk, 83, 2.2, 0.38);
}

const APPLE: Palette = {
  dark: "#3f8f2e",
  light: "#a6dc50",
  rim: "#cdee78",
  bark: ["#5a3a22", "#8a6038"],
  accent: ["#e8473b", "#f26b3a", "#e8473b", "#ffd23f"],
  accentSize: 0.16,
  accentCount: 11,
};

/** Orchard fruit tree — short, round, pruned canopy dotted with apples (≈ 4 m wide, 4 m tall). */
export function fruitTree(): TreeGeometry {
  const trunk = gnarledTrunk(
    [
      [v3(0, -0.25, 0), v3(0.1, 1.2, 0.05), 0.26, 0.2],
      [v3(0.1, 1.2, 0.05), v3(0.9, 2.2, 0.3), 0.14, 0.07],
      [v3(0.1, 1.2, 0.05), v3(-0.8, 2.1, -0.3), 0.14, 0.07],
      [v3(0.1, 1.3, 0), v3(0, 2.5, -0.9), 0.12, 0.06],
    ],
    APPLE.bark,
    2.5
  );
  const puffs: Puff[] = [
    [0, 2.75, 0, 1.35, 1, 0.85],
    [1.0, 2.45, 0.4, 0.95, 1, 0.8],
    [-0.95, 2.5, -0.3, 1.0, 1, 0.8],
    [0.2, 2.45, -1.0, 0.9, 1, 0.8],
    [-0.3, 2.4, 1.0, 0.9, 1, 0.8],
  ];
  return puffyTree(puffs, APPLE, trunk, 97, 1.8, 0.24);
}

/** Silver birch — slender white trunk with black bands, light golden-green puffs (≈ 3.5 m wide, 9 m tall). */
export function birchTree(golden = false): TreeGeometry {
  const parts: Geo[] = [];
  const mid: Geo[] = [];
  const pts = [v3(0, -0.2, 0), v3(0.15, 2.5, 0.05), v3(-0.05, 5, 0.1), v3(0.12, 7.6, 0)];
  for (let i = 0; i < pts.length - 1; i += 1) {
    const g = faceted(limb(pts[i], pts[i + 1], 0.2 - i * 0.04, 0.16 - i * 0.04, 6));
    parts.push(
      paintFaces(g, (f, c) => {
        const band = Math.sin(c.y * 5.3 + Math.sin(c.y * 1.7) * 2 + (c.x + c.z) * 4);
        return band > 0.72 ? "#2b2730" : c.y < 0.4 ? "#b9b1a4" : "#f2efe6";
      })
    );
    mid.push(paint(limb(pts[i], pts[i + 1], 0.2 - i * 0.04, 0.16 - i * 0.04, 4, true), i === 0 ? "#d8d2c6" : "#f2efe6"));
  }
  parts.push(paint(limb(v3(0.05, 3.6, 0.05), v3(0.9, 5.0, 0.3), 0.07, 0.03, 4), "#e8e4da"));
  parts.push(paint(limb(v3(0, 4.4, 0.05), v3(-0.8, 5.6, -0.3), 0.06, 0.03, 4), "#e8e4da"));
  const pal: Palette = golden
    ? { dark: "#c48a1c", light: "#ffe066", rim: "#fff3b0", bark: ["#b9b1a4", "#f2efe6"] }
    : { dark: "#5a9a34", light: "#c8e874", rim: "#e8f7a8", bark: ["#b9b1a4", "#f2efe6"] };
  const puffs: Puff[] = [
    [0, 6.4, 0, 1.4, 1, 1.15],
    [0.75, 5.2, 0.3, 1.05, 1, 1.1],
    [-0.7, 5.4, -0.25, 1.05, 1, 1.1],
    [0.1, 7.8, 0.05, 0.95, 1, 1.1],
    [-0.2, 4.6, 0.75, 0.8, 1, 1.0],
  ];
  return puffyTree(puffs, pal, { hi: parts, mid }, golden ? 97 : 91, 5, 0.18);
}

// ---------------------------------------------------------------------------
// Pine — stacked, scalloped tiers (≈ 4.6 m wide, 8.8 m tall)
// ---------------------------------------------------------------------------

function pineTier(radius: number, height: number, baseY: number, seed: number, dark: string, light: string): Geo {
  const cone = new THREE.ConeGeometry(radius, height, 12, 2);
  cone.deleteAttribute("uv");
  cone.deleteAttribute("normal");
  const g = mergeVertices(cone, 1e-4);
  const pos = g.attributes.position;
  const half = height / 2;
  for (let i = 0; i < pos.count; i += 1) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const r = Math.hypot(x, z);
    if (r < 1e-4) {
      pos.setY(i, y + baseY + half);
      continue;
    }
    const ang = Math.atan2(z, x) + seed;
    if (y < -half + 1e-3) {
      // Skirt: scalloped, drooping tips.
      const lobe = (Math.cos(ang * 6) + 1) / 2;
      const k = 1.06 + 0.14 * lobe;
      x *= k;
      z *= k;
      // Droopy tips: the skirt hangs down between scallops.
      y -= 0.22 + 0.4 * lobe;
    } else {
      // Middle ring bulges outward → plump, cartoon tier.
      x *= 1.05;
      z *= 1.05;
      y -= 0.12;
    }
    pos.setXYZ(i, x, y + baseY + half, z);
  }
  g.computeVertexNormals();
  return paintGradient(g.toNonIndexed(), dark, light, baseY - 0.3, baseY + height);
}

/** Pine with an impostor of the same silhouette: the five tiers as plain low-poly cones. */
export function pineTree(): TreeGeometry {
  const hi = pineGeometry();
  const parts: Geo[] = [paint(limb(v3(0, -0.2, 0), v3(0, 2.6, 0), 0.34, 0.2, 5), "#4f321f")];
  PINE_TIERS.forEach(([r, h, y], i) => {
    const t = i / (PINE_TIERS.length - 1);
    const c = new THREE.Color("#2b6e40").lerp(new THREE.Color("#4a9655"), t).getStyle();
    // The hi tiers' skirts droop ~0.4 m and flare ~1.1×: match it so the hand-over doesn't pop.
    parts.push(paint(at(new THREE.ConeGeometry(r * 1.1, h + 0.3, 7), 0, y - 0.3 + (h + 0.3) / 2, 0), c));
  });
  return { hi, lo: mergeParts(parts), canopyBase: 1.6, height: 8.8 };
}

/** The pine's tiers: [radius, height, base y] (snowProps.ts caps the same table). */
export const PINE_TIERS: readonly (readonly [number, number, number])[] = [
  [2.3, 2.5, 1.9],
  [1.9, 2.3, 3.4],
  [1.5, 2.1, 4.8],
  [1.05, 1.9, 6.1],
  [0.6, 1.6, 7.2],
];

/**
 * The one pine model (≈ 4.6 m wide, 8.8 m tall): short trunk, five plump
 * scalloped tiers shaded dark → light. Kits that want variety pass a
 * `variant` (seed): the scallops turn, the greens drift a little (bluer /
 * yellower, lighter / darker) and the tiers vary slightly in width — same
 * silhouette and standard as the flora species (variant 0 = the species).
 */
export function pineGeometry(variant = 0): Geo {
  const parts: Geo[] = [];
  trunk(parts, [[v3(0, -0.2, 0), v3(0, 2.6, 0), 0.34, 0.2]], "#4f321f", "#7a5233");
  const rnd = (k: number) => (variant ? (Math.abs(Math.sin(variant * 12.9898 + k * 78.233) * 43758.5453) % 1) - 0.5 : 0);
  const hueShift = rnd(1) * 0.05;
  const lightShift = rnd(2) * 0.08;
  PINE_TIERS.forEach(([r, h, y], i) => {
    const t = i / (PINE_TIERS.length - 1);
    const shade = (c: THREE.Color) => c.offsetHSL(hueShift, 0, lightShift).getStyle();
    const dark = shade(new THREE.Color("#1f5a36").lerp(new THREE.Color("#2b6e40"), t));
    const light = shade(new THREE.Color("#3f9150").lerp(new THREE.Color("#5cae5c"), t));
    parts.push(pineTier(r * (1 + rnd(10 + i) * 0.14), h, y, i * 0.7 + rnd(20 + i) * 2, dark, light));
  });
  return mergeParts(parts);
}

// ---------------------------------------------------------------------------
// Cypress — slender flame with a gentle swirl (≈ 2.3 m wide, 9 m tall)
// ---------------------------------------------------------------------------

export function cypressGeometry(): Geo {
  const parts: Geo[] = [];
  trunk(parts, [[v3(0, -0.2, 0), v3(0, 1.2, 0), 0.22, 0.16]], "#4a3020", "#6e4a2c");
  const profile = [
    [0.0, 0.85],
    [0.45, 0.95],
    [0.85, 1.5],
    [1.08, 2.4],
    [1.15, 3.4],
    [1.1, 4.5],
    [0.98, 5.6],
    [0.8, 6.6],
    [0.58, 7.5],
    [0.34, 8.3],
    [0.12, 8.85],
    [0.0, 9.05],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const lathe = new THREE.LatheGeometry(profile, 12);
  lathe.deleteAttribute("uv");
  lathe.deleteAttribute("normal");
  const g = mergeVertices(lathe, 1e-4);
  const pos = g.attributes.position;
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 1) {
    p.fromBufferAttribute(pos, i);
    const r = Math.hypot(p.x, p.z);
    if (r < 1e-4) continue;
    const swirl = p.y * 0.35;
    const ang = Math.atan2(p.z, p.x) + swirl;
    const lump = 1 + 0.14 * Math.sin(ang * 4 + p.y * 1.4) + 0.06 * noise3(p.x, p.y, p.z, 5);
    pos.setXYZ(i, Math.cos(ang) * r * lump, p.y, Math.sin(ang) * r * lump);
  }
  g.computeVertexNormals();
  parts.push(paintCanopy(g.toNonIndexed(), "#1f5230", "#5f9e48", 1, 9, "#86bf55"));
  return mergeParts(parts);
}

/** Cypress with a matching impostor: the same flame profile as a 6-sided lathe, foliage down to ~1 m. */
export function cypressTree(): TreeGeometry {
  const hi = cypressGeometry();
  const profile = [
    [0.0, 0.8],
    [0.95, 1.5],
    [1.18, 3.4],
    [1.0, 5.6],
    [0.62, 7.5],
    [0.2, 8.7],
    [0.0, 9.05],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const lathe = new THREE.LatheGeometry(profile, 6);
  lathe.deleteAttribute("uv");
  const crown = paintCanopy(lathe.toNonIndexed(), "#1f5230", "#5f9e48", 1, 9, "#86bf55");
  const lo = mergeParts([paint(limb(v3(0, -0.2, 0), v3(0, 1.2, 0), 0.22, 0.16, 5, true), "#4a3020"), crown]);
  return { hi, lo, canopyBase: 1, height: 9.2 };
}

// ---------------------------------------------------------------------------
// Palm — leaning ringed trunk, coconuts, arched V-folded fronds (≈ 7.5 m)
// ---------------------------------------------------------------------------

function frond(length: number, seed: number, rows = 7): Geo {
  const verts: number[] = [];
  const colors: number[] = [];
  const mid = new THREE.Color("#7cc94c");
  const edge = new THREE.Color("#2f8a3a");
  for (let i = 0; i <= rows; i += 1) {
    const s = i / rows;
    const x = length * s;
    const y = length * (0.5 * s - 0.82 * s * s);
    const w = 0.55 * Math.sin(Math.PI * (0.06 + 0.9 * s)) + 0.03;
    const drop = 0.35 * w;
    const wob = 0.04 * Math.sin(s * 9 + seed);
    verts.push(x, y - drop + wob, -w, x, y, 0, x, y - drop - wob, w);
    colors.push(edge.r, edge.g, edge.b, mid.r, mid.g, mid.b, edge.r, edge.g, edge.b);
  }
  const index: number[] = [];
  for (let i = 0; i < rows; i += 1) {
    const a = i * 3;
    const b = a + 3;
    // left half (L, M), right half (M, R); wound so +Y is the front face
    index.push(a, a + 1, b, b, a + 1, b + 1, a + 1, a + 2, b + 1, b + 1, a + 2, b + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return doubleSided(g.toNonIndexed());
}

function palmSpine(): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 7; i += 1) {
    const t = i / 7;
    pts.push(v3(1.3 * t * t, -0.2 + t * 7.6, 0.15 * Math.sin(t * 3)));
  }
  return pts;
}

/** Palm with a low-poly mid model (fewer, coarser fronds) and an umbrella impostor. */
export function palmTree(): TreeGeometry {
  const pts = palmSpine();
  const top = pts[7];
  const mid: Geo[] = [];
  for (const [i, j] of [
    [0, 2],
    [2, 4],
    [4, 6],
    [6, 7],
  ]) {
    mid.push(paint(limb(pts[i], pts[j], 0.27 - i * 0.012, 0.27 - j * 0.012, 5, true), i % 4 ? "#8a6a43" : "#a5834f"));
  }
  mid.push(paint(at(new THREE.IcosahedronGeometry(0.36, 0), top.x, top.y + 0.05, top.z), "#5a9a3a"));
  const rnd = seeded(77);
  for (let k = 0; k < 7; k += 1) {
    const f = frond(3.6 + rnd() * 0.6, k, 3);
    f.rotateZ(0.05 + rnd() * 0.35 - (k % 3 === 0 ? 0.25 : 0));
    f.rotateY((k / 7) * Math.PI * 2 + rnd() * 0.3);
    f.translate(top.x, top.y + 0.1, top.z);
    mid.push(f);
  }
  // Impostor: two-segment trunk + a drooping umbrella crown that starts at the trunk top.
  const crown = new THREE.ConeGeometry(3.3, 1.5, 7, 1);
  crown.deleteAttribute("uv");
  const umbrella = paintGradient(at(crown.toNonIndexed(), top.x, top.y - 0.35, top.z), "#2f8a3a", "#7cc94c");
  const lo = mergeParts([
    paint(limb(pts[0], pts[4], 0.27, 0.22, 5, true), "#957447"),
    paint(limb(pts[4], v3(top.x, top.y + 0.2, top.z), 0.22, 0.19, 5, true), "#957447"),
    umbrella,
  ]);
  return { hi: palmGeometry(), mid: mergeParts(mid), lo, canopyBase: 2.5, height: 9 };
}

export function palmGeometry(): Geo {
  const parts: Geo[] = [];
  const pts = palmSpine();
  for (let i = 0; i < 7; i += 1) {
    // Reverse taper per segment = chunky ringed bark.
    const r = 0.27 - i * 0.012;
    parts.push(paint(faceted(limb(pts[i], pts[i + 1], r * 0.82, r, 7)), i % 2 ? "#8a6a43" : "#a5834f"));
  }
  const top = pts[7];
  parts.push(paint(at(blob(0.34, 1, 3, 0.05), top.x, top.y + 0.05, top.z), "#5a9a3a"));
  for (let k = 0; k < 3; k += 1) {
    const a = (k / 3) * Math.PI * 2 + 0.4;
    parts.push(paint(at(new THREE.IcosahedronGeometry(0.2, 0), top.x + Math.cos(a) * 0.3, top.y - 0.28, top.z + Math.sin(a) * 0.3), "#6b4423"));
  }
  const rnd = seeded(77);
  const count = 9;
  for (let k = 0; k < count; k += 1) {
    const f = frond(3.5 + rnd() * 0.7, k);
    f.rotateZ(0.05 + rnd() * 0.35 - (k % 3 === 0 ? 0.25 : 0)); // some fronds perk up
    f.rotateY((k / count) * Math.PI * 2 + rnd() * 0.3);
    f.translate(top.x, top.y + 0.1, top.z);
    parts.push(f);
  }
  return mergeParts(parts);
}

// ---------------------------------------------------------------------------
// Bush — round clustered puffs with flower dots (≈ 2.8 m wide, 1.3 m tall)
// ---------------------------------------------------------------------------

const BUSH_PUFFS: [number, number, number, number, number, [number, number, number]][] = [
  [0, 0.62, 0, 0.82, 2, [1.2, 0.9, 1.1]],
  [0.85, 0.45, 0.3, 0.58, 1, [1, 0.9, 1]],
  [-0.8, 0.46, -0.2, 0.62, 2, [1, 0.9, 1]],
  [0.15, 0.48, -0.75, 0.55, 1, [1, 0.9, 1]],
  [-0.25, 0.42, 0.8, 0.5, 1, [1, 0.9, 1]],
];

/** Bush with a low-poly mid model and a single-blob impostor (no trunk). */
export function bushTree(): TreeGeometry {
  const mid: Geo[] = [];
  BUSH_PUFFS.forEach(([x, y, z, r, d, s], i) => {
    const g = at(blob(r * 1.04, 0, 41 + i * 5, 0.08, s, -y + 0.02), x, y, z);
    mid.push(paintCanopy(g, "#3d8a2e", "#8fd04a", 0, 1.4, "#b8e868"));
  });
  const lo = paintCanopy(at(blob(1, 0, 47, 0.06, [1.45, 0.72, 1.3], -0.6), 0, 0.6, 0), "#3d8a2e", "#8fd04a", 0, 1.4, "#b8e868");
  return { hi: bushGeometry(), mid: mergeParts(mid), lo: mergeParts([lo]), canopyBase: 0.3, height: 1.5 };
}

export function bushGeometry(): Geo {
  const parts: Geo[] = [];
  const puffs = BUSH_PUFFS;
  puffs.forEach(([x, y, z, r, d, s], i) => {
    const g = at(blob(r, d, 41 + i * 5, 0.1, s, -y + 0.02), x, y, z);
    parts.push(paintCanopy(g, "#3d8a2e", "#8fd04a", 0, 1.4, "#b8e868"));
  });
  const rnd = seeded(9);
  const colors = ["#ff7fb0", "#ffffff", "#ffd84a", "#ff7fb0", "#ffffff", "#ff9a5a"];
  for (let k = 0; k < 7; k += 1) {
    const a = rnd() * Math.PI * 2;
    const el = 0.35 + rnd() * 0.8;
    const dir = v3(Math.cos(a) * Math.cos(el) * 1.2, Math.sin(el) * 0.9, Math.sin(a) * Math.cos(el) * 1.1);
    const p = dir.multiplyScalar(0.85).add(v3(0, 0.62, 0));
    parts.push(paint(at(new THREE.IcosahedronGeometry(0.09, 0), p.x, p.y, p.z), colors[k % colors.length]));
  }
  return mergeParts(parts);
}

// ---------------------------------------------------------------------------
// Rock — chunky rounded boulder, sunlit top (≈ 2.8 m wide, 1.3 m tall)
// ---------------------------------------------------------------------------

export function rockGeometry(): Geo {
  const parts: Geo[] = [];
  const a = at(blob(1, 2, 23, 0.2, [1.3, 0.8, 1.05], -0.55), 0, 0.42, 0);
  const b = at(blob(0.55, 1, 31, 0.2, [1.1, 0.9, 1], -0.38), 0.95, 0.28, 0.45);
  const dark = new THREE.Color("#857b6f");
  const light = new THREE.Color("#cbbfa9");
  const lichen = new THREE.Color("#a9b26a");
  for (const g of [a, b]) {
    parts.push(
      paintBy(g, (p, n, out) => {
        out.copy(dark).lerp(light, THREE.MathUtils.clamp(p.y / 1.2, 0, 1));
        if (n.y > 0.8) out.lerp(lichen, 0.35);
      })
    );
  }
  return mergeParts(parts);
}

// ---------------------------------------------------------------------------
// Ground cover (very low poly)
// ---------------------------------------------------------------------------

/** Small clump of wildflowers (≈ 0.8 m wide, 0.45 m tall, ~120 tris). */
export function flowerPatchGeometry(): Geo {
  const parts: Geo[] = [];
  const leaves = new THREE.IcosahedronGeometry(1, 0);
  leaves.scale(0.34, 0.14, 0.3);
  parts.push(paintGradient(at(faceted(leaves), 0, 0.06, 0), "#3f8f30", "#78c444"));
  const rnd = seeded(5);
  const colors = ["#ff6fa8", "#ffd23f", "#ffffff", "#b58cff", "#ff8a3d", "#ffffff", "#ff6fa8"];
  for (let k = 0; k < 7; k += 1) {
    const a = (k / 7) * Math.PI * 2 + rnd() * 0.6;
    const r = 0.12 + rnd() * 0.25;
    const h = 0.25 + rnd() * 0.2;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    parts.push(paint(limb(v3(x * 0.4, 0.02, z * 0.4), v3(x, h, z), 0.018, 0.012, 3, true), "#4b9a35"));
    const head = new THREE.OctahedronGeometry(0.075, 0);
    head.scale(1, 0.6, 1);
    parts.push(paint(at(head, x, h + 0.02, z), colors[k]));
  }
  return mergeParts(parts);
}

/** Tuft of curved grass blades (≈ 0.5 m wide, 0.5 m tall, ~60 tris). */
export function grassTuftGeometry(): Geo {
  const verts: number[] = [];
  const rnd = seeded(13);
  const blades = 8;
  for (let k = 0; k < blades; k += 1) {
    const a = (k / blades) * Math.PI * 2 + rnd() * 0.5;
    const h = 0.3 + rnd() * 0.22;
    const lean = 0.12 + rnd() * 0.12;
    const w = 0.035;
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    const tx = -dz * w;
    const tz = dx * w;
    const bx = dx * 0.05;
    const bz = dz * 0.05;
    const mx = bx + dx * lean * 0.4;
    const mz = bz + dz * lean * 0.4;
    const top = [bx + dx * lean, h, bz + dz * lean];
    const b0 = [bx - tx, 0, bz - tz];
    const b1 = [bx + tx, 0, bz + tz];
    const m0 = [mx - tx * 0.7, h * 0.55, mz - tz * 0.7];
    const m1 = [mx + tx * 0.7, h * 0.55, mz + tz * 0.7];
    for (const tri of [
      [b0, b1, m1],
      [b0, m1, m0],
      [m0, m1, top],
    ]) {
      for (const v of tri) verts.push(v[0], v[1], v[2]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
  // Up-facing normals: grass reads as a soft, evenly lit clump from any side.
  const normals = new Float32Array(verts.length);
  for (let i = 0; i < normals.length; i += 3) {
    normals[i] = verts[i] * 0.6;
    normals[i + 1] = 1;
    normals[i + 2] = verts[i + 2] * 0.6;
    const l = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
    normals[i] /= l;
    normals[i + 1] /= l;
    normals[i + 2] /= l;
  }
  g.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  const painted = paintGradient(g, "#3f8c2e", "#b4e35e", 0, 0.5);
  return doubleSided(painted, false);
}

// ---------------------------------------------------------------------------
// Shared bits for the new species
// ---------------------------------------------------------------------------

/** Thin leaf / blade triangle strip along a polyline, both sides, soft up-normals. */
function ribbon(points: THREE.Vector3[], widths: number[], side: THREE.Vector3, bottom: string, top: string): Geo {
  const verts: number[] = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    const wa = widths[i];
    const wb = widths[i + 1];
    const a0 = a.clone().addScaledVector(side, -wa);
    const a1 = a.clone().addScaledVector(side, wa);
    const b0 = b.clone().addScaledVector(side, -wb);
    const b1 = b.clone().addScaledVector(side, wb);
    if (wb < 1e-4) verts.push(a0.x, a0.y, a0.z, a1.x, a1.y, a1.z, b.x, b.y, b.z);
    else verts.push(a0.x, a0.y, a0.z, a1.x, a1.y, a1.z, b1.x, b1.y, b1.z, a0.x, a0.y, a0.z, b1.x, b1.y, b1.z, b0.x, b0.y, b0.z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
  const normals = new Float32Array(verts.length);
  for (let i = 0; i < normals.length; i += 3) {
    const l = Math.hypot(side.z, 1.4, side.x);
    normals[i] = -side.z / l;
    normals[i + 1] = 1.4 / l;
    normals[i + 2] = side.x / l;
  }
  g.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  const y0 = points[0].y;
  const y1 = points[points.length - 1].y;
  return doubleSided(paintGradient(g, bottom, top, Math.min(y0, y1), Math.max(y0, y1) + 1e-3), false);
}

// ---------------------------------------------------------------------------
// Bamboo clump (≈ 3 m wide, 11 m tall)
// ---------------------------------------------------------------------------

export function bambooClump(): TreeGeometry {
  const parts: Geo[] = [];
  const lo: Geo[] = [];
  const mid: Geo[] = [];
  const rnd = seeded(123);
  const culms = 8;
  for (let c = 0; c < culms; c += 1) {
    const a = (c / culms) * Math.PI * 2 + rnd() * 0.5;
    const r0 = 0.25 + rnd() * 0.45;
    const h = 8.5 + rnd() * 3.5;
    const lean = 0.06 + rnd() * 0.08;
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 4; i += 1) {
      const t = i / 4;
      const out = r0 + h * lean * t * t * 1.4;
      pts.push(v3(dx * out, -0.2 + h * t, dz * out));
    }
    for (let i = 0; i < 4; i += 1) {
      const g = faceted(limb(pts[i], pts[i + 1], 0.15 - i * 0.018, 0.135 - i * 0.018, 5, true));
      const base = pts[i].y;
      parts.push(
        paintFaces(g, (f, cen) => {
          const local = (cen.y - base) / (pts[i + 1].y - base);
          return local > 0.9 ? "#5c8a2a" : c % 2 ? "#8fbf44" : "#a6cc4a";
        })
      );
    }
    // Leaf sprays on the upper half, drooping outward.
    for (let k = 0; k < 4; k += 1) {
      const t = 0.5 + k * 0.14 + rnd() * 0.04;
      const p = pts[0].clone().lerp(pts[4], t);
      for (let l = 0; l < 3; l += 1) {
        const la = a + (rnd() - 0.5) * 2.4;
        const dir = v3(Math.cos(la), -0.25 - rnd() * 0.35, Math.sin(la)).normalize();
        const len = 0.9 + rnd() * 0.5;
        const side = v3(-dir.z, 0, dir.x).normalize();
        const tip = p.clone().addScaledVector(dir, len);
        const mid = p.clone().addScaledVector(dir, len * 0.45);
        mid.y += 0.08;
        parts.push(ribbon([p, mid, tip], [0.04, 0.13, 0], side, "#3f8a30", "#8fd04a"));
      }
    }
    mid.push(paint(limb(pts[0], pts[4], 0.15, 0.08, 4, true), c % 2 ? "#8fbf44" : "#a6cc4a"));
    if (c % 3 === 0) {
      const top = pts[4];
      lo.push(paintGradient(at(new THREE.ConeGeometry(0.9, h * 0.75, 5), top.x * 0.7, h * 0.55, top.z * 0.7), "#4f8f34", "#8fcf4a"));
    }
  }
  return { hi: mergeParts(parts), mid: mergeParts([...mid, ...lo.map((g) => g.clone())]), lo: mergeParts(lo), canopyBase: 1, height: 12 };
}

// ---------------------------------------------------------------------------
// Hedgerow segment (6 m along X, 1.6 m tall)
// ---------------------------------------------------------------------------

export function hedgeSegment(): TreeGeometry {
  const parts: Geo[] = [];
  const pal: Palette = { dark: "#2f7a2a", light: "#86c844", rim: "#b8e868", bark: ["#5a3a22", "#5a3a22"], accent: ["#ffffff", "#ffe08a"] };
  const puffs: Puff[] = [
    [-2.2, 0.85, 0, 1.0, 1, 0.85],
    [-0.7, 0.95, 0.1, 1.1, 1, 0.85],
    [0.8, 0.9, -0.1, 1.05, 1, 0.85],
    [2.25, 0.85, 0.05, 1.0, 1, 0.85],
  ];
  parts.push(...canopy(puffs, pal, 0, 1.8, 301));
  const mid = canopy(
    puffs.map(([x, y, z, r, , q]) => [x, y, z, r * 1.04, 0, q] as Puff),
    { ...pal, accent: undefined },
    0,
    1.8,
    301
  );
  const lo = paintGradient(at(new THREE.BoxGeometry(6.2, 1.6, 1.6), 0, 0.75, 0), "#2f7a2a", "#7cc044");
  return { hi: mergeParts(parts), mid: mergeParts(mid), lo: mergeParts([lo]), canopyBase: 0.3, height: 1.8 };
}

// ---------------------------------------------------------------------------
// Row crops (4 m segment along X; rows are laid end to end)
// ---------------------------------------------------------------------------

export const ROW_SEGMENT = 4;

/** Lavender mounds with purple spikes (~130 tris). */
export function lavenderRow(): { hi: Geo; lo: Geo } {
  const parts: Geo[] = [];
  const rnd = seeded(211);
  for (let k = 0; k < 5; k += 1) {
    const x = -1.6 + k * 0.8 + (rnd() - 0.5) * 0.15;
    const r = 0.42 + rnd() * 0.08;
    const g = at(blob(r, 0, 220 + k, 0.12, [1.1, 0.95, 1.05], -r * 0.2), x, r * 0.55, 0);
    parts.push(paintGradient(g, "#5f7d52", "#9b7be0", 0, r * 1.3));
    for (let s = 0; s < 3; s += 1) {
      const a = rnd() * Math.PI * 2;
      const base = v3(x + Math.cos(a) * r * 0.5, r * 0.9, Math.sin(a) * r * 0.5);
      const tip = base.clone().add(v3(Math.cos(a) * 0.12, 0.35 + rnd() * 0.15, Math.sin(a) * 0.12));
      parts.push(ribbon([base, tip], [0.06, 0], v3(-Math.sin(a), 0, Math.cos(a)), "#8a68d8", "#c4a8ff"));
    }
  }
  const lo = new THREE.CylinderGeometry(0.5, 0.5, ROW_SEGMENT, 3, 1, true);
  lo.rotateZ(Math.PI / 2);
  lo.translate(0, 0.25, 0);
  return { hi: mergeParts(parts), lo: mergeParts([paintGradient(lo, "#6c6aa0", "#9a7ed8")]) };
}

/** Trellised vine row: post, two wires, three vines with a leafy hedge and grape bunches (~110 tris). */
export function vineRow(): { hi: Geo; lo: Geo } {
  const parts: Geo[] = [];
  const rnd = seeded(257);
  parts.push(paint(at(new THREE.BoxGeometry(0.1, 1.75, 0.1), -1.95, 0.55, 0), "#6b4a30"));
  for (const y of [0.72, 1.22]) parts.push(paint(at(new THREE.BoxGeometry(ROW_SEGMENT, 0.025, 0.025), 0, y, 0), "#c9ced6"));
  for (let k = 0; k < 3; k += 1) {
    const x = -1.3 + k * 1.3 + (rnd() - 0.5) * 0.2;
    parts.push(paint(faceted(limb(v3(x, -0.1, 0), v3(x + 0.06, 0.78, 0.02), 0.06, 0.045, 4)), "#6b4a30"));
    const g = at(blob(0.55, 0, 260 + k, 0.18, [1.45, 0.72, 0.62], -0.12), x, 1.12 + rnd() * 0.08, 0);
    parts.push(paintGradient(g, "#3f8a2e", "#93d24e", 0.7, 1.5));
    for (const s of [-1, 1]) {
      const bunch = new THREE.ConeGeometry(0.1, 0.24, 5);
      bunch.rotateX(Math.PI);
      parts.push(paint(at(bunch, x + (rnd() - 0.5) * 0.6, 0.8, s * 0.3), rnd() < 0.7 ? "#6c3c8f" : "#8a4fb0"));
    }
  }
  const lo = new THREE.BoxGeometry(ROW_SEGMENT, 0.75, 0.6);
  lo.translate(0, 1.05, 0);
  return { hi: mergeParts(parts), lo: mergeParts([paintGradient(lo, "#3f8a2e", "#86c84a", 0.7, 1.4)]) };
}

/** Three sunflowers, heads facing +Z (~130 tris). */
export function sunflowerRow(): { hi: Geo; lo: Geo } {
  const parts: Geo[] = [];
  const rnd = seeded(233);
  for (let k = 0; k < 3; k += 1) {
    const x = -1.33 + k * 1.33 + (rnd() - 0.5) * 0.3;
    const h = 1.6 + rnd() * 0.45;
    const lean = (rnd() - 0.5) * 0.15;
    const top = v3(x + lean, h, 0.12);
    parts.push(paint(limb(v3(x, -0.05, 0), top, 0.045, 0.035, 3, true), "#4f8f2e"));
    for (const [ly, side] of [
      [h * 0.4, 1],
      [h * 0.65, -1],
    ]) {
      const p = v3(x, ly, 0);
      const dir = v3(0.2 * side, 0.15, side).normalize();
      parts.push(ribbon([p, p.clone().addScaledVector(dir, 0.25), p.clone().addScaledVector(dir, 0.45).add(v3(0, -0.06, 0))], [0.02, 0.12, 0], v3(1, 0, 0), "#3f8a2c", "#6fb83e"));
    }
    // Head: green back, petal ring, dark seed disc — tilted slightly down.
    const back = new THREE.CircleGeometry(0.3, 7);
    back.rotateY(Math.PI);
    const petals: number[] = [];
    const n = 9;
    for (let i = 0; i < n; i += 1) {
      const a0 = (i / n) * Math.PI * 2;
      const a1 = ((i + 0.5) / n) * Math.PI * 2;
      const a2 = ((i + 1) / n) * Math.PI * 2;
      petals.push(Math.cos(a0) * 0.26, Math.sin(a0) * 0.26, 0.01, Math.cos(a1) * 0.55, Math.sin(a1) * 0.55, -0.05, Math.cos(a2) * 0.26, Math.sin(a2) * 0.26, 0.01);
    }
    const pg = new THREE.BufferGeometry();
    pg.setAttribute("position", new THREE.Float32BufferAttribute(petals, 3));
    pg.computeVertexNormals();
    const disc = new THREE.CircleGeometry(0.27, 7);
    disc.translate(0, 0, 0.03);
    const tilt = new THREE.Matrix4().makeRotationX(0.35).premultiply(new THREE.Matrix4().makeTranslation(top.x, top.y, top.z + 0.05));
    for (const [g, c] of [
      [back, "#5c8f2e"],
      [doubleSided(paint(pg, "#ffc41f")), ""],
      [disc, "#5a3418"],
    ] as [Geo, string][]) {
      const gg = c ? paint(g, c) : g;
      gg.applyMatrix4(tilt);
      parts.push(gg);
    }
  }
  // Impostor: a tall, thin triangular hedge — green stalks, a band of yellow heads on top.
  const lo = new THREE.CylinderGeometry(0.42, 0.42, ROW_SEGMENT, 3, 1, true);
  lo.rotateZ(Math.PI / 2);
  lo.rotateX(-Math.PI / 2);
  lo.scale(1, 2.6, 0.9);
  lo.translate(0, 0.55, 0);
  const painted = paintBy(lo, (p, _n, out) => out.set(p.y > 1.2 ? "#ffc41f" : "#4f8a2e"));
  return { hi: mergeParts(parts), lo: mergeParts([painted]) };
}

// ---------------------------------------------------------------------------
// Waterside
// ---------------------------------------------------------------------------

/** Reeds and cattails (≈ 1.4 m wide, 2 m tall, ~150 tris). */
export function reedClump(): Geo {
  const parts: Geo[] = [];
  const rnd = seeded(301);
  for (let k = 0; k < 12; k += 1) {
    const a = rnd() * Math.PI * 2;
    const r = rnd() * 0.5;
    const base = v3(Math.cos(a) * r, -0.1, Math.sin(a) * r);
    const h = 1.2 + rnd() * 0.9;
    const bend = v3(Math.cos(a), 0, Math.sin(a)).multiplyScalar(0.15 + rnd() * 0.3);
    const mid = base.clone().add(v3(bend.x * 0.3, h * 0.55, bend.z * 0.3));
    const tip = base.clone().add(v3(bend.x, h, bend.z));
    parts.push(ribbon([base, mid, tip], [0.045, 0.035, 0], v3(-Math.sin(a), 0, Math.cos(a)), "#4f7f2e", "#b8d66a"));
  }
  for (let k = 0; k < 4; k += 1) {
    const a = rnd() * Math.PI * 2;
    const r = 0.15 + rnd() * 0.3;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const h = 1.5 + rnd() * 0.5;
    parts.push(paint(limb(v3(x, -0.1, z), v3(x + 0.05, h + 0.25, z), 0.018, 0.012, 3, true), "#5f8a34"));
    parts.push(paint(faceted(limb(v3(x + 0.04, h - 0.25, z), v3(x + 0.05, h + 0.05, z), 0.055, 0.05, 5)), "#6b3f22"));
  }
  return mergeParts(parts);
}

/** Lily pads with one pink flower (≈ 2 m wide, flat, ~60 tris). Origin = water surface. */
export function lilyPads(): Geo {
  const parts: Geo[] = [];
  const rnd = seeded(331);
  const pads: [number, number, number][] = [
    [0, 0, 0.5],
    [0.8, 0.35, 0.36],
    [-0.65, 0.5, 0.32],
    [0.2, -0.8, 0.4],
    [-0.75, -0.45, 0.28],
  ];
  for (const [x, z, r] of pads) {
    const g = new THREE.CircleGeometry(r, 9, 0.35, Math.PI * 2 - 0.7);
    g.rotateX(-Math.PI / 2);
    g.rotateY(rnd() * Math.PI * 2);
    g.translate(x, 0.03, z);
    parts.push(paintBy(g, (p, _n, out) => out.set(Math.hypot(p.x - x, p.z - z) < r * 0.35 ? "#8fd05a" : "#4f9a3a")));
  }
  const flower = new THREE.ConeGeometry(0.17, 0.16, 6, 1, true);
  flower.rotateX(Math.PI);
  flower.translate(0.05, 0.12, 0.05);
  parts.push(doubleSided(paintGradient(flower, "#ffd0e4", "#ff7fb4")));
  parts.push(paint(at(new THREE.IcosahedronGeometry(0.06, 0), 0.05, 0.1, 0.05), "#ffd23f"));
  return mergeParts(parts);
}

/** Kelp / seagrass ribbons (≈ 1.5 m wide, 2.4 m tall). Origin = seabed. */
export function kelpClump(): Geo {
  const parts: Geo[] = [];
  const rnd = seeded(353);
  for (let k = 0; k < 6; k += 1) {
    const a = rnd() * Math.PI * 2;
    const r = rnd() * 0.5;
    const h = 1.6 + rnd() * 1.0;
    const pts: THREE.Vector3[] = [];
    const widths: number[] = [];
    for (let i = 0; i <= 5; i += 1) {
      const t = i / 5;
      pts.push(v3(Math.cos(a) * r + Math.sin(t * 5 + k) * 0.15, t * h, Math.sin(a) * r + Math.cos(t * 4 + k) * 0.1));
      widths.push(i === 5 ? 0 : 0.09 + 0.05 * Math.sin(t * 3));
    }
    parts.push(ribbon(pts, widths, v3(-Math.sin(a), 0, Math.cos(a)), "#3a5a24", k % 2 ? "#9ab840" : "#7fa83a"));
  }
  return mergeParts(parts);
}

// ---------------------------------------------------------------------------
// Wildflowers for the verges
// ---------------------------------------------------------------------------

export type WildflowerKind = "poppy" | "daisy" | "cornflower";

function flowerHead(kind: WildflowerKind, x: number, y: number, z: number): Geo[] {
  if (kind === "poppy") {
    const cup = new THREE.ConeGeometry(0.1, 0.09, 5, 1, true);
    cup.rotateX(Math.PI);
    cup.translate(x, y + 0.03, z);
    return [doubleSided(paint(cup, "#ff3b2f")), paint(at(new THREE.OctahedronGeometry(0.03, 0), x, y + 0.01, z), "#26161a")];
  }
  if (kind === "daisy") {
    const disc = new THREE.CircleGeometry(0.085, 6);
    disc.rotateX(-Math.PI / 2);
    disc.translate(x, y, z);
    return [paint(disc, "#ffffff"), paint(at(new THREE.OctahedronGeometry(0.035, 0), x, y + 0.01, z), "#ffcf2a")];
  }
  const head = new THREE.OctahedronGeometry(0.075, 0);
  head.scale(1, 0.7, 1);
  return [paint(at(head, x, y, z), "#4a7dff")];
}

/** Clump of one dominant wildflower species with a few companions (~150 tris). */
export function wildflowerPatch(kind: WildflowerKind): Geo {
  const parts: Geo[] = [];
  const leaves = new THREE.IcosahedronGeometry(1, 0);
  leaves.scale(0.36, 0.13, 0.32);
  parts.push(paintGradient(at(faceted(leaves), 0, 0.05, 0), "#3f8f30", "#78c444"));
  const rnd = seeded(kind === "poppy" ? 401 : kind === "daisy" ? 402 : 403);
  const others: WildflowerKind[] = kind === "poppy" ? ["daisy", "cornflower"] : kind === "daisy" ? ["poppy", "cornflower"] : ["daisy", "poppy"];
  for (let k = 0; k < 8; k += 1) {
    const a = (k / 8) * Math.PI * 2 + rnd() * 0.6;
    const r = 0.1 + rnd() * 0.32;
    const h = 0.28 + rnd() * 0.25;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    parts.push(paint(limb(v3(x * 0.4, 0.02, z * 0.4), v3(x, h, z), 0.016, 0.011, 3, true), "#4b9a35"));
    parts.push(...flowerHead(k < 6 ? kind : others[k - 6], x, h + 0.02, z));
  }
  return mergeParts(parts);
}
