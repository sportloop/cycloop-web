import * as THREE from "three";
import { wrap } from "../../core/math";
import { naturalHeight } from "../../world/island";
import { samplePath, type PathSample } from "../../world/traffic";
import { createCorridorRoad } from "../road";
import type { FrameContext, SystemInit, WorldSystem } from "../systems";
import { glowMaterial, toonVertexColors } from "../toon";
import { box, colorize, cyl, merge, sphere, taper, type Part } from "./kit";

/**
 * Other life on the island, all a pure function of world time:
 *  - a double-ended car ferry shuttling out of the harbour bay, with a wake;
 *  - a tractor hauling a hay trailer round a farm track beside the south coast;
 *  - two hot-air balloons drifting on long loops high over the island.
 */

// ---------------------------------------------------------------------------
// Ferry
// ---------------------------------------------------------------------------

const FERRY_A = new THREE.Vector2(-170, 1008);
const FERRY_C = new THREE.Vector2(-190, 1260);
const FERRY_B = new THREE.Vector2(-1250, 1700);
const FERRY_DWELL = 35;
const FERRY_TRAVEL = 260;
const FERRY_PERIOD = 2 * (FERRY_DWELL + FERRY_TRAVEL);

function bez(t: number, out: THREE.Vector2) {
  const u = 1 - t;
  out.set(
    u * u * FERRY_A.x + 2 * u * t * FERRY_C.x + t * t * FERRY_B.x,
    u * u * FERRY_A.y + 2 * u * t * FERRY_C.y + t * t * FERRY_B.y
  );
  return out;
}

/** Ferry state at time t: position, heading (bow along +path), speed factor 0..1, direction ±1. */
export function ferryState(t: number, out: { x: number; z: number; yaw: number; speed: number; dir: number }) {
  const u = wrap(t, FERRY_PERIOD);
  let tau: number;
  let dir = 1;
  if (u < FERRY_DWELL) tau = 0;
  else if (u < FERRY_DWELL + FERRY_TRAVEL) tau = (u - FERRY_DWELL) / FERRY_TRAVEL;
  else if (u < 2 * FERRY_DWELL + FERRY_TRAVEL) tau = 1;
  else {
    tau = 1 - (u - 2 * FERRY_DWELL - FERRY_TRAVEL) / FERRY_TRAVEL;
    dir = -1;
  }
  const moving = tau > 0 && tau < 1;
  const e = tau - Math.sin(2 * Math.PI * tau) / (2 * Math.PI);
  const p = bez(e, tmpA);
  const q = bez(Math.min(1, e + 0.002), tmpB);
  const r = bez(Math.max(0, e - 0.002), tmpC);
  out.x = p.x;
  out.z = p.y;
  out.yaw = Math.atan2(q.x - r.x, q.y - r.y);
  out.speed = moving ? 1 - Math.cos(2 * Math.PI * tau) : 0;
  out.dir = dir;
  return out;
}
const tmpA = new THREE.Vector2();
const tmpB = new THREE.Vector2();
const tmpC = new THREE.Vector2();

