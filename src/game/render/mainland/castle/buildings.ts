import * as THREE from "three";
import { at, paint, paintBy, textGeometry, textWidth } from "../../props/countryside-geo";
import { PAL, merge, mergeCloth, pball, pbox, prod, v3, withSway } from "../../props/kit";
import type { HouseSpec } from "../../structures";
import { houseLiteGeometry, houseMidGeometry } from "./house";
import type { Geo } from "./common";
import type { WindowQuad } from "./windows";

/**
 * Building blocks shared by the town and the climb: market-town townhouse
 * specs (reusing the harbour village's `houseGeometry`, so the art matches),
 * their lit-window layout, the church, stone walls with battlements, towers,
 * gatehouses, flags and bunting. Everything is vertex-coloured local-space
 * geometry (front = +Z) for the kit baker.
 */

// ---------------------------------------------------------------- palette

export const STONE = {
  light: "#e6dac4",
  mid: "#cdbfa4",
  warm: "#d8c6a3",
  dark: "#a8977c",
  deep: "#8a7b66",
  cap: "#efe5d2",
  slate: "#5d6b80",
  slateDark: "#4a566a",
  roof: "#c4553b",
  roofDark: "#a9432f",
  wood: "#7a4b2a",
  iron: "#2c3138",
  gold: "#e9b43c",
  glass: "#2f4f7a",
};

const TOWN_WALLS = ["#f3e3c3", "#f6d7b0", "#e9c9a0", "#f2cfc4", "#d9e7d0", "#fbe6a2", "#cfe3ef", "#f7c9a8", "#efe0d0", "#e6b98f", "#f0d9a8"];
const TOWN_ROOFS: [string, string][] = [
  ["#c4553b", "#a9432f"],
  ["#d0673f", "#b5502f"],
  ["#b9472f", "#9c3a27"],
  ["#5d6b80", "#4a566a"],
  ["#c9783f", "#ad6233"],
];
const SHUTTERS = ["#2f6f9f", "#3b8f6a", "#2a5b8a", "#8a3b3b", "#5aa0b8", "#d08a2f", "#6b8f3a", "#7a5aa0"];
const TRIMS = ["#fbf8f1", "#efe4cf", "#e6d6b8"];

type Shop = NonNullable<HouseSpec["shop"]>;
export const TOWN_SHOPS: Shop[] = [
  { text: "CAFE", board: "#2f5a4f", ink: "#fbe6a2", awning: [PAL.green, PAL.white] },
  { text: "VELO CAFE", board: "#e2483d", ink: "#ffffff", awning: [PAL.red, PAL.white] },
  { text: "BISTRO", board: "#26406e", ink: "#ffffff", awning: [PAL.blue, PAL.white] },
  { text: "BAR", board: "#7a4b2a", ink: "#fbe6a2", awning: [PAL.orange, PAL.cream] },
];
export const OTHER_SHOPS: Shop[] = [
  { text: "BOULANGERIE", board: "#7a4b2a", ink: "#fbe6a2", awning: [PAL.orange, PAL.cream] },
  { text: "GELATO", board: "#f27ba6", ink: "#ffffff", awning: [PAL.pink, PAL.white] },
  { text: "CYCLES", board: "#2aa69a", ink: "#ffffff", awning: [PAL.teal, PAL.cream] },
  { text: "FROMAGE", board: "#d08a2f", ink: "#ffffff", awning: [PAL.yellow, PAL.white] },
  { text: "PHARMACIE", board: "#3b8f6a", ink: "#ffffff", awning: [PAL.green, PAL.cream] },
  { text: "HOTEL", board: "#26406e", ink: "#fbe6a2", awning: [PAL.navy, PAL.white] },
];

const pick = <T>(rng: () => number, arr: readonly T[]): T => arr[Math.floor(rng() * arr.length) % arr.length];

export const FLOOR_H = 2.8;

