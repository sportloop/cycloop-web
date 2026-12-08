import * as THREE from "three";
import { WORLD_SIZE, type World } from "../world/island";
import { getLandscape, LANE_HALF } from "../world/landscape";
import { buildRoadGeometry, type RoadGeometry, type Tint, type V3 } from "../world/roadNetwork";
import { PALETTE } from "./palette";
import { ASPHALT, createAsphaltTexture } from "./textures";
import { createBridgeDecks } from "./roadBridges";
import { addShaderPatch, setOutline, toonGradient } from "./toon";
import { cobbleRoadMaterial } from "./mainland/castle/cobble";
import { stradeRoadMaterial } from "./mainland/plateau/strade";
import { towpathMaterial } from "./mainland/river/materials";
import type { WorkQueue } from "./workQueue";
import { getPads } from "../world/mainland";
import { CASTLE, COURTYARD_R } from "../world/mainlandLayout";

/**
 * Meshes for the paved road graph (world/roadNetwork.ts): every paved surface
 * (race route, carriageway, slip roads, junction tapers / gores, lane
 * bell-mouths) is one mesh with one asphalt material — world-planar UVs, so
 * surfaces that meet or overlap are pixel-identical — tinted per band (tyre
 * polish, carriageway asphalt, median). Markings, gravel shoulders, kerbed
 * gore islands and bell-mouth verges are generated from the same rows.
 */

const cornerCache = new WeakMap<World, Map<number, Float64Array>>();

/** The rendered (triangulated) terrain height for a `PlaneGeometry` grid of `segments`. */
export function terrainMeshHeight(world: World, x: number, z: number, segments: number) {
  // Beyond the island's square the streamed terrain (render/terrainStream.ts) samples heightAt on its own grids.
  if (Math.abs(x) > WORLD_SIZE / 2 || Math.abs(z) > WORLD_SIZE / 2) return world.heightAt(x, z);
  const cell = WORLD_SIZE / segments;
  const gx = (x + WORLD_SIZE / 2) / cell;
  const gz = (z + WORLD_SIZE / 2) / cell;
  const ix = Math.max(0, Math.min(segments - 1, Math.floor(gx)));
  const iz = Math.max(0, Math.min(segments - 1, Math.floor(gz)));
  const fx = gx - ix;
  const fz = gz - iz;
  // Grid corners are shared by many lookups: memoise them (same inputs, same values).
  let grids = cornerCache.get(world);
  if (!grids) cornerCache.set(world, (grids = new Map()));
  let grid = grids.get(segments);
  if (!grid) grids.set(segments, (grid = new Float64Array((segments + 1) * (segments + 1)).fill(NaN)));
  const g = grid;
  const X = (i: number) => -WORLD_SIZE / 2 + i * cell;
  const corner = (i: number, j: number) => {
    const k = j * (segments + 1) + i;
    let v = g[k];
    if (v !== v) v = g[k] = world.heightAt(X(i), X(j));
    return v;
  };
  const h00 = corner(ix, iz);
  const h10 = corner(ix + 1, iz);
  const h01 = corner(ix, iz + 1);
  const h11 = corner(ix + 1, iz + 1);
  // PlaneGeometry (rotated flat) splits each cell along the (ix, iz+1)–(ix+1, iz) diagonal.
  if (fx + fz <= 1) return h00 + (h10 - h00) * fx + (h01 - h00) * fz;
  return h11 + (h01 - h11) * (1 - fx) + (h10 - h11) * (1 - fz);
}

const geometryCache = new WeakMap<World, Map<number, RoadGeometry>>();

/** Road graph geometry (cached per world and terrain resolution). */
export function roadGeometry(world: World, terrainSegments: number): RoadGeometry {
  let m = geometryCache.get(world);
  if (!m) geometryCache.set(world, (m = new Map()));
  let g = m.get(terrainSegments);
  if (!g) {
    const ground = (x: number, z: number) => Math.max(world.heightAt(x, z), terrainMeshHeight(world, x, z, terrainSegments));
    g = buildRoadGeometry(world.roads, getLandscape().junctions, ground, LANE_HALF);
    m.set(terrainSegments, g);
  }
  return g;
}