function ferryModel() {
  const L = 40;
  const hull: Part[] = [
    taper(11, L - 6, 9, L - 8, 1.6, 0, -1.6, 0, "#2f5fd0"),
    box(11.2, 1.4, L - 6, 0, 0.7, 0, "#2f5fd0"),
    taper(11.2, 3, 4, 0.4, 1.4, 0, 0, (L - 6) / 2 + 1.3, "#2f5fd0"),
    taper(11.2, 3, 4, 0.4, 1.4, 0, 0, -(L - 6) / 2 - 1.3, "#2f5fd0"),
    box(11.3, 0.35, L - 5.6, 0, 1.45, 0, "#ffffff"),
    box(10.4, 0.1, L - 4, 0, 1.45, 0, "#8a909c"),
    // side walls of the car deck
    box(0.5, 2.6, L - 10, 5.1, 2.8, 0, "#f6f6f2"),
    box(0.5, 2.6, L - 10, -5.1, 2.8, 0, "#f6f6f2"),
    box(11, 0.4, L - 10, 0, 4.3, 0, "#f6f6f2"),
    // superstructure and bridge on the upper deck
    box(8, 2.6, 12, 0, 5.8, 0, "#ffffff"),
    box(8.1, 0.9, 12.1, 0, 6.2, 0, "#2c3b5a"),
    box(5, 1.6, 4, 0, 7.9, 0, "#ffffff"),
    box(5.1, 0.6, 4.1, 0, 8.2, 0, "#2c3b5a"),
    cyl(0.9, 1.1, 3.2, 2.2, 8.3, -3.6, "#e8473b", 10),
    box(1.85, 0.6, 2.4, 2.2, 9.6, -3.6, "#1d2a4a"),
    cyl(0.9, 1.1, 3.2, -2.2, 8.3, 3.6, "#e8473b", 10),
    box(1.85, 0.6, 2.4, -2.2, 9.6, 3.6, "#1d2a4a"),
    // mast
    cyl(0.12, 0.12, 4, 0, 10.5, 0, "#f6f6f2", 6),
    // lifeboats
    taper(1.4, 3.2, 1.2, 3, 0.8, 4.4, 4.6, -2.5, "#ff8a1f"),
    taper(1.4, 3.2, 1.2, 3, 0.8, -4.4, 4.6, 2.5, "#ff8a1f"),
  ];
  // Cars on deck.
  const cols = ["#e8473b", "#f2b632", "#3aa0e8", "#5cc98a", "#f6f4ee", "#ef7fb0", "#9b6be0", "#f27f3d"];
  let k = 0;
  for (const x of [-3.1, 0, 3.1]) {
    for (let z = -13; z <= 13; z += 5.2) {
      if (Math.abs(x) < 1 && Math.abs(z) < 7) continue;
      const c = cols[k++ % cols.length];
      hull.push(box(1.7, 0.7, 4, x, 1.95, z, c));
      hull.push(taper(1.6, 2.2, 1.3, 1.5, 0.55, x, 2.3, z - 0.2, "#2c3b5a"));
    }
  }
  return merge(hull);
}

function wakeGeometry() {
  // V-shaped foam arms + a centre trail behind the stern (towards -z), alpha fading with distance.
  const pos: number[] = [];
  const col: number[] = [];
  const strip = (pts: [number, number][], w0: number, w1: number) => {
    for (let i = 0; i < pts.length - 1; i += 1) {
      const [x0, z0] = pts[i];
      const [x1, z1] = pts[i + 1];
      const f0 = i / (pts.length - 1);
      const f1 = (i + 1) / (pts.length - 1);
      const wA = w0 + (w1 - w0) * f0;
      const wB = w0 + (w1 - w0) * f1;
      const dx = x1 - x0;
      const dz = z1 - z0;
      const l = Math.hypot(dx, dz) || 1;
      const nx = -dz / l;
      const nz = dx / l;
      const a = 0.6 * (1 - f0) ** 1.3;
      const b = 0.6 * (1 - f1) ** 1.3;
      const v = [
        [x0 - nx * wA, z0 - nz * wA, a],
        [x0 + nx * wA, z0 + nz * wA, a],
        [x1 + nx * wB, z1 + nz * wB, b],
        [x1 - nx * wB, z1 - nz * wB, b],
      ];
      for (const idx of [0, 1, 2, 0, 2, 3]) {
        pos.push(v[idx][0], 0, v[idx][1]);
        col.push(1, 1, 1, v[idx][2]);
      }
    }
  };
  for (const s of [-1, 1]) {
    const pts: [number, number][] = [];
    for (let i = 0; i <= 12; i += 1) {
      const z = -19 - i * 6;
      pts.push([s * (5.5 + i * 2.4 + Math.sin(i * 1.3) * 0.6), z]);
    }
    strip(pts, 0.7, 2.2);
  }
  const trail: [number, number][] = [];
  for (let i = 0; i <= 14; i += 1) trail.push([Math.sin(i * 0.7) * 0.6, -18 - i * 7]);
  strip(trail, 3.2, 5.5);
  // bow wave
  for (const s of [-1, 1]) {
    strip(
      [
        [s * 1, 21],
        [s * 5.8, 14],
        [s * 7.5, 2],
      ],
      0.9,
      1.6
    );
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 4));
  return g;
}

