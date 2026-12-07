import * as THREE from "three";
import { at, limb, mergeParts, paint } from "../props/countryside-geo";
import {
  autumnTree,
  bambooClump,
  birchTree,
  broadleafTree,
  bushGeometry,
  cherryTree,
  cypressGeometry,
  fruitTree,
  grassTuftGeometry,
  hedgeSegment,
  kelpClump,
  lavenderRow,
  lilyPads,
  oliveTree,
  palmGeometry,
  pineTree,
  reedClump,
  rockGeometry,
  sunflowerRow,
  vineRow,
  wildflowerPatch,
} from "../props/vegetation";
import { bakeSway } from "./wind";

/**
 * Every vegetation species: geometry (with baked wind sway), its distant
 * impostor and LOD policy. Shared by the world scatter and the dev page.
 */
export type SpeciesId =
  | "broadleaf"
  | "pine"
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
  /** Impostor shown beyond `range` (null = hidden beyond range). */
  lo: THREE.BufferGeometry | null;
  /** "tree" = outlined material, "ground" = no ink (tiny / dense stuff). */
  material: "tree" | "ground";
  shadow: boolean;
  /** Hi-detail range (m). */
  range: number;
  /** Beyond this nothing is drawn (m). Infinity = impostor always shown. */
  far: number;
  /** Spatial chunk size (m) — smaller for ground cover so range culling is tight. */
  chunk: number;
};

type Def = Omit<Species, "id" | "name" | "hi" | "lo"> & { name: string; build: () => { hi: THREE.BufferGeometry; lo: THREE.BufferGeometry | null } };

const TREE = { material: "tree" as const, shadow: true, range: 240, far: Infinity, chunk: 192 };
const COVER = { material: "ground" as const, shadow: false, far: 0, chunk: 64 };

const tree = (t: { hi: THREE.BufferGeometry; lo: THREE.BufferGeometry; canopyBase: number; height: number }, amp: number) => ({
  hi: bakeSway(t.hi, t.canopyBase, t.height, amp),
  lo: t.lo,
});

const DEFS: Record<SpeciesId, Def> = {
  broadleaf: { ...TREE, name: "Broadleaf", build: () => tree(broadleafTree(), 0.32) },
  pine: { ...TREE, name: "Pine", build: () => tree(pineTree(), 0.28) },
  cypress: { ...TREE, name: "Cypress", build: () => withImpostor(bakeSway(cypressGeometry(), 1, 9.2, 0.35)) },
  palm: { ...TREE, name: "Palm", build: () => withImpostor(bakeSway(palmGeometry(), 2.5, 9, 0.45)) },
  cherry: { ...TREE, name: "Cherry blossom", build: () => tree(cherryTree(), 0.3) },
  // Groves are dense: hand over to impostors a little earlier than other trees.
  olive: { ...TREE, name: "Olive", range: 150, chunk: 128, build: () => tree(oliveTree(), 0.22) },
  apple: { ...TREE, name: "Fruit tree", range: 150, chunk: 128, build: () => tree(fruitTree(), 0.25) },
  birch: { ...TREE, name: "Silver birch", build: () => tree(birchTree(false), 0.42) },
  birchGold: { ...TREE, name: "Birch (autumn)", build: () => tree(birchTree(true), 0.42) },
  maple: { ...TREE, name: "Maple (amber)", build: () => tree(autumnTree(false), 0.3) },
  mapleRed: { ...TREE, name: "Maple (crimson)", build: () => tree(autumnTree(true), 0.3) },
  bamboo: { ...TREE, name: "Bamboo", build: () => tree(bambooClump(), 0.9) },
  bush: { ...TREE, name: "Bush", shadow: false, build: () => withImpostor(bakeSway(bushGeometry(), 0.3, 1.5, 0.1)) },
  hedge: { ...TREE, name: "Hedgerow", shadow: false, range: 100, far: 700, chunk: 112, build: () => tree(hedgeSegment(), 0.08) },
  rock: { ...TREE, name: "Rock", build: () => withImpostor(rockGeometry()) },
  grass: { ...COVER, name: "Grass tuft", range: 45, build: () => ({ hi: bakeSway(grassTuftGeometry(), 0, 0.5, 0.24, 1.4), lo: null }) },
  poppy: { ...COVER, name: "Poppies", range: 60, build: () => ({ hi: bakeSway(wildflowerPatch("poppy"), 0, 0.55, 0.14, 1.3), lo: null }) },
  daisy: { ...COVER, name: "Daisies", range: 60, build: () => ({ hi: bakeSway(wildflowerPatch("daisy"), 0, 0.55, 0.14, 1.3), lo: null }) },
  cornflower: { ...COVER, name: "Cornflowers", range: 60, build: () => ({ hi: bakeSway(wildflowerPatch("cornflower"), 0, 0.55, 0.14, 1.3), lo: null }) },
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
  reeds: { ...COVER, name: "Reeds & cattails", range: 90, build: () => ({ hi: bakeSway(reedClump(), 0, 2.1, 0.4, 1.3), lo: null }) },
  lily: { ...COVER, name: "Lily pads", range: 110, build: () => ({ hi: lilyPads(), lo: null }) },
  kelp: { ...COVER, name: "Kelp / seagrass", range: 70, build: () => ({ hi: bakeSway(kelpClump(), 0, 2.6, 0.55, 1.2), lo: null }) },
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
  if (nl && topBox.min.y - box.min.y > 0.3) {
    const trunkTop = topBox.min.y + 0.4;
    parts.push(paint(limb(new THREE.Vector3(0, box.min.y, 0), new THREE.Vector3(centre.x * 0.6, trunkTop, centre.z * 0.6), 0.32, 0.22, 5, true), hex(low, nl)));
  }
  return mergeParts(parts);
}

const withImpostor = (hi: THREE.BufferGeometry) => ({ hi, lo: autoImpostor(hi) });

export const SPECIES_IDS = Object.keys(DEFS) as SpeciesId[];

export function buildSpecies(id: SpeciesId): Species {
  const { build, ...rest } = DEFS[id];
  const { hi, lo } = build();
  return { id, ...rest, hi, lo };
}
