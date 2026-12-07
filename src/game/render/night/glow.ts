import * as THREE from "three";

/**
 * Additive glow materials for night lighting (halos, beams, lit windows).
 * Colour adds; destination alpha (the post pipeline's ink mask) is kept, and
 * nothing writes depth, so glows never get inked or ink anything.
 */
export function additiveMaterial(params: THREE.ShaderMaterialParameters): THREE.ShaderMaterial {
  const m = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    toneMapped: false,
    fog: false,
    ...params,
  });
  m.blending = THREE.CustomBlending;
  m.blendEquation = THREE.AddEquation;
  m.blendSrc = THREE.OneFactor;
  m.blendDst = THREE.OneFactor;
  m.blendSrcAlpha = THREE.ZeroFactor;
  m.blendDstAlpha = THREE.OneFactor;
  m.userData.outlineParameters = { thickness: 0, visible: false };
  return m;
}

/** Linear 0..1 ramp of `x` between a and b. */
export const ramp = (x: number, a: number, b: number) => Math.min(1, Math.max(0, (x - a) / (b - a)));

/** Smoothstep of a 0..1 value. */
export const smooth = (t: number) => t * t * (3 - 2 * t);

/** Camera-facing soft halos (one draw): per instance a world centre, a colour × intensity and a size. */
export type HaloBatch = {
  mesh: THREE.Mesh;
  geometry: THREE.InstancedBufferGeometry;
  material: THREE.ShaderMaterial;
  /** xyz centre per instance. */
  center: THREE.InstancedBufferAttribute;
  /** rgb colour × intensity per instance. */
  color: THREE.InstancedBufferAttribute;
  /** x = size (m), y = pull towards the camera (m). */
  size: THREE.InstancedBufferAttribute;
};

const HALO_VERT = /* glsl */ `
  attribute vec3 aCenter;
  attribute vec3 aColor;
  attribute vec2 aSize;
  uniform float uScale;
  uniform float uFar;
  varying vec2 vUv;
  varying vec3 vCol;
  void main() {
    vUv = position.xy;
    vec4 mv = viewMatrix * vec4(aCenter, 1.0);
    float dist = length(mv.xyz);
    vCol = aColor * (1.0 - smoothstep(uFar * 0.7, uFar, dist));
    if (dot(vCol, vCol) < 1e-6) { gl_Position = vec4(0.0, 0.0, -2.0, 1.0); return; }
    // Pull towards the camera so the lantern / lamp body doesn't clip it.
    mv.xyz += normalize(-mv.xyz) * min(aSize.y, dist * 0.5);
    // Never shrink below ~2 px worth of size at distance (keeps far lamps twinkling).
    float s = aSize.x * uScale * max(1.0, dist * 0.004 / max(aSize.x, 1e-3));
    mv.xy += position.xy * s;
    gl_Position = projectionMatrix * mv;
  }
`;

const HALO_FRAG = /* glsl */ `
  uniform float uCore;
  varying vec2 vUv;
  varying vec3 vCol;
  void main() {
    float r2 = dot(vUv, vUv);
    if (r2 > 1.0) discard;
    float g = exp(-r2 * 5.0) * (1.0 - r2) + uCore * exp(-r2 * 60.0);
    gl_FragColor = vec4(vCol * g, 0.0);
  }
`;

export function createHaloBatch(capacity: number, name: string, far = 400, core = 1.5): HaloBatch {
  const geometry = new THREE.InstancedBufferGeometry();
  const quad = new THREE.PlaneGeometry(2, 2);
  geometry.index = quad.index;
  geometry.setAttribute("position", quad.attributes.position);
  const center = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  const color = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  const size = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 2), 2);
  center.setUsage(THREE.DynamicDrawUsage);
  color.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("aCenter", center);
  geometry.setAttribute("aColor", color);
  geometry.setAttribute("aSize", size);
  geometry.instanceCount = 0;
  const material = additiveMaterial({
    vertexShader: HALO_VERT,
    fragmentShader: HALO_FRAG,
    uniforms: { uScale: { value: 1 }, uFar: { value: far }, uCore: { value: core } },
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return { mesh, geometry, material, center, color, size };
}