/** Townhouse spec: taller and more ornate than the island village. */
export function townhouseSpec(
  rng: () => number,
  w: number,
  d: number,
  opts: { shop?: Shop | null; minFloors?: number; maxFloors?: number; tight?: boolean } = {}
): HouseSpec {
  const minF = opts.minFloors ?? 2;
  const maxF = opts.maxFloors ?? 4;
  const floors = Math.min(maxF, minF + Math.floor(rng() * (maxF - minF + 1)));
  const r = rng();
  return {
    w,
    d,
    floors: Math.max(opts.shop ? 2 : 1, floors),
    extra: 0.4 + rng() * 0.45,
    wall: pick(rng, TOWN_WALLS),
    trim: pick(rng, TRIMS),
    roof: pick(rng, TOWN_ROOFS),
    shutter: pick(rng, SHUTTERS),
    roofType: opts.tight ? (r < 0.85 ? "gable" : "hip") : r < 0.7 ? "gable" : r < 0.93 ? "hip" : "flat",
    shop: opts.shop ?? null,
    balcony: rng() < (opts.tight ? 0.25 : 0.55),
    flowers: 0.45 + rng() * 0.5,
    chimney: rng() < 0.75 ? (rng() < 0.5 ? 0 : 1) : -1,
    doorX: (rng() < 0.5 ? -1 : 1) * (w > 6.5 ? w * 0.16 : 0) * (rng() < 0.3 ? 0 : 1),
    seed: Math.floor(rng() * 1e9),
  };
}

/** House geometry in local space (front +Z, floor at y 0) + its lit windows (local). Low-poly (see house.ts). */
export function townhouse(spec: HouseSpec, foundation: number, frontStep = 0) {
  return { geo: houseLiteGeometry(spec, foundation, frontStep), windows: houseWindowsLocal(spec) };
}

/** Cheap mid-distance proxy of a townhouse for the distance LOD (same footprint / windows / colours). */
export function houseProxy(spec: HouseSpec, foundation: number): Geo {
  return houseMidGeometry(spec, foundation);
}

/** Mirrors the glass layout of `houseGeometry` (see `villageWindows` in structures). */
export type LocalWindow = { p: THREE.Vector3; w: number; h: number; kind: WindowQuad["kind"]; arched?: boolean; yaw?: number };

export function houseWindowsLocal(spec: HouseSpec): LocalWindow[] {
  const out: LocalWindow[] = [];
  const { w } = spec;
  const fz = spec.d / 2;
  const push = (x: number, y: number, z: number, ww: number, wh: number, kind: WindowQuad["kind"]) => out.push({ p: new THREE.Vector3(x, y, z), w: ww, h: wh, kind });
  const glass = (x: number, y: number, tall: boolean) => {
    const wh = tall ? 2.1 : 1.3;
    push(x, y + wh / 2, fz + 0.1, 0.89, wh - 0.06, "window");
  };
  const dx = spec.doorX;
  push(dx + 0.85, 2.11, fz + 0.15, 0.2, 0.22, "lantern");
  const nWin = Math.max(1, Math.floor((w - 1.4) / 2.3));
  const slots: number[] = [];
  for (let i = 0; i < nWin + 1; i++) slots.push(-w / 2 + ((i + 0.5) * w) / (nWin + 1));
  if (spec.shop) {
    const sw = Math.min(w - 2.4, 3.2);
    const sx = dx > 0 ? dx - 0.9 - sw / 2 - 0.2 : dx + 0.9 + sw / 2 + 0.2;
    push(sx, 1.35, fz + 0.12, sw, 1.7, "shop");
  } else {
    for (const x of slots) if (Math.abs(x - dx) > 1.3) glass(x, 1.0, false);
  }
  for (let f = 1; f < spec.floors; f++) {
    const y = f * FLOOR_H + 0.75;
    const balconyHere = spec.balcony && f === 1;
    for (const x of slots) {
      const centre = Math.abs(x) < w / 4 + 0.2;
      glass(x, balconyHere && centre ? f * FLOOR_H + 0.1 : y, balconyHere && centre);
    }
  }
  return out;
}

/** Transform local window records to world quads. */
export function placeWindows(
  local: LocalWindow[],
  m: THREE.Matrix4,
  yaw: number,
  seed: number,
  out: WindowQuad[]
) {
  const p = new THREE.Vector3();
  for (const w of local) {
    p.copy(w.p).applyMatrix4(m);
    out.push({ x: p.x, y: p.y, z: p.z, yaw: yaw + (w.yaw ?? 0), w: w.w, h: w.h, kind: w.kind, seed, arched: w.arched });
  }
}

// ---------------------------------------------------------------- primitives

