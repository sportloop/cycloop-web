import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { addShaderPatch, glowMaterial, toonVertexColors } from "../toon";
import { at, mergeParts, paint, paintBy, prep, rangesOf, type Geo } from "./countryside-geo";
import { resolveFlush } from "../mainland/flush";

/**
 * Shared prop kit: palette, bevelled primitives, vertex-paint helpers and the
 * wind-animated "cloth" material.
 *
 * Every static prop is baked by placement into one vertex-coloured mesh per
 * chunk, so colour variety is free — only distinct *materials* cost draw
 * calls. Anything that should flutter (flags, bunting, laundry, parasols)
 * uses `clothMaterial()` and carries a per-vertex `sway` weight that the
 * vertex shader animates from the shared wind uniforms below.
 */

// ---------------------------------------------------------------- palette

/** Shared prop palette (saturated anime seaside). */
export const PAL = {
  wood: "#a8703f",
  woodDark: "#7a4b2a",
  woodLight: "#d8a96a",
  plank: "#c08a55",
  straw: "#f0c95a",
  strawDark: "#d4a23c",
  strawLight: "#fbe39a",
  stone: "#e3d6bf",
  stoneDark: "#b8a68a",
  stoneGrey: "#a99f93",
  terracotta: "#d9683b",
  roof: "#c4553b",
  white: "#fbf6ec",
  cream: "#f6e7c4",
  iron: "#2c3138",
  ironGreen: "#2f5a4f",
  steel: "#8b96a3",
  rope: "#d9bf86",
  red: "#e2483d",
  blue: "#2f7fd1",
  navy: "#26406e",
  sky: "#64c3e8",
  teal: "#2aa69a",
  yellow: "#f6c945",
  orange: "#f08a2b",
  green: "#5fae4a",
  leaf: "#3f8f3d",
  leafLight: "#7cc855",
  pink: "#f27ba6",
  purple: "#9a6fd8",
  water: "#4fc4e0",
  black: "#26242b",
  glass: "#2f5f8a",
  glassLight: "#8fd0ee",
} as const;

export const FLOWERS = [PAL.red, PAL.pink, PAL.purple, PAL.yellow, PAL.white, PAL.orange] as const;
export const STRIPES: readonly [string, string][] = [
  [PAL.red, PAL.white],
  [PAL.blue, PAL.white],
  [PAL.teal, PAL.cream],
  [PAL.orange, PAL.cream],
  [PAL.green, PAL.white],
];

export const pick = <T>(rng: () => number, arr: readonly T[]): T => arr[Math.floor(rng() * arr.length) % arr.length];
export const range = (rng: () => number, a: number, b: number) => a + (b - a) * rng();

// ---------------------------------------------------------------- geometry

const tmpQ = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

/** Bevelled box, centred on x/z with its bottom at y (painted). */
export function rbox(w: number, h: number, d: number, hex: string, x = 0, y = 0, z = 0, r = 0.05): Geo {
  const rr = Math.max(0.005, Math.min(r, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001));
  const g = new RoundedBoxGeometry(w, h, d, 1, rr);
  return paint(at(prep(g), x, y + h / 2, z), hex);
}

/** Plain box, bottom at y (painted). */
export function pbox(w: number, h: number, d: number, hex: string, x = 0, y = 0, z = 0): Geo {
  return paint(at(new THREE.BoxGeometry(w, h, d), x, y + h / 2, z), hex);
}

/** Vertical cylinder with bottom at y (painted). */
export function pcyl(rTop: number, rBot: number, h: number, hex: string, x = 0, y = 0, z = 0, seg = 8): Geo {
  return paint(at(new THREE.CylinderGeometry(rTop, rBot, h, seg), x, y + h / 2, z), hex);
}

/** Sphere / ellipsoid centred at (x, y, z). */
export function pball(r: number, hex: string, x = 0, y = 0, z = 0, sy = 1, seg = 6): Geo {
  const g = new THREE.SphereGeometry(r, seg, Math.max(3, Math.round(seg * 0.7)));
  g.scale(1, sy, 1);
  return paint(at(g, x, y, z), hex);
}

/** Round rod between two points (painted). */
export function prod(a: THREE.Vector3Like, b: THREE.Vector3Like, r: number, hex: string, seg = 6): Geo {
  const va = new THREE.Vector3(a.x, a.y, a.z);
  const vb = new THREE.Vector3(b.x, b.y, b.z);
  const dir = vb.clone().sub(va);
  const len = dir.length();
  const g = new THREE.CylinderGeometry(r, r, len, seg);
  tmpQ.setFromUnitVectors(UP, dir.normalize());
  g.applyQuaternion(tmpQ);
  const m = va.add(vb).multiplyScalar(0.5);
  return paint(at(g, m.x, m.y, m.z), hex);
}

