import * as THREE from "three";
import { createNoise2D } from "../core/noise";
import { smoothstep } from "../core/math";
import type { World } from "../world/island";
import { ROAD_WIDTH, SEA_LEVEL, WORLD_SEED, WORLD_SIZE } from "../world/island";
import { PALETTE } from "./palette";
import { addShaderPatch, setOutline, toonGradient } from "./toon";
import { TERRACE_STEP, autumnAt, biomeAt } from "../world/biomes";
import { DIRT_UNIT, EDGE_UNIT, LANE_HALF, LAND_USES, getLandscape, type LandUse } from "../world/landscape";

const c = (hex: string) => new THREE.Color(hex);

export type IslandTerrainData = {
  segments: number;
  position: Float32Array;
  normal: Float32Array;
  color: Float32Array;
  terrace: Float32Array;
  index: Uint32Array;
  heights: Float32Array;
};

/**
 * The island tile's vertex data (pure, deterministic — runs in the stream
 * worker at load, see workers/tasks.ts, or inline): heights, normals and
 * painted vertex colours — beaches, meadows, forest floor, dry grass on
 * exposed slopes and rock on steep faces; underwater vertices are tinted by
 * depth for a tropical shallows look.
 */
export function islandTerrainData(world: World, segments = 360): IslandTerrainData {
  const geometry = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, segments, segments);
  geometry.rotateX(-Math.PI / 2);
  const pos = geometry.attributes.position as THREE.BufferAttribute;
  const count = pos.count;
  const heights = new Float32Array(count);
  const roadDist = new Float32Array(count);

  for (let i = 0; i < count; i += 1) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const h = world.heightAt(x, z);
    heights[i] = h;
    pos.setY(i, h);
    const near = world.route.nearest(x, z, 20);
    roadDist[i] = near ? near.distance : 999;
  }
  geometry.computeVertexNormals();
  const normals = geometry.attributes.normal as THREE.BufferAttribute;

  const variation = createNoise2D(WORLD_SEED + 11);
  const forest = createNoise2D(WORLD_SEED + 12);
  const colors = new Float32Array(count * 3);
  const tmp = new THREE.Color();
  const sand = c(PALETTE.sand);
  const wetSand = c(PALETTE.wetSand);
  const seabed = c(PALETTE.seabed);
  const deep = c(PALETTE.waterDeep);
  const grassLow = c(PALETTE.grassLow);
  const grassHigh = c(PALETTE.grassHigh);
  const grassDry = c(PALETTE.grassDry);
  const grassLight = c("#b5ea62");
  const forestFloor = c(PALETTE.forestFloor);
  const rock = c(PALETTE.rock);
  const rockDark = c(PALETTE.rockDark);
  const gravel = c(PALETTE.gravel);
  // Biome tints.
  const oliveDry = c("#c9cf7a");
  const autumnGround = c("#d9b04e");
  const bambooGround = c("#5fb84a");
  const marsh = c("#7fa85a");
  // Olive terrace contour lines (per vertex: amount).
  const terrace = new Float32Array(count);

  for (let i = 0; i < count; i += 1) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const h = heights[i];
    const slope = 1 - normals.getY(i);
    const n = variation(x / 60, z / 60) * 0.5 + 0.5;
    const f = forest(x / 220, z / 220);

    if (h < SEA_LEVEL - 0.5) {
      // Seabed: sand fading into deep blue with depth.
      tmp.copy(seabed).lerp(deep, smoothstep(0, 10, -h));
    } else if (h < SEA_LEVEL + 2.2) {
      tmp.copy(wetSand).lerp(sand, smoothstep(SEA_LEVEL, SEA_LEVEL + 1.5, h));
    } else {
      tmp.copy(grassLow).lerp(grassHigh, smoothstep(10, 90, h) * 0.8 + n * 0.25);
      // Painterly field patches — sunlit lime vs. cool deep green.
      const patch = variation(x / 260 + 40, z / 260 - 17);
      tmp.lerp(grassLight, smoothstep(0.25, 0.45, patch) * 0.45);
      tmp.lerp(grassHigh, smoothstep(-0.25, -0.45, patch) * 0.35);
      tmp.lerp(forestFloor, smoothstep(0.15, 0.55, f) * 0.6);
      tmp.lerp(grassDry, smoothstep(0.55, 1, n) * 0.35 + smoothstep(90, 150, h) * 0.35);
      const biome = biomeAt(x, z);
      // Farm parcels are painted per fragment from the land-use raster (crisp edges).
      if (biome === "olive") {
        tmp.lerp(oliveDry, 0.45);
        terrace[i] = 1;
      } else if (biome === "highland") {
        tmp.lerp(autumnGround, autumnAt(x, z) * 0.4);
      } else if (biome === "bamboo") {
        tmp.lerp(bambooGround, 0.45);
      } else if (biome === "wetland") {
        tmp.lerp(marsh, 0.6);
      }
      tmp.lerp(sand, 1 - smoothstep(SEA_LEVEL + 2.2, SEA_LEVEL + 4, h));
      const rockiness = smoothstep(0.16, 0.32, slope);
      tmp.lerp(n > 0.5 ? rock : rockDark, rockiness);
    }
    // Gravel shoulders right beside the tarmac.
    const shoulder = 1 - smoothstep(ROAD_WIDTH / 2 + 1, ROAD_WIDTH / 2 + 4, roadDist[i]);
    if (h > SEA_LEVEL) tmp.lerp(gravel, shoulder * 0.7);

    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  const index = new Uint32Array(geometry.index!.array);
  return {
    segments,
    position: pos.array as Float32Array,
    normal: normals.array as Float32Array,
    color: colors,
    terrace,
    index,
    heights,
  };
}