/** Stone block with darker lower courses (vertex gradient) — bottom at y. */
export function stoneBox(w: number, h: number, d: number, x: number, y: number, z: number, light = STONE.warm, dark = STONE.dark): Geo {
  const g = at(new THREE.BoxGeometry(w, h, d), x, y + h / 2, z);
  const a = new THREE.Color(dark);
  const b = new THREE.Color(light);
  return paintBy(g, (p, _n, out) => {
    const t = Math.min(1, Math.max(0, (p.y - y) / Math.max(0.01, Math.min(h, 3))));
    out.copy(a).lerp(b, t);
  });
}

/** Round-headed opening (dark recess) on a +Z wall: rect + half disc. */
export function archShape(parts: Geo[], x: number, y: number, z: number, w: number, h: number, hex: string, depth = 0.12, ry = 0) {
  const rect = new THREE.BoxGeometry(w, h - w / 2, depth);
  rect.translate(0, (h - w / 2) / 2, 0);
  const top = new THREE.CylinderGeometry(w / 2, w / 2, depth, 12, 1, false, 0, Math.PI);
  top.rotateX(Math.PI / 2);
  top.rotateZ(Math.PI / 2);
  top.translate(0, h - w / 2, 0);
  for (const g of [rect, top]) {
    g.rotateY(ry);
    parts.push(paint(at(g, x, y, z), hex));
  }
}

/** Merlons along a wall top running along local X (length L) at height y, wall thickness t. */
export function battlements(parts: Geo[], L: number, y: number, t: number, z = 0, hex = STONE.warm, merlon = 0.9, gap = 0.7) {
  const n = Math.max(1, Math.floor((L + gap) / (merlon + gap)));
  const used = n * merlon + (n - 1) * gap;
  for (let i = 0; i < n; i++) {
    const x = -used / 2 + merlon / 2 + i * (merlon + gap);
    parts.push(pbox(merlon, 1.0, t, hex, x, y, z));
  }
}

/** Triangular flag (pennant) or rectangular banner on a pole top; cloth with sway. Pole is separate. */
export function flagCloth(w: number, h: number, colours: [string, string], swallow = false, phase = 0): Geo {
  const parts: Geo[] = [];
  const stripes = 3;
  for (let i = 0; i < stripes; i++) {
    const g = new THREE.PlaneGeometry(w, h / stripes, 4, 1);
    g.translate(w / 2, h / 2 - h / 2 + (i + 0.5) * (h / stripes) - h / 2, 0);
    parts.push(paint(g, i % 2 ? colours[1] : colours[0]));
  }
  let cloth = merge(parts);
  if (swallow) {
    // Notch the fly end: pull the middle vertices in.
    const pos = cloth.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      if (x > w * 0.99 && Math.abs(y) < h * 0.2) pos.setX(i, w * 0.75);
    }
  }
  cloth = withSway(cloth, (p) => (p.x / w) * 1.2, phase);
  return cloth;
}

/** Pennant triangle cloth (tapers to the fly end). */
export function pennantCloth(w: number, h: number, hex: string, phase = 0): Geo {
  const g = new THREE.BufferGeometry();
  const verts = new Float32Array([0, h / 2, 0, 0, -h / 2, 0, w, 0, 0]);
  g.setAttribute("position", new THREE.BufferAttribute(verts, 3));
  g.computeVertexNormals();
  return withSway(paint(g, hex), (p) => (p.x / w) * 1.3, phase);
}

