import * as THREE from "three";
import { getChimneys } from "../structures";
import type { SystemFactory, WorldSystem } from "../systems";
import { addShaderPatch, toonMaterial } from "../toon";
import { PROP_UNIFORMS, setPropWind, tickPropTime } from "./kit";

/**
 * Prop systems: feeds wind + clock into the shared prop uniforms (cloth
 * flutter, rotor speed) and draws chimney smoke as one instanced mesh whose
 * puffs are animated entirely in the vertex shader.
 */

function createPropWindSystem(): WorldSystem {
  return {
    name: "prop-wind",
    object: new THREE.Group(),
    update(ctx) {
      setPropWind(ctx.env.wind.x, ctx.env.wind.z, ctx.env.wind.strength);
      tickPropTime(ctx.time);
    },
  };
}

const PUFFS = 6;

function createSmokeSystem(init: Parameters<SystemFactory>[0]): WorldSystem | null {
  const chimneys = getChimneys(init.world);
  if (!chimneys.length) return null;
  // Not every chimney smokes.
  const active = chimneys.filter((_, i) => (i * 7919) % 5 < 3);
  const count = active.length * PUFFS;
  const geo = new THREE.InstancedBufferGeometry();
  const base = new THREE.IcosahedronGeometry(0.5, 1);
  geo.index = base.index;
  geo.setAttribute("position", base.attributes.position);
  geo.setAttribute("normal", base.attributes.normal);
  const data = new Float32Array(count * 4);
  let cx = 0;
  let cz = 0;
  active.forEach((c, i) => {
    cx += c.x / active.length;
    cz += c.z / active.length;
    const seed = (i * 0.618) % 1;
    for (let k = 0; k < PUFFS; k++) data.set([c.x, c.y, c.z, (k / PUFFS + seed) % 1], (i * PUFFS + k) * 4);
  });
  geo.setAttribute("aPuff", new THREE.InstancedBufferAttribute(data, 4));
  geo.instanceCount = count;

  const mat = toonMaterial({ color: "#f3f1ee", transparent: true, opacity: 0.92, depthWrite: false });
  addShaderPatch(mat, {
    key: "prop-smoke",
    apply(shader) {
      shader.uniforms.uPropTime = PROP_UNIFORMS.uPropTime;
      shader.uniforms.uPropWind = PROP_UNIFORMS.uPropWind;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nattribute vec4 aPuff;\nuniform float uPropTime;\nuniform vec3 uPropWind;")
        .replace(
          "#include <begin_vertex>",
          /* glsl */ `#include <begin_vertex>
          {
            float life = fract(uPropTime * 0.16 + aPuff.w);
            float st = uPropWind.z;
            float grow = mix(0.35, 1.7, sqrt(life)) * (1.0 - smoothstep(0.7, 1.0, life));
            vec3 drift = vec3(uPropWind.x, 0.0, uPropWind.y) * (1.5 + st * 9.0) * life * life;
            vec3 wob = vec3(sin(life * 9.0 + aPuff.w * 40.0), 0.0, cos(life * 7.0 + aPuff.w * 31.0)) * 0.35 * life;
            transformed = transformed * grow + aPuff.xyz + vec3(0.0, life * (6.0 - st * 3.0), 0.0) + drift + wob;
          }`
        );
    },
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.name = "prop-smoke";
  return {
    name: "prop-smoke",
    object: mesh,
    update(ctx) {
      const p = ctx.cameraPosition;
      mesh.visible = (p.x - cx) ** 2 + (p.z - cz) ** 2 < 900 * 900 && ctx.env.rain < 0.6;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

/** Factories for the props area (wire into systemRegistry). */
export function createPropSystems(): SystemFactory[] {
  return [() => createPropWindSystem(), (init) => createSmokeSystem(init)];
}
