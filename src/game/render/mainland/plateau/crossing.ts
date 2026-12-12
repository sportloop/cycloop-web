import * as THREE from "three";
import { createRng } from "../../../core/math";
import { at, mergeParts, paint, paintBy, type Geo } from "../../props/countryside-geo";
import { bakedMaterial, pbox, pcyl, rbox } from "../../props/kit";
import { additiveMaterial } from "../../night/glow";
import type { KitBuild, SiteContext } from "../types";
import { footprintGround, registerBuilding } from "../standalone";
import { PLATEAU_UNIFORMS, Sink, finishBuild, nightGlowMaterial, nightPool, nightQuad, tickPlateau, trs, withNight, type Vec2 } from "./common";
import { regionalTrainGeometry } from "./vehicles";

/**
 * Railway level crossing: a few hundred metres of ballasted single track
 * either side (laid on a gently graded embankment that meets the road at its
 * own height), crossing panels over the road, half barriers with flashing
 * twin red lights and St Andrew's crosses on both approaches, a keeper's hut.
 * Every ~90 s a two-car regional train runs through (alternating
 * directions): lights start ~15 s before it reaches the road, barriers are
 * down ~6 s before, and lift ~2.5 s after the tail clears (train ≈ 100 km/h,
 * so the road is closed for ~20 s). Purely visual — a function of time; see
 * `crossingState()` for gameplay hooks.
 *
 * Draw calls: static VC, barrier arms (instanced), train, signal lights,
 * night glow (≤ 6).
 */

export type LevelCrossingSpec = {
  /** Road / rail intersection (world XZ). */
  position: Vec2;
  /** Road direction (yaw, atan2(dx, dz)). */
  roadHeading: number;
  /** Rail direction (yaw). */
  railHeading: number;
  /** Road width (m). Default 6. */
  roadWidth?: number;
  /** Track length either side of the road (m). Default 320. */
  railLength?: number;
  /** Seconds between trains. Default 90. */
  period?: number;
  /** Train livery colour. */
  trainColour?: string;
  /**
   * The line's own timetable instead of the kit's demo train: seconds since
   * the train's front reached the road (`tau`, negative before) and how long
   * it takes to clear it. The kit's train is then not drawn (the real one
   * runs through).
   */
  schedule?: (time: number) => { tau: number; clear: number };
};

export type CrossingState = {
  /** Lights flashing. */
  warning: boolean;
  /** Barrier lowering 0 (up) .. 1 (down). */
  barrier: number;
  /** Train front position along the rail (m from the crossing, in the travel direction), or null when no train. */
  train: number | null;
  /** Road blocked (barriers more than half down or train on the crossing). */
  closed: boolean;
};

export type LevelCrossingBuild = KitBuild & {
  /** Rail centreline (world, with track top heights) from one end to the other. */
  rail: { x: number; y: number; z: number }[];
  /** Crossing state at a given time (same clock as `update`). */
  crossingState: (time: number) => CrossingState;
  /** Road arc-length offsets (from the crossing, along roadHeading) where riders would stop: [before, after]. */
  stopLines: [number, number];
  footprints: { x: number; z: number; r: number }[];
};

const TRAIN_SPEED = 28; // m/s

/** Barrier / light timeline relative to the moment the train front reaches the road (τ = 0). */
function timeline(tau: number, trainLen: number, clearAfter?: number) {
  const clear = clearAfter ?? (trainLen + 4) / TRAIN_SPEED;
  const warnFrom = -15;
  const lowerFrom = -12;
  const downBy = -6;
  const raiseFrom = clear + 2.5;
  const upBy = raiseFrom + 6;
  let barrier = 0;
  if (tau >= lowerFrom && tau < downBy) barrier = THREE.MathUtils.smoothstep(tau, lowerFrom, downBy);
  else if (tau >= downBy && tau < raiseFrom) barrier = 1;
  else if (tau >= raiseFrom && tau < upBy) barrier = 1 - THREE.MathUtils.smoothstep(tau, raiseFrom, upBy);
  const warning = tau >= warnFrom && tau < upBy - 1;
  return { barrier, warning, onRoad: tau >= -0.5 && tau <= clear };
}