function jettyModel() {
  const parts: Part[] = [];
  const z0 = 880;
  const z1 = 986;
  const len = z1 - z0;
  parts.push(box(9, 1, len, -168, 1.9, z0 + len / 2, "#d9d2c4"));
  parts.push(box(9.4, 0.3, len, -168, 2.5, z0 + len / 2, "#c4baa8"));
  for (let z = z0 + 6; z < z1; z += 9) {
    for (const x of [-171.5, -164.5]) parts.push(cyl(0.45, 0.45, 9, x, -3, z, "#8a7a66", 8));
  }
  // linkspan + bollards + a little ticket kiosk
  parts.push(box(7, 0.4, 8, -169.5, 1.9, z1 + 2, "#e8473b"));
  for (const z of [900, 930, 960]) for (const x of [-172.3, -163.7]) parts.push(cyl(0.25, 0.3, 0.7, x, 2.8, z, "#30333f", 8));
  parts.push(box(3, 2.6, 3, -170.5, 3.9, 905, "#ffffff"));
  parts.push(taper(3.6, 3.6, 0.4, 0.4, 1.2, -170.5, 5.2, 905, "#2f5fd0"));
  return merge(parts);
}

export function createFerrySystem(_init: SystemInit): WorldSystem {
  const root = new THREE.Group();
  root.name = "traffic-ferry";
  const ferry = new THREE.Group();
  const body = new THREE.Mesh(ferryModel(), toonVertexColors({ thickness: 0.003 }));
  body.castShadow = true;
  ferry.add(body);
  const wakeMat = glowMaterial("#ffffff");
  wakeMat.vertexColors = true;
  wakeMat.transparent = true;
  wakeMat.depthWrite = false;
  const wake = new THREE.Mesh(wakeGeometry(), wakeMat);
  wake.position.y = 0.12;
  wake.renderOrder = 3;
  root.add(ferry, wake);
  const jetty = new THREE.Mesh(jettyModel(), toonVertexColors({ thickness: 0.003 }));
  jetty.receiveShadow = true;
  root.add(jetty);
  const st = { x: 0, z: 0, yaw: 0, speed: 0, dir: 1 };
  return {
    name: "traffic-ferry",
    object: root,
    update(ctx: FrameContext) {
      ferryState(ctx.time, st);
      const t = ctx.time;
      ferry.position.set(st.x, Math.sin(t * 0.8) * 0.15 - 0.1, st.z);
      ferry.rotation.set(Math.sin(t * 0.55) * 0.012, st.yaw, Math.sin(t * 0.7) * 0.02, "YXZ");
      wake.position.set(st.x, 0.12, st.z);
      // The ferry is double-ended: the wake trails whichever end is the stern.
      wake.rotation.y = st.yaw + (st.dir > 0 ? 0 : Math.PI);
      wake.visible = st.speed > 0.05;
      wakeMat.opacity = Math.min(1, st.speed * 1.2);
      wake.scale.set(1, 1, 0.5 + st.speed * 0.5);
    },
  };
}

// ---------------------------------------------------------------------------
// Farm track + tractor
// ---------------------------------------------------------------------------

function tractorBody() {
  return merge([
    box(1.3, 0.9, 2.4, 0, 1.25, 0.65, "#3fae4a"),
    box(1.32, 0.12, 2.42, 0, 1.75, 0.65, "#ffd23f"),
    box(1.6, 0.45, 1.6, 0, 0.95, -0.6, "#30333f"),
    box(1.5, 1.5, 1.4, 0, 2.2, -0.7, "#2c3b5a"),
    box(1.6, 0.14, 1.6, 0, 3.0, -0.7, "#3fae4a"),
    box(1.2, 0.6, 0.1, 0, 2.2, 0.0, "#9fd8ff"),
    cyl(0.08, 0.08, 1.2, 0.4, 2.3, 1.2, "#30333f", 6),
    box(1.0, 0.3, 0.2, 0, 1.0, 1.9, "#d9dde3"),
    box(1.8, 0.16, 0.9, 0, 1.7, -0.8, "#3fae4a"),
    box(0.3, 0.2, 0.6, 0, 0.9, -1.6, "#30333f"),
  ]);
}

function hayBales() {
  const parts: Part[] = [];
  for (const z of [-1.3, 0, 1.3]) {
    const g = new THREE.CylinderGeometry(0.58, 0.58, 1.7, 12);
    g.rotateZ(Math.PI / 2);
    g.translate(0, 1.7, z);
    parts.push(colorize(g, "#f0cf6a"));
    const g2 = new THREE.CylinderGeometry(0.6, 0.6, 0.12, 12);
    g2.rotateZ(Math.PI / 2);
    g2.translate(0, 1.7, z);
    parts.push(colorize(g2, "#d9b24a"));
  }
  return merge(parts);
}

