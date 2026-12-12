import * as THREE from "three";
import { at, limb, mergeParts, paint } from "../props/countryside-geo";
import {
  autumnTree,
  bambooClump,
  birchTree,
  broadleafTree,
  bushTree,
  cherryTree,
  cypressTree,
  fruitTree,
  grassTuftGeometry,
  hedgeSegment,
  kelpClump,
  lavenderRow,
  lilyPads,
  oliveTree,
  palmTree,
  pineTree,
  reedClump,
  rockGeometry,
  sunflowerRow,
  vineRow,
  wildflowerPatch,
} from "../props/vegetation";
import { snowPineTree } from "../mainland/ashcrown/snowProps";
import { bakeSway } from "./wind";

/**
 * Every vegetation species: geometry (with baked wind sway), its distant
 * impostor and LOD policy. Shared by the world scatter and the dev page.
 */
export type SpeciesId =
  | "broadleaf"
  | "pine"
  | "pineSnow"
  | "cypress"
  | "palm"
  | "cherry"
  | "olive"
  | "apple"
  | "birch"
  | "birchGold"
  | "maple"
  | "mapleRed"
  | "bamboo"
  | "bush"
  | "hedge"
  | "rock"
  | "grass"
  | "poppy"
  | "daisy"
  | "cornflower"
  | "lavender"
  | "sunflower"
  | "vine"
  | "reeds"
  | "lily"
  | "kelp";

export type Species = {
  id: SpeciesId;
  name: string;
  hi: THREE.BufferGeometry;
  /** Mid-distance model shown from `range` to `midRange` (null = straight from hi to lo). */
  mid: THREE.BufferGeometry | null;
  /** Impostor shown beyond `midRange` / `range` (null = hidden beyond range). */
  lo: THREE.BufferGeometry | null;
  /** "tree" = outlined material, "ground" = no ink (tiny / dense stuff). */
  material: "tree" | "ground";
  shadow: boolean;
  /** Hi-detail range (m). */
  range: number;
  /** Mid-detail range (m) — only with a `mid` model. */
  midRange: number;
  /** Beyond this nothing is drawn (m). Infinity = impostor always shown. */
  far: number;
  /** Spatial chunk size (m) of the hi level — smaller for ground cover so range culling is tight. */
  chunk: number;
  /**
   * Cross-fade band (m) between levels (screen-door dither). 0 = hard cut.
   * Ground cover with no impostor instead grows out of the ground over its
   * last `grow` metres.
   */
  dither: number;
  grow: number;
};

type Def = Omit<Species, "id" | "name" | "hi" | "mid" | "lo" | "midRange" | "dither" | "grow"> & {
  name: string;
  midRange?: number;
  dither?: number;
  grow?: number;
  build: () => { hi: THREE.BufferGeometry; mid?: THREE.BufferGeometry | null; lo: THREE.BufferGeometry | null };
};

/**
 * Trees: full detail (wind, shadows — the shadow camera only reaches ~70 m)
 * near the road, a low-poly mid model out to `midRange`, impostors beyond,
 * all the way to the horizon. Levels cross-fade with a dither band.
 */
const TREE = { material: "tree" as const, shadow: true, range: 120, midRange: 380, far: Infinity, chunk: 96, dither: 14 };
const COVER = { material: "ground" as const, shadow: false, far: 0, chunk: 64 };

const tree = (t: { hi: THREE.BufferGeometry; mid?: THREE.BufferGeometry; lo: THREE.BufferGeometry; canopyBase: number; height: number }, amp: number) => ({
  hi: bakeSway(t.hi, t.canopyBase, t.height, amp),
  mid: t.mid ? bakeSway(t.mid, t.canopyBase, t.height, amp) : null,
  lo: t.lo,
});

