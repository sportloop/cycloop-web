import * as THREE from "three";
import { CASTLE, COURTYARD_R } from "../world/mainlandLayout";
import { createNoise2D } from "../core/noise";
import { smoothstep } from "../core/math";
import type { World } from "../world/island";
import { getWorld, SEA_LEVEL, WORLD_SEED, WORLD_SIZE } from "../world/island";
import { createZones, mainlandZones } from "../world/mainland";
import { FIELD_GLSL, FIELD_LOOKS, FIELD_SETS, FIELD_USES, mainlandCover, type MainlandCover } from "../world/mainlandFields";
import { REGIONS } from "../world/regions";
import { PALETTE } from "./palette";
import { addShaderPatch, setOutline, toonGradient } from "./toon";

/**
 * Streamed terrain for everything beyond Cycloop Island's square.
 *
 * A quadtree per 3,200 m root tile (tiles aligned to the island's square, the
 * island tile itself is the existing hand-painted mesh). Nodes split while the
 * camera is closer than SPLIT × their size, down to 400 m leaves whose 45
 * segments match the island grid (8.9 m). A node is shown until all four
 * children are built, so there are never holes; skirts hide LOD cracks.
 * Nodes are built lazily, nearest / coarsest first, within a per-frame time
 * budget; far roots (71 m spacing) give the low-detail silhouettes — Mount
 * Ashcrown reads from the island. Deep-sea-only tiles are skipped (the sea
 * plane and its depth texture cover them).
 *
 * Each node also writes its heights into a coarse depth texture for the sea
 * shader (shallows / shore foam round the mainland).
 */

export const ROOT_SIZE = WORLD_SIZE; // 3200
const MAX_LEVEL = 3; // 3200 → 400 m leaves
const SPLIT = 1.9;
const MERGE = 2.6;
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
  minY: number;
  maxY: number;
  children: Node[] | null;
  /** Deep sea only: never drawn. */
  empty: boolean;
  queued: boolean;
};

export type TerrainStreamStats = { nodes: number; visible: number; triangles: number; queued: number; buildMs: number; built: number };

const c = (hex: string) => new THREE.Color(hex);

