import * as THREE from "three";

/**
 * Key-light shadow conditioning, installed once (module scope, before any
 * program compiles) by the sky system.
 *
 * Shadows only come from props (the terrain receives but never casts), so a
 * slope turned towards the light's terminator — a steep road banking facing
 * away from the sun, or any ground at dusk — still catches every tuft, rock
 * and trunk shadow, stretched to tens of metres: the long straight light/dark
 * bands across hillsides. Real terrain would be self-shadowed there. We fade
 * a receiver's shadow out as N·L approaches grazing (the toon ramp already
 * shades those faces) and also near the edge of the shadow camera's box, so
 * the truncated ends of long shadows don't draw hard straight lines.
 */
const GRAZE_FADE = /* glsl */ `
		float shadowFade = smoothstep( 0.05, 0.24, dot( geometryNormal, directLight.direction ) );
		vec3 shadowUv = vDirectionalShadowCoord[ i ].xyz / vDirectionalShadowCoord[ i ].w;
		vec2 shadowEdge = min( shadowUv.xy, 1.0 - shadowUv.xy );
		shadowFade *= smoothstep( 0.0, 0.12, min( shadowEdge.x, shadowEdge.y ) );
		directLight.color *= ( directLight.visible && receiveShadow ) ? mix( 1.0, getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ), shadowFade ) : 1.0;`;

let installed = false;

export function installShadowConditioning() {
  if (installed) return;
  installed = true;
  const chunk = THREE.ShaderChunk.lights_fragment_begin;
  if (chunk.includes("shadowFade")) return; // already patched (dev hot reload)
  const target =
    "\t\tdirectLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;";
  if (!chunk.includes(target)) {
    if (process.env.NODE_ENV !== "production") console.warn("[atmosphere] shadow conditioning: three.js lights chunk changed; not installed");
    return;
  }
  THREE.ShaderChunk.lights_fragment_begin = chunk.replace(target, GRAZE_FADE);
}

const lightRot = new THREE.Matrix4();
const lightRotInv = new THREE.Matrix4();
const ORIGIN = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const NORTH = new THREE.Vector3(0, 0, 1);

/**
 * Snap a directional light's target to whole shadow-map texels in light space
 * so shadow edges don't crawl / shimmer as the camera moves. `texel` = world
 * metres per shadow-map texel.
 */
export function snapToShadowTexels(target: THREE.Vector3, lightDir: THREE.Vector3, texel: number) {
  lightRot.lookAt(ORIGIN, lightDir, Math.abs(lightDir.y) > 0.999 ? NORTH : UP);
  lightRotInv.copy(lightRot).invert();
  target.applyMatrix4(lightRotInv);
  target.x = Math.round(target.x / texel) * texel;
  target.y = Math.round(target.y / texel) * texel;
  target.applyMatrix4(lightRot);
  return target;
}