export const islandTerrainTransfer = (d: IslandTerrainData): ArrayBuffer[] =>
  [d.position, d.normal, d.color, d.terrace, d.index, d.heights].map((a) => a.buffer as ArrayBuffer);

/** Height-field terrain for the island tile (synchronous: data generated inline). */
export function createTerrain(world: World, segments = 360, heightMap?: THREE.DataTexture) {
  return createTerrainMesh(islandTerrainData(world, segments), heightMap);
}

/** The island terrain mesh + sea heightmap from generated data (main thread); fills `into` if given. */
export function createTerrainMesh(data: IslandTerrainData, into?: THREE.DataTexture) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(data.position, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(data.normal, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(data.color, 3));
  geometry.setAttribute("terrace", new THREE.BufferAttribute(data.terrace, 1));
  geometry.setIndex(new THREE.BufferAttribute(data.index, 1));
  geometry.computeBoundingSphere();

  const material = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient() });
  setOutline(material, { thickness: 0 });
  const land = landUniforms();
  addShaderPatch(material, terrainPatch(land));
  material.userData.nightLit = true; // night: lamp / headlight pools (render/night)
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;

  // Heightmap for the sea shader (shore foam, shallows).
  const n = data.segments + 1;
  if (into) {
    (into.image.data as Float32Array).set(data.heights);
    into.needsUpdate = true;
    return { mesh, heightMap: into };
  }
  const heightData = new Float32Array(n * n);
  heightData.set(data.heights);
  const heightMap = new THREE.DataTexture(heightData, n, n, THREE.RedFormat, THREE.FloatType);
  heightMap.magFilter = THREE.LinearFilter;
  heightMap.minFilter = THREE.LinearFilter;
  heightMap.needsUpdate = true;
  return { mesh, heightMap };
}

/** Field colours per land use: planted row, gap between rows, stripe strength, headland width (m), cover. */
const USE_LOOK: Record<LandUse, { row: string; gap: string; stripes: number; headland: number; cover: number }> = {
  lavender: { row: "#a284e6", gap: "#7f9468", stripes: 0.75, headland: 2.6, cover: 0.95 },
  sunflower: { row: "#c9c23e", gap: "#6f9a38", stripes: 0.6, headland: 2.6, cover: 0.95 },
  wheat: { row: "#f0d47a", gap: "#d9b552", stripes: 0.45, headland: 2.4, cover: 0.95 },
  ploughed: { row: "#b98656", gap: "#8a5c3a", stripes: 0.8, headland: 2.8, cover: 0.95 },
  hay: { row: "#c4e37a", gap: "#94cf55", stripes: 0.55, headland: 1.6, cover: 0.9 },
  pasture: { row: "#9ee05a", gap: "#9ee05a", stripes: 0, headland: 0, cover: 0.45 },
  orchard: { row: "#a8de64", gap: "#86c64c", stripes: 0.4, headland: 2, cover: 0.8 },
  vineyard: { row: "#9fb859", gap: "#c4a676", stripes: 0.75, headland: 3, cover: 0.92 },
  olive: { row: "#c9cf7a", gap: "#b4b866", stripes: 0.35, headland: 2, cover: 0.75 },
  woodland: { row: "#4f8a3a", gap: "#4f8a3a", stripes: 0, headland: 0, cover: 0.55 },
  yard: { row: "#a9b46a", gap: "#a9b46a", stripes: 0, headland: 0, cover: 0.7 },
  garden: { row: "#7a5236", gap: "#5fa040", stripes: 0.6, headland: 1, cover: 0.9 },
};

