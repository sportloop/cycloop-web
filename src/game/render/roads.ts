import * as THREE from "three";
import { WORLD_SIZE, type World } from "../world/island";
import { getLandscape, LANE_HALF } from "../world/landscape";
import { buildRoadGeometry, type RoadGeometry, type Tint, type V3 } from "../world/roadNetwork";
import { PALETTE } from "./palette";
import { ASPHALT, createAsphaltTexture } from "./textures";
import { setOutline, toonGradient } from "./toon";

/**
 * Meshes for the paved road graph (world/roadNetwork.ts): every paved surface
 * (race route, carriageway, slip roads, junction tapers / gores, lane
 * bell-mouths) is one mesh with one asphalt material — world-planar UVs, so
 * surfaces that meet or overlap are pixel-identical — tinted per band (tyre
 * polish, carriageway asphalt, median). Markings, gravel shoulders, kerbed
 * gore islands and bell-mouth verges are generated from the same rows.
 */

/** The rendered (triangulated) terrain height for a `PlaneGeometry` grid of `segments`. */
export function terrainMeshHeight(world: World, x: number, z: number, segments: number) {
  const cell = WORLD_SIZE / segments;
  const gx = (x + WORLD_SIZE / 2) / cell;
  const gz = (z + WORLD_SIZE / 2) / cell;
  const ix = Math.max(0, Math.min(segments - 1, Math.floor(gx)));
  const iz = Math.max(0, Math.min(segments - 1, Math.floor(gz)));
  const fx = gx - ix;
  const fz = gz - iz;
  const X = (i: number) => -WORLD_SIZE / 2 + i * cell;
  const h00 = world.heightAt(X(ix), X(iz));
  const h10 = world.heightAt(X(ix + 1), X(iz));
  const h01 = world.heightAt(X(ix), X(iz + 1));
  const h11 = world.heightAt(X(ix + 1), X(iz + 1));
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
  };
}

class Builder {
  pos: number[] = [];
  col: number[] = [];
  uv: number[] = [];
  index: number[] = [];
  /** Quad a-b (one row) → d-c (next row), faced upwards unless `up` is false. */
  quad(a: V3, b: V3, c: V3, d: V3, ca: THREE.Color, cd: THREE.Color = ca, up = true) {
    const area = Math.abs((b[0] - a[0]) * (d[2] - a[2]) - (b[2] - a[2]) * (d[0] - a[0])) + Math.abs((c[0] - b[0]) * (d[2] - b[2]) - (c[2] - b[2]) * (d[0] - b[0]));
    if (up && area < 1e-6) return;
    const base = this.pos.length / 3;
    for (const [p, cc] of [
      [a, ca],
      [b, ca],
      [c, cd],
      [d, cd],
    ] as const) {
      this.pos.push(p[0], p[1], p[2]);
      this.col.push(cc.r, cc.g, cc.b);
      this.uv.push(p[0] / 8, p[2] / 8);
    }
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
  geometry(uv: boolean) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    if (uv) g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.index);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

/** All paved roads of the world as one group (asphalt, paint, shoulders, islands, verges). */
export function createRoadNetwork(world: World, anisotropy: number, terrainSegments: number): THREE.Group {
  const geo = roadGeometry(world, terrainSegments);
  const tints = tintColours();
  const asphalt = new Builder();
  const shoulders = new Builder();
  const paint = new Builder();
  const verge = new Builder();
  const white = new THREE.Color("#ffffff");
  const yellow = new THREE.Color("#ffd84a");
  const one = new THREE.Color(1, 1, 1);
  const kerb = new THREE.Color("#e7e2d8");
  const grass = new THREE.Color(PALETTE.grassLow).lerp(new THREE.Color(PALETTE.grassHigh), 0.45);
  const gravel = new THREE.Color(PALETTE.gravel);
  const ground = (x: number, z: number) => Math.max(world.heightAt(x, z), terrainMeshHeight(world, x, z, terrainSegments));
  const tintOf = (t: Tint, dark: number) => tints[t].clone().lerp(tints.highway, t === "asphalt" ? dark : 0);

  for (const s of geo.surfaces) {
    const n = s.rows.length;
    const pairs = s.closed ? n : n - 1;
    for (let k = 0; k < pairs; k += 1) {
      const r0 = s.rows[k];
      const r1 = s.rows[(k + 1) % n];
      if (r0.pts.length !== r1.pts.length) continue;
      for (let b = 0; b + 1 < r0.pts.length; b += 1) {
        if (r0.cut.includes(b)) continue;
        asphalt.quad(r0.pts[b], r0.pts[b + 1], r1.pts[b + 1], r1.pts[b], tintOf(r0.tints[b], r0.dark), tintOf(r1.tints[b], r1.dark));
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
        shoulders.quad(i0, x0, x1, i1, one);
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
    for (let k = 0; k + 1 < st.pts.length; k += 1) paint.quad(L[k], R[k], R[k + 1], L[k + 1], c);
  }

  for (const island of geo.islands) {
    for (let k = 0; k + 1 < island.length; k += 1) {
      const a = island[k];
      const b = island[k + 1];
      const kc = kerb.clone().lerp(gravel, a.fade);
      verge.quad(a.footA, a.topA, b.topA, b.footA, kc, kc, false);
      verge.quad(a.topA, a.topA2, b.topA2, b.topA, kc);
      verge.quad(a.topB2, a.topB, b.topB, b.topB2, kc);
      verge.quad(a.topB, a.footB, b.footB, b.topB, kc, kc, false);
      for (let g = 0; g + 1 < a.grass.length; g += 1) verge.quad(a.grass[g], a.grass[g + 1], b.grass[g + 1], b.grass[g], grass);
    }
  }
  for (const sk of geo.skirts) {
    const outer = sk.pts.map((p, k): V3 => {
      const x = p[0] + sk.out[k][0] * 0.9;
      const z = p[2] + sk.out[k][1] * 0.9;
      return [x, Math.min(p[1] - 0.05, ground(x, z) - 0.03), z];
    });
    for (let k = 0; k + 1 < sk.pts.length; k += 1) verge.quad(sk.pts[k], outer[k], outer[k + 1], sk.pts[k + 1], gravel);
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
  asphaltMat.userData.wetSurface = true; // atmosphere: wet-road sheen when raining
  asphaltMat.userData.nightLit = true; // night: lamp / headlight pools (render/night)
  const road = new THREE.Mesh(asphalt.geometry(true), asphaltMat);
  road.name = "road-asphalt";
  road.receiveShadow = true;

  const shoulderMat = new THREE.MeshToonMaterial({ color: PALETTE.gravel, side: THREE.DoubleSide, gradientMap: toonGradient() });
  setOutline(shoulderMat, { thickness: 0 });
  shoulderMat.userData.nightLit = true;
  const sh = new THREE.Mesh(shoulders.geometry(false), shoulderMat);
  sh.name = "road-shoulders";
  sh.receiveShadow = true;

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
  const lines = new THREE.Mesh(paint.geometry(false), paintMat);
  lines.name = "road-markings";
  lines.receiveShadow = true;

  const vergeMat = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient(), side: THREE.DoubleSide });
  setOutline(vergeMat, { thickness: 0 });
  vergeMat.userData.nightLit = true;
  const islands = new THREE.Mesh(verge.geometry(false), vergeMat);
  islands.name = "road-islands";
  islands.receiveShadow = true;

  group.add(road, sh, lines, islands);
  return group;
}