/** Flashing-lights material: per-vertex `aPhase` (0 / 1 alternate), uniform on/off + time. */
function signalMaterial() {
  const m = additiveMaterial({
    uniforms: { uOn: { value: 0 }, uTime: PLATEAU_UNIFORMS.uTime, uNight: PLATEAU_UNIFORMS.uNight },
    vertexShader: /* glsl */ `
      attribute vec3 color;
      attribute float aPhase;
      uniform float uOn;
      uniform float uTime;
      uniform float uNight;
      varying vec3 vCol;
      void main() {
        float blink = step(0.5, fract(uTime * 1.0 + aPhase * 0.5));
        vCol = color * (0.06 + uOn * blink * (1.6 + uNight * 2.4));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vCol;
      void main() { gl_FragColor = vec4(vCol, 0.0); }
    `,
  });
  // Lenses are opaque discs in front of dark housings: write depth so they never show through.
  m.depthWrite = true;
  return m;
}

export function buildLevelCrossing(ctx: SiteContext, spec: LevelCrossingSpec): LevelCrossingBuild {
  const { heightAt } = ctx;
  const rng = createRng(ctx.seed);
  const P = spec.position;
  const roadW = spec.roadWidth ?? 6;
  const Lr = spec.railLength ?? 320;
  const period = spec.period ?? 90;
  const y0 = heightAt(P.x, P.z);
  const rx = Math.sin(spec.railHeading);
  const rz = Math.cos(spec.railHeading);
  const qx = Math.sin(spec.roadHeading);
  const qz = Math.cos(spec.roadHeading);
  // Angle between road and rail.
  const sinPhi = Math.max(0.35, Math.abs(qx * rz - qz * rx));
  const cosPhi = qx * rx + qz * rz;
  const root = new THREE.Group();
  root.name = "level-crossing";
  const sink = new Sink();

  // --- Rail profile: terrain average, graded ≤ 1.2 % away from the road level.
  const step = 4;
  const n = Math.round(Lr / step);
  const terrain = (s: number) => heightAt(P.x + rx * s, P.z + rz * s);
  const rail: { x: number; y: number; z: number; s: number }[] = [];
  for (let i = -n; i <= n; i++) {
    const s = i * step;
    let avg = 0;
    let k = 0;
    for (let d = -60; d <= 60; d += 12) {
      avg += terrain(s + d);
      k++;
    }
    avg /= k;
    const lim = Math.max(0, Math.abs(s) - roadW) * 0.012;
    const blend = THREE.MathUtils.smoothstep(Math.abs(s), roadW, roadW + 40);
    const y = y0 + THREE.MathUtils.clamp(avg - y0, -lim, lim) * blend;
    rail.push({ x: P.x + rx * s, y, z: P.z + rz * s, s });
  }
  const railY = (s: number) => {
    const f = (s + n * step) / step;
    const i = THREE.MathUtils.clamp(Math.floor(f), 0, rail.length - 2);
    const t = f - i;
    return rail[i].y + (rail[i + 1].y - rail[i].y) * t;
  };
  // Lateral unit (right of the rail direction).
  const lx = -rz;
  const lz = rx;

  // Ballast bed with shoulders sloping to the terrain + sleepers + rails.
  const bed: number[] = [];
  const bedCol: number[] = [];
  const cBallast = new THREE.Color("#a59d92");
  const cBallastD = new THREE.Color("#8a8379");
  const cEarth = new THREE.Color("#8fae5a");
  for (let i = 0; i + 1 < rail.length; i++) {
    const a = rail[i];
    const b = rail[i + 1];
    const across = (p: typeof a): [number, number, number, THREE.Color][] => {
      const out: [number, number, number, THREE.Color][] = [];
      const top = p.y - 0.12;
      for (const side of [-1, 1]) {
        // Embankment / cutting slope 1:1.6 from the ballast shoulder down (or up) to the terrain.
        const gx = p.x + lx * side * 6;
        const gz = p.z + lz * side * 6;
        const drop = Math.max(0.5, Math.abs(top - heightAt(gx, gz)));
        const o = 2.6 + drop * 1.6;
        const x = p.x + lx * side * o;
        const z = p.z + lz * side * o;
        const foot: [number, number, number, THREE.Color] = [x, heightAt(x, z) - 0.2, z, cEarth];
        const shoulder: [number, number, number, THREE.Color] = [p.x + lx * side * 2.6, top - 0.35, p.z + lz * side * 2.6, cBallastD];
        const edge: [number, number, number, THREE.Color] = [p.x + lx * side * 1.8, top, p.z + lz * side * 1.8, cBallast];
        if (side < 0) out.push(foot, shoulder, edge);
        else out.push(edge, shoulder, foot);
      }
      return out;
    };
    const A = across(a);
    const B = across(b);
    for (let j = 0; j + 1 < A.length; j++) {
      const q = [A[j], A[j + 1], B[j + 1], B[j]];
      for (const k of [0, 1, 2, 0, 2, 3]) {
        bed.push(q[k][0], q[k][1], q[k][2]);
        bedCol.push(q[k][3].r, q[k][3].g, q[k][3].b);
      }
    }
  }
  const bedG = new THREE.BufferGeometry();
  bedG.setAttribute("position", new THREE.Float32BufferAttribute(bed, 3));
  bedG.setAttribute("color", new THREE.Float32BufferAttribute(bedCol, 3));
  bedG.computeVertexNormals();
  if ((bedG.attributes.normal as THREE.BufferAttribute).getY(0) < 0) {
    const a = bedG.attributes.position.array as Float32Array;
    const c = bedG.attributes.color.array as Float32Array;
    for (let i = 0; i < a.length; i += 9) for (let k = 0; k < 3; k++) {
      [a[i + 3 + k], a[i + 6 + k]] = [a[i + 6 + k], a[i + 3 + k]];
      [c[i + 3 + k], c[i + 6 + k]] = [c[i + 6 + k], c[i + 3 + k]];
    }
    bedG.computeVertexNormals();
  }
  sink.vc(bedG);
  const railYaw = spec.railHeading;
  const roadHalfOnRail = (roadW / 2 + 1.2) / sinPhi;
  for (let s = -n * step + 0.3; s < n * step; s += 0.65) {
    if (Math.abs(s) < roadHalfOnRail) continue;
    const y = railY(s);
    sink.vc(pbox(2.5, 0.16, 0.26, rng() < 0.1 ? "#6b5a48" : "#7a6a58", 0, 0, 0), trs(P.x + rx * s, y - 0.12, P.z + rz * s, railYaw));
  }
  for (let i = 0; i + 1 < rail.length; i++) {
    const a = rail[i];
    const b = rail[i + 1];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const pitch = Math.atan2(b.y - a.y, len);
    for (const g of [-0.72, 0.72]) {
      const r = mergeParts([pbox(0.07, 0.14, len + 0.02, "#6b6f78", 0, 0, 0), pbox(0.09, 0.03, len + 0.02, "#d9dde4", 0, 0.14, 0)]);
      sink.vc(r, trs((a.x + b.x) / 2 + lx * g, (a.y + b.y) / 2 + 0.04, (a.z + b.z) / 2 + lz * g, railYaw, -pitch));
    }
  }
  // Crossing panels over the road (concrete slabs flush with the rails).
  {
    const L = roadHalfOnRail * 2 + 1;
    const g = mergeParts([pbox(3.2, 0.2, L, "#8a8f99", 0, 0, 0), ...[-0.72, 0.72].map((x) => pbox(0.14, 0.03, L, "#3c3f4a", x, 0.2, 0)), ...[-1.25, 1.25].map((x) => pbox(0.05, 0.02, L, "#f6c945", x, 0.2, 0))]);
    sink.vc(g, trs(P.x, y0 - 0.12, P.z, railYaw));
  }

  // --- Approaches: barrier posts, St Andrew's crosses, lights (both road directions, right-hand side).
  const signalGeos: THREE.BufferGeometry[] = [];
  const armHinges: { m: THREE.Matrix4; yaw: number; len: number }[] = [];
  const crossPanel = (): Geo => {
    const p: Geo[] = [];
    for (const r of [0.7, -0.7]) {
      const bar = new THREE.BoxGeometry(1.5, 0.24, 0.05);
      bar.rotateZ(r);
      p.push(paintBy(bar, (pos, _n, out) => out.set(Math.abs(pos.y) > 0.07 || Math.abs(pos.x) > 0.65 ? "#d8392f" : "#fbfbf7")));
    }
    return mergeParts(p);
  };
  const stops: number[] = [];
  for (const dir of [1, -1]) {
    // Distance along the road from the crossing centre to the stop line for this approach.
    const o = roadW / 2 + 1.0;
    const dStop = (3.6 + Math.abs(o * cosPhi)) / sinPhi + 0.8;
    stops.push(-dir * dStop);
    const fx = qx * dir;
    const fz = qz * dir;
    // Right-hand side of this approach.
    const sx = -fz;
    const sz = fx;
    const bx = P.x - fx * dStop + sx * (roadW / 2 + 0.9);
    const bz = P.z - fz * dStop + sz * (roadW / 2 + 0.9);
    const by = heightAt(bx, bz);
    const yaw = Math.atan2(fx, fz); // facing along travel
    const m = trs(bx, by, bz, yaw);
    // Post with mechanism housing + lights head facing oncoming traffic (−travel).
    const post = mergeParts([
      pcyl(0.09, 0.11, 3.2, "#fbfbf7", 0, 0, 0, 8),
      ...[0.6, 1.4, 2.2].map((h) => pcyl(0.095, 0.095, 0.3, "#d8392f", 0, h, 0, 8)),
      rbox(0.55, 1.05, 0.5, "#d9dde4", 0, 0, 0.45, 0.06),
      pbox(1.2, 0.08, 0.08, "#26232a", 0, 2.25, 0),
      pbox(0.25, 0.25, 0.12, "#26232a", -0.5, 2.15, -0.05),
      pbox(0.25, 0.25, 0.12, "#26232a", 0.5, 2.15, -0.05),
      pbox(0.6, 0.18, 0.06, "#26232a", 0, 1.88, -0.06),
    ]);
    sink.vc(post, m);
    // Visors.
    for (const x of [-0.5, 0.5]) {
      const v = new THREE.CylinderGeometry(0.16, 0.16, 0.18, 10, 1, true, -Math.PI / 2, Math.PI);
      v.rotateX(-Math.PI / 2);
      sink.vc(paint(at(v, x, 2.29, -0.16), "#26232a"), m);
    }
    sink.vc(crossPanel(), trs(0, 2.95, -0.08).premultiply(m));
    // Lenses (two, alternating) facing oncoming riders (−Z local).
    for (const [x, ph] of [
      [-0.5, 0],
      [0.5, 1],
    ] as [number, number][]) {
      const lens = new THREE.CircleGeometry(0.13, 12);
      lens.rotateY(Math.PI);
      lens.translate(x, 2.275, -0.12);
      const g = withNight(lens.applyMatrix4(m), "#ff3020", 0);
      g.setAttribute("aPhase", new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(ph), 1));
      signalGeos.push(g);
    }
    // Barrier arm hinge (rotates about the local Z axis from upright to across the road).
    const len = roadW * 0.55 + 0.8;
    armHinges.push({ m: trs(0, 0.85, 0.25).premultiply(m), yaw, len });
  }

  // Keeper's hut + lamp (night pool) on one corner.
  {
    const hx = P.x + rx * 9 + qx * 8 + -qz * (roadW / 2 + 4);
    const hz = P.z + rz * 9 + qz * 8 + qx * (roadW / 2 + 4);
    // Floor at the footprint's highest ground (not dug in); the plinth reaches down.
    const fg = footprintGround(heightAt, hx, hz, 3.2, 2.6, spec.railHeading + Math.PI / 2);
    const hy = fg.hi;
    const m = trs(hx, hy, hz, spec.railHeading + Math.PI / 2);
    registerBuilding({ name: "crossing keeper's hut", x: hx, z: hz, w: 3.2, d: 2.6, yaw: spec.railHeading + Math.PI / 2, floor: hy });
    const hut = mergeParts([
      pbox(3.2, hy - fg.lo + 0.4, 2.6, "#7d7a74", 0, fg.lo - hy - 0.35, 0),
      pbox(3.0, 2.5, 2.4, "#c07152", 0, 0, 0),
      pbox(3.6, 0.2, 3.0, "#f6f2ea", 0, 2.5, 0),
      pbox(0.9, 2.0, 0.08, "#2f5a4f", -0.7, 0, 1.22),
      pbox(1.0, 0.8, 0.08, "#2f5f8a", 0.7, 1.1, 1.22),
      pbox(0.5, 0.5, 0.5, "#c07152", 1.0, 2.6, -0.6),
    ]);
    sink.vc(hut, m);
    sink.night(nightQuad(0.7, 1.5, 1.27, 0, 0.9, 0.7, "#ffb45a", 0.2).applyMatrix4(m));
    sink.vc(paint(at(new THREE.SphereGeometry(0.14, 6, 4), -0.7, 2.25, 1.35), "#ffe08a"), m);
    sink.night(nightQuad(-0.7, 2.25, 1.5, 0, 0.35, 0.35, "#ffd08a", 0.12).applyMatrix4(m));
    sink.night(nightPool(hx + qx * 1.5, hy, hz + qz * 1.5, 6, "#6a4a20", 0.15, heightAt));
  }

  // --- Barrier arms (instanced: one per approach).
  const armGeo = (() => {
    const p: Geo[] = [];
    const L = 1; // unit length along +X, scaled per instance
    const segs = 7;
    for (let i = 0; i < segs; i++) {
      p.push(pbox(L / segs, 0.11, 0.07, i % 2 ? "#d8392f" : "#fbfbf7", (i + 0.5) * (L / segs), -0.055, 0));
    }
    return mergeParts(p);
  })();
  const arms = new THREE.InstancedMesh(armGeo, bakedMaterial(), armHinges.length);
  arms.name = "crossing-arms";
  arms.castShadow = true;
  arms.frustumCulled = false;
  root.add(arms);
  // Counterweight / hinge hubs are static (in the VC).
  for (const h of armHinges) sink.vc(mergeParts([pcyl(0.12, 0.12, 0.2, "#3c3f4a", 0, -0.1, 0, 8).rotateX(Math.PI / 2), pbox(0.5, 0.18, 0.12, "#3c3f4a", -0.35, -0.09, 0)]), h.m);
  const armM = new THREE.Matrix4();
  const armR = new THREE.Matrix4();
  const armS = new THREE.Matrix4();
  const setArms = (down: number) => {
    armHinges.forEach((h, i) => {
      const angle = (1 - down) * (Math.PI / 2 - 0.05);
      // Post frame: −X is the verge side, +X points across the road; raise towards +Y.
      armR.makeRotationZ(angle);
      armS.makeScale(h.len, 1, 1);
      armM.copy(h.m).multiply(armR).multiply(armS);
      arms.setMatrixAt(i, armM);
    });
    arms.instanceMatrix.needsUpdate = true;
  };
  setArms(0);

  // --- Signals.
  const sigMat = signalMaterial();
  const signals = new THREE.Mesh(new THREE.BufferGeometry(), sigMat);
  {
    const pos: number[] = [];
    const col: number[] = [];
    const ph: number[] = [];
    for (const g0 of signalGeos) {
      const g = g0.index ? g0.toNonIndexed() : g0;
      pos.push(...(g.attributes.position.array as Float32Array));
      col.push(...(g.attributes.color.array as Float32Array));
      ph.push(...(g.attributes.aPhase.array as Float32Array));
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    sg.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    sg.setAttribute("aPhase", new THREE.Float32BufferAttribute(ph, 1));
    sg.computeBoundingSphere();
    signals.geometry.dispose();
    signals.geometry = sg;
  }
  signals.name = "crossing-signals";
  signals.renderOrder = 3;
  root.add(signals);

  // --- Train.
  const train = regionalTrainGeometry(spec.trainColour ?? "#2a7fd1");
  const trainMesh = new THREE.Mesh(train.body, bakedMaterial());
  trainMesh.name = "regional-train";
  trainMesh.castShadow = true;
  trainMesh.receiveShadow = true;
  const winGeos = train.windows.map((w) => {
    const g = new THREE.PlaneGeometry(w.w, w.h);
    g.rotateY(w.x > 0 ? Math.PI / 2 : -Math.PI / 2);
    g.translate(w.x + Math.sign(w.x) * 0.02, w.y - 0.42, w.z);
    return withNight(g, "#ffd89a", 0.2);
  });
  const trainWin = new THREE.Mesh(mergeNight(winGeos), nightGlowMaterial());
  trainWin.renderOrder = 2;
  trainMesh.add(trainWin);
  trainMesh.visible = false;
  root.add(trainMesh);
  const trainLen = train.length;

  const state = (time: number): CrossingState & { dir: number; front: number } => {
    if (spec.schedule) {
      const p = spec.schedule(time);
      const tl = timeline(p.tau, trainLen, p.clear);
      return { warning: tl.warning, barrier: tl.barrier, train: null, closed: tl.barrier > 0.5 || tl.onRoad, dir: 1, front: 0 };
    }
    const k = Math.floor(time / period);
    const local = time - k * period;
    const dir = k % 2 ? -1 : 1;
    // Train front enters at the far end at local = 10 s; reaches the road at τ = 0.
    const tEnter = 18;
    const tRoad = tEnter + Lr / TRAIN_SPEED;
    const tau = local - tRoad;
    const tl = timeline(tau, trainLen);
    const front = -Lr + (local - tEnter) * TRAIN_SPEED; // along `dir`
    const onRail = front > -Lr - 1 && front - trainLen < Lr;
    return { warning: tl.warning, barrier: tl.barrier, train: onRail ? front : null, closed: tl.barrier > 0.5 || tl.onRoad, dir, front };
  };

  const update = (time: number) => {
    tickPlateau(time);
    const st = state(time);
    setArms(st.barrier);
    sigMat.uniforms.uOn.value = st.warning ? 1 : 0;
    if (st.train !== null) {
      trainMesh.visible = true;
      const s = st.front * st.dir - (st.dir * trainLen) / 2 + st.dir * 1.5; // centre along rail
      const sa = s + st.dir;
      const y = railY(s) + 0.2;
      const pitch = Math.atan2(railY(sa) - railY(s), 1);
      trainMesh.position.set(P.x + rx * s, y, P.z + rz * s);
      trainMesh.rotation.set(-pitch * st.dir, spec.railHeading + (st.dir > 0 ? 0 : Math.PI), 0, "YXZ");
    } else trainMesh.visible = false;
  };
  update(0);

  sink.build(root);
  const build = finishBuild(root, (t) => update(t), [sigMat]);
  return {
    ...build,
    rail: rail.map((r) => ({ x: r.x, y: r.y, z: r.z })),
    crossingState: (time: number) => {
      const s = state(time);
      return { warning: s.warning, barrier: s.barrier, train: s.train, closed: s.closed };
    },
    stopLines: [stops[0], stops[1]],
    footprints: [{ x: P.x, z: P.z, r: 14 }],
  };
}


/** Merge night-glow quads keeping `color` + `aOn`. */
function mergeNight(geos: THREE.BufferGeometry[]) {
  const pos: number[] = [];
  const col: number[] = [];
  const on: number[] = [];
  for (const g0 of geos) {
    const g = g0.index ? g0.toNonIndexed() : g0;
    pos.push(...(g.attributes.position.array as Float32Array));
    col.push(...(g.attributes.color.array as Float32Array));
    on.push(...(g.attributes.aOn.array as Float32Array));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("aOn", new THREE.Float32BufferAttribute(on, 1));
  g.computeBoundingSphere();
  return g;
}