const DEFS: Record<SpeciesId, Def> = {
  broadleaf: { ...TREE, name: "Broadleaf", build: () => tree(broadleafTree(), 0.32) },
  // Low-poly already: hi straight to the impostor.
  pine: { ...TREE, name: "Pine", range: 210, build: () => tree(pineTree(), 0.28) },
  // Ashcrown above the snow line (world/snow.ts): snow-laden, a little stiffer.
  pineSnow: { ...TREE, name: "Pine (snow)", range: 210, build: () => tree(snowPineTree(), 0.18) },
  cypress: { ...TREE, name: "Cypress", range: 210, build: () => tree(cypressTree(), 0.35) },
  palm: { ...TREE, name: "Palm", build: () => tree(palmTree(), 0.45) },
  cherry: { ...TREE, name: "Cherry blossom", build: () => tree(cherryTree(), 0.3) },
  // Groves are dense: hand over a little earlier than other trees.
  olive: { ...TREE, name: "Olive", range: 95, midRange: 300, build: () => tree(oliveTree(), 0.22) },
  apple: { ...TREE, name: "Fruit tree", range: 95, midRange: 300, build: () => tree(fruitTree(), 0.25) },
  birch: { ...TREE, name: "Silver birch", build: () => tree(birchTree(false), 0.42) },
  birchGold: { ...TREE, name: "Birch (autumn)", build: () => tree(birchTree(true), 0.42) },
  maple: { ...TREE, name: "Maple (amber)", build: () => tree(autumnTree(false), 0.3) },
  mapleRed: { ...TREE, name: "Maple (crimson)", build: () => tree(autumnTree(true), 0.3) },
  bamboo: { ...TREE, name: "Bamboo", build: () => tree(bambooClump(), 0.9) },
  bush: { ...TREE, name: "Bush", shadow: false, range: 70, midRange: 220, dither: 10, build: () => tree(bushTree(), 0.1) },
  hedge: { ...TREE, name: "Hedgerow", shadow: false, range: 70, midRange: 220, far: 700, chunk: 112, dither: 10, build: () => tree(hedgeSegment(), 0.08) },
  rock: { ...TREE, name: "Rock", range: 170, build: () => ({ hi: rockGeometry(), lo: autoImpostor(rockGeometry()) }) },
  grass: { ...COVER, name: "Grass tuft", range: 55, grow: 22, build: () => ({ hi: bakeSway(grassTuftGeometry(), 0, 0.5, 0.24, 1.4), lo: null }) },
  poppy: { ...COVER, name: "Poppies", range: 70, grow: 25, build: () => ({ hi: bakeSway(wildflowerPatch("poppy"), 0, 0.55, 0.14, 1.3), lo: null }) },
  daisy: { ...COVER, name: "Daisies", range: 70, grow: 25, build: () => ({ hi: bakeSway(wildflowerPatch("daisy"), 0, 0.55, 0.14, 1.3), lo: null }) },
  cornflower: { ...COVER, name: "Cornflowers", range: 70, grow: 25, build: () => ({ hi: bakeSway(wildflowerPatch("cornflower"), 0, 0.55, 0.14, 1.3), lo: null }) },
  lavender: {
    ...COVER,
    name: "Lavender row",
    // Fields are big and dense: coarser chunks keep draw calls down (the range cut is per instance).
    chunk: 128,
    range: 70,
    far: 420,
    build: () => {
      const r = lavenderRow();
      return { hi: bakeSway(r.hi, 0.25, 1.1, 0.12), lo: r.lo };
    },
  },
  sunflower: {
    ...COVER,
    name: "Sunflower row",
    // Fields are big and dense: coarser chunks keep draw calls down (the range cut is per instance).
    chunk: 128,
    range: 70,
    far: 420,
    build: () => {
      const r = sunflowerRow();
      return { hi: bakeSway(r.hi, 0.4, 2.1, 0.28), lo: r.lo };
    },
  },
  vine: {
    ...COVER,
    name: "Vine row",
    // Fields are big and dense: coarser chunks keep draw calls down (the range cut is per instance).
    chunk: 128,
    range: 70,
    far: 450,
    build: () => {
      const r = vineRow();
      return { hi: bakeSway(r.hi, 0.7, 1.5, 0.08), lo: r.lo };
    },
  },
  reeds: { ...COVER, name: "Reeds & cattails", range: 90, grow: 30, build: () => ({ hi: bakeSway(reedClump(), 0, 2.1, 0.4, 1.3), lo: null }) },
  lily: { ...COVER, name: "Lily pads", range: 110, grow: 35, build: () => ({ hi: lilyPads(), lo: null }) },
  kelp: { ...COVER, name: "Kelp / seagrass", range: 70, grow: 25, build: () => ({ hi: bakeSway(kelpClump(), 0, 2.6, 0.55, 1.2), lo: null }) },
};

/**
 * Generic impostor for models without a hand-made one: one crown (cone for
 * slender shapes, squashed icosahedron otherwise) + trunk, in the model's
 * own average colours.
 */
function autoImpostor(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  geo.computeBoundingBox();
  const box = geo.boundingBox!;
  const h = box.max.y - box.min.y;
  const pos = geo.attributes.position;
  const col = geo.attributes.color;
  const top = new THREE.Color(0, 0, 0);
  const low = new THREE.Color(0, 0, 0);
  let nt = 0;
  let nl = 0;
  const topBox = new THREE.Box3();
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 1) {
    v.fromBufferAttribute(pos, i);
    if (v.y > box.min.y + h * 0.35) {
      top.r += col.getX(i);
      top.g += col.getY(i);
      top.b += col.getZ(i);
      nt += 1;
      topBox.expandByPoint(v);
    } else {
      low.r += col.getX(i);
      low.g += col.getY(i);
      low.b += col.getZ(i);
      nl += 1;
    }
  }
  const hex = (c: THREE.Color, n: number) => `#${new THREE.Color(c.r / n, c.g / n, c.b / n).getHexString()}`;
  const size = topBox.getSize(new THREE.Vector3());
  const centre = topBox.getCenter(new THREE.Vector3());
  const slender = Math.max(size.x, size.z) / size.y < 0.6;
  const crown = slender ? new THREE.ConeGeometry(Math.max(size.x, size.z) / 2, size.y, 6) : new THREE.IcosahedronGeometry(1, 0);
  if (!slender) crown.scale(size.x / 2, size.y / 2, size.z / 2);
  const parts = [paint(at(crown, centre.x, centre.y, centre.z), hex(top, nt))];
  // Low things (rocks, bushes) have no trunk to speak of.
  if (nl && h > 2.5 && topBox.min.y - box.min.y > 0.3) {
    const trunkTop = topBox.min.y + 0.4;
    parts.push(paint(limb(new THREE.Vector3(0, box.min.y, 0), new THREE.Vector3(centre.x * 0.6, trunkTop, centre.z * 0.6), 0.32, 0.22, 5, true), hex(low, nl)));
  }
  return mergeParts(parts);
}

export const SPECIES_IDS = Object.keys(DEFS) as SpeciesId[];

export function buildSpecies(id: SpeciesId): Species {
  const { build, ...rest } = DEFS[id];
  const { hi, mid = null, lo } = build();
  return { id, midRange: rest.range, dither: 0, grow: 0, ...rest, hi, mid, lo };
}

const shared = new Map<SpeciesId, Species>();
/** Shared (memoised) species — one set of geometries for the island and the mainland streams. */
export function getSpecies(id: SpeciesId): Species {
  let s = shared.get(id);
  if (!s) shared.set(id, (s = buildSpecies(id)));
  return s;
}