/** Square bar between two points (painted). */
export function pbar(a: THREE.Vector3Like, b: THREE.Vector3Like, w: number, hex: string, depth = w): Geo {
  const va = new THREE.Vector3(a.x, a.y, a.z);
  const vb = new THREE.Vector3(b.x, b.y, b.z);
  const dir = vb.clone().sub(va);
  const len = dir.length();
  const g = new THREE.BoxGeometry(w, len, depth);
  tmpQ.setFromUnitVectors(UP, dir.normalize());
  g.applyQuaternion(tmpQ);
  const m = va.add(vb).multiplyScalar(0.5);
  return paint(at(g, m.x, m.y, m.z), hex);
}

export const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Rotate a geometry about Y then translate (convenience for layouts). */
export function place(g: Geo, x: number, y: number, z: number, ry = 0, rx = 0, rz = 0): Geo {
  if (rx) g.rotateX(rx);
  if (rz) g.rotateZ(rz);
  if (ry) g.rotateY(ry);
  return at(g, x, y, z);
}

/** Merge a list of painted parts (alias kept short for builders). */
export const merge = (parts: Geo[]) => mergeParts(parts);

/** Little flower clump (leaf dome + coloured buds). */
export function flowerClump(rng: () => number, r: number, x: number, y: number, z: number, n = 4, colour?: string): Geo[] {
  const parts: Geo[] = [paint(at(new THREE.IcosahedronGeometry(r, 0).scale(1, 0.65, 1), x, y, z), PAL.leaf)];
  const col = colour ?? pick(rng, FLOWERS);
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2;
    const d = r * range(rng, 0.15, 0.7);
    parts.push(paint(at(new THREE.IcosahedronGeometry(r * 0.3, 0), x + Math.cos(a) * d, y + r * 0.5, z + Math.sin(a) * d), rng() < 0.8 ? col : pick(rng, FLOWERS)));
  }
  return parts;
}

/** Wood-grain / plank streaks via vertex colours along an axis. */
export function grain(geo: Geo, hexA: string, hexB: string, axis: "x" | "y" | "z" = "x", freq = 9): Geo {
  const a = new THREE.Color(hexA);
  const b = new THREE.Color(hexB);
  return paintBy(geo, (p, _n, out) => {
    const v = axis === "x" ? p.x : axis === "y" ? p.y : p.z;
    const o = axis === "x" ? p.y + p.z : p.x + p.z;
    out.copy(a).lerp(b, Math.sin(v * freq + Math.sin(o * 13) * 1.7) > 0.35 ? 1 : 0);
  });
}

// ---------------------------------------------------------------- materials

let vc: THREE.MeshToonMaterial | null = null;
/** The shared vertex-colour toon material every baked prop ends up in. */
export function bakedMaterial(): THREE.MeshToonMaterial {
  return (vc ??= toonVertexColors());
}

let vcGlow: THREE.MeshBasicMaterial | null = null;
/** Shared vertex-colour unlit material for glowing bits (lamps, windows). */
export function bakedGlowMaterial(): THREE.MeshBasicMaterial {
  if (!vcGlow) {
    vcGlow = glowMaterial("#ffffff");
    vcGlow.vertexColors = true;
  }
  return vcGlow;
}

// ---------------------------------------------------------------- wind

/**
 * Shared wind/time state for prop animation. `time` is advanced by an
 * always-on animated hook in placement (so props animate even without the
 * system), wind comes from `ctx.env.wind` via the props WorldSystem.
 */
export const PROP_ENV = {
  time: 0,
  windX: 0.8,
  windZ: 0.6,
  strength: 0.35,
  /** Integrated rotor angle (radians), advances faster in strong wind. */
  spin: 0,
};

export const PROP_UNIFORMS = {
  uPropTime: { value: 0 },
  /** xy = wind direction (world XZ), z = strength 0..1 */
  uPropWind: { value: new THREE.Vector3(0.8, 0.6, 0.35) },
};

let lastTime = -1;
/** Advance prop time + rotor spin. Safe to call several times per frame. */
export function tickPropTime(t: number) {
  if (t === lastTime) return;
  const dt = lastTime < 0 ? 0 : Math.min(0.1, Math.max(0, t - lastTime));
  lastTime = t;
  PROP_ENV.time = t;
  PROP_ENV.spin += dt * (0.25 + PROP_ENV.strength * 2.2);
  PROP_UNIFORMS.uPropTime.value = t;
}