function wheel(r: number, w: number) {
  const g = new THREE.CylinderGeometry(r, r, w, 14);
  g.rotateZ(Math.PI / 2);
  const hub = new THREE.CylinderGeometry(r * 0.55, r * 0.55, w + 0.04, 8);
  hub.rotateZ(Math.PI / 2);
  return merge([colorize(g, "#26272e"), colorize(hub, "#ffd23f")]);
}

export function createFarmSystem(init: SystemInit): WorldSystem | null {
  const net = init.world.traffic;
  if (!net) return null;
  const track = net.track;
  const root = new THREE.Group();
  root.name = "traffic-farm";
  root.add(createCorridorRoad(track, "track", init.renderer.capabilities.getMaxAnisotropy()));

  const mat = toonVertexColors({ thickness: 0.003 });
  const tractor = new THREE.Group();
  tractor.add(new THREE.Mesh(tractorBody(), mat));
  const big = wheel(0.85, 0.5);
  const small = wheel(0.45, 0.3);
  const spinners: { mesh: THREE.Mesh; r: number }[] = [];
  for (const s of [-1, 1]) {
    const rw = new THREE.Mesh(big, mat);
    rw.position.set(s * 0.95, 0.85, -0.7);
    const fw = new THREE.Mesh(small, mat);
    fw.position.set(s * 0.75, 0.45, 1.35);
    tractor.add(rw, fw);
    spinners.push({ mesh: rw, r: 0.85 }, { mesh: fw, r: 0.45 });
  }
  const trailer = new THREE.Group();
  const tb = new THREE.Mesh(
    merge([
      box(2.0, 0.2, 4.0, 0, 1.0, 0, "#c7552f"),
      box(0.08, 0.5, 4.0, 0.98, 1.3, 0, "#c7552f"),
      box(0.08, 0.5, 4.0, -0.98, 1.3, 0, "#c7552f"),
      box(0.12, 0.12, 1.6, 0, 0.9, 2.6, "#30333f"),
    ]),
    mat
  );
  trailer.add(tb, new THREE.Mesh(hayBales(), mat));
  for (const s of [-1, 1]) {
    const w = new THREE.Mesh(small, mat);
    w.position.set(s * 1.05, 0.45, 0);
    trailer.add(w);
    spinners.push({ mesh: w, r: 0.45 });
  }
  tractor.traverse((o) => (o.castShadow = true));
  trailer.traverse((o) => (o.castShadow = true));
  root.add(tractor, trailer);

  const speed = 4.2;
  const a: PathSample = { x: 0, y: 0, z: 0, tx: 0, tz: 1, grade: 0 };
  const b: PathSample = { x: 0, y: 0, z: 0, tx: 0, tz: 1, grade: 0 };
  const cx = track.xs[0];
  const cz = track.zs[0];
  const place = (g: THREE.Object3D, s: number) => {
    samplePath(track, s + 1.2, a);
    samplePath(track, s - 1.2, b);
    g.position.set((a.x + b.x) / 2, (a.y + b.y) / 2 + 0.08, (a.z + b.z) / 2);
    g.rotation.set(-Math.atan2(a.y - b.y, 2.4), Math.atan2(a.x - b.x, a.z - b.z), 0, "YXZ");
  };
  return {
    name: "traffic-farm",
    object: root,
    update(ctx: FrameContext) {
      const far = Math.hypot(ctx.cameraPosition.x - cx, ctx.cameraPosition.z - cz) > 900;
      tractor.visible = trailer.visible = !far;
      if (far) return;
      const s = ctx.time * speed;
      place(tractor, s);
      place(trailer, s - 5.4);
      tractor.position.y += Math.sin(ctx.time * 11) * 0.02;
      for (const w of spinners) w.mesh.rotation.x = (s / w.r) % (Math.PI * 2);
    },
  };
}

// ---------------------------------------------------------------------------
// Hot-air balloons
// ---------------------------------------------------------------------------

type BalloonSpec = { colours: string[]; cx: number; cz: number; rx: number; rz: number; period: number; phase: number; dir: 1 | -1; alt: number; scale: number };

const BALLOONS: BalloonSpec[] = [
  { colours: ["#e8473b", "#ffd23f", "#2fb3a8", "#2f5fd0", "#ef7fb0"], cx: -80, cz: -40, rx: 1150, rz: 820, period: 1500, phase: 0.1, dir: 1, alt: 205, scale: 1 },
  { colours: ["#9b6be0", "#ffffff", "#5cc98a", "#ffffff"], cx: 120, cz: 60, rx: 900, rz: 1050, period: 1900, phase: 0.55, dir: -1, alt: 245, scale: 0.85 },
];

