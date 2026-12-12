import * as THREE from "three";
import { createNoise2D } from "../../core/noise";
import { createRng, smoothstep } from "../../core/math";
import { ROAD_WIDTH, SEA_LEVEL, WORLD_SEED, WORLD_SIZE, naturalHeight, type World } from "../../world/island";
import { TERRACE_STEP, autumnAt, biomeAt, forestAt, slopeAt, type Biome } from "../../world/biomes";
import { LANE_HALF, getLandscape, landAt, polyLength, type Parcel } from "../../world/landscape";
import { isOnTrafficCorridor } from "../../world/traffic";
import { toonVertexColors } from "../toon";
import { ROW_SEGMENT } from "../props/vegetation";
import { createSurfaceSampler } from "../props/surface";
import { SPECIES_IDS, getSpecies, type Species, type SpeciesId } from "./species";
import { crownOf, minGap, TreeSpacing } from "./spacing";
import { addFloraPatch, floraCamUniform, floraLodKey, floraOutlines, windDepthMaterial, type FloraLod } from "./wind";

// ---------------------------------------------------------------------------
// Instanced, spatially chunked placement with distance LOD
// ---------------------------------------------------------------------------

export type Placement = {
  x: number;
  y: number;
  z: number;
  s: number;
  /** Vertical stretch on top of `s` (tall & narrow vs squat & wide); default 1. */
  sy?: number;
  /** Yaw (radians). */
  r: number;
  /** Brightness multiplier. */
  tint: number;
  /** Warm (+) / cool (−) hue drift, −1..1. */
  hue?: number;
  /** Lean (radians) about X / Z. */
  lx?: number;
  lz?: number;
};

/**
 * One spatial chunk of one LOD level. The level is shown while any part of
 * the chunk lies within [near, far) of the camera (the shader then cuts /
 * dithers per instance, so the chunk test only needs to be conservative).
 */
export type LodChunk = {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  object: THREE.Object3D;
  near: number;
  far: number;
};

let lodRegistry: LodChunk[] = [];

const materialCache = new Map<string, THREE.MeshToonMaterial>();

/**
 * Vegetation material: vertex colours, wind sway (hi only) and an exact
 * per-instance LOD cut at `range`. "tree" has ink outlines; "ground" none
 * (tiny / dense cover would turn into noise).
 */
export function floraMaterial(kind: "tree" | "ground", lod?: FloraLod, wind = !lod || !("mode" in lod) || lod.mode === "hi") {
  const key = `${kind}|${lod ? floraLodKey(lod) : "-"}|${wind ? "w" : ""}`;
  let m = materialCache.get(key);
  if (!m) {
    m = toonVertexColors({ thickness: kind === "tree" ? 0.003 : 0 });
    addFloraPatch(m, { wind, lod });
    materialCache.set(key, m);
  }
  return m;
}

/** Plain swaying materials (no LOD cut) for single meshes / dev views. */
export function floraMaterials() {
  return { tree: floraMaterial("tree"), ground: floraMaterial("ground") };
}

const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpQ2 = new THREE.Quaternion();
const tmpE = new THREE.Euler();
const tmpP = new THREE.Vector3();
const tmpS = new THREE.Vector3();
const tmpC = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);

export function instanced(geo: THREE.BufferGeometry, material: THREE.Material, list: Placement[], shadow: boolean) {
  const mesh = new THREE.InstancedMesh(geo, material, list.length);
  list.forEach((p, i) => {
    tmpQ.setFromAxisAngle(UP, p.r);
    tmpE.set(p.lx ?? 0, 0, p.lz ?? 0);
    tmpQ2.setFromEuler(tmpE);
    tmpQ.premultiply(tmpQ2);
    tmpM.compose(tmpP.set(p.x, p.y, p.z), tmpQ, tmpS.set(p.s, p.s * (p.sy ?? 1), p.s));
    mesh.setMatrixAt(i, tmpM);
    const w = (p.hue ?? 0) * 0.1;
    tmpC.setRGB(p.tint * (1 + w), p.tint * (1 + w * 0.15), p.tint * (1 - w * 1.2));
    mesh.setColorAt(i, tmpC);
  });
  mesh.castShadow = shadow;
  mesh.receiveShadow = true;
  if (shadow) mesh.customDepthMaterial = windDepthMaterial();
  floraOutlines(mesh);
  mesh.computeBoundingSphere();
  return mesh;
}

/** Impostors are drawn from big super-chunks: the shader does the exact range cut. */
const LO_CHUNK = 400;

function bucket(placements: Placement[], size: number) {
  const buckets = new Map<string, Placement[]>();
  for (const p of placements) {
    const key = `${Math.floor(p.x / size)},${Math.floor(p.z / size)}`;
    const b = buckets.get(key);
    if (b) b.push(p);
    else buckets.set(key, [p]);
  }
  return buckets;
}

// ---------------------------------------------------------------------------
// Sight-line exclusions (roadside billboards): no tall flora in front of them
// ---------------------------------------------------------------------------

type Exclusion = { x: number; z: number; r: number; all: boolean };
const exclusions: Exclusion[] = [];
/** Every flora InstancedMesh built through `levelMesh` (streamed ones drop out once detached). */
const builtMeshes = new Set<THREE.InstancedMesh>();

