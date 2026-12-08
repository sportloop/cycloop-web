import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { clusterIndex, indexAttribute } from "../rider/lod";
import type { BikeBuild } from "./types";

/**
 * Draw-call compaction for a ridden bike.
 *
 * A bike design builds dozens of small meshes (tubes, spokes, bolts, decals…)
 * across a handful of materials. For a rider in the world that is 40–80 draw
 * calls (plus shadow casters). `compactBike` flattens every plain lit toon
 * mesh into ONE indexed geometry with per-vertex colour (+ emissive) and a
 * rigid skin index naming the part it rides on (frame, wheels, cranks). The
 * rider view draws it as a SkinnedMesh sharing the body's skeleton, with the
 * rider's toon material — the whole lit bike is one call, one shadow call.
 *
 * Triangles are ordered "major parts first, small detail last" (spokes, chain,
 * cables, bolts, knobs), so distance LOD is just `drawRange` — no extra
 * geometry. Anything that can't share the lit material (wordmark decals, glow
 * lenses, unknown material types) is merged per material per part and left
 * in the hierarchy as `extras`.
 *
 * The build's part roots (`frame`, wheels, cranks) keep their transforms and
 * remain the things the renderer spins; they just no longer hold lit meshes.
 */

/** Vertex layout of a compacted bike (indexed). */
export type BikeSkin = {
  /** Bone hosts, in skin-index order: frame, rear wheel, front wheel, left crank, right crank. */
  hosts: THREE.Object3D[];
  geometry: THREE.BufferGeometry;
  /**
   * Index ranges (for `geometry.setDrawRange`). The index buffer holds
   * [major | detail | low]: `full` = major + detail, `major` = major parts
   * only, `low` = far LOD (major parts, vertex-clustered, same vertices).
   */
  ranges: { full: Range; major: Range; low: Range };
  /** Unlit / textured meshes left on the part roots (decals, glow lenses…). `userData.lodKeep` = keep at distance. */
  extras: THREE.Mesh[];
};

export type Range = { start: number; count: number };

/** Kit-attribute `w` marking a bike vertex (rgb = emissive). See rider material. */
export const BIKE_KIT_W = 0.25;

const ATMO_KEYS = new Set(["atmo"]);

function isLitToon(m: THREE.Material): m is THREE.MeshToonMaterial {
  const t = m as THREE.MeshToonMaterial;
  if (!t.isMeshToonMaterial) return false;
  if (t.map || t.alphaMap || t.normalMap || t.bumpMap || t.emissiveMap || t.vertexColors || t.wireframe) return false;
  if (t.transparent || t.opacity < 1 || t.alphaTest > 0 || t.side !== THREE.FrontSide) return false;
  const patches = (t.userData.shaderPatches ?? []) as { key: string }[];
  return patches.every((p) => ATMO_KEYS.has(p.key));
}

/** Key for merging non-lit materials that render identically. */
function extraKey(m: THREE.Material) {
  const b = m as THREE.MeshBasicMaterial;
  const patches = ((m.userData.shaderPatches ?? []) as { key: string }[]).map((p) => p.key).join(",");
  return [
    m.type,
    b.map?.uuid ?? "",
    b.color?.getHexString() ?? "",
    m.side,
    m.alphaTest,
    m.transparent,
    m.opacity,
    m.polygonOffset ? `${m.polygonOffsetFactor}/${m.polygonOffsetUnits}` : "",
    patches,
  ].join("|");
}

const rel = new THREE.Matrix4();
const inv = new THREE.Matrix4();
const box = new THREE.Box3();
const size = new THREE.Vector3();
const col = new THREE.Color();
const em = new THREE.Color();

/** Bake a mesh's geometry into host space (non-shared copy, consistent winding). */
function baked(mesh: THREE.Mesh, toHost: THREE.Matrix4, keep: string[]) {
  let g = mesh.geometry.clone();
  for (const name of Object.keys(g.attributes)) if (!keep.includes(name)) g.deleteAttribute(name);
  g.morphAttributes = {};
  g.clearGroups();
  if (!g.attributes.normal) g.computeVertexNormals();
  g.applyMatrix4(toHost);
  if (toHost.determinant() < 0) {
    // Mirrored transform: flip winding so front faces stay front faces.
    const idx = g.index ? (g.index.array as ArrayLike<number> & { [i: number]: number }) : null;
    if (idx) {
      for (let i = 0; i + 2 < idx.length; i += 3) {
        const t = idx[i + 1];
        idx[i + 1] = idx[i + 2];
        idx[i + 2] = t;
      }
    } else {
      const n = g.attributes.position.count;
      const indices: number[] = [];
      for (let i = 0; i + 2 < n; i += 3) indices.push(i, i + 2, i + 1);
      g.setIndex(indices);
    }
  }
  if (!g.index) {
    const n = g.attributes.position.count;
    const indices = new Array<number>(n);
    for (let i = 0; i < n; i += 1) indices[i] = i;
    g.setIndex(indices);
  }
  return g;
}

