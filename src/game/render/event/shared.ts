import * as THREE from "three";
import { addShaderPatch } from "../toon";

/**
 * State shared by the race-day dressing: one clock uniform (advanced by the
 * event systems each frame) so static scenery — arches, bunting, flags — can
 * animate in the vertex shader without per-object JS work.
 */
export const EVENT_UNIFORMS = {
  uEventTime: { value: 0 },
  /** 0.4 .. 1.6, follows env.wind.strength. */
  uEventWind: { value: 1 },
};

/**
 * Cloth wave: vertices carry `aWave` (xyz = displacement direction * amplitude,
 * w = phase). Displacement = aWave.xyz * sin(time * speed + phase) * wind.
 * Set the amplitude to 0 on attached edges (poles, strings).
 */
export function addWavePatch(material: THREE.Material, speed = 5) {
  return addShaderPatch(material, {
    key: `event-wave-${speed}`,
    apply(shader) {
      shader.uniforms.uEventTime = EVENT_UNIFORMS.uEventTime;
      shader.uniforms.uEventWind = EVENT_UNIFORMS.uEventWind;
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          "#include <common>\nattribute vec4 aWave;\nuniform float uEventTime;\nuniform float uEventWind;"
        )
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
          float wv = uEventTime * ${speed.toFixed(2)} * (0.7 + 0.3 * uEventWind) + aWave.w;
          transformed += aWave.xyz * (sin(wv) + 0.35 * sin(wv * 2.3 + 1.7)) * uEventWind;`
        );
    },
  });
}

/** Attach a zero `aWave` attribute (for merged geometry parts that don't wave). */
export function withWave(g: THREE.BufferGeometry, fn?: (x: number, y: number, z: number, i: number) => [number, number, number, number]) {
  const pos = g.attributes.position;
  const arr = new Float32Array(pos.count * 4);
  if (fn) {
    for (let i = 0; i < pos.count; i += 1) {
      const w = fn(pos.getX(i), pos.getY(i), pos.getZ(i), i);
      arr.set(w, i * 4);
    }
  }
  g.setAttribute("aWave", new THREE.BufferAttribute(arr, 4));
  return g;
}

/** Bake a flat colour into a geometry's `color` attribute. */
export function paint(g: THREE.BufferGeometry, hex: string | THREE.Color) {
  const c = hex instanceof THREE.Color ? hex : new THREE.Color(hex);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 1) arr.set([c.r, c.g, c.b], i * 3);
  g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
  return g;
}

/** Non-indexed copy with only position/normal/color(/aWave/uv) so merges line up. */
export function clean(g: THREE.BufferGeometry, keep: string[] = ["position", "normal", "color", "aWave"]) {
  const out = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(out.attributes)) if (!keep.includes(name)) out.deleteAttribute(name);
  return out;
}

/** Hype level (0..1) shared by crowds: spikes on focus-rider achievements, decays. */
export const hype = { value: 0, origin: new THREE.Vector3() };