function balloonGeometry(colours: string[]) {
  const prof: THREE.Vector2[] = [];
  const pts: [number, number][] = [
    [0.0, 0],
    [1.6, 0.4],
    [2.4, 2.0],
    [5.5, 6.5],
    [8.6, 11.5],
    [9.6, 15.5],
    [9.3, 19],
    [7.6, 22],
    [4.4, 24.2],
    [0.0, 25],
  ];
  for (const [r, y] of pts) prof.push(new THREE.Vector2(r, y));
  const env = new THREE.LatheGeometry(prof, 24).toNonIndexed();
  const pos = env.attributes.position as THREE.BufferAttribute;
  const col = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  // colour by gore (24 segments → stripes), with a band near the equator
  for (let i = 0; i < pos.count; i += 3) {
    const x = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
    const z = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
    const y = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
    const a = Math.atan2(z, x) + Math.PI;
    const gore = Math.floor((a / (Math.PI * 2)) * 12) % colours.length;
    c.set(colours[gore]);
    if (y > 14 && y < 17) c.set("#ffffff");
    for (let k = 0; k < 3; k += 1) col.set([c.r, c.g, c.b], (i + k) * 3);
  }
  env.setAttribute("color", new THREE.BufferAttribute(col, 3));
  env.setAttribute("paint", new THREE.BufferAttribute(new Float32Array(pos.count), 1));
  env.deleteAttribute("uv");
  env.translate(0, 4.2, 0);
  const parts: Part[] = [env as Part];
  parts.push(box(1.7, 1.2, 1.7, 0, 0.6, 0, "#9a6a3c"));
  parts.push(box(1.8, 0.15, 1.8, 0, 1.25, 0, "#6e4a2a"));
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const rope = new THREE.CylinderGeometry(0.04, 0.04, 3.6, 4);
      rope.rotateX(sz * 0.22);
      rope.rotateZ(-sx * 0.22);
      rope.translate(sx * 1.2, 3.0, sz * 1.2);
      parts.push(colorize(rope, "#4a3a2a"));
    }
  }
  parts.push(box(0.8, 0.5, 0.8, 0, 2.7, 0, "#30333f"));
  parts.push(sphere(0.35, 0.5, 1.45, 0.4, "#f3c9a0"));
  parts.push(sphere(0.35, -0.45, 1.45, -0.3, "#f3c9a0"));
  return merge(parts);
}

export function balloonPosition(spec: BalloonSpec, t: number, out: THREE.Vector3) {
  const a = (t / spec.period + spec.phase) * Math.PI * 2 * spec.dir;
  const x = spec.cx + Math.cos(a) * spec.rx + Math.sin(a * 3.1) * 60;
  const z = spec.cz + Math.sin(a) * spec.rz + Math.cos(a * 2.3) * 50;
  const y = Math.max(naturalHeight(x, z) + 80, spec.alt + Math.sin(t * 0.05 + spec.phase * 9) * 18);
  return out.set(x, y, z);
}

export function createBalloonSystem(_init: SystemInit): WorldSystem {
  const root = new THREE.Group();
  root.name = "traffic-balloons";
  const mat = toonVertexColors({ thickness: 0.003 });
  const flameMat = glowMaterial("#ffb52e");
  const items = BALLOONS.map((spec) => {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(balloonGeometry(spec.colours), mat));
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.35, 1.6, 6), flameMat);
    flame.position.set(0, 3.7, 0);
    g.add(flame);
    g.scale.setScalar(spec.scale * 1.2);
    root.add(g);
    return { spec, g, flame, smoothY: spec.alt };
  });
  const p = new THREE.Vector3();
  return {
    name: "traffic-balloons",
    object: root,
    update(ctx: FrameContext) {
      for (const it of items) {
        balloonPosition(it.spec, ctx.time, p);
        it.g.position.copy(p);
        it.g.rotation.y = ctx.time * 0.03 + it.spec.phase * 10;
        // Burner: short deterministic bursts.
        const burn = Math.sin(ctx.time * 0.37 + it.spec.phase * 20) > 0.6;
        it.flame.visible = burn;
        if (burn) it.flame.scale.set(1, 0.8 + Math.abs(Math.sin(ctx.time * 23)) * 0.6, 1);
      }
    },
  };
}
