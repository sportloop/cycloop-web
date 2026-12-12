import * as THREE from "three";
import type { World } from "../world/island";
import { WORLD_SIZE } from "../world/island";
import { FIELD_GLSL, FIELD_LOOKS, FIELD_SETS, FIELD_USES } from "../world/mainlandFields";
import { REGIONS } from "../world/regions";
import { addShaderPatch, setOutline, toonGradient } from "./toon";
import { setTunnelClips, TUNNEL_CLIP_PATCH } from "./tunnelClip";
import { streamWorkers, WorkerUnavailable, type TaskHandle } from "./workers/pool";
import { buildTerrainNode, packParent, perimeter, type TerrainNodeData, type TerrainNodeSpec } from "./workers/terrainNode";
import type { StreamFocus } from "./workQueue";

/**
 * Streamed terrain for everything beyond Cycloop Island's square.
 *
 * A quadtree per 3,200 m root tile (tiles aligned to the island's square, the
 * island tile itself is the existing hand-painted mesh), down to 400 m leaves
 * whose 45 segments match the island grid (8.9 m).
 *
 * LOD is screen-space geometric error: every node knows how far its surface
 * strays from the next level's (`error`, m — see workers/terrainNode.ts) and
 * splits while that error would project to more than `TAU` pixels. Flat land
 * and open sea stay coarse right up to the camera; rough ground (Mount
 * Ashcrown, road cuttings) refines early. Vertices geomorph towards the
 * parent level's surface with distance, so a node replacing its parent
 * starts out identical to it and refines smoothly — no popping. Skirts hide
 * the cracks between levels.
 *
 * Nodes are generated in the stream workers (heights, normals, colours,
 * error, morph targets; main-thread fallback without workers), ranked by the
 * route-aware stream focus (the rider's road ahead first), prefetched a
 * little before they're needed, and pre-uploaded to the GPU within the
 * renderer's per-frame byte budget before they're shown. A node is shown
 * until all four children are ready, so there are never holes. Deep-sea-only
 * tiles are skipped (the sea plane and its depth texture cover them).
 *
 * Each node also writes its heights into a coarse depth texture for the sea
 * shader (shallows / shore foam round the mainland).
 */

export const ROOT_SIZE = WORLD_SIZE; // 3200
const MAX_LEVEL = 3; // 3200 → 400 m leaves
/** Split while the node's error projects to more than this (px). */
const TAU = 3;
/** Children are requested this much before the split distance… */
const PREFETCH = 1.7;
/** …and released again beyond this (× split distance). */
const DROP = 2.3;
/** Morph band: fully refined inside MORPH_A × the parent's split distance. */
const MORPH_A = 0.55;
const SKIRT = 0.04;

/** Sea depth texture: root-tile grid, DEPTH_TEXELS per tile (25 m). */
const DEPTH_TEXELS = 128;

type Node = {
  key: string;
  x0: number;
  z0: number;
  size: number;
  level: number;
  mesh: THREE.Mesh | null;
  /** Built and uploaded: may be shown. */
  ready: boolean;
  minY: number;
  maxY: number;
  /** Effective geometric error (m; ≤ the parent's). */
  error: number;
  children: Node[] | null;
  parent: Node | null;
  /** Deep sea only: never drawn. */
  empty: boolean;
  /** Worker task in flight. */
  task: TaskHandle<TerrainNodeData> | null;
  /** Main-thread fallback queue membership. */
  queued: boolean;
  /** Dropped (results arriving later are discarded). */
  dead: boolean;
  /** Wanted only ahead of time (children prefetched before the split). */
  prefetch: boolean;
};

export type TerrainStreamStats = {
  nodes: number;
  visible: number;
  triangles: number;
  queued: number;
  /** Main-thread time spent turning node data into meshes (ms, total) and the worst single update. */
  buildMs: number;
  worstMs: number;
  built: number;
  /** Nodes per level currently built. */
  levels: number[];
};

const c = (hex: string) => new THREE.Color(hex);

