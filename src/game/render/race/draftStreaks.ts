import * as THREE from "three";
import { createRng, smoothstep } from "../../core/math";
import type { SystemInit, WorldSystem } from "../systems";
import { addShaderPatch, glowMaterial } from "../toon";

const STREAKS = 22;
const SEGMENTS = 8;

/**
 * Draft indicator: faint wind ribbons streaming round your rider when you're
 * sitting in a slipstream (> 15% saving). Vertex-animated, one draw call.
 */
export function createDraftStreaksSystem(init: SystemInit): WorldSystem {
  void init;
  const rng = createRng(1515);
  const perStreak = (SEGMENTS + 1) * 2;
  const pos = new Float32Array(STREAKS * perStreak * 3);
  const base = new Float32Array(STREAKS * perStreak * 2);
  const seed = new Float32Array(STREAKS * perStreak);
  const index: number[] = [];
  for (let i = 0; i < STREAKS; i += 1) {
    // Points on an ellipse hugging the rider's silhouette (x: side, y: up).
    const a = (i / STREAKS) * Math.PI * 1.1 - Math.PI * 0.05 + (rng() - 0.5) * 0.15;
    const bx = Math.cos(a) * (0.55 + rng() * 0.35);
    const by = 0.25 + Math.sin(a) * (1.25 + rng() * 0.3);
    const s = rng();
    for (let k = 0; k <= SEGMENTS; k += 1) {
      for (let side = 0; side < 2; side += 1) {
        const v = i * perStreak + k * 2 + side;
        pos[v * 3] = k / SEGMENTS;
        pos[v * 3 + 1] = side * 2 - 1;
        base[v * 2] = bx;
        base[v * 2 + 1] = by;
        seed[v] = s;
      }
      if (k < SEGMENTS) {
        const b = i * perStreak + k * 2;
        index.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute("aBase", new THREE.BufferAttribute(base, 2));
  geometry.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
  geometry.setIndex(index);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 6);

  const material = glowMaterial("#e6f6ff");
  material.transparent = true;
  material.depthWrite = false;
  material.fog = false;
  material.side = THREE.DoubleSide;
  const uniforms = { uTime: { value: 0 }, uAlpha: { value: 0 } };
  addShaderPatch(material, {
    key: "race-draftstreaks",
    apply(shader) {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          `#include <common>
attribute vec2 aBase;
attribute float aSeed;
uniform float uTime;
uniform float uAlpha;
varying float vAlpha;`
        )
        .replace(
          "#include <project_vertex>",
          `float t = fract(uTime * (0.9 + aSeed * 0.8) + aSeed * 17.0);
float len = 1.4 + aSeed * 1.2;
float z = mix(3.2, -4.5, t) + (0.5 - position.x) * len;
// Air bulges out around the body and closes in behind it.
float bulge = 1.0 + 0.45 * exp(-(z - 0.3) * (z - 0.3) * 0.7);
vec3 p = vec3(aBase.x * bulge, max(0.15, aBase.y * (0.85 + 0.15 * bulge)), z);
vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
vec3 tdir = (modelViewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz;
vec2 side = normalize(vec2(-tdir.y, tdir.x) + vec2(1e-4, 0.0));
mvPosition.xy += side * position.y * 0.016;
gl_Position = projectionMatrix * mvPosition;
float along = position.x;
vAlpha = uAlpha * sin(t * 3.14159) * sin(along * 3.14159) * (0.5 + 0.5 * aSeed);`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace("void main() {", "varying float vAlpha;\nvoid main() {")
        .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.a *= vAlpha;");
    },
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "race-draftstreaks";
  mesh.renderOrder = 10;
  mesh.visible = false;
  let alpha = 0;

  return {
    name: "race-draftstreaks",
    object: mesh,
    update(ctx) {
      const f = ctx.focus;
      const target = f ? smoothstep(0.15, 0.28, f.state.draft) * 0.42 : 0;
      alpha += (target - alpha) * Math.min(1, ctx.dt * 2.5);
      mesh.visible = !!f && alpha > 0.01;
      if (!mesh.visible || !f) return;
      mesh.position.copy(f.position);
      mesh.rotation.set(0, f.heading, 0);
      uniforms.uAlpha.value = alpha;
      uniforms.uTime.value = ctx.time;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
