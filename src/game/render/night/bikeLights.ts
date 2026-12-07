import * as THREE from "three";
import { addShaderPatch, setOutline } from "../toon";
import type { FrameContext, RiderSnapshot, SystemInit, WorldSystem } from "../systems";
import { additiveMaterial, createHaloBatch, ramp, smooth } from "./glow";
import { NL_BIKES, bikeLights } from "./lightField";

/**
 * Bike lamps for every rider (player and bots), switched on as daylight
 * falls: small lamp bodies with glowing lenses (front white, rear red, some
 * bots pulse), a lens flare / red glow halo, a soft additive beam cone and a
 * headlight pool on the road for the riders nearest the camera (light-field
 * spots — no THREE lights). Three draw calls in total; hidden by day.
 *
 * Mounts come from the rider view (`RiderSnapshot.lights`), derived from each
 * bike's anchors.
 */

const MAX_RIDERS = 48;
const VIEW_DISTANCE = 320;
/** Lights come on below this daylight (per-rider stagger ± STAGGER). */
const ON_DAYLIGHT = 0.35;
const STAGGER = 0.05;
const BEAM_LENGTH = 7;

function lampGeometry() {
  // Housing (paint 0) + lens on the +Z face (paint 1). Origin = lens centre.
  const housing = new THREE.BoxGeometry(0.044, 0.034, 0.06);
  housing.translate(0, 0, -0.031);
  const lens = new THREE.PlaneGeometry(0.036, 0.026);
  lens.translate(0, 0, 0.0012);
  const parts = [housing, lens].map((g, k) => {
    const out = g.index ? g.toNonIndexed() : g;
    const n = out.attributes.position.count;
    const color = new Float32Array(n * 3).fill(k ? 1 : 0.13);
    const paint = new Float32Array(n).fill(k);
    out.setAttribute("color", new THREE.BufferAttribute(color, 3));
    out.setAttribute("paint", new THREE.BufferAttribute(paint, 1));
    out.deleteAttribute("uv");
    return out;
  });
  const merged = new THREE.BufferGeometry();
  for (const name of ["position", "normal", "color", "paint"]) {
    const arrays = parts.map((p) => p.getAttribute(name).array as Float32Array);
    const size = parts[0].getAttribute(name).itemSize;
    const all = new Float32Array(arrays.reduce((a, b) => a + b.length, 0));
    let o = 0;
    for (const a of arrays) {
      all.set(a, o);
      o += a.length;
    }
    merged.setAttribute(name, new THREE.BufferAttribute(all, size));
  }
  return merged;
}