/** Exclusions bucketed by the grid cells their disc overlaps (lookups scale with nearby discs only). */
const EX_CELL = 32;
const exGrid = new Map<number, Exclusion[]>();
const exKey = (i: number, j: number) => (i + 32768) * 65536 + (j + 32768);
function indexExclusion(e: Exclusion) {
  const i0 = Math.floor((e.x - e.r) / EX_CELL);
  const i1 = Math.floor((e.x + e.r) / EX_CELL);
  const j0 = Math.floor((e.z - e.r) / EX_CELL);
  const j1 = Math.floor((e.z + e.r) / EX_CELL);
  for (let i = i0; i <= i1; i += 1)
    for (let j = j0; j <= j1; j += 1) {
      const k = exKey(i, j);
      const list = exGrid.get(k);
      if (list) list.push(e);
      else exGrid.set(k, [e]);
    }
}
const exAt = (x: number, z: number) => exGrid.get(exKey(Math.floor(x / EX_CELL), Math.floor(z / EX_CELL)));

const excluded = (x: number, z: number, tall: boolean) => {
  const list = exAt(x, z);
  return !!list && list.some((e) => (tall || e.all) && (x - e.x) ** 2 + (z - e.z) ** 2 < e.r * e.r);
};

/** Ground (XZ) bounds of a mesh's instance origins, cached per mesh (origins never move; collapsed instances keep theirs). */
type Bounds = { count: number; minX: number; maxX: number; minZ: number; maxZ: number };
const meshBounds = new WeakMap<THREE.InstancedMesh, Bounds>();
function boundsOf(mesh: THREE.InstancedMesh): Bounds {
  let b = meshBounds.get(mesh);
  if (b && b.count === mesh.count) return b;
  const a = mesh.instanceMatrix.array;
  b = { count: mesh.count, minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (let i = 0; i < mesh.count; i += 1) {
    const px = a[i * 16 + 12];
    const pz = a[i * 16 + 14];
    if (px < b.minX) b.minX = px;
    if (px > b.maxX) b.maxX = px;
    if (pz < b.minZ) b.minZ = pz;
    if (pz > b.maxZ) b.maxZ = pz;
  }
  meshBounds.set(mesh, b);
  return b;
}

const zeroScale = new THREE.Matrix4();

function addExclusion(x: number, z: number, r: number, all: boolean) {
  // Duplicate of a disc already in (same kind, same spot, at least as big)? Its centre is
  // within 0.5 m, so it is indexed in the cell of one of the ±0.5 m corners.
  const dup = (e: Exclusion) => e.all === all && Math.abs(e.x - x) < 0.5 && Math.abs(e.z - z) < 0.5 && e.r >= r;
  for (const [cx, cz] of [
    [x - 0.5, z - 0.5],
    [x + 0.5, z - 0.5],
    [x - 0.5, z + 0.5],
    [x + 0.5, z + 0.5],
  ])
    if (exAt(cx, cz)?.some(dup)) return;
  const ex = { x, z, r, all };
  exclusions.push(ex);
  indexExclusion(ex);
  const zero = zeroScale.makeScale(0, 0, 0);
  for (const mesh of builtMeshes) {
    if (!mesh.parent) {
      builtMeshes.delete(mesh);
      continue;
    }
    if (!all && !mesh.userData.floraTall) continue;
    // Skip meshes whose instances all lie clear of the disc.
    const b = boundsOf(mesh);
    if (Math.max(b.minX - x, x - b.maxX, 0) ** 2 + Math.max(b.minZ - z, z - b.maxZ, 0) ** 2 >= r * r) continue;
    const a = mesh.instanceMatrix.array;
    let hit = false;
    for (let i = 0; i < mesh.count; i += 1) {
      const px = a[i * 16 + 12];
      const pz = a[i * 16 + 14];
      if ((px - x) ** 2 + (pz - z) ** 2 >= r * r) continue;
      // Keep the instance origin (the LOD cut reads it), drop the shape.
      zero.setPosition(px, a[i * 16 + 13], pz);
      mesh.setMatrixAt(i, zero);
      hit = true;
    }
    if (hit) mesh.instanceMatrix.needsUpdate = true;
  }
}

/**
 * Keep trees (anything taller than ~2.5 m) out of a disc — e.g. the sight
 * line of a roadside billboard. Built instances inside collapse, later
 * builds skip it.
 */
export function addFloraExclusion(x: number, z: number, r: number) {
  addExclusion(x, z, r, false);
}

/**
 * Keep *all* flora (trees, bushes, grass, flowers) out of these discs —
 * plazas, courtyards, building lots. Kits call this with their footprints.
 */
export function addFloraKeepOut(discs: { x: number; z: number; r: number }[]) {
  for (const d of discs) addExclusion(d.x, d.z, d.r, true);
}

/** Biggest crown radius a scattered tree has (lone broadleaf at its largest scale). */
const SCATTER_CROWN = 4.2;
/** Every kit tree registered so far (the dev tree audit checks them; see `kitTreeLog`). */
const kitTrees = new Map<string, { x: number; z: number; r: number; kit: string }>();
export const kitTreeLog = () => [...kitTrees.values()];

/**
 * A kit's own trees (`r` = crown radius, m): scattered trees whose crowns
 * would cut into one of them are dropped (built instances collapse, later
 * builds skip them). Kits space their own trees among themselves with
 * flora/spacing.ts `TreeSpacing`.
 */
export function addKitTrees(kit: string, trees: { x: number; z: number; r: number }[]) {
  for (const t of trees) {
    kitTrees.set(`${t.x.toFixed(1)},${t.z.toFixed(1)}`, { ...t, kit });
    addExclusion(t.x, t.z, minGap(t.r, SCATTER_CROWN), false);
  }
}

/** Instanced mesh of one LOD level (honours the exclusions). */
export function levelMesh(level: FloraLevel, list: Placement[]) {
  const mesh = instanced(level.geo, level.material, exclusions.length ? list.filter((p) => !excluded(p.x, p.z, level.tall)) : list, level.shadow);
  mesh.userData.floraTall = level.tall;
  builtMeshes.add(mesh);
  boundsOf(mesh);
  return mesh;
}

export type FloraLevel = {
  key: "hi" | "mid" | "lo";
  /** Tall enough to block a billboard (see `addFloraExclusion`). */
  tall: boolean;
  geo: THREE.BufferGeometry;
  material: THREE.MeshToonMaterial;
  shadow: boolean;
  /** Chunk visibility window (includes the dither band). */
  near: number;
  far: number;
};

const levelCache = new WeakMap<Species, FloraLevel[]>();

/**
 * The LOD levels of a species: hi (wind, shadows) → mid → lo impostor, each
 * with its per-instance distance window and cross-fade band.
 */
export function floraLevels(species: Species): FloraLevel[] {
  const cached = levelCache.get(species);
  if (cached) return cached;
  const out: FloraLevel[] = [];
  species.hi.computeBoundingBox();
  const tall = species.material === "tree" && species.hi.boundingBox!.max.y > 2.5;
  const band = species.dither;
  const h = band / 2;
  const next = species.mid ? "mid" : species.lo ? "lo" : null;
  const far = Number.isFinite(species.far) ? species.far : 1e9;
  if (!next) {
    // Ground cover: nothing beyond the range — grow out of the ground instead of popping.
    const lod: FloraLod = { range: species.range, mode: "hi", grow: species.grow };
    out.push({ key: "hi", tall, geo: species.hi, material: floraMaterial(species.material, lod), shadow: species.shadow, near: 0, far: species.range });
  } else if (band <= 0) {
    // Hard two-level cut (row crops).
    out.push({ key: "hi", tall, geo: species.hi, material: floraMaterial(species.material, { range: species.range, mode: "hi" }), shadow: species.shadow, near: 0, far: species.range });
    out.push({ key: "lo", tall, geo: species.lo!, material: floraMaterial(species.material, { near: species.range, far }, false), shadow: false, near: species.range, far });
  } else {
    out.push({ key: "hi", tall, geo: species.hi, material: floraMaterial(species.material, { near: -1e9, far: species.range, dither: band }, true), shadow: species.shadow, near: 0, far: species.range + h });
    let from = species.range;
    if (species.mid) {
      out.push({ key: "mid", tall, geo: species.mid, material: floraMaterial(species.material, { near: from, far: species.midRange, dither: band }, true), shadow: false, near: from - h, far: species.midRange + h });
      from = species.midRange;
    }
    if (species.lo) {
      // Far end: fade out over a wider band (only hedges stop short of the horizon).
      out.push({ key: "lo", tall, geo: species.lo, material: floraMaterial(species.material, { near: from, far, dither: band }, false), shadow: false, near: from - h, far: far + h });
    }
  }
  levelCache.set(species, out);
  return out;
}

/** Chunk size per level: hi chunks are small (tight culling of the expensive model), impostors big. */
export function levelChunk(species: Species, level: FloraLevel) {
  return level.key === "hi" ? species.chunk : level.key === "mid" ? Math.max(species.chunk * 2, 160) : LO_CHUNK;
}

function chunkedInstances(species: Species, placements: Placement[]) {
  const group = new THREE.Group();
  group.name = species.id;
  if (!placements.length) return group;
  for (const level of floraLevels(species)) {
    const size = levelChunk(species, level);
    bucket(placements, size).forEach((list, key) => {
      const [cx, cz] = key.split(",").map(Number);
      const mesh = levelMesh(level, list);
      mesh.visible = false;
      group.add(mesh);
      lodRegistry.push({ minX: cx * size, maxX: (cx + 1) * size, minZ: cz * size, maxZ: (cz + 1) * size, object: mesh, near: level.near, far: level.far });
    });
  }
  return group;
}

/** Show the chunks whose distance span overlaps their level's window. Call every frame (cheap). */
export function updateLods(lods: LodChunk[], x: number, z: number) {
  floraCamUniform.value.set(x, z);
  for (const c of lods) {
    const ax = Math.abs(c.minX - x);
    const bx = Math.abs(c.maxX - x);
    const az = Math.abs(c.minZ - z);
    const bz = Math.abs(c.maxZ - z);
    const dx = x < c.minX ? ax : x > c.maxX ? bx : 0;
    const dz = z < c.minZ ? az : z > c.maxZ ? bz : 0;
    const fx = Math.max(ax, bx);
    const fz = Math.max(az, bz);
    c.object.visible = dx * dx + dz * dz < c.far * c.far && fx * fx + fz * fz >= c.near * Math.abs(c.near);
  }
}

// ---------------------------------------------------------------------------
// Scatter
// ---------------------------------------------------------------------------

/** Per-species shape variety: [min, max] vertical stretch, max random lean (rad). */
export const TREE_SHAPE: Partial<Record<SpeciesId, [number, number, number]>> = {
  broadleaf: [0.82, 1.2, 0.05],
  maple: [0.85, 1.18, 0.05],
  mapleRed: [0.85, 1.18, 0.05],
  birch: [0.85, 1.3, 0.07],
  birchGold: [0.85, 1.3, 0.07],
  cherry: [0.85, 1.12, 0.05],
  apple: [0.9, 1.1, 0.04],
  pine: [0.82, 1.32, 0.035],
  pineSnow: [0.82, 1.25, 0.03],
  cypress: [0.8, 1.3, 0.03],
  olive: [0.8, 1.12, 0.09],
  palm: [0.9, 1.15, 0.1],
  bamboo: [0.85, 1.2, 0.05],
  bush: [0.7, 1.3, 0.06],
  hedge: [0.85, 1.2, 0],
  rock: [0.55, 1.25, 0.3],
};

/** Cherry trees near the road — the petal system spawns petals around these. */
export type BlossomSite = { x: number; y: number; z: number; s: number };
let blossomSites: BlossomSite[] = [];
export const getBlossomSites = () => blossomSites;

type Bins = Record<SpeciesId, Placement[]>;

export function createVegetation(world: World) {
  const rng = createRng(WORLD_SEED + 99);
  const clusterNoise = createNoise2D(WORLD_SEED + 31);
  const flowerNoise = createNoise2D(WORLD_SEED + 32);
  const lilyNoise = createNoise2D(WORLD_SEED + 33);
  const cherryNoise = createNoise2D(WORLD_SEED + 34);
  const bins = Object.fromEntries(SPECIES_IDS.map((id) => [id, [] as Placement[]])) as Bins;
  const route = world.route;
  blossomSites = [];

  const plan = getLandscape();
  // Roads, the traffic network and the farm tracks / yards of the land-use plan.
  const blocked = (x: number, z: number, margin: number) =>
    route.nearest(x, z, ROAD_WIDTH / 2 + margin) !== null ||
    isOnTrafficCorridor(x, z, margin) ||
    landAt(x, z).dirt < LANE_HALF + Math.min(margin, 2.5);
  /** Inside a farm parcel, at least `margin` from its edge (wild plants stay out). */
  const inField = (x: number, z: number, margin = 0) => {
    const l = landAt(x, z);
    return l.id > 0 && l.edge >= margin;
  };

  const tintField = createNoise2D(WORLD_SEED + 35);
  const hueField = createNoise2D(WORLD_SEED + 36);
  /**
   * Natural variety: per-instance stretch & lean by species, and a patchy
   * tint / hue so neighbouring stands differ slightly in colour.
   */
  // Crowns never interpenetrate (flora/spacing.ts): first placed keeps its spot.
  const crowns = new TreeSpacing();
  const add = (id: SpeciesId, x: number, y: number, z: number, s: number, tint = 0.86 + rng() * 0.24, lean = 1) => {
    const crown = crownOf(id, s);
    if (crown > 0 && !crowns.claim(x, z, crown)) return false;
    const shape = TREE_SHAPE[id];
    const field = tintField(x / 90, z / 90);
    const hue = Math.max(-1, Math.min(1, hueField(x / 160, z / 160) * 0.7 + (rng() - 0.5) * 1.1));
    const l = shape ? shape[2] * 2 : 0.09 * lean;
    bins[id].push({
      x,
      y,
      z,
      s,
      sy: shape ? shape[0] + rng() * (shape[1] - shape[0]) : 0.85 + rng() * 0.35,
      r: rng() * Math.PI * 2,
      tint: tint * (1 + 0.08 * field),
      hue,
      lx: (rng() - 0.5) * l,
      lz: (rng() - 0.5) * l,
    });
    return true;
  };
  // Ground everything on the terrain *as drawn* (the mesh is a coarser
  // triangulation than `heightAt`): lowest drawn point under the footprint,
  // pushed in a little, so nothing floats on convex ground or crests.
  const surface = createSurfaceSampler(world);
  const RING = 6;
  const ground = (x: number, z: number, r: number) => {
    let lo = surface(x, z);
    if (r <= 0) return lo;
    for (const k of r > 0.8 ? [0.5, 1] : [1]) {
      for (let i = 0; i < RING; i += 1) {
        const a = (i / RING) * Math.PI * 2 + k;
        lo = Math.min(lo, surface(x + Math.cos(a) * r * k, z + Math.sin(a) * r * k));
      }
    }
    return lo;
  };
  /** Lowest drawn point under a strip of length `len` (local X after yaw) and half-width `w`. */
  const groundStrip = (x: number, z: number, yaw: number, len: number, w: number) => {
    const ax = Math.cos(yaw);
    const az = -Math.sin(yaw);
    let lo = Infinity;
    for (const t of [-0.5, -0.25, 0, 0.25, 0.5]) {
      for (const o of [-w, 0, w]) lo = Math.min(lo, surface(x + ax * len * t - az * o, z + az * len * t + ax * o));
    }
    return lo;
  };
  /** Footprint radius (per unit scale) and embed depth per species. */
  const FOOT: Partial<Record<SpeciesId, [number, number]>> = {
    bush: [1.25, 0.14],
    rock: [1.1, 0.3],
    bamboo: [0.8, 0.15],
    palm: [0.45, 0.15],
    olive: [0.55, 0.15],
    cypress: [0.5, 0.15],
    grass: [0.25, 0.04],
    poppy: [0.45, 0.04],
    daisy: [0.45, 0.04],
    cornflower: [0.45, 0.04],
    reeds: [0.35, 0.05],
    kelp: [0.3, 0.05],
  };
  const groundFor = (id: SpeciesId, x: number, z: number, s: number) => {
    const [r, embed] = FOOT[id] ?? [0.5, 0.15];
    return ground(x, z, r * s) - embed * Math.max(0.6, s);
  };
  const tree = (id: SpeciesId, x: number, z: number, s = 0.75 + rng() * 0.6) => {
    if (surface(x, z) < SEA_LEVEL + 1) return;
    add(id, x, groundFor(id, x, z, s), z, s);
  };
  const cover = (id: SpeciesId, x: number, z: number, s: number) => {
    add(id, x, groundFor(id, x, z, s), z, s, 0.9 + rng() * 0.2, 2.2);
  };
  const rock = (x: number, z: number, s: number) => add("rock", x, groundFor("rock", x, z, s), z, s);
  const wildflower = (x: number, z: number): SpeciesId => {
    const n = flowerNoise(x / 70, z / 70);
    return n > 0.2 ? "poppy" : n < -0.2 ? "cornflower" : "daisy";
  };

  // --- 1. Grid scan: biome-driven forest, ground cover, waterside ----------
  const half = WORLD_SIZE / 2 - 50;
  const step = 8.5;
  for (let gx = -half; gx < half; gx += step) {
    for (let gz = -half; gz < half; gz += step) {
      const x = gx + (rng() - 0.5) * step;
      const z = gz + (rng() - 0.5) * step;
      const h0 = naturalHeight(x, z);
      if (h0 < SEA_LEVEL - 3.5) continue;
      const biome = biomeAt(x, z);
      const roll = rng();

      if (biome === "shallows" || biome === "sea") {
        const depth = SEA_LEVEL - h0;
        if (depth > 0.7 && depth < 3.2 && roll < 0.4) {
          const ks = 0.7 + rng() * 0.6 * Math.min(1, depth / 2);
          add("kelp", x, groundFor("kelp", x, z, ks), z, ks, 0.9 + rng() * 0.2, 2);
          // Causeways (route roads) fill the shallows: drop it, keeping the RNG sequence.
          if (isOnTrafficCorridor(x, z, 4)) bins.kelp.pop();
        }
        if (depth > 0.15 && depth < 1.4 && lilyNoise(x / 60, z / 60) > 0.35 && rng() < 0.7) {
          add("lily", x, SEA_LEVEL + 0.05, z, 0.8 + rng() * 0.5, 0.9 + rng() * 0.2, 0);
          add("lily", x + (rng() - 0.5) * 5, SEA_LEVEL + 0.05, z + (rng() - 0.5) * 5, 0.7 + rng() * 0.4, 0.9 + rng() * 0.2, 0);
        }
        continue;
      }
      if (blocked(x, z, 8)) continue;
      const slope = slopeAt(x, z);
      const f = forestAt(x, z);

      if (biome === "wetland") {
        for (let k = 0; k < 3; k += 1) {
          const rx = x + (rng() - 0.5) * step;
          const rz = z + (rng() - 0.5) * step;
          if (naturalHeight(rx, rz) > SEA_LEVEL - 0.6) cover("reeds", rx, rz, 0.8 + rng() * 0.6);
        }
        if (roll < 0.04) tree("bush", x, z);
        continue;
      }
      if (biome === "beach") {
        if (roll < 0.015) rock(x, z, 0.8 + rng() * 2.2);
        else if (roll < 0.05 && h0 > SEA_LEVEL + 1.2) tree("palm", x, z);
        continue;
      }
      if (biome === "village") {
        if (roll < 0.25) cover("grass", x, z, 0.8 + rng() * 0.6);
        continue;
      }

      // Rocks on steep faces.
      if (slope > 0.45 && roll < 0.12 && biome !== "farmland") {
        rock(x, z, 0.8 + rng() * 2.6);
        continue;
      }
      if (slope > 0.6) continue;

      // Ground cover.
      const openGround = biome === "meadow" || biome === "highland" || biome === "alpine" || biome === "olive" || biome === "forest";
      if (slope < 0.38 && (openGround || biome === "bamboo")) {
        if (rng() < 0.6) cover("grass", x + rng() * 3, z + rng() * 3, 0.8 + rng() * 0.8);
        const meadowy = biome === "meadow" || biome === "highland";
        if (meadowy && flowerNoise(x / 25 + 7, z / 25) > 0.1 && rng() < 0.45) cover(wildflower(x, z), x - rng() * 3, z - rng() * 3, 0.8 + rng() * 0.6);
      }

      switch (biome) {
        case "farmland": {
          const l = landAt(x, z);
          const p = plan.parcels[l.id - 1];
          if (!p || p.use === "yard") break;
          const meadowy = p.use === "pasture" || p.use === "hay" || p.use === "orchard" || p.use === "olive";
          if (meadowy && rng() < 0.6) cover("grass", x, z, 0.8 + rng() * 0.6);
          // Headland margins: tufts and the odd poppy along cultivated edges.
          if (l.edge < 2.2 && rng() < 0.45) {
            if (p.use === "wheat" && rng() < 0.5) cover("poppy", x, z, 0.8 + rng() * 0.5);
            else cover("grass", x, z, 0.9 + rng() * 0.6);
          }
          if (p.use === "orchard" && flowerNoise(x / 25 + 7, z / 25) > 0.2 && rng() < 0.3) cover("daisy", x, z, 0.8 + rng() * 0.4);
          break;
        }
        case "forest": {
          const density = smoothstep(0.15, 0.5, f) * 0.9 + 0.08;
          if (roll > density) break;
          const h = h0;
          const r2 = rng();
          if (h > 55 || (f > 0.5 && r2 < 0.55)) tree("pine", x, z);
          else if (r2 < 0.18) tree("bush", x, z);
          else if (r2 < 0.24) tree("maple", x, z);
          else tree("broadleaf", x, z);
          break;
        }
        case "olive": {
          // Trees on terrace contours: try a few spots, keep the ones on a step.
          for (let k = 0; k < 3; k += 1) {
            const ox = x + (rng() - 0.5) * step;
            const oz = z + (rng() - 0.5) * step;
            const band = naturalHeight(ox, oz) / TERRACE_STEP;
            if (Math.abs(band - Math.round(band)) < 0.12 && rng() < 0.55) tree(rng() < 0.07 ? "cypress" : "olive", ox, oz, 0.8 + rng() * 0.35);
          }
          if (roll < 0.05) tree("bush", x, z);
          break;
        }
        case "highland": {
          const density = 0.18 + smoothstep(0.0, 0.5, f) * 0.5;
          if (roll > density) break;
          const autumn = autumnAt(x, z);
          const r2 = rng();
          if (r2 < 0.42) tree(autumn > 0.5 && rng() < 0.6 ? "birchGold" : "birch", x, z, 0.8 + rng() * 0.5);
          else if (r2 < 0.42 + 0.3 * autumn) tree(rng() < 0.4 ? "mapleRed" : "maple", x, z);
          else tree("pine", x, z);
          break;
        }
        case "bamboo": {
          if (roll < 0.55) tree("bamboo", x + (rng() - 0.5) * 3, z + (rng() - 0.5) * 3, 0.8 + rng() * 0.45);
          if (rng() < 0.15) tree("bamboo", x + (rng() - 0.5) * 6, z + (rng() - 0.5) * 6, 0.6 + rng() * 0.4);
          break;
        }
        case "alpine": {
          if (roll < 0.06) tree("pine", x, z, 0.6 + rng() * 0.4);
          else if (roll < 0.12) rock(x, z, 0.8 + rng() * 1.8);
          break;
        }
        case "meadow": {
          if (roll < 0.035) tree("bush", x, z);
          else if (roll < 0.05) tree(rng() < 0.15 ? "cypress" : "broadleaf", x, z);
          break;
        }
        default:
          break;
      }
    }
  }

  // --- 2. Groves: clustered broadleaf / cypress copses in meadows -----------
  for (let gx = -half; gx < half; gx += 70) {
    for (let gz = -half; gz < half; gz += 70) {
      const cx = gx + rng() * 70;
      const cz = gz + rng() * 70;
      if (clusterNoise(cx / 300, cz / 300) < 0.05 || rng() > 0.5) continue;
      const b = biomeAt(cx, cz);
      if (b !== "meadow" && b !== "forest") continue;
      const kind: SpeciesId = rng() < 0.2 ? "cypress" : "broadleaf";
      const n = 3 + Math.floor(rng() * 7);
      const spread = 6 + rng() * 10;
      for (let i = 0; i < n; i += 1) {
        const a = rng() * Math.PI * 2;
        const r = spread * Math.sqrt(rng());
        const x = cx + Math.cos(a) * r;
        const z = cz + Math.sin(a) * r;
        if (blocked(x, z, 9) || slopeAt(x, z) > 0.5 || naturalHeight(x, z) < SEA_LEVEL + 2.5) continue;
        tree(i === 0 ? "broadleaf" : kind, x, z, 0.75 + rng() * 0.55);
        if (rng() < 0.3) tree("bush", x + (rng() - 0.5) * 8, z + (rng() - 0.5) * 8);
      }
    }
  }

  // --- 3. Lone hero trees on hilltops -----------------------------------------
  for (let gx = -half; gx < half; gx += 55) {
    for (let gz = -half; gz < half; gz += 55) {
      const x = gx + rng() * 30;
      const z = gz + rng() * 30;
      const h = naturalHeight(x, z);
      if (h < 12) continue;
      const b = biomeAt(x, z);
      if (b !== "meadow" && b !== "olive" && b !== "highland") continue;
      let top = true;
      for (let k = 0; k < 8 && top; k += 1) {
        const a = (k / 8) * Math.PI * 2;
        if (naturalHeight(x + Math.cos(a) * 45, z + Math.sin(a) * 45) > h - 1.5) top = false;
      }
      if (!top || blocked(x, z, 10)) continue;
      tree(b === "highland" ? "mapleRed" : "broadleaf", x, z, 1.45 + rng() * 0.35);
    }
  }

  // --- 4. Farmland from the land-use plan ------------------------------------
  /**
   * Walk the parcel in rows parallel to its long axis (`spacing` apart, at
   * the same phase as the terrain stripes) and call `place` every `step`
   * metres, keeping `headland` clear of the parcel edge.
   */
  const rowsIn = (p: Parcel, spacing: number, step: number, headland: number, place: (x: number, z: number, yaw: number) => void) => {
    const ux = p.rowX;
    const uz = p.rowZ;
    const nx = -uz;
    const nz = ux;
    const P = p.poly;
    let cMin = Infinity;
    let cMax = -Infinity;
    for (let i = 0; i < P.length; i += 2) {
      const c = P[i] * nx + P[i + 1] * nz;
      cMin = Math.min(cMin, c);
      cMax = Math.max(cMax, c);
    }
    const yaw = Math.atan2(-uz, ux);
    const cuts: number[] = [];
    for (let k = Math.ceil(cMin / spacing - 0.5); (k + 0.5) * spacing < cMax; k += 1) {
      const off = (k + 0.5) * spacing;
      cuts.length = 0;
      for (let i = 0, j = P.length - 2; i < P.length; j = i, i += 2) {
        const cp = P[j] * nx + P[j + 1] * nz - off;
        const cq = P[i] * nx + P[i + 1] * nz - off;
        if (cp > 0 === cq > 0) continue;
        const t = cp / (cp - cq);
        const x = P[j] + (P[i] - P[j]) * t;
        const z = P[j + 1] + (P[i + 1] - P[j + 1]) * t;
        cuts.push(x * ux + z * uz);
      }
      cuts.sort((a, b) => a - b);
      for (let c = 0; c + 1 < cuts.length; c += 2) {
        const a0 = cuts[c] + headland + step / 2;
        const a1 = cuts[c + 1] - headland - step / 2;
        if (a1 < a0) continue;
        // Centre the run so both headlands match.
        const n = Math.floor((a1 - a0) / step + 1e-6);
        const start = (a0 + a1) / 2 - (n * step) / 2;
        for (let m = 0; m <= n; m += 1) {
          const a = start + m * step;
          const x = ux * a + nx * off;
          const z = uz * a + nz * off;
          const l = landAt(x, z);
          if (l.id !== p.id || l.edge < headland - 0.6) continue;
          if (blocked(x, z, 3)) continue;
          place(x, z, yaw);
        }
      }
    }
  };

  for (const p of plan.parcels) {
    switch (p.use) {
      case "lavender":
      case "sunflower": {
        // Sunflower heads (+Z of the segment) face roughly south (+Z world).
        const flip = p.use === "sunflower" && p.rowX < 0 ? Math.PI : 0;
        rowsIn(p, p.spacing, ROW_SEGMENT, 2.8, (x, z, yaw) => {
          const y = groundStrip(x, z, yaw + flip, ROW_SEGMENT, 0.35) - 0.05;
          bins[p.use as "lavender" | "sunflower"].push({ x, y, z, s: 1, r: yaw + flip, tint: 0.92 + rng() * 0.14, hue: rng() * 2 - 1 });
        });
        break;
      }
      case "vineyard":
        rowsIn(p, p.spacing, ROW_SEGMENT, 3.2, (x, z, yaw) => {
          const y = groundStrip(x, z, yaw, ROW_SEGMENT, 0.3) - 0.06;
          bins.vine.push({ x, y, z, s: 1, r: yaw, tint: 0.92 + rng() * 0.14, hue: rng() * 2 - 1 });
        });
        break;
      case "orchard":
        rowsIn(p, p.spacing, 7, 3.5, (x, z) => tree("apple", x + (rng() - 0.5) * 0.4, z + (rng() - 0.5) * 0.4, 0.85 + rng() * 0.3));
        break;
      case "olive":
        rowsIn(p, p.spacing, 12, 4.5, (x, z) => tree(rng() < 0.04 ? "cypress" : "olive", x + (rng() - 0.5) * 0.8, z + (rng() - 0.5) * 0.8, 0.85 + rng() * 0.35));
        break;
      case "woodland":
        rowsIn(p, 6.5, 6.5, 1.5, (x, z) => {
          const jx = x + (rng() - 0.5) * 4;
          const jz = z + (rng() - 0.5) * 4;
          if (!inField(jx, jz, 1)) return;
          const r2 = rng();
          if (r2 < 0.12) return;
          if (landAt(jx, jz).edge < 4 && r2 < 0.45) tree("bush", jx, jz);
          else if (r2 < 0.3) tree("maple", jx, jz);
          else if (r2 < 0.42) tree("pine", jx, jz);
          else tree("broadleaf", jx, jz);
        });
        break;
      case "pasture": {
        // A shade tree or two by the edge (cattle love them).
        for (let k = 0; k < 2; k += 1) {
          if (rng() < 0.4) continue;
          const i = Math.floor(rng() * (p.poly.length / 2)) * 2;
          const x = p.poly[i] + (p.cx - p.poly[i]) * 0.15;
          const z = p.poly[i + 1] + (p.cz - p.poly[i + 1]) * 0.15;
          if (inField(x, z, 3) && !blocked(x, z, 6)) tree("broadleaf", x, z, 1.1 + rng() * 0.35);
        }
        break;
      }
      default:
        break;
    }
  }

  // Hedgerows along planned boundaries, with standard trees at intervals.
  for (const b of plan.boundaries) {
    if (b.kind !== "hedge") continue;
    const P = b.pts;
    const total = polyLength(P);
    let seg = 0;
    let segStart = 0;
    let nextTree = 12 + rng() * 30;
    for (let t = 3; t < total - 1; t += 6) {
      if (b.gates.some((g) => Math.abs(t - g.t) < g.width / 2 + 3)) continue;
      // Locate t on the polyline.
      while (seg < P.length / 2 - 2) {
        const l = Math.hypot(P[seg * 2 + 2] - P[seg * 2], P[seg * 2 + 3] - P[seg * 2 + 1]);
        if (segStart + l >= t) break;
        segStart += l;
        seg += 1;
      }
      const ax = P[seg * 2];
      const az = P[seg * 2 + 1];
      const dx = P[seg * 2 + 2] - ax;
      const dz = P[seg * 2 + 3] - az;
      const l = Math.hypot(dx, dz) || 1;
      const f = Math.min(1, (t - segStart) / l);
      const x = ax + dx * f;
      const z = az + dz * f;
      if (route.nearest(x, z, ROAD_WIDTH / 2 + 3.5) || isOnTrafficCorridor(x, z, 1) || landAt(x, z).dirt < LANE_HALF + 0.8) continue;
      if (surface(x, z) < SEA_LEVEL + 1.5) continue;
      const yaw = Math.atan2(-dz, dx);
      const y = groundStrip(x, z, yaw, 6, 0.6) - 0.14;
      bins.hedge.push({ x, y, z, s: 0.9 + rng() * 0.25, r: yaw, tint: 0.88 + rng() * 0.2, hue: rng() * 2 - 1 });
      if (t > nextTree) {
        nextTree = t + 40 + rng() * 60;
        const est = plan.parcels[(b.a || b.b) - 1]?.estate ?? 0;
        tree(est % 3 === 0 ? "cypress" : rng() < 0.7 ? "broadleaf" : "maple", x + (rng() - 0.5), z + (rng() - 0.5), 0.85 + rng() * 0.4);
      }
    }
  }

  // --- 5. Along the road: cherry blossom stretches + wildflower verges ------
  for (let d = 0; d < route.length; d += 9) {
    const s = route.sample(d);
    const blossom = cherryNoise(d / 260, 3.7) > 0.25;
    for (const side of [-1, 1]) {
      const nx = -s.tz * side;
      const nz = s.tx * side;
      // Verge flowers.
      for (let k = 0; k < 2; k += 1) {
        const off = ROAD_WIDTH / 2 + 4.5 + rng() * 5;
        const x = s.x + nx * off + s.tx * rng() * 9;
        const z = s.z + nz * off + s.tz * rng() * 9;
        const b = biomeAt(x, z);
        if (b === "beach" || b === "village" || b === "sea" || b === "shallows" || b === "wetland") continue;
        if (rng() < 0.55 && !blocked(x, z, 4) && !inField(x, z, 2)) cover(wildflower(x, z), x, z, 0.8 + rng() * 0.6);
      }
      if (!blossom || rng() > 0.55) continue;
      const off = ROAD_WIDTH / 2 + 7 + rng() * 8;
      const x = s.x + nx * off;
      const z = s.z + nz * off;
      const b = biomeAt(x, z);
      if (b === "beach" || b === "sea" || b === "shallows" || b === "wetland" || b === "bamboo") continue;
      if (blocked(x, z, 6.5) || slopeAt(x, z) > 0.45 || inField(x, z, 2.5)) continue;
      if (surface(x, z) < SEA_LEVEL + 1.5) continue;
      const sc = 0.85 + rng() * 0.35;
      const y = groundFor("cherry", x, z, sc);
      if (add("cherry", x, y, z, sc)) blossomSites.push({ x, y, z, s: sc });
    }
  }

  // --- 6. Avenue of palms along the harbour road ------------------------------
  for (let d = route.length - 520; d < route.length + 420; d += 26) {
    const s = route.sample(d);
    for (const side of [-1, 1]) {
      const off = ROAD_WIDTH / 2 + 3.2;
      const x = s.x - s.tz * off * side;
      const z = s.z + s.tx * off * side;
      if (isOnTrafficCorridor(x, z, 2)) continue;
      if (surface(x, z) < SEA_LEVEL + 1) continue;
      const ps = 0.9 + rng() * 0.25;
      if (!crowns.claim(x, z, crownOf("palm", ps))) continue;
      bins.palm.push({ x, y: groundFor("palm", x, z, ps), z, s: ps, r: rng() * 6.28, tint: 0.95 + rng() * 0.1, hue: rng() * 2 - 1 });
    }
  }

  const group = new THREE.Group();
  group.name = "flora";
  for (const id of SPECIES_IDS) group.add(chunkedInstances(getSpecies(id), bins[id]));
  floraStats = Object.fromEntries(SPECIES_IDS.map((id) => [id, bins[id].length]));
  return group;
}

/** Instance counts per species of the last build (debug). */
export let floraStats: Record<string, number> = {};

export function resetLodRegistry() {
  lodRegistry = [];
}

export function getLodRegistry() {
  return lodRegistry;
}

export type { Biome };