/** Small or thin parts (spokes, chain, cables, bolts, knobs): first to go at distance. */
function isDetail(g: THREE.BufferGeometry) {
  g.computeBoundingBox();
  box.copy(g.boundingBox!);
  box.getSize(size);
  const e = [size.x, size.y, size.z].sort((a, b) => a - b);
  return e[1] < 0.012 || e[2] < 0.035;
}

/**
 * Compact `build` in place: lit meshes are removed from the hierarchy and
 * returned as one skinned-ready geometry; extras are merged per material and
 * re-added to their part root.
 */
export function compactBike(build: BikeBuild): BikeSkin {
  const hosts: THREE.Object3D[] = [build.frame, build.rearWheel, build.frontWheel, build.cranks[0], build.cranks[1]];
  const major: THREE.BufferGeometry[] = [];
  const detail: THREE.BufferGeometry[] = [];
  const extras: THREE.Mesh[] = [];
  const disposeLater = new Set<THREE.BufferGeometry>();
  const orphanMaterials = new Set<THREE.Material>();

  hosts.forEach((host, bone) => {
    host.updateMatrixWorld(true);
    inv.copy(host.matrixWorld).invert();
    const lit: THREE.Mesh[] = [];
    const buckets = new Map<string, { material: THREE.Material; meshes: THREE.Mesh[] }>();
    const walk = (o: THREE.Object3D) => {
      if (!o.visible) return;
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && !(mesh as unknown as THREE.InstancedMesh).isInstancedMesh && !(mesh as unknown as THREE.SkinnedMesh).isSkinnedMesh && !Array.isArray(mesh.material)) {
        if (isLitToon(mesh.material)) lit.push(mesh);
        else {
          const key = extraKey(mesh.material);
          const b = buckets.get(key) ?? { material: mesh.material, meshes: [] };
          b.meshes.push(mesh);
          buckets.set(key, b);
        }
      }
      for (const c of o.children) walk(c);
    };
    walk(host);

    for (const mesh of lit) {
      const m = mesh.material as THREE.MeshToonMaterial;
      rel.multiplyMatrices(inv, mesh.matrixWorld);
      const g = baked(mesh, rel, ["position", "normal"]);
      (isDetail(g) ? detail : major).push(paint(g, m, bone));
      if (!mesh.geometry.userData?.shared) disposeLater.add(mesh.geometry);
      mesh.removeFromParent();
    }

    for (const { material, meshes } of buckets.values()) {
      if (meshes.length === 1) {
        // Re-home a lone extra directly under the host (keeps its own geometry).
        const mesh = meshes[0];
        rel.multiplyMatrices(inv, mesh.matrixWorld);
        mesh.removeFromParent();
        rel.decompose(mesh.position, mesh.quaternion, mesh.scale);
        mesh.castShadow = false;
        mesh.userData.lodKeep = !(material as THREE.MeshBasicMaterial).map;
        host.add(mesh);
        extras.push(mesh);
        continue;
      }
      const keep = ["position", "normal", "uv", "color"].filter((k) => meshes.every((mm) => mm.geometry.attributes[k]));
      const geos = meshes.map((mesh) => {
        rel.multiplyMatrices(inv, mesh.matrixWorld);
        const g = baked(mesh, rel, keep);
        if (!mesh.geometry.userData?.shared) disposeLater.add(mesh.geometry);
        const own = mesh.material as THREE.Material;
        if (own !== material && own.userData?.perInstance) orphanMaterials.add(own);
        mesh.removeFromParent();
        return g;
      });
      const merged = new THREE.Mesh(mergeGeometries(geos), material);
      geos.forEach((g) => g.dispose());
      const first = meshes[0];
      merged.name = first.name;
      merged.renderOrder = first.renderOrder;
      merged.userData.outlineParameters = first.userData.outlineParameters;
      merged.castShadow = false;
      merged.receiveShadow = false;
      // Untextured extras (glow lenses, reflectors) stay at distance; decals may be culled.
      merged.userData.lodKeep = !(material as THREE.MeshBasicMaterial).map;
      host.add(merged);
      extras.push(merged);
    }
    // Drop now-empty groups so traversals stay cheap.
    const prune = (o: THREE.Object3D) => {
      for (const c of [...o.children]) {
        prune(c);
        if (!(c as THREE.Mesh).isMesh && c.children.length === 0 && !(c as THREE.Bone).isBone) c.removeFromParent();
      }
    };
    prune(host);
  });

  disposeLater.forEach((g) => g.dispose());
  orphanMaterials.forEach((m) => m.dispose());

  const parts = [...major, ...detail];
  const geometry = parts.length ? mergeGeometries(parts)! : emptySkin();
  parts.forEach((g) => g.dispose());
  const majorCount = major.reduce((n, g) => n + g.index!.count, 0);
  const full = Array.from(geometry.index!.array as ArrayLike<number>);
  const low = clusterIndex(geometry.getAttribute("position") as THREE.BufferAttribute, paintGroups(geometry), LOW_CELL, full, majorCount);
  geometry.setIndex(indexAttribute(full.concat(low), geometry.getAttribute("position").count));
  const ranges = {
    full: { start: 0, count: full.length },
    major: { start: 0, count: majorCount },
    low: { start: full.length, count: low.length },
  };
  return { hosts, geometry, ranges, extras };
}