function beamGeometry() {
  // Elliptic open cone along +Z: wider than tall. uv.y = 0 at the lamp .. 1 at the end.
  const radial = 14;
  const rings = 5;
  const pos: number[] = [];
  const nrm: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const hx = Math.tan(0.24);
  const hy = Math.tan(0.11);
  for (let r = 0; r <= rings; r += 1) {
    const t = r / rings;
    const z = 0.03 + t * BEAM_LENGTH;
    for (let a = 0; a <= radial; a += 1) {
      const th = (a / radial) * Math.PI * 2;
      const c = Math.cos(th);
      const s = Math.sin(th);
      pos.push(c * (0.018 + hx * z), s * (0.012 + hy * z), z);
      const n = new THREE.Vector3(c / hx, s / hy, -1).normalize();
      nrm.push(n.x, n.y, n.z);
      uv.push(a / radial, t);
    }
  }
  for (let r = 0; r < rings; r += 1) {
    for (let a = 0; a < radial; a += 1) {
      const i = r * (radial + 1) + a;
      const j = i + radial + 1;
      idx.push(i, j, i + 1, i + 1, j, j + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

const BEAM_VERT = /* glsl */ `
  varying float vT;
  varying float vFace;
  varying vec3 vCol;
  void main() {
    vT = uv.y;
    vCol = instanceColor;
    vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    vec3 n = normalize(normalMatrix * mat3(instanceMatrix) * normal);
    vec3 v = normalize(-mv.xyz);
    vFace = abs(dot(n, v));
    // Forward scattering: faint from behind the rider, strongest looking into the lamp.
    vec3 axis = normalize(normalMatrix * mat3(instanceMatrix) * vec3(0.0, 0.0, 1.0));
    vFace *= 0.12 + 0.88 * (1.0 - smoothstep(-0.3, 0.95, -dot(axis, v)));
    gl_Position = projectionMatrix * mv;
  }
`;

const BEAM_FRAG = /* glsl */ `
  varying float vT;
  varying float vFace;
  varying vec3 vCol;
  void main() {
    float t = clamp(vT, 0.0, 1.0);
    float along = smoothstep(0.0, 0.06, t) * pow(1.0 - t, 1.7);
    float body = pow(clamp(vFace, 0.0, 1.0), 1.4);
    gl_FragColor = vec4(vCol * along * body, 0.0);
  }
`;

const tmpM = new THREE.Matrix4();
const tmpC = new THREE.Color();

export function createBikeLightSystem(init: SystemInit): WorldSystem {
  void init;
  const root = new THREE.Group();
  root.name = "night-bike-lights";

  // Lamp bodies: unlit, vertex colour × (instance colour on the lens only).
  const bodyMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  setOutline(bodyMat, { thickness: 0 });
  addShaderPatch(bodyMat, {
    key: "bike-lamp-lens",
    apply(shader) {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float paint;")
        .replace(
          "#include <color_vertex>",
          THREE.ShaderChunk.color_vertex.replace("vColor.rgb *= instanceColor.rgb;", "vColor.rgb *= mix(vec3(1.0), instanceColor.rgb, paint);")
        );
    },
  });
  const bodies = new THREE.InstancedMesh(lampGeometry(), bodyMat, MAX_RIDERS * 2);
  bodies.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  bodies.setColorAt(0, tmpC.setRGB(1, 1, 1));
  bodies.instanceColor!.setUsage(THREE.DynamicDrawUsage);
  bodies.frustumCulled = false;
  bodies.count = 0;
  bodies.name = "bike-lamps";
  root.add(bodies);

  const beamMat = additiveMaterial({ vertexShader: BEAM_VERT, fragmentShader: BEAM_FRAG, side: THREE.DoubleSide });
  const beams = new THREE.InstancedMesh(beamGeometry(), beamMat, MAX_RIDERS);
  beams.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  beams.setColorAt(0, tmpC.setRGB(0, 0, 0));
  beams.instanceColor!.setUsage(THREE.DynamicDrawUsage);
  beams.frustumCulled = false;
  beams.count = 0;
  beams.renderOrder = 2;
  beams.name = "bike-beams";
  root.add(beams);

  const halos = createHaloBatch(MAX_RIDERS * 2, "bike-lamp-halos", VIEW_DISTANCE, 2.2);
  root.add(halos.mesh);

  // Riders nearest the camera get a road pool (light-field spot).
  const near: RiderSnapshot[] = [];
  const nearD: number[] = [];
  let wasOn = true;

  return {
    name: "night-bike-lights",
    object: root,
    update(ctx: FrameContext) {
      const dl = ctx.env.daylight;
      const on = dl < ON_DAYLIGHT + STAGGER;
      root.visible = on;
      if (!on) {
        if (wasOn) {
          bikeLights.begin();
          bikeLights.end();
          wasOn = false;
        }
        return;
      }
      wasOn = true;
      const haze = Math.min(1, ctx.env.mist + ctx.env.rain * 0.8);
      const boost = 1 + 0.3 * haze;
      const cam = ctx.cameraPosition;
      const t = ctx.time;
      let nb = 0;
      let nh = 0;
      let nBeam = 0;
      near.length = 0;
      nearD.length = 0;

      for (const r of ctx.riders) {
        const L = r.lights;
        if (!L || nb >= MAX_RIDERS * 2) continue;
        const f = L.front.elements;
        const dx = f[12] - cam.x;
        const dz = f[14] - cam.z;
        const d2 = dx * dx + dz * dz;
        if (d2 > VIEW_DISTANCE * VIEW_DISTANCE) continue;
        const k = ramp(ON_DAYLIGHT + (L.seed - 0.5) * 2 * STAGGER - dl, 0, 0.12);
        const pulse = L.pulse ? 0.2 + 0.8 * Math.pow(0.5 + 0.5 * Math.sin(t * 5 + L.seed * 40), 2) : 1;

        // Bodies (scaled per bike class).
        tmpM.makeScale(L.size, L.size, L.size);
        bodies.setMatrixAt(nb, tmpM.premultiply(L.front));
        bodies.setColorAt(nb++, tmpC.setRGB(0.45 + 5 * k, 0.45 + 4.8 * k, 0.42 + 4.4 * k));
        tmpM.makeScale(L.size * 0.85, L.size * 0.85, L.size * 0.7);
        bodies.setMatrixAt(nb, tmpM.premultiply(L.rear));
        const rk = k * pulse;
        bodies.setColorAt(nb++, tmpC.setRGB(0.35 + 4.5 * rk, 0.03 + 0.25 * rk, 0.03 + 0.2 * rk));
        if (k <= 0) continue;

        // Halos: white lens flare in front, soft red glow behind.
        const r_ = L.rear.elements;
        halos.center.setXYZ(nh, f[12] + f[8] * 0.03, f[13] + f[9] * 0.03, f[14] + f[10] * 0.03);
        const fh = k * boost * 0.9;
        halos.color.setXYZ(nh, fh, fh * 0.97, fh * 0.9);
        halos.size.setXY(nh++, 0.22 * L.size, 0.25);
        halos.center.setXYZ(nh, r_[12] + r_[8] * 0.03, r_[13] + r_[9] * 0.03, r_[14] + r_[10] * 0.03);
        const rh = rk * boost * 0.85;
        halos.color.setXYZ(nh, rh, rh * 0.06, rh * 0.05);
        halos.size.setXY(nh++, 0.2 * L.size, 0.12);

        // Beam cone.
        beams.setMatrixAt(nBeam, L.front);
        const bk = k * (0.035 + 0.09 * haze) * L.size;
        beams.setColorAt(nBeam++, tmpC.setRGB(bk, bk * 0.97, bk * 0.88));

        // Keep the NL_BIKES nearest (focus always first).
        const key = r === ctx.focus ? -1 : d2;
        let j = near.length;
        if (j < NL_BIKES + 1) {
          near.push(r);
          nearD.push(key);
        } else if (key < nearD[j - 1]) j -= 1;
        else continue;
        while (j > 0 && nearD[j - 1] > key) {
          near[j] = near[j - 1];
          nearD[j] = nearD[j - 1];
          j -= 1;
        }
        near[j] = r;
        nearD[j] = key;
      }

      bodies.count = nb;
      bodies.instanceMatrix.needsUpdate = true;
      bodies.instanceColor!.needsUpdate = true;
      beams.count = nBeam;
      beams.instanceMatrix.needsUpdate = true;
      beams.instanceColor!.needsUpdate = true;
      halos.geometry.instanceCount = nh;
      halos.center.needsUpdate = true;
      halos.color.needsUpdate = true;
      halos.size.needsUpdate = true;

      // Pools fade with distance relative to the first rider left out, so a
      // rider entering / leaving the nearest set does so at ~zero weight.
      bikeLights.begin();
      const cut = Math.min(VIEW_DISTANCE, near.length > NL_BIKES ? Math.sqrt(nearD[NL_BIKES]) : VIEW_DISTANCE);
      for (let j = 0; j < Math.min(near.length, NL_BIKES); j += 1) {
        const r = near[j];
        const L = r.lights!;
        const w = nearD[j] < 0 ? 1 : 1 - smooth(ramp(Math.sqrt(nearD[j]), cut * 0.5, cut));
        if (w <= 0.002) continue;
        const f = L.front.elements;
        const k = ramp(ON_DAYLIGHT + (L.seed - 0.5) * 2 * STAGGER - dl, 0, 0.12);
        const s = 1 / Math.hypot(f[8], f[9], f[10]);
        const p = 3.2 * k * w * boost * Math.min(1.2, L.size);
        bikeLights.pushSpot(f[12], f[13], f[14], 17, p, p * 0.96, p * 0.86, f[8] * s, f[9] * s, f[10] * s, Math.cos(0.42));
      }
      bikeLights.end();
    },
    dispose() {
      bodies.geometry.dispose();
      bodyMat.dispose();
      beams.geometry.dispose();
      beamMat.dispose();
      halos.geometry.dispose();
      halos.material.dispose();
    },
  };
}