/** Land-use raster + parcel table as textures (built once per world). */
function landUniforms() {
  const plan = getLandscape();
  const r = plan.raster;
  const n = r.n;
  const data = new Uint8Array(n * n * 4);
  for (let k = 0; k < n * n; k += 1) {
    data[k * 4] = r.id[k] & 255;
    data[k * 4 + 1] = r.id[k] >> 8;
    data[k * 4 + 2] = r.edge[k];
    data[k * 4 + 3] = r.dirt[k];
  }
  const land = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
  land.magFilter = THREE.NearestFilter;
  land.minFilter = THREE.NearestFilter;
  land.generateMipmaps = false;
  land.needsUpdate = true;
  const P = plan.parcels.length + 1;
  const table = new Float32Array(P * 4);
  for (const p of plan.parcels) table.set([p.rowX, p.rowZ, p.spacing, LAND_USES.indexOf(p.use)], p.id * 4);
  const parcels = new THREE.DataTexture(table, P, 1, THREE.RGBAFormat, THREE.FloatType);
  parcels.magFilter = THREE.NearestFilter;
  parcels.minFilter = THREE.NearestFilter;
  parcels.needsUpdate = true;
  const rows: THREE.Color[] = [];
  const gaps: THREE.Color[] = [];
  const params: THREE.Vector3[] = [];
  for (const u of LAND_USES) {
    const l = USE_LOOK[u];
    rows.push(c(l.row));
    gaps.push(c(l.gap));
    params.push(new THREE.Vector3(l.stripes, l.headland, l.cover));
  }
  return {
    uLand: { value: land },
    uLandParcels: { value: parcels },
    uLandRect: { value: new THREE.Vector4(r.x0, r.z0, r.size, n) },
    uUseRow: { value: rows },
    uUseGap: { value: gaps },
    uUseParam: { value: params },
  };
}

/**
 * Farm parcels from the land-use raster (crop-row stripes per parcel, grass
 * headlands, dirt tracks and yards with ruts and a grass crown), olive
 * terrace contour lines and painterly toon patches — far finer than the
 * ~9 m vertex grid, so done per fragment. Stripes are anti-aliased with
 * fwidth and fade to their average colour in the distance.
 */
