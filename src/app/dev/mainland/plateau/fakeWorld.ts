import * as THREE from "three";
import type { PathXZ } from "@/game/render/mainland/types";
import { toonMaterial } from "@/game/render/toon";

/**
 * A fake rolling plateau for the plateau kit dev page: analytic height field
 * with flattened pads where the foundation would carve (airfield, stadium,
 * village squares, the crossing), a few hand-drawn roads and a terrain mesh.
 */

const base = (x: number, z: number) =>
  44 + 14 * Math.sin(x * 0.0055 + 1) * Math.cos(z * 0.0048) + 7 * Math.sin((x - z) * 0.0105) + 2.5 * Math.sin(x * 0.03) * Math.sin(z * 0.027);

type Pad = { kind: "circle"; x: number; z: number; r: number; fade: number; h: number } | { kind: "rect"; a: [number, number]; b: [number, number]; half: number; fade: number; h: number };

export const SITES = {
  strade: [
    { x: -1150, z: -170 },
    { x: -1020, z: -260 },
    { x: -880, z: -230 },
    { x: -760, z: -300 },
    { x: -640, z: -380 },
    { x: -520, z: -350 },
    { x: -420, z: -250 },
    { x: -330, z: -140 },
  ] as PathXZ,
  villageRoad: [
    { x: -330, z: -140 },
    { x: -290, z: 0 },
    { x: -250, z: 140 },
    { x: -150, z: 290 },
    { x: 0, z: 380 },
    { x: 150, z: 420 },
    { x: 300, z: 410 },
    { x: 440, z: 360 },
    { x: 560, z: 290 },
    { x: 700, z: 300 },
  ] as PathXZ,
  villages: [
    { x: -255, z: 130, style: "tuscan" as const },
    { x: 140, z: 420, style: "provencal" as const },
    { x: 500, z: 330, style: "flemish" as const },
  ],
  crossingRoad: [
    { x: -760, z: 120 },
    { x: -720, z: 300 },
    { x: -700, z: 520 },
    { x: -690, z: 760 },
  ] as PathXZ,
  crossing: { x: -702, z: 500 },
  railHeading: Math.PI / 2 - 0.25,
  airfield: { start: { x: 260, z: -520 }, end: { x: 860, z: -430 } },
  airfieldRoad: [
    { x: 200, z: -420 },
    { x: 500, z: -380 },
    { x: 900, z: -320 },
  ] as PathXZ,
  stadium: { x: 1000, z: 480 },
  stadiumHeading: -Math.PI / 2,
  cityRoad: [
    { x: 700, z: 300 },
    { x: 760, z: 420 },
    { x: 790, z: 480 },
  ] as PathXZ,
};

const pads: Pad[] = [];
function circlePad(x: number, z: number, r: number, fade: number) {
  pads.push({ kind: "circle", x, z, r, fade, h: base(x, z) });
}
function rectPad(a: [number, number], b: [number, number], half: number, fade: number) {
  pads.push({ kind: "rect", a, b, half, fade, h: (base(a[0], a[1]) + base(b[0], b[1])) / 2 });
}
rectPad([SITES.airfield.start.x, SITES.airfield.start.z], [SITES.airfield.end.x, SITES.airfield.end.z], 55, 80);
circlePad(SITES.stadium.x, SITES.stadium.z, 175, 90);
circlePad(SITES.crossing.x, SITES.crossing.z, 40, 120);
for (const v of SITES.villages) circlePad(v.x, v.z, 45, 70);

export function heightAt(x: number, z: number) {
  let h = base(x, z);
  for (const p of pads) {
    let d: number;
    if (p.kind === "circle") d = Math.hypot(x - p.x, z - p.z) - p.r;
    else {
      const [ax, az] = p.a;
      const [bx, bz] = p.b;
      const dx = bx - ax;
      const dz = bz - az;
      const L2 = dx * dx + dz * dz;
      const t = THREE.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / L2, 0, 1);
      d = Math.hypot(x - (ax + dx * t), z - (az + dz * t)) - p.half;
    }
    const w = 1 - THREE.MathUtils.smoothstep(d, 0, p.fade);
    h += (p.h - h) * w;
  }
  return h;
}

export const BOUNDS = { minX: -1400, maxX: 1300, minZ: -800, maxZ: 1000 };

/** Vertex-coloured terrain mesh with a few crop parcels painted in. */
export function terrainMesh(cell = 6) {
  const w = BOUNDS.maxX - BOUNDS.minX;
  const d = BOUNDS.maxZ - BOUNDS.minZ;
  const g = new THREE.PlaneGeometry(w, d, Math.round(w / cell), Math.round(d / cell));
  g.rotateX(-Math.PI / 2);
  g.translate(BOUNDS.minX + w / 2, 0, BOUNDS.minZ + d / 2);
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  const lo = new THREE.Color("#8fdc55");
  const hi = new THREE.Color("#c8d96a");
  const parcels: { x: number; z: number; r: number; col: string }[] = [
    { x: -560, z: -150, r: 90, col: "#e9cf6a" },
    { x: -900, z: -420, r: 110, col: "#b9d06a" },
    { x: 80, z: 200, r: 100, col: "#e2c35a" },
    { x: -450, z: 520, r: 120, col: "#c7d86e" },
    { x: 650, z: 60, r: 120, col: "#e9cf6a" },
  ];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = heightAt(x, z);
    pos.setY(i, y);
    c.copy(lo).lerp(hi, THREE.MathUtils.clamp((y - 34) / 30, 0, 1) * 0.7);
    for (const p of parcels) {
      const dd = Math.max(Math.abs(x - p.x), Math.abs(z - p.z));
      if (dd < p.r) c.set(p.col);
    }
    col.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, toonMaterial({ vertexColors: true }, { thickness: 0 }));
  m.receiveShadow = true;
  m.name = "fake-terrain";
  return m;
}

/** Plain asphalt ribbon following the terrain. */
export function asphaltRibbon(path: PathXZ, width: number) {
  const pts = resample(path, 3);
  const pos: number[] = [];
  const idx: number[] = [];
  pts.forEach((p, i) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const rx = -(b.z - a.z) / L;
    const rz = (b.x - a.x) / L;
    for (const s of [-1, 1]) {
      const x = p.x + rx * s * (width / 2);
      const z = p.z + rz * s * (width / 2);
      pos.push(x, Math.max(heightAt(x, z), heightAt(p.x, p.z)) + 0.08, z);
    }
    if (i > 0) {
      const k = (i - 1) * 2;
      idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  if ((g.attributes.normal as THREE.BufferAttribute).getY(0) < 0) g.setIndex(idx.map((_, i) => idx[i - (i % 3) + [0, 2, 1][i % 3]]));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, toonMaterial({ color: "#5d6475", polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }, { thickness: 0 }));
  m.receiveShadow = true;
  return m;
}

export function resample(path: PathXZ, step: number) {
  const out: { x: number; z: number }[] = [];
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i];
    const b = path[i + 1];
    const L = Math.hypot(b.x - a.x, b.z - a.z);
    const n = Math.max(1, Math.ceil(L / step));
    for (let k = 0; k < n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n });
  }
  out.push({ ...path[path.length - 1] });
  return out;
}

/** Catmull-Rom smoothing of a coarse polyline (dense output). */
export function smoothPath(path: PathXZ, step = 4): PathXZ {
  const curve = new THREE.CatmullRomCurve3(path.map((p) => new THREE.Vector3(p.x, 0, p.z)), false, "centripetal");
  const n = Math.ceil(curve.getLength() / step);
  return curve.getSpacedPoints(n).map((v) => ({ x: v.x, z: v.z }));
}