/** Bunting between two world points: string (solid) + flags (cloth), both world-space. */
export function bunting(a: THREE.Vector3, b: THREE.Vector3, colours: readonly string[], phase: number): { line: Geo; flags: Geo } | null {
  const span = a.distanceTo(b);
  if (span < 3) return null;
  const sag = Math.min(1.6, span * 0.06);
  const P = (t: number) => new THREE.Vector3().lerpVectors(a, b, t).add(new THREE.Vector3(0, -sag * 4 * t * (1 - t), 0));
  const line: Geo[] = [];
  const K = Math.max(4, Math.round(span / 2.5));
  for (let i = 0; i < K; i++) line.push(prod(P(i / K), P((i + 1) / K), 0.015, "#f4efe6", 3));
  const dir = new THREE.Vector3().subVectors(b, a).setY(0).normalize();
  const yaw = Math.atan2(-dir.z, dir.x);
  const n = Math.floor(span / 0.5);
  const flags: Geo[] = [];
  for (let i = 1; i < n; i++) {
    const t = i / n;
    const p = P(t);
    const tri = new THREE.ConeGeometry(0.17, 0.34, 3, 1);
    tri.rotateZ(Math.PI);
    tri.scale(1, 1, 0.12);
    tri.rotateY(yaw);
    const g = withSway(paint(at(tri, p.x, p.y - 0.17, p.z), colours[i % colours.length]), (q) => Math.max(0, p.y - q.y) * 1.4 + 0.1 * Math.sin(Math.PI * t), phase);
    flags.push(g);
  }
  return { line: merge(line), flags: mergeCloth(flags) };
}

// ---------------------------------------------------------------- church

export type ChurchGeo = { geo: Geo; windows: LocalWindow[]; top: THREE.Vector3 };

/**
 * Romanesque market church, front (tower + door) at +Z, origin at the front
 * centre of the nave floor. W × L nave with lower aisles, apse at the back,
 * a tall square tower with belfry, clock faces, pinnacles and an
 * octagonal slate spire — ~48 m, the town's landmark from afar.
 */