function terrainPatch(uniforms: ReturnType<typeof landUniforms>) {
  const nUses = LAND_USES.length;
  return {
    key: "terrain-fields",
    apply(shader: THREE.WebGLProgramParametersWithUniforms) {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace(
          "void main() {",
          `attribute float terrace;
varying float vTerrace;
varying vec3 vFieldWorld;
void main() {
  vTerrace = terrace;
`
        )
        .replace("#include <begin_vertex>", "#include <begin_vertex>\n  vFieldWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;");
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "void main() {",
          `varying float vTerrace;
varying vec3 vFieldWorld;
uniform sampler2D uLand;
uniform sampler2D uLandParcels;
uniform vec4 uLandRect;
uniform vec3 uUseRow[${nUses}];
uniform vec3 uUseGap[${nUses}];
uniform vec3 uUseParam[${nUses}];
vec4 landTexel(ivec2 p) {
  int n = int(uLandRect.w);
  return texelFetch(uLand, clamp(p, ivec2(0), ivec2(n - 1)), 0);
}
void main() {`
        )
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
  {
    vec2 w = vFieldWorld.xz;
    vec2 luv = (w - uLandRect.xy) / uLandRect.z * uLandRect.w;
    vec4 L = landTexel(ivec2(floor(luv)));
    int id = int(L.r * 255.0 + 0.5) + 256 * int(L.g * 255.0 + 0.5);
    // Bilinear edge / dirt distances.
    vec2 f = luv - 0.5;
    ivec2 b = ivec2(floor(f));
    vec2 t = fract(f);
    vec2 d00 = landTexel(b).ba;
    vec2 d10 = landTexel(b + ivec2(1, 0)).ba;
    vec2 d01 = landTexel(b + ivec2(0, 1)).ba;
    vec2 d11 = landTexel(b + ivec2(1, 1)).ba;
    vec2 ed = mix(mix(d00, d10, t.x), mix(d01, d11, t.x), t.y) * 255.0;
    float edgeM = ed.x * ${EDGE_UNIT.toFixed(3)};
    float dirtM = ed.y * ${DIRT_UNIT.toFixed(3)};
    if (id > 0) {
      vec4 P = texelFetch(uLandParcels, ivec2(id, 0), 0);
      int use = int(P.w + 0.5);
      vec3 prm = uUseParam[use];
      vec3 fieldC = uUseRow[use];
      if (prm.x > 0.001 && P.z > 0.01) {
        vec2 n = vec2(-P.y, P.x);
        float cRow = dot(w, n) / P.z;
        float fw = fwidth(cRow);
        float fr = fract(cRow);
        float band = smoothstep(0.22 - fw, 0.22 + fw, fr) * (1.0 - smoothstep(0.78 - fw, 0.78 + fw, fr));
        float aa = 1.0 - smoothstep(0.2, 0.55, fw);
        float gapW = mix(0.42, 1.0 - band, aa) * prm.x;
        fieldC = mix(fieldC, uUseGap[use], gapW);
      }
      // Grass headland round cultivated fields (the boundary sits in it).
      float inField = smoothstep(prm.y - 0.35, prm.y + 0.35, edgeM);
      diffuseColor.rgb = mix(diffuseColor.rgb, fieldC, inField * prm.z);
    }
    // Dirt tracks & yards: ruts, a grass crown on lanes, soft verges.
    float dirt = 1.0 - smoothstep(${(LANE_HALF - 0.3).toFixed(2)}, ${(LANE_HALF + 0.35).toFixed(2)}, dirtM);
    if (dirt > 0.001) {
      vec3 soil = vec3(0.68, 0.57, 0.39);
      float rut = smoothstep(0.35, 0.6, dirtM) * (1.0 - smoothstep(0.85, 1.1, dirtM));
      soil = mix(soil, vec3(0.55, 0.45, 0.3), rut * 0.6);
      float crown = 1.0 - smoothstep(0.22, 0.38, dirtM);
      soil = mix(soil, vec3(0.55, 0.72, 0.29), crown * 0.75);
      // Farmyards / track verges: gravel speckle and worn grass patches.
      float yardy = smoothstep(0.95, 1.2, dirtM);
      float wn = sin(w.x * 0.37 + sin(w.y * 0.29) * 2.1) * sin(w.y * 0.33 + sin(w.x * 0.21) * 1.7);
      soil = mix(soil, vec3(0.6, 0.62, 0.4), smoothstep(0.35, 0.55, wn) * 0.55 * yardy);
      float speck = fract(sin(dot(floor(w * 2.3), vec2(12.9898, 78.233))) * 43758.5453);
      soil *= 1.0 - 0.07 * step(0.7, speck) * yardy;
      diffuseColor.rgb = mix(diffuseColor.rgb, soil, dirt);
    }
    if (vTerrace > 0.001) {
      float tt = vFieldWorld.y / ${TERRACE_STEP.toFixed(2)};
      float fw = fwidth(tt);
      float edge = 1.0 - smoothstep(0.0, 0.16 + fw, fract(tt));
      float aa = 1.0 - smoothstep(0.15, 0.5, fw);
      diffuseColor.rgb *= 1.0 - 0.2 * edge * aa * vTerrace;
    }
    // Painterly hard-edged light / shade patches.
    float pp = sin(w.x * 0.083 + sin(w.y * 0.051) * 2.3) * sin(w.y * 0.097 + sin(w.x * 0.043) * 2.1);
    diffuseColor.rgb *= 1.0 + 0.045 * (smoothstep(0.32, 0.36, pp) - smoothstep(-0.36, -0.32, pp) * 0.8);
  }`
        );
    },
  };
}