/** Shared index buffer for a (seg+1)² grid plus a 4-sided skirt ring. */
function gridIndex(seg: number) {
  const n = seg + 1;
  const idx: number[] = [];
  for (let j = 0; j < seg; j += 1)
    for (let i = 0; i < seg; i += 1) {
      const a = j * n + i;
      const b = a + 1;
      const d = a + n;
      const e = d + 1;
      idx.push(a, d, b, b, d, e);
    }
  // Skirt: perimeter vertices (clockwise ring) duplicated below.
  const ring = perimeter(seg);
  const base = n * n;
  for (let k = 0; k < ring.length; k += 1) {
    const a = ring[k];
    const b = ring[(k + 1) % ring.length];
    const sa = base + k;
    const sb = base + ((k + 1) % ring.length);
    // Both windings: skirts are seen from either side and are cheap.
    idx.push(a, sa, b, b, sa, sb, a, b, sa, b, sb, sa);
  }
  return new THREE.BufferAttribute(new Uint16Array(idx), 1);
}

export class StreamedTerrain {
  readonly group = new THREE.Group();
  readonly material: THREE.MeshToonMaterial;
  /** Sea depth (m, ≤ 0 shown) over the mainland's root tiles; see `depthRect`. */
  readonly depthTexture: THREE.DataTexture;
  /** x0, z0, size (m), texels across — of `depthTexture`. */
  readonly depthRect: THREE.Vector4;
  /** x0, z0, width, depth (m) — of `depthTexture` (for the sea shader). */
  readonly depthArea: THREE.Vector4;
  /** Pre-uploads a mesh's buffers before it's shown (the renderer's budgeted uploader). */
  upload: ((object: THREE.Object3D) => Promise<void>) | null = null;
  /** Route-aware ranking (the renderer's work-queue focus); camera distance without. */
  focus: StreamFocus | null = null;
  private depthData: Float32Array;
  private depthLevel: Int8Array;
  private depthDirty = false;
  private depthUploadedAt = 0;
  private roots: Node[] = [];
  private seg: number;
  private index: THREE.BufferAttribute;
  /** Main-thread fallback (no workers): nodes waiting to be built inline. */
  private queue: Node[] = [];
  /** Nodes whose data is being generated in a stream worker. */
  private inWorker = new Set<Node>();
  /**
   * Hedge worker latency: while set (the renderer holds it until the first
   * frame), the main thread also builds the most urgent nodes still waiting
   * on a worker — a worker still building its world (or starved of CPU) must
   * never hold up the start.
   */
  hedge = false;
  private tileI0: number;
  private tileJ0: number;
  private tilesX: number;
  private tilesZ: number;
  private lastCam = new THREE.Vector3(1e9, 0, 0);
  private dirty = true;
  private time = 0;
  /** Split distance per metre of error: (viewport px / (2 tan(fov/2))) / TAU. */
  private lod = { value: 400 };
  private cam = new THREE.Vector3();
  readonly stats: TerrainStreamStats = { nodes: 0, visible: 0, triangles: 0, queued: 0, buildMs: 0, worstMs: 0, built: 0, levels: [0, 0, 0, 0] };