/** Mainland / off-island ground colours and field masks. */
function createPainter() {
  const variation = createNoise2D(WORLD_SEED + 11);
  const forest = createNoise2D(WORLD_SEED + 12);
  const cover: MainlandCover = { woods: 0, farm: 0, kind: 0 };
  const Z = createZones();
  const tmp = new THREE.Color();
  const P = {
    sand: c(PALETTE.sand),
    wetSand: c(PALETTE.wetSand),
    seabed: c(PALETTE.seabed),
    deep: c(PALETTE.waterDeep),
    grassLow: c(PALETTE.grassLow),
    grassHigh: c(PALETTE.grassHigh),
    grassDry: c(PALETTE.grassDry),
    grassLight: c("#b5ea62"),
    forestFloor: c(PALETTE.forestFloor),
    pineFloor: c("#3f8a3e"),
    rock: c(PALETTE.rock),
    rockDark: c(PALETTE.rockDark),
    duneSand: c("#f3dfa0"),
    duneGrass: c("#b4d06c"),
    golden: c("#d9cf6c"),
    lush: c("#7bd64c"),
    cityGreen: c("#b9c98e"),
    scrub: c("#a7a86a"),
    ash: c("#93857a"),
    ashDark: c("#62574f"),
    crater: c("#7b4f40"),
    basalt: c("#3e383b"),
    basaltLight: c("#5a5052"),
    yard: c("#c9c19a"),
    square: c("#b8ab98"),
    mown: c("#a6dc5e"),
    ridge: c("#b8d36a"),
    marsh: c("#7fa85a"),
    river: c("#3fb9d6"),
  };

  /** Writes colour into `out`, returns farm weight in [0,1] and kind into `kindOut[0]`. */
  return function paint(x: number, z: number, h: number, slope: number, out: THREE.Color, kindOut: number[]): number {
    const n = variation(x / 60, z / 60) * 0.5 + 0.5;
    const f = forest(x / 220, z / 220);
    kindOut[0] = 0;
    if (h < SEA_LEVEL - 0.5) {
      out.copy(P.seabed).lerp(P.deep, smoothstep(0, 10, -h));
      return 0;
    }
    mainlandZones(x, z, Z);
    // Beach: only on the shore itself (the mainland's coastal plain is low).
    const beach = (1 - smoothstep(SEA_LEVEL + 2.6, SEA_LEVEL + 4.5, h)) * (1 - smoothstep(90, 170, Z.sd));
    if (beach > 0.999 || h < SEA_LEVEL + 0.4) {
      out.copy(P.wetSand).lerp(P.sand, smoothstep(SEA_LEVEL, SEA_LEVEL + 1.5, h));
      return 0;
    }
    out.copy(P.grassLow).lerp(P.grassHigh, smoothstep(10, 160, h) * 0.8 + n * 0.25);
    const patch = variation(x / 260 + 40, z / 260 - 17);
    out.lerp(P.grassLight, smoothstep(0.25, 0.45, patch) * 0.45);
    out.lerp(P.grassHigh, smoothstep(-0.25, -0.45, patch) * 0.35);
    mainlandCover(x, z, h, slope, Z, cover);
    const woods = cover.woods;
    out.lerp(Z.volcR < 5200 && h > 120 ? P.pineFloor : P.forestFloor, woods * 0.65);
    out.lerp(P.grassDry, smoothstep(0.55, 1, n) * 0.35);

    // Regions.
    if (Z.valley > 0) out.lerp(P.lush, Z.valley * 0.45);
    if (Z.plateau > 0) out.lerp(P.golden, Z.plateau * (0.35 + 0.25 * n));
    if (Z.city > 0) out.lerp(P.cityGreen, Z.city * 0.5);
    if (Z.ridge > 0) out.lerp(P.ridge, Z.ridge * 0.5);
    if (Z.dune > 0) {
      const tuft = smoothstep(-0.45, 0.15, variation(x / 35, z / 90) + 0.3 * forest(x / 90, z / 40));
      tmp.copy(P.duneSand).lerp(P.duneGrass, tuft * 0.9);
      out.lerp(tmp, Z.dune * 0.92);
    }
    // Mount Ashcrown: pine skirts, scrub, ash, a dark summit and a rusty crater.
    if (Z.volcR < 6500) {
      out.lerp(P.scrub, smoothstep(360, 620, h) * 0.85);
      out.lerp(P.ash, smoothstep(600, 950, h) * 0.9);
      out.lerp(P.ashDark, smoothstep(1050, 1360, h) * 0.8);
      if (Z.volcR < 330) out.lerp(P.crater, (1 - smoothstep(220, 330, Z.volcR)) * 0.7);
    }
    if (Z.lava > 0) {
      tmp.copy(P.basalt).lerp(P.basaltLight, smoothstep(0.2, 0.8, n));
      out.lerp(tmp, Z.lava);
    }
    if (Z.pad > 0) {
      const look = Z.padId === "airfield" ? P.mown : Z.padId === "town-square" ? P.square : Z.padId === "stadium" ? P.mown : P.yard;
      out.lerp(look, smoothstep(0.55, 1, Z.pad) * 0.7);
    }
    if (Z.sd > 120 && h < 3) out.lerp(P.marsh, (1 - smoothstep(1.5, 3, h)) * 0.6);
    out.lerp(P.sand, beach);
    // River channel (the river kit draws the water near the camera; this reads from afar).
    if (Z.channel < 1.2) out.lerp(P.river, 1 - smoothstep(0.75, 1.1, Z.channel));
    const rockiness = smoothstep(0.16, 0.32, slope) * (1 - Z.dune);
    out.lerp(n > 0.5 ? P.rock : P.rockDark, rockiness);

    kindOut[0] = cover.kind;
    // Grass verges along roads (fields start a few metres back): a smooth ramp
    // on road distance, so the field edge doesn't sawtooth along the grid.
    if (cover.farm > 0.01) {
      const d = getWorld().traffic.edgeDistance(x, z, 40);
      if (d < 40) return Math.max(0, Math.min(cover.farm, 0.51 + (d - 7) / 30));
    }
    return cover.farm;
  };
}