/** Band tints as multipliers of the shared asphalt texture (matching the old per-road textures). */
function tintColours(): Record<Tint, THREE.Color> {
  const base = new THREE.Color(ASPHALT);
  const ratio = (c: THREE.Color) => new THREE.Color(c.r / base.r, c.g / base.g, c.b / base.b);
  // sRGB "over" blend of a translucent stripe colour onto a base colour.
  const over = (under: string, rgb: [number, number, number], a: number) => {
    const s = { r: 0, g: 0, b: 0 };
    new THREE.Color(under).getRGB(s, THREE.SRGBColorSpace);
    return new THREE.Color().setRGB(s.r * (1 - a) + (rgb[0] / 255) * a, s.g * (1 - a) + (rgb[1] / 255) * a, s.b * (1 - a) + (rgb[2] / 255) * a, THREE.SRGBColorSpace);
  };
  const highway = "#4f5566";
  return {
    asphalt: new THREE.Color(1, 1, 1),
    tyre: ratio(over(ASPHALT, [40, 44, 58], 0.18)),
    highway: ratio(new THREE.Color(highway)),
    highwayTyre: ratio(over(highway, [35, 38, 50], 0.16)),
    median: ratio(new THREE.Color("#6c7282")),
    // Farm gravel: packed dirt, darker wheel ruts, a grass crown.
    dirt: ratio(new THREE.Color("#c9a874")),
    rut: ratio(new THREE.Color("#a98a5b")),
    crown: ratio(new THREE.Color("#86b552")),
    // Mainland surfaces (cobble / plank patterns are drawn by the surface shader).
    cobble: ratio(new THREE.Color("#9a8f86")),
    cobbleWorn: ratio(new THREE.Color("#8a8079")),
    strade: ratio(new THREE.Color("#ece4d0")),
    stradeRut: ratio(new THREE.Color("#d6cdb8")),
    towpath: ratio(new THREE.Color("#c2a47a")),
    towpathRut: ratio(new THREE.Color("#ae9068")),
    plank: ratio(new THREE.Color("#b07a4a")),
    plankWorn: ratio(new THREE.Color("#9c6a40")),
  };
}

type QuadArgs = Parameters<Builder["quad"]>;

class Builder {
  /** Recorded quads (deferred tiles replay these when they're built). */
  pending: QuadArgs[] | null = null;
  pos: number[] = [];
  col: number[] = [];
  uv: number[] = [];
  index: number[] = [];
  /** Per vertex: surface pattern (0 none, 1 cobble, 2 planks, 3 loose gravel) and road heading (radians). */
  surf: number[] = [];
  patterned = false;
  /** Quad a-b (one row) → d-c (next row), faced upwards unless `up` is false. */
  quad(a: V3, b: V3, c: V3, d: V3, ca: THREE.Color, cd: THREE.Color = ca, up = true, pattern = 0, heading = 0, uvs?: [number, number][]) {
    if (this.pending) {
      this.pending.push([a, b, c, d, ca, cd, up, pattern, heading, uvs]);
      return;
    }
    const area = Math.abs((b[0] - a[0]) * (d[2] - a[2]) - (b[2] - a[2]) * (d[0] - a[0])) + Math.abs((c[0] - b[0]) * (d[2] - b[2]) - (c[2] - b[2]) * (d[0] - b[0]));
    if (up && area < 1e-6) return;
    const base = this.pos.length / 3;
    let q = 0;
    for (const [p, cc] of [
      [a, ca],
      [b, ca],
      [c, cd],
      [d, cd],
    ] as const) {
      this.pos.push(p[0], p[1], p[2]);
      this.col.push(cc.r, cc.g, cc.b);
      if (uvs) this.uv.push(uvs[q][0], uvs[q][1]);
      else this.uv.push(p[0] / 8, p[2] / 8);
      q += 1;
      this.surf.push(pattern, heading);
    }
    if (pattern) this.patterned = true;
    for (const [i, j, k] of [
      [0, 1, 2],
      [0, 2, 3],
    ]) {
      const A = this.pos.slice((base + i) * 3, (base + i) * 3 + 3);
      const B = this.pos.slice((base + j) * 3, (base + j) * 3 + 3);
      const C = this.pos.slice((base + k) * 3, (base + k) * 3 + 3);
      const ccw = (B[2] - A[2]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[2] - A[2]) >= 0;
      if (!up || ccw) this.index.push(base + i, base + j, base + k);
      else this.index.push(base + i, base + k, base + j);
    }
  }
  /** Replay recorded quads into fresh buffers (the recording is kept for a rebuild). */
  replay() {
    const rec = this.pending;
    if (!rec) return;
    this.pending = null;
    this.pos = [];
    this.col = [];
    this.uv = [];
    this.index = [];
    this.surf = [];
    this.patterned = false;
    for (const q of rec) this.quad(...q);
    this.pending = rec;
  }
  get empty() {
    return this.pending ? this.pending.length === 0 : this.index.length === 0;
  }
  /** Drop the built buffers (the recording stays). */
  release() {
    this.pos = [];
    this.col = [];
    this.uv = [];
    this.index = [];
    this.surf = [];
  }
  geometry(uv: boolean) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    if (uv) g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.patterned) g.setAttribute("surf", new THREE.Float32BufferAttribute(this.surf, 2));
    g.setIndex(this.index);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