export function churchGeometry(foundation: number, W = 11, L = 24): ChurchGeo {
  const parts: Geo[] = [];
  const windows: ChurchGeo["windows"] = [];
  const H = 11;
  const zc = -L / 2; // nave centre z (front at 0)
  const wall = "#ecdfc6";
  const quoin = "#d7c4a2";
  // Plinth down to the terrain.
  parts.push(stoneBox(W + 7.6, foundation + 0.6, L + 2, 0, -foundation, zc - 0.5, STONE.warm, STONE.deep));
  // Nave.
  parts.push(pbox(W, H, L, wall, 0, 0, zc));
  const roofH = W * 0.42;
  const gable = (w: number, h: number, l: number, hexA: string, hexB: string, y: number, z: number, x = 0) => {
    const shape = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(0, h)]);
    const g = new THREE.ExtrudeGeometry(shape, { depth: l, bevelEnabled: false });
    g.translate(0, 0, -l / 2);
    parts.push(
      paintBy(at(g, x, y, z), (p, n, out) => {
        if (Math.abs(n.z) > 0.9) out.set(wall);
        else out.set(Math.floor((p.y - y) * 1.6) % 2 ? hexA : hexB);
      })
    );
  };
  gable(W + 1.0, roofH, L + 0.6, STONE.roof, STONE.roofDark, H, zc);
  parts.push(pbox(W + 0.5, 0.35, L + 0.3, quoin, 0, H - 0.3, zc));
  // Aisles (lean-to roofs).
  const AW = 3.6;
  const AH = 6.2;
  for (const s of [-1, 1]) {
    parts.push(pbox(AW, AH, L - 4, wall, s * (W / 2 + AW / 2), 0, zc - 1));
    const roof = new THREE.BoxGeometry(AW + 1.0, 0.25, L - 3.6);
    roof.rotateZ(-s * 0.42);
    parts.push(paint(at(roof, s * (W / 2 + AW / 2 - 0.05), AH + 0.8, zc - 1), STONE.roofDark));
    // Buttresses + tall arched windows.
    for (let i = 0; i < 4; i++) {
      const z = -4.5 - i * ((L - 6) / 4);
      parts.push(pbox(0.7, AH - 0.4, 1.0, quoin, s * (W / 2 + AW + 0.3), 0, z + 2.0));
      archShape(parts, s * (W / 2 + AW + 0.04), 1.6, z, 1.1, 3.2, STONE.glass, 0.1, s * Math.PI / 2);
      windows.push({ p: new THREE.Vector3(s * (W / 2 + AW + 0.1), 1.6 + 1.6, z), w: 1.0, h: 3.1, kind: "church", arched: true, yaw: s * Math.PI / 2 });
      // Clerestory above the aisle roof.
      archShape(parts, s * (W / 2 + 0.04), AH + 1.6, z + 0.3, 0.8, 2.0, STONE.glass, 0.1, s * Math.PI / 2);
      windows.push({ p: new THREE.Vector3(s * (W / 2 + 0.1), AH + 1.6 + 1.0, z + 0.3), w: 0.75, h: 1.95, kind: "church", arched: true, yaw: s * Math.PI / 2 });
    }
  }
  // Apse.
  const apse = new THREE.CylinderGeometry(W / 2 - 0.3, W / 2 - 0.3, H - 2, 14, 1, false, Math.PI / 2, Math.PI);
  parts.push(paint(at(apse, 0, (H - 2) / 2, -L), wall));
  const apseRoof = new THREE.ConeGeometry(W / 2 + 0.3, 3.4, 14, 1, false, Math.PI / 2, Math.PI);
  parts.push(paintBy(at(apseRoof, 0, H - 2 + 1.7, -L), (p, _n, out) => out.set(Math.floor(p.y * 1.6) % 2 ? STONE.roof : STONE.roofDark)));

  // Front gable infill + rose window + door (door is in the tower).
  // Tower: centred on the facade, protruding forward.
  const T = 6.6;
  const TH = 30;
  const tz = 1.6;
  parts.push(stoneBox(T, TH, T, 0, 0, tz - T / 2 + 1.2, "#efe3cc", "#cdbb9a"));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push(pbox(0.5, TH, 0.5, quoin, sx * (T / 2), 0, tz - T / 2 + 1.2 + sz * (T / 2)));
  const tcz = tz - T / 2 + 1.2;
  const front = tcz + T / 2;
  // String courses.
  for (const y of [9, 17, 23.5]) parts.push(pbox(T + 0.5, 0.35, T + 0.5, quoin, 0, y, tcz));
  // Door: big round-headed portal with steps.
  archShape(parts, 0, 0, front + 0.05, 2.6, 4.6, STONE.deep, 0.14);
  archShape(parts, 0, 0, front + 0.1, 2.1, 4.1, "#6a3f22", 0.12);
  parts.push(pbox(0.08, 3.6, 0.06, "#4b2c17", 0, 0, front + 0.18));
  for (let i = 0; i < 3; i++) parts.push(pbox(4.4 - i * 0.6, 0.18, 1.4 - i * 0.4, STONE.cap, 0, -0.36 + i * 0.18, front + 0.7 - i * 0.2));
  // Rose window.
  const rose = new THREE.CylinderGeometry(1.25, 1.25, 0.14, 16);
  rose.rotateX(Math.PI / 2);
  parts.push(paint(at(rose, 0, 12.6, front + 0.05), "#3f6fae"));
  for (let k = 0; k < 4; k++) {
    const spoke = new THREE.BoxGeometry(2.5, 0.12, 0.08);
    spoke.rotateZ((k * Math.PI) / 4);
    parts.push(paint(at(spoke, 0, 12.6, front + 0.12), quoin));
  }
  parts.push(paint(at(new THREE.CylinderGeometry(0.32, 0.32, 0.1, 10).rotateX(Math.PI / 2), 0, 12.6, front + 0.14), STONE.gold));
  const ring = new THREE.TorusGeometry(1.3, 0.14, 4, 20);
  parts.push(paint(at(ring, 0, 12.6, front + 0.12), quoin));
  windows.push({ p: new THREE.Vector3(0, 12.6, front + 0.08), w: 2.2, h: 2.2, kind: "church", arched: true });
  // Slit windows up the shaft (other faces).
  for (const [ry, ox, oz] of [
    [Math.PI / 2, T / 2, 0],
    [-Math.PI / 2, -T / 2, 0],
  ] as const) {
    archShape(parts, ox, 6.5, tcz + oz, 0.5, 1.6, STONE.glass, 0.1, ry);
    archShape(parts, ox, 19, tcz + oz, 0.5, 1.6, STONE.glass, 0.1, ry);
  }
  // Clock faces on all four sides.
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2;
    const nx = Math.sin(a);
    const nz = Math.cos(a);
    const cx = nx * (T / 2 + 0.08);
    const cz = tcz + nz * (T / 2 + 0.08);
    const face = new THREE.CylinderGeometry(1.35, 1.35, 0.12, 20);
    face.rotateX(Math.PI / 2);
    face.rotateY(a);
    parts.push(paint(at(face, cx, 20.5, cz), "#fbf6ec"));
    const rim = new THREE.TorusGeometry(1.4, 0.12, 4, 20);
    rim.rotateY(a);
    parts.push(paint(at(rim, cx + nx * 0.04, 20.5, cz + nz * 0.04), STONE.gold));
    const hand1 = new THREE.BoxGeometry(0.12, 0.95, 0.05);
    hand1.translate(0, 0.42, 0);
    hand1.rotateZ(0.5);
    hand1.rotateY(a);
    parts.push(paint(at(hand1, cx + nx * 0.1, 20.5, cz + nz * 0.1), "#26242b"));
    const hand2 = new THREE.BoxGeometry(0.12, 0.65, 0.05);
    hand2.translate(0, 0.3, 0);
    hand2.rotateZ(-2.1);
    hand2.rotateY(a);
    parts.push(paint(at(hand2, cx + nx * 0.1, 20.5, cz + nz * 0.1), "#26242b"));
    windows.push({ p: new THREE.Vector3(cx + nx * 0.05, 20.5, cz + nz * 0.05), w: 2.3, h: 2.3, kind: "church", arched: true, yaw: a });
    // Belfry: paired arched openings.
    for (const o of [-1.1, 1.1]) {
      const ox = Math.cos(a) * o;
      const oz = -Math.sin(a) * o;
      archShape(parts, nx * (T / 2 + 0.02) + ox, 24.4, tcz + nz * (T / 2 + 0.02) + oz, 1.4, 3.6, "#2b2530", 0.14, a);
    }
  }
  // Cornice + pinnacles + spire.
  parts.push(pbox(T + 1.0, 0.6, T + 1.0, quoin, 0, TH - 0.6, tcz));
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      parts.push(pbox(0.8, 1.6, 0.8, "#efe3cc", sx * (T / 2), TH, tcz + sz * (T / 2)));
      const pin = new THREE.ConeGeometry(0.55, 2.6, 4);
      pin.rotateY(Math.PI / 4);
      parts.push(paint(at(pin, sx * (T / 2), TH + 1.6 + 1.3, tcz + sz * (T / 2)), STONE.slate));
    }
  const SH = 15;
  const spire = new THREE.ConeGeometry(T / 2 + 0.2, SH, 8, 1);
  spire.rotateY(Math.PI / 8);
  parts.push(paintBy(at(spire, 0, TH + SH / 2, tcz), (p, n, out) => out.set(n.x + n.z > 0 ? STONE.slate : STONE.slateDark)));
  // Little dormers on the spire base.
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2;
    const g = new THREE.BoxGeometry(0.9, 1.3, 0.9);
    g.rotateY(a);
    parts.push(paint(at(g, Math.sin(a) * 2.3, TH + 2.6, tcz + Math.cos(a) * 2.3), STONE.slateDark));
  }
  parts.push(pball(0.35, STONE.gold, 0, TH + SH + 0.2, tcz, 1, 8));
  parts.push(pbox(0.16, 2.4, 0.16, STONE.gold, 0, TH + SH + 0.3, tcz));
  parts.push(pbox(1.2, 0.16, 0.16, STONE.gold, 0, TH + SH + 1.8, tcz));
  // Weathercock.
  parts.push(paint(at(new THREE.BoxGeometry(0.7, 0.4, 0.06), 0.15, TH + SH + 2.9, tcz), STONE.gold));
  // Front gable wall above the aisles (nave front face visible either side of the tower).
  for (const s of [-1, 1]) archShape(parts, s * (W / 2 - 1.6), 3.5, 0.02, 1.0, 2.6, STONE.glass, 0.1);
  for (const s of [-1, 1]) windows.push({ p: new THREE.Vector3(s * (W / 2 - 1.6), 3.5 + 1.3, 0.06), w: 0.95, h: 2.55, kind: "church", arched: true });
  return { geo: merge(parts), windows, top: new THREE.Vector3(0, TH + SH + 3, tcz) };
}

// ---------------------------------------------------------------- shop text helper (signs)

export function signBoard(text: string, board: string, ink: string, h = 0.34): Geo {
  const tw = textWidth(text, h) + 0.6;
  return merge([pbox(tw, h + 0.3, 0.1, board, 0, -0.15, 0), at(textGeometry(text, h, ink, 0.5), 0, 0, 0.06)]);
}

export { v3 };