  constructor(
    private world: World,
    quality: "high" | "low" = "high"
  ) {
    this.seg = quality === "high" ? 45 : 30;
    this.index = gridIndex(this.seg);
    this.group.name = "terrain-stream";

    const material = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient() });
    setOutline(material, { thickness: 0 });
    addShaderPatch(material, landPatch(this.lod));
    // Tunnel portals cut into the hillside (render/tunnelClip.ts).
    setTunnelClips(world);
    addShaderPatch(material, TUNNEL_CLIP_PATCH);
    material.userData.nightLit = true;
    this.material = material;

    // Root tiles over every streamed region (the island's own tile is excluded).
    const half = ROOT_SIZE / 2;
    let i0 = Infinity;
    let i1 = -Infinity;
    let j0 = Infinity;
    let j1 = -Infinity;
    for (const r of REGIONS) {
      if (!r.streamed) continue;
      i0 = Math.min(i0, Math.floor((r.bounds.minX + half) / ROOT_SIZE));
      i1 = Math.max(i1, Math.floor((r.bounds.maxX + half) / ROOT_SIZE));
      j0 = Math.min(j0, Math.floor((r.bounds.minZ + half) / ROOT_SIZE));
      j1 = Math.max(j1, Math.floor((r.bounds.maxZ + half) / ROOT_SIZE));
    }
    this.tileI0 = i0;
    this.tileJ0 = j0;
    this.tilesX = i1 - i0 + 1;
    this.tilesZ = j1 - j0 + 1;
    for (let j = j0; j <= j1; j += 1)
      for (let i = i0; i <= i1; i += 1) {
        if (i === 0 && j === 0) continue;
        const x0 = i * ROOT_SIZE - half;
        const z0 = j * ROOT_SIZE - half;
        const node = this.node(x0, z0, ROOT_SIZE, 0, null);
        node.empty = this.deepOnly(x0, z0, ROOT_SIZE);
        this.roots.push(node);
      }

    const W = this.tilesX * DEPTH_TEXELS;
    const H = this.tilesZ * DEPTH_TEXELS;
    this.depthData = new Float32Array(W * H).fill(-40);
    this.depthLevel = new Int8Array(W * H).fill(-1);
    this.depthTexture = new THREE.DataTexture(this.depthData, W, H, THREE.RedFormat, THREE.FloatType);
    this.depthTexture.magFilter = THREE.LinearFilter;
    this.depthTexture.minFilter = THREE.LinearFilter;
    this.depthTexture.needsUpdate = true;
    this.depthRect = new THREE.Vector4(i0 * ROOT_SIZE - half, j0 * ROOT_SIZE - half, this.tilesX * ROOT_SIZE, W);
    this.depthArea = new THREE.Vector4(i0 * ROOT_SIZE - half, j0 * ROOT_SIZE - half, this.tilesX * ROOT_SIZE, this.tilesZ * ROOT_SIZE);
  }

  /** Viewport height (px) and vertical fov (deg): sets the error → split-distance scale. */
  setView(heightPx: number, fovDeg: number) {
    const k = heightPx / (2 * Math.tan((fovDeg * Math.PI) / 360)) / TAU;
    if (Math.abs(k - this.lod.value) > 1e-3) {
      this.lod.value = k;
      this.dirty = true;
    }
  }

  private node(x0: number, z0: number, size: number, level: number, parent: Node | null): Node {
    return {
      key: `${level}:${x0}:${z0}`,
      x0,
      z0,
      size,
      level,
      mesh: null,
      ready: false,
      minY: -22,
      maxY: 40,
      error: 0,
      children: null,
      parent,
      empty: false,
      task: null,
      queued: false,
      dead: false,
      prefetch: false,
    };
  }

  /** Coarse probe: is the whole tile open sea deeper than 12 m? */
  private deepOnly(x0: number, z0: number, size: number) {
    const k = 12;
    for (let j = 0; j <= k; j += 1)
      for (let i = 0; i <= k; i += 1) if (this.world.heightAt(x0 + (size * i) / k, z0 + (size * j) / k) > -12) return false;
    return true;
  }

  private distance(node: Node, p: THREE.Vector3) {
    const dx = Math.max(node.x0 - p.x, 0, p.x - (node.x0 + node.size));
    const dz = Math.max(node.z0 - p.z, 0, p.z - (node.z0 + node.size));
    const dy = Math.max(node.minY - p.y, 0, p.y - node.maxY);
    return Math.hypot(dx, dy, dz);
  }

  /** Is there terrain missing near `p` (within `range` m)? The renderer holds the first frame for it. */
  holesNear(p: THREE.Vector3, range: number) {
    const walk = (n: Node): boolean => {
      if (n.empty || this.distance(n, p) > range) return false;
      if (!n.ready) return true;
      return false;
    };
    return this.roots.some(walk);
  }

  /**
   * Queue order: holes first (nothing drawn there), then by route-aware cost
   * relative to node size (fine detail where the rider is / is heading,
   * coarse silhouettes far out), prefetches after what's needed now.
   */
  private priority(node: Node) {
    if (node.dead) return Infinity;
    const cost = this.focus ? this.focus.boxCost(node.x0, node.z0, node.x0 + node.size, node.z0 + node.size) : this.distance(node, this.cam);
    const rel = (cost / node.size) * 400;
    if (!node.parent || !node.parent.ready) return -1e6 + rel;
    return rel + (node.prefetch ? 600 : 0);
  }

  /** Per frame: pick LODs for the camera, dispatch / assemble node builds. */
  update(cam: THREE.Vector3, dt: number, budgetMs = 4) {
    const t0 = performance.now();
    this.time += dt;
    this.cam.copy(cam);
    const moved = cam.distanceToSquared(this.lastCam) > 1;
    if (moved || this.dirty) {
      this.dirty = false;
      this.lastCam.copy(cam);
      let visible = 0;
      let tris = 0;
      for (const r of this.roots) {
        const v = this.select(r, cam);
        visible += v[0];
        tris += v[1];
      }
      this.stats.visible = visible;
      this.stats.triangles = tris;
    }
    const pool = streamWorkers();
    if (pool) pool.pump();
    // Main-thread fallback: build queued nodes (most urgent first) within the budget.
    if (this.queue.length) {
      this.queue.sort((a, b) => this.priority(a) - this.priority(b));
      let n = 0;
      while (this.queue.length && (n === 0 || performance.now() - t0 < budgetMs)) {
        const node = this.queue.shift()!;
        node.queued = false;
        if (node.dead || node.mesh) continue;
        this.assemble(node, buildTerrainNode(this.world, this.spec(node)));
        n += 1;
      }
    }
    if (this.hedge && this.inWorker.size) {
      // Most urgent first; whichever of us finishes first wins (see request).
      const urgent = [...this.inWorker].sort((a, b) => this.priority(a) - this.priority(b));
      for (const node of urgent) {
        if (performance.now() - t0 >= budgetMs) break;
        if (node.dead || node.mesh || this.priority(node) === Infinity) continue;
        node.task?.cancel();
        node.task = null;
        this.inWorker.delete(node);
        this.assemble(node, buildTerrainNode(this.world, this.spec(node)));
      }
    }
    this.stats.queued = this.queue.length + (pool ? pool.size : 0);
    // Sea depth texture: at most a couple of uploads a second.
    if (this.depthDirty && this.time - this.depthUploadedAt > 0.4) {
      this.depthTexture.needsUpdate = true;
      this.depthDirty = false;
      this.depthUploadedAt = this.time;
    }
    const ms = performance.now() - t0;
    if (ms > this.stats.worstMs) this.stats.worstMs = ms;
  }

  /** Returns [visible nodes, triangles]. */
  private select(node: Node, cam: THREE.Vector3): [number, number] {
    if (node.empty) return [0, 0];
    if (!node.ready) {
      node.prefetch = false;
      this.request(node);
      this.hideBelow(node);
      return [0, 0];
    }
    const d = this.distance(node, cam);
    const split = node.level < MAX_LEVEL ? node.error * this.lod.value : 0;
    if (d < split * PREFETCH) {
      const want = d < split;
      if (!node.children) {
        const h = node.size / 2;
        node.children = [
          this.node(node.x0, node.z0, h, node.level + 1, node),
          this.node(node.x0 + h, node.z0, h, node.level + 1, node),
          this.node(node.x0, node.z0 + h, h, node.level + 1, node),
          this.node(node.x0 + h, node.z0 + h, h, node.level + 1, node),
        ];
      }
      let ready = true;
      for (const ch of node.children) {
        if (ch.ready) continue;
        ready = false;
        ch.prefetch = !want;
        this.request(ch);
      }
      if (want && ready) {
        node.mesh!.visible = false;
        let v = 0;
        let t = 0;
        for (const ch of node.children) {
          const r = this.select(ch, cam);
          v += r[0];
          t += r[1];
        }
        return [v, t];
      }
    } else if (node.children && d > split * DROP) {
      for (const ch of node.children) this.drop(ch);
      node.children = null;
    }
    node.mesh!.visible = true;
    this.hideBelow(node);
    return [1, this.index.count / 3];
  }

  private hideBelow(node: Node) {
    if (!node.children) return;
    for (const ch of node.children) {
      if (ch.mesh) ch.mesh.visible = false;
      this.hideBelow(ch);
    }
  }

  private spec(node: Node): TerrainNodeSpec {
    const p = node.parent;
    const step = node.size / this.seg;
    const ox = p ? Math.round((node.x0 - p.x0) / step) : null;
    const oz = p ? Math.round((node.z0 - p.z0) / step) : null;
    let parent: Float32Array | null = null;
    if (p?.mesh && ox !== null && oz !== null) {
      const a = p.mesh.geometry.attributes;
      parent = packParent(ox, oz, this.seg, a.position.array, a.normal.array, a.color.array, a.farm.array);
    }
    return {
      x0: node.x0,
      z0: node.z0,
      size: node.size,
      level: node.level,
      seg: this.seg,
      maxLevel: MAX_LEVEL,
      ox,
      oz,
      morphError: p ? p.error : 0,
      parent,
      skirt: SKIRT,
    };
  }

  private request(node: Node) {
    if (node.mesh || node.task || node.queued || node.dead) return;
    const pool = streamWorkers();
    if (!pool) {
      node.queued = true;
      this.queue.push(node);
      return;
    }
    const task = pool.run<TerrainNodeData>({ kind: "terrain-node", ...this.spec(node) }, () => this.priority(node));
    node.task = task;
    this.inWorker.add(node);
    task.promise.then(
      (d) => {
        if (node.task === task) node.task = null;
        this.inWorker.delete(node);
        if (node.dead || node.mesh) return;
        const t0 = performance.now();
        this.assemble(node, d);
        const ms = performance.now() - t0;
        if (ms > this.stats.worstMs) this.stats.worstMs = ms;
      },
      (err) => {
        if (node.task === task) node.task = null;
        this.inWorker.delete(node);
        if (node.dead || node.mesh) return;
        if (!(err instanceof WorkerUnavailable)) console.error(`terrain node ${node.key} failed`, err);
        // Fall back to building it here.
        node.queued = true;
        this.queue.push(node);
      }
    );
  }

  private drop(node: Node) {
    if (node.children) for (const ch of node.children) this.drop(ch);
    node.children = null;
    node.dead = true;
    node.task?.cancel();
    node.task = null;
    this.inWorker.delete(node);
    if (node.mesh) {
      this.group.remove(node.mesh);
      node.mesh.geometry.dispose();
      node.mesh = null;
      this.stats.nodes -= 1;
      this.stats.levels[node.level] -= 1;
    }
    node.ready = false;
    node.queued = false;
  }

  /** Node data → mesh (main thread: wrap the arrays; no per-vertex work). */
  private assemble(node: Node, d: TerrainNodeData) {
    const t0 = performance.now();
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(d.position, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(d.normal, 3));
    g.setAttribute("color", new THREE.BufferAttribute(d.color, 3));
    g.setAttribute("farm", new THREE.BufferAttribute(d.farm, 3));
    g.setAttribute("morph0", new THREE.BufferAttribute(d.morph0, 4));
    g.setAttribute("morph1", new THREE.BufferAttribute(d.morph1, 4));
    g.setIndex(this.index);
    const drop = node.size * SKIRT + 4;
    g.boundingBox = new THREE.Box3(new THREE.Vector3(node.x0, d.minY - drop, node.z0), new THREE.Vector3(node.x0 + node.size, d.maxY, node.z0 + node.size));
    g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
    const mesh = new THREE.Mesh(g, this.material);
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.name = `terrain-${node.key}`;
    mesh.visible = false;
    node.mesh = mesh;
    node.minY = d.minY;
    node.maxY = d.maxY;
    // Errors only shrink down the tree (keeps the morph bands nested).
    node.error = node.level < MAX_LEVEL ? Math.min(d.error, node.parent ? node.parent.error : Infinity) : 0;
    this.group.add(mesh);
    this.stats.nodes += 1;
    this.stats.levels[node.level] += 1;
    this.stats.built += 1;
    this.writeDepth(node, d.hs, this.seg + 3, node.size / this.seg);
    this.stats.buildMs += performance.now() - t0;
    const done = () => {
      if (node.dead) return;
      node.ready = true;
      this.dirty = true;
    };
    if (this.upload) this.upload(mesh).then(done, done);
    else done();
  }

  /** Bilinear node heights → the sea depth texture (finer levels win). */
  private writeDepth(node: Node, hs: Float32Array, m: number, step: number) {
    const W = this.depthRect.w;
    const texel = ROOT_SIZE / DEPTH_TEXELS;
    const x0 = this.depthRect.x;
    const z0 = this.depthRect.y;
    const ia = Math.max(0, Math.ceil((node.x0 - x0) / texel - 0.5));
    const ib = Math.min(W - 1, Math.floor((node.x0 + node.size - x0) / texel - 0.5));
    const ja = Math.max(0, Math.ceil((node.z0 - z0) / texel - 0.5));
    const jb = Math.min(this.tilesZ * DEPTH_TEXELS - 1, Math.floor((node.z0 + node.size - z0) / texel - 0.5));
    for (let j = ja; j <= jb; j += 1)
      for (let i = ia; i <= ib; i += 1) {
        const k = j * W + i;
        if (this.depthLevel[k] > node.level) continue;
        const fx = (x0 + (i + 0.5) * texel - node.x0) / step;
        const fz = (z0 + (j + 0.5) * texel - node.z0) / step;
        const gi = Math.min(m - 3, Math.max(0, Math.floor(fx)));
        const gj = Math.min(m - 3, Math.max(0, Math.floor(fz)));
        const tx = fx - gi;
        const tz = fz - gj;
        const a = hs[(gj + 1) * m + gi + 1];
        const b = hs[(gj + 1) * m + gi + 2];
        const cc = hs[(gj + 2) * m + gi + 1];
        const d = hs[(gj + 2) * m + gi + 2];
        this.depthData[k] = (a + (b - a) * tx) * (1 - tz) + (cc + (d - cc) * tx) * tz;
        this.depthLevel[k] = node.level;
      }
    this.depthDirty = true;
  }

  dispose() {
    for (const r of this.roots) this.drop(r);
    this.depthTexture.dispose();
    this.material.dispose();
  }
}