/** All paved roads of the world as one group (asphalt, paint, shoulders, islands, verges). */
export function createRoadNetwork(world: World, anisotropy: number, terrainSegments: number, queue?: WorkQueue): THREE.Group {
  const geo = roadGeometry(world, terrainSegments);
  const tints = tintColours();
  // The island's roads are one set of meshes (as before); beyond its square
  // they're split into ROAD_CHUNK tiles so the camera only draws what's near.
  type Set4 = { asphalt: Builder; shoulders: Builder; paint: Builder; verge: Builder; kit: Record<KitSurface, Builder>; x: number; z: number };
  const sets = new Map<string, Set4>();
  const setAt = (p: V3) => {
    const island = Math.abs(p[0]) <= WORLD_SIZE / 2 && Math.abs(p[2]) <= WORLD_SIZE / 2;
    const cx = Math.floor(p[0] / ROAD_CHUNK);
    const cz = Math.floor(p[2] / ROAD_CHUNK);
    const key = island ? "island" : `${cx},${cz}`;
    let set = sets.get(key);
    if (!set)
      sets.set(
        key,
        (set = {
          asphalt: new Builder(),
          shoulders: new Builder(),
          paint: new Builder(),
          verge: new Builder(),
          kit: { cobble: new Builder(), strade: new Builder(), towpath: new Builder() },
          x: island ? NaN : cx,
          z: island ? NaN : cz,
        })
      );
    // Off-island tiles only record their quads here; they're built when the camera nears them.
    if (!island && queue && !set.asphalt.pending) for (const b of buildersOf(set)) b.pending = [];
    return set;
  };
  const white = new THREE.Color("#ffffff");
  const yellow = new THREE.Color("#ffd84a");
  const one = new THREE.Color(1, 1, 1);
  const kerb = new THREE.Color("#e7e2d8");
  const grass = new THREE.Color(PALETTE.grassLow).lerp(new THREE.Color(PALETTE.grassHigh), 0.45);
  const gravel = new THREE.Color(PALETTE.gravel);
  const ground = (x: number, z: number) => Math.max(world.heightAt(x, z), terrainMeshHeight(world, x, z, terrainSegments));
  const tintOf = (t: Tint, dark: number) => tints[t].clone().lerp(tints.highway, t === "asphalt" ? dark : 0);

  // Mainland surfaces (setts, white gravel, towpath) use the feature kits'
  // materials with UVs in metres: u across from the row centre, v along.
  const rowFrame = (r: { pts: V3[] }) => {
    const a = r.pts[0];
    const b = r.pts[r.pts.length - 1];
    const l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
    return { mx: (a[0] + b[0]) / 2, mz: (a[2] + b[2]) / 2, rx: (b[0] - a[0]) / l, rz: (b[2] - a[2]) / l };
  };
  const rut = new THREE.Color(0.86, 0.84, 0.82);
  for (const s of geo.surfaces) {
    const n = s.rows.length;
    const pairs = s.closed ? n : n - 1;
    const kitRows = s.rows.some((r) => r.tints.some((t) => KIT_SURFACE[t]));
    const frames = kitRows ? s.rows.map(rowFrame) : [];
    const along: number[] = [];
    if (kitRows) {
      along.push(0);
      for (let k = 1; k < n; k += 1) along.push(along[k - 1] + Math.hypot(frames[k].mx - frames[k - 1].mx, frames[k].mz - frames[k - 1].mz));
    }
    for (let k = 0; k < pairs; k += 1) {
      const r0 = s.rows[k];
      const r1 = s.rows[(k + 1) % n];
      if (r0.pts.length !== r1.pts.length) continue;
      for (let b = 0; b + 1 < r0.pts.length; b += 1) {
        if (r0.cut.includes(b)) continue;
        const kit = KIT_SURFACE[r0.tints[b]];
        if (kit) {
          const f0 = frames[k];
          const f1 = frames[(k + 1) % n];
          const v0 = along[k];
          const v1 = k + 1 < n ? along[k + 1] : along[k] + Math.hypot(f1.mx - f0.mx, f1.mz - f0.mz);
          const u = (p: V3, f: (typeof frames)[number]) => (p[0] - f.mx) * f.rx + (p[2] - f.mz) * f.rz;
          const c0 = r0.tints[b].endsWith("Rut") || r0.tints[b].endsWith("Worn") ? rut : one;
          setAt(r0.pts[b]).kit[kit].quad(r0.pts[b], r0.pts[b + 1], r1.pts[b + 1], r1.pts[b], c0, c0, true, 0, 0, [
            [u(r0.pts[b], f0), v0],
            [u(r0.pts[b + 1], f0), v0],
            [u(r1.pts[b + 1], f1), v1],
            [u(r1.pts[b], f1), v1],
          ]);
          continue;
        }
        const pat = PATTERN[r0.tints[b]] ?? 0;
        const heading = pat ? Math.atan2(r1.pts[b][2] - r0.pts[b][2], r1.pts[b][0] - r0.pts[b][0]) : 0;
        setAt(r0.pts[b]).asphalt.quad(r0.pts[b], r0.pts[b + 1], r1.pts[b + 1], r1.pts[b], tintOf(r0.tints[b], r0.dark), tintOf(r1.tints[b], r1.dark), true, pat, heading);
      }
      // Gravel shoulders along the outermost stations.
      for (const side of [0, 1] as const) {
        if (!r0.shoulder[side] || !r1.shoulder[side] || !r0.join[side]) continue;
        const e0 = r0.pts[side ? r0.pts.length - 1 : 0];
        const e1 = r1.pts[side ? r1.pts.length - 1 : 0];
        const o0 = r0.out[side];
        const o1 = r1.out[side];
        const sh = s.shoulder;
        const i0: V3 = [e0[0], e0[1] + sh.top, e0[2]];
        const i1: V3 = [e1[0], e1[1] + sh.top, e1[2]];
        const x0: V3 = [e0[0] + o0[0] * sh.width, e0[1] + sh.drop, e0[2] + o0[1] * sh.width];
        const x1: V3 = [e1[0] + o1[0] * sh.width, e1[1] + sh.drop, e1[2] + o1[1] * sh.width];
        setAt(e0).shoulders.quad(i0, x0, x1, i1, one);
      }
    }
  }

  for (const st of geo.strokes) {
    const c = st.paint === "yellow" ? yellow : white;
    const L: V3[] = [];
    const R: V3[] = [];
    for (let k = 0; k < st.pts.length; k += 1) {
      const a = st.pts[Math.max(0, k - 1)];
      const b = st.pts[Math.min(st.pts.length - 1, k + 1)];
      let dx = b[0] - a[0];
      let dz = b[2] - a[2];
      const l = Math.hypot(dx, dz) || 1;
      dx /= l;
      dz /= l;
      const w = st.widths[k] / 2;
      const p = st.pts[k];
      L.push([p[0] - dz * w, p[1] + 0.004, p[2] + dx * w]);
      R.push([p[0] + dz * w, p[1] + 0.004, p[2] - dx * w]);
    }
    for (let k = 0; k + 1 < st.pts.length; k += 1) setAt(st.pts[k]).paint.quad(L[k], R[k], R[k + 1], L[k + 1], c);
  }

  const plazas = [
    { x: CASTLE[0], z: CASTLE[1], r: COURTYARD_R + 6 },
    ...getPads()
      .filter((p) => p.id === "town-square" || p.id === "stadium")
      .map((p) => ({ x: p.x, z: p.z, r: p.r })),
  ];
  const paved = (p: V3) => plazas.some((q) => (p[0] - q.x) ** 2 + (p[2] - q.z) ** 2 < q.r * q.r);
  for (const island of geo.islands) {
    for (let k = 0; k + 1 < island.length; k += 1) {
      const a = island[k];
      const b = island[k + 1];
      const kc = kerb.clone().lerp(gravel, a.fade);
      const verge = setAt(a.topA).verge;
      verge.quad(a.footA, a.topA, b.topA, b.footA, kc, kc, false);
      verge.quad(a.topA, a.topA2, b.topA2, b.topA, kc);
      verge.quad(a.topB2, a.topB, b.topB, b.topB2, kc);
      verge.quad(a.topB, a.footB, b.footB, b.topB, kc, kc, false);
      // No grass gore on paved plazas (castle courtyard, town square, stadium forecourt).
      for (let g = 0; g + 1 < a.grass.length; g += 1) if (!paved(a.grass[g])) verge.quad(a.grass[g], a.grass[g + 1], b.grass[g + 1], b.grass[g], grass);
    }
  }
  for (const sk of geo.skirts) {
    const outer = sk.pts.map((p, k): V3 => {
      const x = p[0] + sk.out[k][0] * 0.9;
      const z = p[2] + sk.out[k][1] * 0.9;
      return [x, Math.min(p[1] - 0.05, ground(x, z) - 0.03), z];
    });
    for (let k = 0; k + 1 < sk.pts.length; k += 1) setAt(sk.pts[k]).verge.quad(sk.pts[k], outer[k], outer[k + 1], sk.pts[k + 1], gravel);
  }

  const group = new THREE.Group();
  group.name = "road-network";
  const asphaltMat = new THREE.MeshToonMaterial({
    gradientMap: toonGradient(),
    map: createAsphaltTexture(anisotropy),
    vertexColors: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  setOutline(asphaltMat, { thickness: 0 });
  addShaderPatch(asphaltMat, SURFACE_PATCH);
  asphaltMat.userData.wetSurface = true; // atmosphere: wet-road sheen when raining
  asphaltMat.userData.nightLit = true; // night: lamp / headlight pools (render/night)

  const shoulderMat = new THREE.MeshToonMaterial({ color: PALETTE.gravel, side: THREE.DoubleSide, gradientMap: toonGradient() });
  setOutline(shoulderMat, { thickness: 0 });
  shoulderMat.userData.nightLit = true;

  const paintMat = new THREE.MeshToonMaterial({
    vertexColors: true,
    gradientMap: toonGradient(),
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  setOutline(paintMat, { thickness: 0 });
  paintMat.userData.wetSurface = true;
  paintMat.userData.nightLit = true;

  const vergeMat = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient(), side: THREE.DoubleSide });
  setOutline(vergeMat, { thickness: 0 });
  vergeMat.userData.nightLit = true;
  const kitMats: Record<KitSurface, THREE.Material> = {
    cobble: cobbleRoadMaterial({ anisotropy, style: "road" }),
    strade: stradeRoadMaterial({ roadWidth: 6.4, anisotropy }),
    towpath: towpathMaterial(),
  };
  /** A tile's meshes, one surface (asphalt, setts, gravel, paint, …) per step. */
  function* meshSteps(key: string, set: Set4): Generator<void, THREE.Mesh[], void> {
    const parts: [Builder, THREE.Material, string, boolean][] = [
      [set.asphalt, asphaltMat, "road-asphalt", true],
      [set.kit.cobble, kitMats.cobble, "road-cobbles", true],
      [set.kit.strade, kitMats.strade, "road-strade", true],
      [set.kit.towpath, kitMats.towpath, "road-towpath", true],
      [set.shoulders, shoulderMat, "road-shoulders", false],
      [set.paint, paintMat, "road-markings", false],
      [set.verge, vergeMat, "road-islands", false],
    ];
    const meshes: THREE.Mesh[] = [];
    for (const [b, mat, name, uv] of parts) {
      if (b.empty) continue;
      if (meshes.length) yield;
      b.replay();
      const mesh = new THREE.Mesh(b.geometry(uv), mat);
      b.release();
      mesh.name = key === "island" ? name : `${name}:${key}`;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      meshes.push(mesh);
    }
    return meshes;
  }
  const meshesOf = (key: string, set: Set4) => {
    const g = meshSteps(key, set);
    for (;;) {
      const r = g.next();
      if (r.done) return r.value;
    }
  };
  const tiles: RoadTile[] = [];
  for (const [key, set] of sets) {
    if (key === "island") {
      group.add(...meshesOf(key, set));
      continue;
    }
    const chunk = new THREE.Group();
    chunk.name = `road-chunk:${key}`;
    const bounds = { minX: set.x * ROAD_CHUNK, maxX: (set.x + 1) * ROAD_CHUNK, minZ: set.z * ROAD_CHUNK, maxZ: (set.z + 1) * ROAD_CHUNK };
    chunk.userData.roadChunk = bounds;
    group.add(chunk);
    const tile: RoadTile = { key, chunk, bounds, built: false, build: () => meshesOf(key, set), steps: () => meshSteps(key, set), job: null };
    tiles.push(tile);
    if (!queue) {
      chunk.add(...tile.build());
      tile.built = true;
    }
  }
  group.add(createBridgeDecks(world));
  if (queue) group.userData.roadStream = createRoadStream(tiles, queue);
  return group;
}

const buildersOf = (set: { asphalt: Builder; shoulders: Builder; paint: Builder; verge: Builder; kit: Record<string, Builder> }) => [
  set.asphalt,
  set.shoulders,
  set.paint,
  set.verge,
  ...Object.values(set.kit),
];

type RoadTile = {
  key: string;
  chunk: THREE.Group;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  built: boolean;
  build: () => THREE.Mesh[];
  /** The same build, a surface per step (streamed through the work queue). */
  steps: () => Generator<void, THREE.Mesh[], void>;
  job: Generator<void, THREE.Mesh[], void> | null;
};

/** Tiles are built this far out (m, from the tile's edge)… */
export const ROAD_BUILD_RANGE = 7500;
/** Tiles this close (m) are built synchronously the frame they're needed. */
const ROAD_SYNC_RANGE = 400;
/** …and their meshes released beyond this. */
const ROAD_RELEASE_RANGE = 10000;

/**
 * Off-island road tiles stream in through the renderer's work queue,
 * nearest first, and are released again once far behind.
 */
function createRoadStream(tiles: RoadTile[], queue: WorkQueue) {
  const cam = { x: 0, z: 0, set: false };
  const dist = (t: RoadTile) => {
    const b = t.bounds;
    return Math.hypot(Math.max(b.minX - cam.x, 0, cam.x - b.maxX), Math.max(b.minZ - cam.z, 0, cam.z - b.maxZ));
  };
  const jobId = (t: RoadTile) => `road-tile:${t.key}`;
  return {
    tiles,
    update(x: number, z: number) {
      cam.x = x;
      cam.z = z;
      cam.set = true;
      for (const t of tiles) {
        const d = dist(t);
        // The road under / right around the camera is never left to the queue.
        if (!t.built && d < ROAD_SYNC_RANGE) {
          queue.remove(jobId(t));
          if (t.job) {
            let r = t.job.next();
            while (!r.done) r = t.job.next();
            t.chunk.add(...r.value);
            t.job = null;
          } else t.chunk.add(...t.build());
          t.built = true;
          continue;
        }
        if (!t.built && d < ROAD_BUILD_RANGE && !queue.has(jobId(t))) {
          queue.add({
            id: jobId(t),
            // Route-aware: the road ahead of the rider first.
            priority: () => (t.built ? Infinity : dist(t) < ROAD_BUILD_RANGE ? queue.focus.boxCost(t.bounds.minX, t.bounds.minZ, t.bounds.maxX, t.bounds.maxZ) : Infinity),
            run: () => {
              if (t.built) return false;
              t.job ??= t.steps();
              // A surface per step while this frame's budget lasts.
              for (;;) {
                const r = t.job.next();
                if (r.done) {
                  t.chunk.add(...r.value);
                  t.built = true;
                  t.job = null;
                  return false;
                }
                if (queue.timeLeft() <= 0) return true;
              }
            },
          });
        } else if (!t.built && t.job && d > ROAD_RELEASE_RANGE) {
          t.job = null;
          queue.remove(jobId(t));
        } else if (t.built && d > ROAD_RELEASE_RANGE) {
          for (const m of t.chunk.children as THREE.Mesh[]) m.geometry.dispose();
          t.chunk.clear();
          t.built = false;
        }
      }
    },
  };
}

/** Bands drawn with a feature kit's surface material (metre UVs) instead of the asphalt one. */
type KitSurface = "cobble" | "strade" | "towpath";
const KIT_SURFACE: Partial<Record<Tint, KitSurface>> = {
  cobble: "cobble",
  cobbleWorn: "cobble",
  strade: "strade",
  stradeRut: "strade",
  towpath: "towpath",
  towpathRut: "towpath",
};

/** Surface pattern per band tint (timber decks; the island's tints stay plain). */
const PATTERN: Partial<Record<Tint, number>> = {
  plank: 2,
  plankWorn: 2,
};

/**
 * Cobbles (offset setts with dark joints and per-stone shade), deck planks
 * across the road and loose-gravel speckle — in road-aligned world space,
 * anti-aliased with fwidth and faded out with distance.
 */
const SURFACE_PATCH = {
  key: "road-surface-pattern",
  apply(shader: THREE.WebGLProgramParametersWithUniforms) {
    shader.vertexShader = shader.vertexShader
      .replace(
        "void main() {",
        `attribute vec2 surf;
varying vec2 vSurf;
varying vec2 vSurfW;
void main() {
  vSurf = surf;`
      )
      .replace("#include <begin_vertex>", "#include <begin_vertex>\n  vSurfW = (modelMatrix * vec4(transformed, 1.0)).xz;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "void main() {",
        `varying vec2 vSurf;
varying vec2 vSurfW;
float surfHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void main() {`
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
  if (vSurf.x > 0.5) {
    float a = vSurf.y;
    vec2 dir = vec2(cos(a), sin(a));
    // Road frame: u along the road, v across.
    vec2 q = vec2(dot(vSurfW, dir), dot(vSurfW, vec2(-dir.y, dir.x)));
    float k = 1.0;
    if (vSurf.x < 1.5) {
      vec2 c = q / vec2(0.24, 0.16);
      c.x += 0.5 * mod(floor(c.y), 2.0);
      vec2 f = fract(c);
      vec2 fw = fwidth(c);
      vec2 e = min(f, 1.0 - f) / max(fw, vec2(1e-4));
      float joint = 1.0 - smoothstep(0.6, 1.8, min(e.x * 0.7, e.y));
      float aa = 1.0 - smoothstep(0.15, 0.45, max(fw.x, fw.y));
      float stone = surfHash(floor(c)) - 0.5;
      k = mix(1.0, (1.0 + stone * 0.22) * (1.0 - joint * 0.42), aa);
    } else if (vSurf.x < 2.5) {
      float c = q.x / 0.26;
      float f = fract(c);
      float fw = fwidth(c);
      float gap = 1.0 - smoothstep(0.0, 0.08 + fw, min(f, 1.0 - f));
      float aa = 1.0 - smoothstep(0.2, 0.5, fw);
      float plank = surfHash(vec2(floor(c), 3.0)) - 0.5;
      k = mix(1.0, (1.0 + plank * 0.2) * (1.0 - gap * 0.5), aa);
    } else {
      vec2 c = vSurfW * 3.0;
      float fw = max(fwidth(c.x), fwidth(c.y));
      float g = surfHash(floor(c));
      float aa = 1.0 - smoothstep(0.3, 0.8, fw);
      k = mix(1.0, 1.0 + (step(0.82, g) * 0.16 - step(g, 0.12) * 0.14), aa);
    }
    diffuseColor.rgb *= k;
  }`
      );
  },
};

/** Road tiles beyond the island (m). */
export const ROAD_CHUNK = 1600;
/** Hide off-island road tiles (and their markings) by distance from the camera. */
export function updateRoadChunks(group: THREE.Object3D, x: number, z: number, far = 7000, paintFar = 1800) {
  (group.userData.roadStream as ReturnType<typeof createRoadStream> | undefined)?.update(x, z);
  // The island's own road meshes (one set over its square).
  const h = WORLD_SIZE / 2;
  const di = Math.hypot(Math.max(Math.abs(x) - h, 0), Math.max(Math.abs(z) - h, 0));
  for (const c of group.children) {
    const b = c.userData.roadChunk as { minX: number; maxX: number; minZ: number; maxZ: number } | undefined;
    if (!b) {
      if (!(c as THREE.Mesh).isMesh || !c.name.startsWith("road-")) continue;
      c.visible = c.name === "road-markings" || c.name === "road-islands" ? di < paintFar : di < far;
      continue;
    }
    const dx = Math.max(b.minX - x, 0, x - b.maxX);
    const dz = Math.max(b.minZ - z, 0, z - b.maxZ);
    const d = Math.hypot(dx, dz);
    c.visible = d < far;
    // Hidden tiles skip the per-frame matrix walk.
    c.matrixWorldAutoUpdate = c.visible;
    for (const m of c.children) if (m.name.startsWith("road-markings") || m.name.startsWith("road-islands")) m.visible = d < paintFar;
  }
}