function landPatch() {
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
      shader.vertexShader = shader.vertexShader
        .replace(
          "void main() {",
          `attribute vec2 farm;
varying vec2 vFarm;
varying vec3 vFieldWorld;
void main() {
  vFarm = farm;`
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

/** Grid indices round the edge (i along +x on row 0, then down, back, up). */
function perimeter(seg: number) {
  const n = seg + 1;
  const r: number[] = [];
  for (let i = 0; i < seg; i += 1) r.push(i);
  for (let j = 0; j < seg; j += 1) r.push(j * n + seg);
  for (let i = seg; i > 0; i -= 1) r.push(seg * n + i);
  for (let j = seg; j > 0; j -= 1) r.push(j * n);
  return r;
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
  private depthData: Float32Array;
  private depthLevel: Int8Array;
  private depthDirty = false;
  private depthUploadedAt = 0;
  private roots: Node[] = [];
  private seg: number;
  private index: THREE.BufferAttribute;
  private ring: number[];
  private queue: Node[] = [];
  private paint = createPainter();
  private tileI0: number;
  private tileJ0: number;
  private tilesX: number;
  private tilesZ: number;
  private lastCam = new THREE.Vector3(1e9, 0, 0);
  private time = 0;
  readonly stats: TerrainStreamStats = { nodes: 0, visible: 0, triangles: 0, queued: 0, buildMs: 0, built: 0 };

  constructor(
    private world: World,
    quality: "high" | "low" = "high"
  ) {
    this.seg = quality === "high" ? 45 : 30;
    this.index = gridIndex(this.seg);
    this.ring = perimeter(this.seg);
    this.group.name = "terrain-stream";

    const material = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient() });
    setOutline(material, { thickness: 0 });
    addShaderPatch(material, landPatch());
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
        const node = this.node(x0, z0, ROOT_SIZE, 0);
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

  private node(x0: number, z0: number, size: number, level: number): Node {
    return { key: `${level}:${x0}:${z0}`, x0, z0, size, level, mesh: null, minY: -22, maxY: 40, children: null, empty: false, queued: false };
  }

  /** Coarse probe: is the whole tile open sea deeper than 12 m? */
  private deepOnly(x0: number, z0: number, size: number) {
    const k = 12;
    for (let j = 0; j <= k; j += 1)
      for (let i = 0; i <= k; i += 1) if (this.world.heightAt(x0 + (size * i) / k, z0 + (size * j) / k) > -12) return false;
    return true;
  }

  /** Synchronously build the coarse roots (silhouettes) — call once at load if wanted. */
  buildRoots(budgetMs = Infinity) {
    const t0 = performance.now();
    for (const r of this.roots) {
      if (r.empty || r.mesh) continue;
      this.build(r);
      if (performance.now() - t0 > budgetMs) break;
    }
  }

  private distance(node: Node, p: THREE.Vector3) {
    const dx = Math.max(node.x0 - p.x, 0, p.x - (node.x0 + node.size));
    const dz = Math.max(node.z0 - p.z, 0, p.z - (node.z0 + node.size));
    const dy = Math.max(node.minY - p.y, 0, p.y - node.maxY);
    return Math.hypot(dx, dy, dz);
  }

  /** Per frame: pick LODs for the camera, build queued nodes within `budgetMs`. */
  update(cam: THREE.Vector3, dt: number, budgetMs = 4) {
    this.time += dt;
    const moved = cam.distanceToSquared(this.lastCam) > 4 * 4;
    if (moved || this.queue.length) {
      this.lastCam.copy(cam);
      for (const q of this.queue) q.queued = false;
      this.queue.length = 0;
      let visible = 0;
      let tris = 0;
      for (const r of this.roots) {
        const v = this.select(r, cam);
        visible += v[0];
        tris += v[1];
      }
      this.stats.visible = visible;
      this.stats.triangles = tris;
      // Whatever the camera is on / next to first (finest detail where it
      // matters), then by distance relative to size (coarse far silhouettes).
      const near = (n: Node) => (this.distance(n, cam) < n.size * 0.5 ? 0 : 1);
      this.queue.sort((a, b) => near(a) - near(b) || this.distance(a, cam) / a.size - this.distance(b, cam) / b.size || a.level - b.level);
    }
    const t0 = performance.now();
    let n = 0;
    while (this.queue.length && (n === 0 || performance.now() - t0 < budgetMs)) {
      const node = this.queue.shift()!;
      node.queued = false;
      if (!node.mesh) this.build(node);
      n += 1;
    }
    if (n) {
      this.stats.buildMs += performance.now() - t0;
      this.stats.built += n;
    }
    this.stats.queued = this.queue.length;
    // Sea depth texture: at most a couple of uploads a second.
    if (this.depthDirty && this.time - this.depthUploadedAt > 0.4) {
      this.depthTexture.needsUpdate = true;
      this.depthDirty = false;
      this.depthUploadedAt = this.time;
    }
  }

  /** Returns [visible nodes, triangles]. */
  private select(node: Node, cam: THREE.Vector3): [number, number] {
    if (node.empty) return [0, 0];
    const d = this.distance(node, cam);
    const want = node.level < MAX_LEVEL && d < SPLIT * node.size;
    if (!node.mesh) {
      this.request(node);
      this.hideBelow(node);
      return [0, 0];
    }
    if (want) {
      if (!node.children) {
        const h = node.size / 2;
        node.children = [
          this.node(node.x0, node.z0, h, node.level + 1),
          this.node(node.x0 + h, node.z0, h, node.level + 1),
          this.node(node.x0, node.z0 + h, h, node.level + 1),
          this.node(node.x0 + h, node.z0 + h, h, node.level + 1),
        ];
      }
      let ready = true;
      for (const ch of node.children) {
        if (!ch.mesh) {
          ready = false;
          this.request(ch);
        }
      }
      if (ready) {
        node.mesh.visible = false;
        let v = 0;
        let t = 0;
        for (const ch of node.children) {
          const r = this.select(ch, cam);
          v += r[0];
          t += r[1];
        }
        return [v, t];
      }
    } else if (node.children && d > MERGE * node.size) {
      for (const ch of node.children) this.drop(ch);
      node.children = null;
    }
    node.mesh.visible = true;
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

  private request(node: Node) {
    if (node.queued) return;
    node.queued = true;
    this.queue.push(node);
  }

  private drop(node: Node) {
    if (node.children) for (const ch of node.children) this.drop(ch);
    node.children = null;
    if (node.mesh) {
      this.group.remove(node.mesh);
      node.mesh.geometry.dispose();
      node.mesh = null;
      this.stats.nodes -= 1;
    }
    node.queued = false;
  }

  private build(node: Node) {
    const seg = this.seg;
    const n = seg + 1;
    const step = node.size / seg;
    const H = this.world.heightAt;
    const traffic = this.world.traffic;
    // Heights with a one-sample border (normals across node edges).
    const m = n + 2;
    const hs = new Float32Array(m * m);
    for (let j = 0; j < m; j += 1)
      for (let i = 0; i < m; i += 1) hs[j * m + i] = H(node.x0 + (i - 1) * step, node.z0 + (j - 1) * step);

    const nv = n * n + this.ring.length;
    const pos = new Float32Array(nv * 3);
    const nor = new Float32Array(nv * 3);
    const col = new Float32Array(nv * 3);
    const farm = new Float32Array(nv * 2);
    const colour = new THREE.Color();
    const kind = [0];
    let minY = Infinity;
    let maxY = -Infinity;
    for (let j = 0; j < n; j += 1)
      for (let i = 0; i < n; i += 1) {
        const k = j * n + i;
        const x = node.x0 + i * step;
        const z = node.z0 + j * step;
        let y = hs[(j + 1) * m + i + 1];
        // Coarse tiles span road cuttings / beds with big triangles that would
        // cover the road until the detailed tiles arrive: near a road, sit the
        // vertex at the lowest ground around it (and a metre under), so the
        // coarse surface stays below the carriageway.
        if (node.level < MAX_LEVEL && traffic.edgeDistance(x, z, step + 8) < step) {
          const r = step * 0.6;
          y = Math.min(y, H(x - r, z), H(x + r, z), H(x, z - r), H(x, z + r)) - 1;
        }
        // The castle courtyard is paved by the castle kit, draped over the same
        // height function at a different resolution: on the curved hilltop the
        // terrain would poke through between paving vertices. Sink it beneath.
        const dc = Math.hypot(x - CASTLE[0], z - CASTLE[1]);
        if (dc < COURTYARD_R + 17) y -= 0.6 * Math.min(1, (COURTYARD_R + 17 - dc) / 3);
        pos[k * 3] = x;
        pos[k * 3 + 1] = y;
        pos[k * 3 + 2] = z;
        const nx = hs[(j + 1) * m + i] - hs[(j + 1) * m + i + 2];
        const nz = hs[j * m + i + 1] - hs[(j + 2) * m + i + 1];
        const ny = 2 * step;
        const l = Math.hypot(nx, ny, nz);
        nor[k * 3] = nx / l;
        nor[k * 3 + 1] = ny / l;
        nor[k * 3 + 2] = nz / l;
        const f = this.paint(x, z, y, 1 - ny / l, colour, kind);
        col[k * 3] = colour.r;
        col[k * 3 + 1] = colour.g;
        col[k * 3 + 2] = colour.b;
        farm[k * 2] = f;
        farm[k * 2 + 1] = kind[0];
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    // Skirt.
    const drop = node.size * SKIRT + 4;
    const base = n * n;
    for (let r = 0; r < this.ring.length; r += 1) {
      const s = this.ring[r];
      const k = base + r;
      pos[k * 3] = pos[s * 3];
      pos[k * 3 + 1] = pos[s * 3 + 1] - drop;
      pos[k * 3 + 2] = pos[s * 3 + 2];
      for (let q = 0; q < 3; q += 1) {
        nor[k * 3 + q] = nor[s * 3 + q];
        col[k * 3 + q] = col[s * 3 + q];
      }
      farm[k * 2] = farm[s * 2];
      farm[k * 2 + 1] = farm[s * 2 + 1];
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    g.setAttribute("farm", new THREE.BufferAttribute(farm, 2));
    g.setIndex(this.index);
    g.computeBoundingSphere();
    g.boundingBox = new THREE.Box3(new THREE.Vector3(node.x0, minY - drop, node.z0), new THREE.Vector3(node.x0 + node.size, maxY, node.z0 + node.size));
    const mesh = new THREE.Mesh(g, this.material);
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.name = `terrain-${node.key}`;
    mesh.visible = false;
    node.mesh = mesh;
    node.minY = minY;
    node.maxY = maxY;
    this.group.add(mesh);
    this.stats.nodes += 1;
    this.writeDepth(node, hs, m, step);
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
