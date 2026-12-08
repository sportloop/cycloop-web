import * as THREE from "three";
import { ATMO_UNIFORMS } from "../../atmosphere/uniforms";
import { additiveMaterial } from "../../night/glow";

/**
 * Lit windows at night, self-contained version of the village overlay in
 * `render/night/streetLights.ts` (same shader look: soft inner glow,
 * curtained sides, ~30% of houses dark, some TV-blue). It is driven by the
 * shared `atmoGlow` uniform (1 by day → 3.2 at night, set by the sky
 * system), so it switches on with the world's dusk without needing a
 * system hook. One draw call per kit; hidden in the vertex shader by day.
 */

export type WindowQuad = {
  /** Centre of the glass (world). */
  x: number;
  y: number;
  z: number;
  /** Yaw of the wall: the window faces (sin yaw, 0, cos yaw). */
  yaw: number;
  w: number;
  h: number;
  kind: "window" | "shop" | "church" | "lantern";
  /** Stable 0..1 per building (decides dark / warm / blue). */
  seed: number;
  /** Optional arched top (church / castle windows). */
  arched?: boolean;
};

const VERT = /* glsl */ `
  attribute vec3 aWin;
  uniform float atmoGlow;
  varying vec2 vUv;
  varying vec3 vCol;
  varying float vOn;
  varying float vArch;
  void main() {
    vUv = uv;
    vCol = color;
    vArch = aWin.y;
    // atmoGlow = 1 + 2.2 * smoothstep(0.15, 0.8, night)
    float night = clamp((atmoGlow - 1.0) / 2.2, 0.0, 1.0);
    vOn = smoothstep(aWin.x, aWin.x + 0.12, night);
    if (vOn <= 0.0) { gl_Position = vec4(0.0, 0.0, -2.0, 1.0); return; }
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAG = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vCol;
  varying float vOn;
  varying float vArch;
  void main() {
    if (vArch > 0.5) {
      // Round-headed: discard outside the arch (top half-circle of the quad width).
      float r = 0.5;
      float cy = 1.0 - r * vArch;
      if (vUv.y > cy) {
        vec2 q = vec2((vUv.x - 0.5) / r, (vUv.y - cy) / (r * vArch));
        if (dot(q, q) > 1.0) discard;
      }
    }
    float e = min(vUv.x, 1.0 - vUv.x);
    float side = smoothstep(0.0, 0.22, e);
    float k = mix(0.55, 1.0, side) * (0.85 + 0.25 * (1.0 - vUv.y));
    gl_FragColor = vec4(vCol * k * vOn, 0.92 * vOn);
  }
`;

const hash = (i: number, s: number) => ((((Math.sin(i * 12.9898 + s * 78.233) * 43758.5453) % 1) + 1) % 1);

export function buildWindowGlow(wins: WindowQuad[], name = "kit-night-windows"): THREE.Mesh | null {
  if (!wins.length) return null;
  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const aw: number[] = [];
  const index: number[] = [];
  const c = new THREE.Color();
  wins.forEach((w, i) => {
    const h = hash(i, w.seed);
    let threshold: number;
    let out = 0.03;
    if (w.kind === "shop") {
      c.setRGB(1.0, 0.74, 0.42).multiplyScalar(1.25);
      threshold = 0.12 + h * 0.1;
    } else if (w.kind === "church") {
      // Stained glass: warm amber with a few rose / blue panes.
      const t = (w.seed * 5.3 + i * 0.37) % 1;
      if (t < 0.2) c.setRGB(0.95, 0.45, 0.6);
      else if (t < 0.35) c.setRGB(0.5, 0.6, 1.0);
      else c.setRGB(1.0, 0.7, 0.32);
      c.multiplyScalar(1.1);
      threshold = 0.2;
    } else if (w.kind === "lantern") {
      c.setRGB(1.0, 0.78, 0.45).multiplyScalar(2.2);
      threshold = 0.1;
      out = 0.06;
    } else {
      if (h < 0.3) return;
      const tone = (h * 7.31) % 1;
      if (tone < 0.08) c.setRGB(0.42, 0.6, 1.0).multiplyScalar(0.75);
      else if (tone < 0.55) c.setRGB(1.0, 0.56, 0.22).multiplyScalar(1.05);
      else c.setRGB(1.0, 0.72, 0.36).multiplyScalar(0.95);
      threshold = 0.1 + ((h * 3.7) % 1) * 0.45;
    }
    const rx = Math.cos(w.yaw);
    const rz = -Math.sin(w.yaw);
    const nx = Math.sin(w.yaw);
    const nz = Math.cos(w.yaw);
    const base = pos.length / 3;
    const arch = w.arched ? Math.min(1, w.w / w.h) : 0;
    for (const [sx, sy] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      pos.push(w.x + rx * sx * w.w * 0.5 + nx * out, w.y + sy * w.h * 0.5, w.z + rz * sx * w.w * 0.5 + nz * out);
      uv.push((sx + 1) / 2, (sy + 1) / 2);
      col.push(c.r, c.g, c.b);
      aw.push(threshold, arch, 0);
    }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });
  if (!index.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("aWin", new THREE.Float32BufferAttribute(aw, 3));
  g.setIndex(index);
  g.computeBoundingSphere();
  const material = additiveMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: { atmoGlow: ATMO_UNIFORMS.atmoGlow },
    vertexColors: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  material.blendDst = THREE.OneMinusSrcAlphaFactor;
  const mesh = new THREE.Mesh(g, material);
  mesh.name = name;
  mesh.renderOrder = 2;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return mesh;
}
