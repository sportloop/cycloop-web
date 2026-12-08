import * as THREE from "three";
import { bakedMaterial } from "../props/kit";
import { LAMP_HEADS, plannedStreetLamps } from "../props/streetlamps";
import { villageWindows } from "../structures";
import type { FrameContext, SystemInit, WorldSystem } from "../systems";
import { additiveMaterial, createHaloBatch, ramp, smooth } from "./glow";
import { NL_LAMPS, applyNightLight, lampLights } from "./lightField";

/**
 * Street lighting at night: warm pools under every street / farm lamp (light
 * field, see `lightField.ts`), soft halos around the lanterns (stronger in
 * mist / rain), lit house windows and a static light spill on the wall and
 * ground around each door lamp. The lamp posts
 * themselves are baked props (`props/streetlamps.ts`); their lanterns use the
 * shared glow material, which the atmosphere already brightens into bloom.
 * Lamps switch on one by one at dusk (per-lamp photocell threshold).
 */

type Placed = { id: string; x: number; y: number; z: number; yaw: number };

/** Night factor (1 - daylight) below which nothing is drawn. */
const ON_FROM = 0.3;
const POOL_FAR = 170;
const WARM = new THREE.Color(1.0, 0.64, 0.32);

function lampSources(init: SystemInit): Placed[] {
  const props = init.scene.getObjectByName("props");
  const placed = props?.userData.placed as Placed[] | undefined;
  if (placed) return placed.filter((p) => p.id in LAMP_HEADS);
  // No baked props (tests / previews): fall back to the plan.
  return plannedStreetLamps(init.world).map((p) => ({ ...p, y: init.world.heightAt(p.x, p.z) }));
}

const WIN_VERT = /* glsl */ `
  attribute vec3 aWin;
  varying vec2 vUv;
  varying vec3 vCol;
  varying float vOn;
  varying float vKind;
  uniform float uNight;
  void main() {
    vUv = uv;
    vCol = color;
    vKind = aWin.y;
    vOn = smoothstep(aWin.x, aWin.x + 0.08, uNight);
    if (vOn <= 0.0) { gl_Position = vec4(0.0, 0.0, -2.0, 1.0); return; }
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const WIN_FRAG = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vCol;
  varying float vOn;
  varying float vKind;
  void main() {
    if (vKind > 0.5) {
      // Door-lamp spill (uv = offset from the light / its radius): additive.
      float r2 = dot(vUv, vUv);
      if (r2 >= 1.0) discard;
      float f = (1.0 - r2) * (1.0 - r2);
      gl_FragColor = vec4(vCol * f * vOn, 0.0);
      return;
    }
    // Soft inner glow: brighter low centre (lamp inside), curtains darker at the sides.
    float e = min(vUv.x, 1.0 - vUv.x);
    float side = smoothstep(0.0, 0.22, e);
    float k = mix(0.55, 1.0, side) * (0.85 + 0.25 * (1.0 - vUv.y));
    // Premultiplied over the glass: lit windows replace it rather than wash it out.
    gl_FragColor = vec4(vCol * k * vOn, 0.92 * vOn);
  }
`;