export function setPropWind(x: number, z: number, strength: number) {
  const len = Math.hypot(x, z) || 1;
  PROP_ENV.windX = x / len;
  PROP_ENV.windZ = z / len;
  PROP_ENV.strength = strength;
  PROP_UNIFORMS.uPropWind.value.set(x / len, z / len, strength);
}

const SWAY_GLSL = /* glsl */ `
  {
    vec4 swW = modelMatrix * vec4(transformed, 1.0);
    float swW8 = sway.x;
    float swPh = sway.y + dot(swW.xz, vec2(0.37, 0.23));
    vec2 wd = uPropWind.xy;
    float st = uPropWind.z;
    vec2 pd = vec2(-wd.y, wd.x);
    float t = uPropTime;
    float fl = sin(t * (3.5 + st * 5.0) + swPh) + 0.45 * sin(t * (7.3 + st * 6.0) + swPh * 1.7);
    vec3 disp = vec3(wd.x, 0.0, wd.y) * swW8 * (0.06 + st * 0.35) * (0.8 + 0.2 * sin(t * 1.3 + swPh))
      + vec3(pd.x, 0.0, pd.y) * fl * swW8 * (0.05 + st * 0.16)
      + vec3(0.0, 1.0, 0.0) * sin(t * 2.7 + swPh * 1.3) * swW8 * (0.02 + st * 0.05);
    transformed += inverse(mat3(modelMatrix)) * disp;
  }
`;

let cloth: THREE.MeshToonMaterial | null = null;
/**
 * Vertex-coloured toon material whose vertices flutter in the wind,
 * weighted by the `sway` attribute (x = weight, y = phase). Survives baking.
 */
export function clothMaterial(): THREE.MeshToonMaterial {
  if (cloth) return cloth;
  cloth = toonVertexColors();
  cloth.side = THREE.DoubleSide;
  cloth.userData.bakeKeep = ["color", "sway"];
  addShaderPatch(cloth, {
    key: "prop-sway",
    apply(shader) {
      shader.uniforms.uPropTime = PROP_UNIFORMS.uPropTime;
      shader.uniforms.uPropWind = PROP_UNIFORMS.uPropWind;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nattribute vec2 sway;\nuniform float uPropTime;\nuniform vec3 uPropWind;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\n" + SWAY_GLSL);
    },
  });
  return cloth;
}

/** Attach a sway weight (from local position) + phase to a painted geometry. */
export function withSway(geo: Geo, weight: (p: THREE.Vector3) => number, phase = 0): Geo {
  const g = prep(geo);
  const pos = g.attributes.position;
  const arr = new Float32Array(pos.count * 2);
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    arr[i * 2] = Math.max(0, weight(p));
    arr[i * 2 + 1] = phase;
  }
  g.setAttribute("sway", new THREE.BufferAttribute(arr, 2));
  return g;
}

/** Merge cloth parts (all must carry `sway`). */
export function mergeCloth(parts: Geo[]): Geo {
  for (const p of parts) if (!p.attributes.sway) withSway(p, () => 0);
  const clean = parts.map((p) => {
    const g = prep(p);
    for (const name of Object.keys(g.attributes)) {
      if (!["position", "normal", "color", "sway"].includes(name)) g.deleteAttribute(name);
    }
    g.morphAttributes = {};
    return g;
  });
  const merged = mergeGeometries(clean, false);
  if (!merged) throw new Error("mergeCloth: incompatible geometries");
  resolveFlush(merged, rangesOf(clean));
  merged.computeBoundingSphere();
  return merged;
}

/** Mesh helper for static VC parts. */
export function vcMesh(geo: Geo, shadow = true): THREE.Mesh {
  const m = new THREE.Mesh(geo, bakedMaterial());
  m.castShadow = shadow;
  m.receiveShadow = true;
  return m;
}

export function clothMesh(geo: Geo): THREE.Mesh {
  const m = new THREE.Mesh(geo, clothMaterial());
  m.castShadow = false;
  m.receiveShadow = true;
  return m;
}

export function glowMesh(geo: Geo): THREE.Mesh {
  const m = new THREE.Mesh(geo, bakedGlowMaterial());
  m.castShadow = false;
  return m;
}

/** Geometry cache helper. */
const store = new Map<string, Geo>();
export function geoCache(key: string, make: () => Geo): Geo {
  let g = store.get(key);
  if (!g) {
    g = make();
    store.set(key, g);
  }
  return g;
}