/** Grid cell (m) for the far-LOD clustering: tubes keep a coarse section. */
const LOW_CELL = 0.028;

/** Per-vertex group id = part bone × paint (colour + emissive), so regions never merge. */
function paintGroups(g: THREE.BufferGeometry) {
  const color = g.getAttribute("color");
  const kit = g.getAttribute("kit");
  const bone = g.getAttribute("skinIndex");
  const ids = new Map<string, number>();
  const out = new Int32Array(color.count);
  for (let i = 0; i < color.count; i += 1) {
    const key = `${bone.getX(i)}|${color.getX(i).toFixed(4)},${color.getY(i).toFixed(4)},${color.getZ(i).toFixed(4)}|${kit.getX(i)},${kit.getY(i)},${kit.getZ(i)}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = ids.size;
      ids.set(key, id);
    }
    out[i] = id;
  }
  return out;
}

/** Add colour / kit (emissive) / skin attributes for one lit part. */
function paint(g: THREE.BufferGeometry, m: THREE.MeshToonMaterial, bone: number) {
  const n = g.attributes.position.count;
  col.copy(m.color);
  em.copy(m.emissive).multiplyScalar(m.emissiveIntensity);
  const color = new Float32Array(n * 3);
  const kit = new Uint8Array(n * 4);
  const skinIndex = new Uint8Array(n * 4);
  const skinWeight = new Uint8Array(n * 4);
  const er = Math.round(THREE.MathUtils.clamp(em.r, 0, 1) * 255);
  const eg = Math.round(THREE.MathUtils.clamp(em.g, 0, 1) * 255);
  const eb = Math.round(THREE.MathUtils.clamp(em.b, 0, 1) * 255);
  const w = Math.round(BIKE_KIT_W * 255);
  for (let i = 0; i < n; i += 1) {
    color[i * 3] = col.r;
    color[i * 3 + 1] = col.g;
    color[i * 3 + 2] = col.b;
    kit[i * 4] = er;
    kit[i * 4 + 1] = eg;
    kit[i * 4 + 2] = eb;
    kit[i * 4 + 3] = w;
    skinIndex[i * 4] = bone;
    skinWeight[i * 4] = 255;
  }
  g.setAttribute("color", new THREE.BufferAttribute(color, 3));
  g.setAttribute("kit", new THREE.BufferAttribute(kit, 4, true));
  g.setAttribute("skinIndex", new THREE.BufferAttribute(skinIndex, 4));
  g.setAttribute("skinWeight", new THREE.BufferAttribute(skinWeight, 4, true));
  return g;
}

function emptySkin() {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([], 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute([], 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute([], 3));
  g.setAttribute("kit", new THREE.BufferAttribute(new Uint8Array(0), 4, true));
  g.setAttribute("skinIndex", new THREE.BufferAttribute(new Uint8Array(0), 4));
  g.setAttribute("skinWeight", new THREE.BufferAttribute(new Uint8Array(0), 4, true));
  g.setIndex([]);
  return g;
}