/** Field painting + geomorphing for the streamed terrain material. */
function landPatch(lod: { value: number }) {
  const looks = FIELD_USES.map((u) => FIELD_LOOKS[u]);
  const row = looks.map((l) => c(l.row));
  const gap = looks.map((l) => c(l.gap));
  const prm = looks.map((l) => new THREE.Vector4(l.stripes, l.headland, l.cover, l.spacing));
  const sets = FIELD_SETS.flatMap((s) => s.map((u) => FIELD_USES.indexOf(u)));
  const nU = FIELD_USES.length;
  return {
    key: "mainland-fields",
    apply(shader: THREE.WebGLProgramParametersWithUniforms) {
      shader.uniforms.uFieldRow = { value: row };
      shader.uniforms.uFieldGap = { value: gap };
      shader.uniforms.uFieldParam = { value: prm };
      shader.uniforms.uFieldSet = { value: sets };
      shader.uniforms.uLodK = lod;
      // Geomorphing: blend each vertex towards what the parent level draws
      // there (morph0 / morph1) by distance — 0 inside MORPH_A of the
      // parent's split distance, 1 at it — so refinement never pops. Done by
      // re-defining the attributes, so every later chunk / patch sees the
      // morphed vertex.
      shader.vertexShader = shader.vertexShader
        .replace(
          "void main() {",
          `attribute vec3 farm;
attribute vec4 morph0;
attribute vec4 morph1;
uniform float uLodK;
varying vec2 vFarm;
varying vec3 vFieldWorld;
void main() {
  float cyMorph = 0.0;
  {
    float ds = farm.z * uLodK;
    if (ds > 0.0) {
      vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz;
      cyMorph = clamp((distance(cameraPosition, wp) / ds - ${MORPH_A.toFixed(3)}) / ${(1 - MORPH_A).toFixed(3)}, 0.0, 1.0);
    }
  }
  vec3 cyPosition = vec3(position.x, mix(position.y, morph0.x, cyMorph), position.z);
  vec3 cyNormal = normalize(mix(normal, morph0.yzw, cyMorph));
  vec3 cyColor = mix(color.rgb, morph1.xyz, cyMorph);
  vFarm = vec2(mix(farm.x, morph1.w, cyMorph), farm.y);
#define position cyPosition
#define normal cyNormal
#define color cyColor
`
        )
        .replace("#include <begin_vertex>", "#include <begin_vertex>\n  vFieldWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;");
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "void main() {",
          `varying vec2 vFarm;
varying vec3 vFieldWorld;
uniform vec3 uFieldRow[${nU}];
uniform vec3 uFieldGap[${nU}];
uniform vec4 uFieldParam[${nU}];
uniform int uFieldSet[24];
${FIELD_GLSL}
void main() {`
        )
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
  {
    vec2 w = vFieldWorld.xz;
    float farm = vFarm.x;
    float dist = length(cameraPosition - vFieldWorld);
    if (farm > 0.02 && dist < 6000.0) {
      vec4 cell = fieldCell(w);
      vec2 h = fieldHash(cell.xy + vec2(71.0, -37.0));
      int kind = int(floor(vFarm.y + 0.5));
      int use = uFieldSet[kind * 8 + min(7, int(h.x * 8.0))];
      vec4 prm = uFieldParam[use];
      vec3 fieldC = uFieldRow[use];
      if (prm.x > 0.001) {
        float a = h.y * 3.14159265;
        vec2 n = vec2(cos(a), sin(a));
        float cRow = dot(w, n) / prm.w;
        float fw = fwidth(cRow);
        float fr = fract(cRow);
        float band = smoothstep(0.22 - fw, 0.22 + fw, fr) * (1.0 - smoothstep(0.78 - fw, 0.78 + fw, fr));
        float aa = 1.0 - smoothstep(0.2, 0.55, fw);
        float gapW = mix(0.42, 1.0 - band, aa) * prm.x;
        fieldC = mix(fieldC, uFieldGap[use], gapW);
      }
      float efw = fwidth(cell.z);
      float inField = smoothstep(prm.y - 0.35 - efw, prm.y + 0.35 + efw, cell.z);
      float fade = 1.0 - smoothstep(3500.0, 6000.0, dist);
      // Banks, cuttings and embankments (finer than the vertex grid) stay grass.
      vec3 gn = normalize(cross(dFdx(vFieldWorld), dFdy(vFieldWorld)));
      fade *= 1.0 - smoothstep(0.1, 0.2, 1.0 - abs(gn.y));
      diffuseColor.rgb = mix(diffuseColor.rgb, fieldC, inField * prm.z * smoothstep(0.46, 0.56, farm) * fade);
    }
    float pp = sin(w.x * 0.083 + sin(w.y * 0.051) * 2.3) * sin(w.y * 0.097 + sin(w.x * 0.043) * 2.1);
    diffuseColor.rgb *= 1.0 + 0.045 * (smoothstep(0.32, 0.36, pp) - smoothstep(-0.36, -0.32, pp) * 0.8);
  }`
        );
    },
  };
}

/**
 * Aerial-perspective haze: three's linear fog saturates at `fog.far`
 * (a few km); beyond ~2.5 km it now plateaus (weather-dependent) and only
 * reaches full fog at the far plane, so distant land — Mount Ashcrown from
 * the island, the island from the mainland — stays a hazy silhouette.
 * Near-field fog (where the island's look lives) is unchanged.
 */
export function installHaze() {
  const chunk = THREE.ShaderChunk as unknown as Record<string, string>;
  if (chunk.fog_fragment.includes("hazeCap")) return;
  chunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
	#else
		float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
		float hazeCap = clamp( 1.27 - fogFar * 0.00015, 0.62, 1.0 );
		fogFactor = min( fogFactor, mix( hazeCap, 1.0, smoothstep( fogFar * 3.0, 44000.0, vFogDepth ) ) );
	#endif
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif
`;
}