function buildWindows(init: SystemInit) {
  const wins = villageWindows(init.world);
  if (!wins.length) return null;
  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const win: number[] = [];
  const index: number[] = [];
  const c = new THREE.Color();
  const right = new THREE.Vector3();
  const normal = new THREE.Vector3();
  // Door-lamp light spill: a radial warm wash on the facade around the lamp
  // and a pool on the ground in front of the door. Static (no light-field
  // slots), so it is there at any distance instead of switching on nearby.
  const SPILL = new THREE.Color(1.0, 0.62, 0.3);
  const quad = (pts: number[][], uvs: number[][], k: number, threshold: number) => {
    const base = pos.length / 3;
    pts.forEach((q, j) => {
      pos.push(q[0], q[1], q[2]);
      uv.push(uvs[j][0], uvs[j][1]);
      col.push(SPILL.r * k, SPILL.g * k, SPILL.b * k);
      win.push(threshold, 1, 0);
    });
    index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  const spill = (w: (typeof wins)[number], threshold: number) => {
    const rx = Math.cos(w.rot);
    const rz = -Math.sin(w.rot);
    const nx = Math.sin(w.rot);
    const nz = Math.cos(w.rot);
    const corners = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    // Wall: centred on the lamp, just proud of the facade (lamp sits 0.15 m out).
    const RW = 2.4;
    const wo = -0.13;
    quad(
      corners.map(([a, b]) => [w.x + rx * a * RW + nx * wo, w.y + b * RW, w.z + rz * a * RW + nz * wo]),
      corners,
      0.6,
      threshold
    );
    // Ground: centred ~1 m out from the wall below the lamp (2.1 m up); a
    // small grid draped on the terrain (never below the house base).
    const RG = 3.4;
    const N = 4;
    const base = w.y - 2.11;
    const cx = w.x + nx * 0.9;
    const cz = w.z + nz * 0.9;
    const b0 = pos.length / 3;
    for (let j = 0; j <= N; j += 1) {
      for (let i = 0; i <= N; i += 1) {
        const a = (i / N) * 2 - 1;
        const b = (j / N) * 2 - 1;
        const x = cx + rx * a * RG + nx * b * RG;
        const z = cz + rz * a * RG + nz * b * RG;
        pos.push(x, Math.max(base, init.world.heightAt(x, z)) + 0.06, z);
        uv.push(a, b);
        col.push(SPILL.r * 0.5, SPILL.g * 0.5, SPILL.b * 0.5);
        win.push(threshold, 1, 0);
      }
    }
    for (let j = 0; j < N; j += 1) {
      for (let i = 0; i < N; i += 1) {
        const q = b0 + j * (N + 1) + i;
        index.push(q, q + N + 2, q + 1, q, q + N + 1, q + N + 2);
      }
    }
  };
  wins.forEach((w, i) => {
    const h = ((Math.sin(i * 12.9898 + w.seed * 78.233) * 43758.5453) % 1 + 1) % 1;
    let threshold: number;
    let out = 0.012;
    let ww = w.w;
    let wh = w.h;
    if (w.kind === "doorLamp") {
      c.setRGB(1.0, 0.78, 0.45).multiplyScalar(2.6);
      threshold = ON_FROM + 0.02;
      out = 0.11;
      ww = 0.24;
      wh = 0.26;
    } else if (w.kind === "shop") {
      c.setRGB(1.0, 0.74, 0.42).multiplyScalar(1.25);
      threshold = ON_FROM + 0.05 + h * 0.1;
      out = 0.008;
    } else {
      // ~30% stay dark; most are warm, a few flicker TV-blue.
      if (h < 0.3) return;
      const tone = (h * 7.31) % 1;
      if (tone < 0.08) c.setRGB(0.42, 0.6, 1.0).multiplyScalar(0.75);
      else if (tone < 0.55) c.setRGB(1.0, 0.56, 0.22).multiplyScalar(1.05);
      else c.setRGB(1.0, 0.72, 0.36).multiplyScalar(0.95);
      threshold = ON_FROM + ((h * 3.7) % 1) * 0.4;
    }
    right.set(Math.cos(w.rot), 0, -Math.sin(w.rot));
    normal.set(Math.sin(w.rot), 0, Math.cos(w.rot));
    const base = pos.length / 3;
    for (const [sx, sy] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      pos.push(w.x + right.x * sx * ww * 0.5 + normal.x * out, w.y + sy * wh * 0.5, w.z + right.z * sx * ww * 0.5 + normal.z * out);
      uv.push((sx + 1) / 2, (sy + 1) / 2);
      col.push(c.r, c.g, c.b);
      win.push(threshold, 0, 0);
    }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3);
    if (w.kind === "doorLamp") spill(w, threshold);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("aWin", new THREE.Float32BufferAttribute(win, 3));
  g.setIndex(index);
  g.computeBoundingSphere();
  const material = additiveMaterial({
    vertexShader: WIN_VERT,
    fragmentShader: WIN_FRAG,
    uniforms: { uNight: { value: 0 } },
    vertexColors: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  material.blendDst = THREE.OneMinusSrcAlphaFactor;
  const mesh = new THREE.Mesh(g, material);
  mesh.name = "night-windows";
  mesh.renderOrder = 2;
  return { mesh, material };
}

export function createStreetLightSystem(init: SystemInit): WorldSystem {
  const root = new THREE.Group();
  root.name = "night-street-lights";

  // Ground-ish materials receive the light field.
  const lit = new Set<THREE.Material>([bakedMaterial()]);
  init.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) if (m?.userData.nightLit) lit.add(m);
  });
  lit.forEach((m) => applyNightLight(m));

  // Lamp heads (world) + per-lamp switch-on threshold. Baked props' lamps
  // first, then lamps published later by lazily built scenery kits
  // (`scene.userData.kitLamps`, see mainlandScene.ts) — re-read on change.
  const baseSources = lampSources(init);
  let n = 0;
  let head = new Float32Array(0);
  let range = new Float32Array(0);
  let power = new Float32Array(0);
  let threshold = new Float32Array(0);
  let halos: ReturnType<typeof createHaloBatch> | null = null;
  let kitVersion = -1;
  const kitRegistry = () => init.scene.userData.kitLamps as { version: number; lamps: { head: { x: number; y: number; z: number }; range: number; intensity: number }[] } | undefined;
  const rebuildLamps = () => {
    const kit = kitRegistry()?.lamps ?? [];
    n = baseSources.length + kit.length;
    head = new Float32Array(n * 3);
    range = new Float32Array(n);
    power = new Float32Array(n);
    threshold = new Float32Array(n);
    baseSources.forEach((p, i) => {
      const h = LAMP_HEADS[p.id];
      const s = Math.sin(p.yaw);
      const c = Math.cos(p.yaw);
      head[i * 3] = p.x + h.x * c + h.z * s;
      head[i * 3 + 1] = p.y + h.y;
      head[i * 3 + 2] = p.z - h.x * s + h.z * c;
      range[i] = h.range;
      power[i] = h.intensity;
    });
    kit.forEach((l, k) => {
      const i = baseSources.length + k;
      head[i * 3] = l.head.x;
      head[i * 3 + 1] = l.head.y;
      head[i * 3 + 2] = l.head.z;
      range[i] = l.range;
      power[i] = l.intensity;
    });
    for (let i = 0; i < n; i += 1) threshold[i] = ON_FROM + 0.02 + ((((i * 0.618034) % 1) + 1) % 1) * 0.16;
    if (!halos || halos.center.count < n) {
      if (halos) {
        root.remove(halos.mesh);
        halos.geometry.dispose();
        halos.material.dispose();
      }
      halos = createHaloBatch(Math.max(1, n), "night-lamp-halos", 420, 1.2);
      root.add(halos.mesh);
    }
    for (let i = 0; i < n; i += 1) {
      halos.center.setXYZ(i, head[i * 3], head[i * 3 + 1], head[i * 3 + 2]);
      halos.size.setXY(i, 1.1, 0.6);
    }
    halos.center.needsUpdate = true;
    halos.size.needsUpdate = true;
    halos.geometry.instanceCount = n;
  };
  rebuildLamps();
  kitVersion = kitRegistry()?.version ?? -1;

  const windows = buildWindows(init);
  if (windows) root.add(windows.mesh);

  // Nearest-lamp selection (one more than the slots: the first lamp left out
  // sets the fade-out distance, so the set can change without popping).
  const K = NL_LAMPS;
  const pick = new Int32Array(K + 1);
  const pickD = new Float32Array(K + 1);
  const fwd = new THREE.Vector3();

  let wasOn = true;
  return {
    name: "night-street-lights",
    object: root,
    update(ctx: FrameContext) {
      const night = 1 - ctx.env.daylight;
      const on = night > ON_FROM;
      const kv = kitRegistry()?.version ?? -1;
      if (kv !== kitVersion) {
        kitVersion = kv;
        rebuildLamps();
      }
      const halo = halos!;
      root.visible = on;
      if (!on) {
        if (wasOn) {
          lampLights.begin();
          lampLights.end();
          wasOn = false;
        }
        return;
      }
      wasOn = true;
      const haze = Math.min(1, ctx.env.mist + ctx.env.rain * 0.8);
      const cam = ctx.cameraPosition;

      // Halos: brightness per lamp (threshold fade), bigger + brighter in mist / rain.
      const hk = 0.22 + 0.7 * haze;
      for (let i = 0; i < n; i += 1) {
        const a = ramp(night, threshold[i], threshold[i] + 0.1) * hk;
        halo.color.setXYZ(i, WARM.r * a, WARM.g * a, WARM.b * a);
      }
      halo.color.needsUpdate = true;
      halo.material.uniforms.uScale.value = 1 + haze * 0.9;
      if (windows) windows.material.uniforms.uNight.value = night;

      // Light field: the lamps nearest the camera. Every pool is a fixed world
      // light whose weight falls smoothly to zero at the distance of the first
      // lamp that didn't get a slot (or POOL_FAR): when the nearest set
      // changes, the lamps swapping in / out sit at that distance with ~zero
      // weight, so pools never pop on as the rider approaches. Lamps whose
      // whole pool is behind the camera rank further away (they can't be
      // seen), leaving the slots to the road ahead. Door lamps don't use the
      // field: their light spill is static geometry (see `buildWindows`).
      ctx.camera.getWorldDirection(fwd);
      const fl = Math.hypot(fwd.x, fwd.z) || 1;
      const fx = fwd.x / fl;
      const fz = fwd.z / fl;
      let k = 0;
      const far2 = POOL_FAR * POOL_FAR;
      for (let i = 0; i < n; i += 1) {
        const dx = head[i * 3] - cam.x;
        const dz = head[i * 3 + 2] - cam.z;
        let d2 = dx * dx + dz * dz;
        if (d2 > far2) continue;
        const behind = -(dx * fx + dz * fz) - range[i];
        if (behind > 0) {
          const d = Math.sqrt(d2) + behind * 3;
          d2 = d * d;
          if (d2 > far2) continue;
        }
        if (k === K + 1 && d2 >= pickD[K]) continue;
        let j = k <= K ? k++ : K;
        while (j > 0 && pickD[j - 1] > d2) {
          pickD[j] = pickD[j - 1];
          pick[j] = pick[j - 1];
          j -= 1;
        }
        pickD[j] = d2;
        pick[j] = i;
      }
      const cut = k > K ? Math.sqrt(pickD[K]) : POOL_FAR;
      const wet = 1 + ctx.env.wetness * 0.25;
      lampLights.begin();
      for (let j = 0; j < Math.min(k, K); j += 1) {
        const i = pick[j];
        const fade = ramp(night, threshold[i], threshold[i] + 0.1) * (1 - smooth(ramp(Math.sqrt(pickD[j]), cut * 0.45, cut)));
        if (fade <= 0.002) continue;
        const p = power[i] * fade * wet;
        lampLights.pushPoint(head[i * 3], head[i * 3 + 1], head[i * 3 + 2], range[i], WARM.r * p, WARM.g * p, WARM.b * p, 0.07);
      }
      lampLights.end();
    },
    dispose() {
      halos?.geometry.dispose();
      halos?.material.dispose();
      if (windows) {
        windows.mesh.geometry.dispose();
        windows.material.dispose();
      }
    },
  };
}
