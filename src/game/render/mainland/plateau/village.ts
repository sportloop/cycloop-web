import * as THREE from "three";
import { createRng } from "../../../core/math";
import { createFolk, type FolkSpec } from "../../event/folk";
import { CrowdAnim } from "../../event/people";
import { at, mergeParts, paint, paintBy, textGeometry, textWidth, type Geo } from "../../props/countryside-geo";
import { FLOWERS, PAL, pbox, pcyl, pick, prod, rbox } from "../../props/kit";
import { HARBOUR_PROPS } from "../../props/harbour";
import { VILLAGE_EXTRA_PROPS, buntingCloth } from "../../props/village-extra";
import { broadleafGeometry, cypressGeometry } from "../../props/vegetation";
import { houseGeometry, type HouseSpec } from "../../structures";
import { toonMaterial } from "../../toon";
import type { KitBuild, PathXZ, SiteContext } from "../types";
import { Hardscape } from "../hardscape";
import { drawnGround } from "../drawnGround";
import { registerWalkable } from "../../walkable";
import { zebraMesh } from "../zebra";
import { postBehind } from "../signage/post";
import { runSteps, type KitSteps } from "../steps";
import { Pacer, PathSampler, Sink, bakeProp, canvasTexture, finishBuild, fitFont, footprintRange, nightPool, nightQuad, rightOf, tickPlateau, trs, type Vec2 } from "./common";
import { carGeometry, scooterGeometry, bikeGeometry, type CarKind } from "./vehicles";
import { carFootprint, Parking } from "../../props/parking";

/**
 * Compact roadside / hilltop villages for the plateau "village chain". Three
 * styles so a chain reads as varied:
 *
 * - `tuscan`   — ochre & stone houses, terracotta roofs, a striped-marble
 *                Romanesque church with a tall campanile, octagonal fountain,
 *                cypresses.
 * - `provencal`— pastel houses with lavender / blue shutters, a whitewashed
 *                church with an open bell-gable + iron bell cage, an obelisk
 *                fountain under plane trees, parasols.
 * - `flemish`  — red-brick stepped-gable terraces with slate / pantile roofs,
 *                a brick church with a slate spire, a bluestone pump.
 *
 * Houses line the road (setback = road edge + pavement), a piazza opens on
 * one side with church, bell tower, fountain and a café terrace; parked
 * cars / scooters, street lamps (lit pools at night), lit windows, a few
 * locals. A sprint-sign spot is returned as a marker (signage kit builds the
 * sign). ~6 draw calls.
 */

export type VillageStyle = "tuscan" | "provencal" | "flemish";

export type VillageSpec = {
  /** Village centre (near the road; the piazza opens at the closest road point). */
  centre: Vec2;
  /** Road centreline through the village (direction of travel = point order). */
  roadPath: PathXZ;
  style: VillageStyle;
  /** Carriageway width (m). Default 6. */
  roadWidth?: number;
  /** Village name (entry boards). Defaults per style. */
  name?: string;
  /** Half-length of the built-up stretch along the road (m). Default 62. */
  halfLength?: number;
  /** Which side of the road the piazza opens on (+1 right of travel, −1 left). Default: the side `centre` lies on, else +1. */
  piazzaSide?: 1 | -1;
};

export type VillageBuild = KitBuild & {
  /** Sprint sign spot: road edge point + travel heading (signage kit builds the sign). */
  sprintMarker: { x: number; y: number; z: number; heading: number; s: number; side: 1 | -1 };
  /** Footprints to keep flora / props / traffic clear (houses, church, piazza). */
  footprints: { x: number; z: number; r: number }[];
  /** Arc-length range of the built-up stretch on `roadPath`. */
  range: [number, number];
  /** Piazza centre (world). */
  piazza: { x: number; y: number; z: number };
};

const FH = 2.8;

type Palette = {
  walls: string[];
  trims: string[];
  roofs: [string, string][];
  shutters: string[];
  pave: [string, string];
  piazza: [string, string];
  roofTypes: HouseSpec["roofType"][];
  name: string;
  cafe: { text: string; board: string; ink: string; awning: [string, string] };
  shops: { text: string; board: string; ink: string; awning: [string, string] }[];
};

const STYLES: Record<VillageStyle, Palette> = {
  tuscan: {
    walls: ["#e9c58f", "#dcae74", "#e8d2a6", "#d9b98c", "#f0dcb4", "#cfa77a"],
    trims: ["#efe2c4", "#e2d0a8"],
    roofs: [
      ["#c4553b", "#a9432f"],
      ["#cf6a43", "#b4532f"],
      ["#b9472f", "#9c3a27"],
    ],
    shutters: ["#5b6b3a", "#6b4a30", "#3f5a4f", "#7a8a4a"],
    pave: ["#d8c7a4", "#c9b58f"],
    piazza: ["#c99a72", "#b98a64"],
    roofTypes: ["gable", "gable", "hip"],
    name: "Montecolle",
    cafe: { text: "BAR", board: "#2f5a4f", ink: "#fbe6a2", awning: [PAL.green, PAL.white] },
    shops: [
      { text: "PANE", board: "#7a4b2a", ink: "#fbe6a2", awning: [PAL.orange, PAL.cream] },
      { text: "GELATO", board: "#f27ba6", ink: "#ffffff", awning: [PAL.pink, PAL.white] },
    ],
  },
  provencal: {
    walls: ["#f3e3c3", "#f6d7b0", "#efe6d6", "#f2cfc4", "#e9dcc0", "#f4e6b8"],
    trims: ["#fbf8f1", "#efe4cf"],
    roofs: [
      ["#d9774a", "#c4623a"],
      ["#e08a5a", "#c97446"],
    ],
    shutters: ["#8a7cc4", "#5aa0b8", "#6f9a8a", "#4f7fb0", "#a48fd0"],
    pave: ["#e6dcc6", "#d6c9ae"],
    piazza: ["#e3d4b2", "#d2c19c"],
    roofTypes: ["gable", "gable", "gable", "hip"],
    name: "Lavandrin",
    cafe: { text: "CAFE", board: "#26406e", ink: "#ffffff", awning: [PAL.blue, PAL.white] },
    shops: [
      { text: "BOULANGERIE", board: "#7a4b2a", ink: "#fbe6a2", awning: [PAL.yellow, PAL.white] },
      { text: "TABAC", board: "#b9472f", ink: "#ffffff", awning: [PAL.red, PAL.cream] },
    ],
  },
  flemish: {
    walls: ["#a8563a", "#b8654a", "#9c4f37", "#c07152", "#8f4a34", "#f2efe6", "#e9cf8a", "#a8563a"],
    trims: ["#f6f2ea", "#ece6da"],
    roofs: [
      ["#4f5866", "#3f4754"],
      ["#c0603a", "#a24f30"],
    ],
    shutters: ["#2f5a4f", "#26406e", "#1d1b20"],
    pave: ["#b9b6ad", "#a7a49b"],
    piazza: ["#8f8c86", "#7d7a74"],
    roofTypes: ["gable"],
    name: "Kasselberg",
    cafe: { text: "CAFE", board: "#1d1b20", ink: "#f6c945", awning: [PAL.red, PAL.white] },
    shops: [
      { text: "FRITUUR", board: "#f6c945", ink: "#1d1b20", awning: [PAL.yellow, PAL.white] },
      { text: "BAKKER", board: "#7a4b2a", ink: "#ffffff", awning: [PAL.orange, PAL.cream] },
    ],
  },
};

const prop = (id: string) => [...HARBOUR_PROPS, ...VILLAGE_EXTRA_PROPS].find((p) => p.id === id)!;

// ---------------------------------------------------------------- local builders (front faces +Z)

function shade(hex: string, k: number) {
  return "#" + new THREE.Color(hex).multiplyScalar(k).getHexString();
}

/** Gable prism along Z (ridge along Z), base at y. */
function gableZ(w: number, h: number, l: number, hex: string, y: number, z = 0): Geo {
  const s = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(0, h)]);
  const g = new THREE.ExtrudeGeometry(s, { depth: l, bevelEnabled: false });
  g.translate(0, y, z - l / 2);
  return paint(g, hex);
}

/** Pitched roof slabs over a gable along Z. */
function roofZ(w: number, h: number, l: number, hex: string, hexB: string, y: number, z = 0, over = 0.45): Geo[] {
  const theta = Math.atan2(h, w / 2);
  const L = Math.hypot(w / 2, h) + over;
  const out: Geo[] = [];
  for (const s of [-1, 1]) {
    const g = new THREE.BoxGeometry(L, 0.16, l + over * 2);
    g.translate(L / 2, 0, 0);
    g.rotateZ(-theta);
    if (s < 0) {
      g.scale(-1, 1, 1);
      // Mirroring flips the winding: rebuild normals from the flipped triangles.
      const ni = g.toNonIndexed();
      const a = ni.attributes.position.array as Float32Array;
      for (let i = 0; i < a.length; i += 9) for (let k = 0; k < 3; k++) [a[i + 3 + k], a[i + 6 + k]] = [a[i + 6 + k], a[i + 3 + k]];
      ni.computeVertexNormals();
      out.push(paint(at(ni, 0, y + h + 0.1, z), hexB));
      continue;
    }
    out.push(paint(at(g, 0, y + h + 0.1, z), hex));
  }
  const ridge = new THREE.CylinderGeometry(0.16, 0.16, l + over * 2, 6);
  ridge.rotateX(Math.PI / 2);
  out.push(paint(at(ridge, 0, y + h + 0.18, z), hexB));
  return out;
}

type Win = { x: number; y: number; w: number; h: number };

/** Arched (or pointed) window/door opening: dark recess + trim. */
function arch(parts: Geo[], x: number, y: number, z: number, w: number, h: number, fill: string, trim: string, pointed = false) {
  parts.push(pbox(w + 0.3, h + 0.15, 0.1, trim, x, y - 0.1, z));
  parts.push(pbox(w, h - w / 2, 0.12, fill, x, y, z + 0.02));
  if (pointed) {
    const s = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(0, w * 0.75)]);
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.12, bevelEnabled: false });
    parts.push(paint(at(g, x, y + h - w / 2, z - 0.04), fill));
  } else {
    const c = new THREE.CylinderGeometry(w / 2, w / 2, 0.12, 12, 1, false, 0, Math.PI);
    c.rotateX(Math.PI / 2);
    c.rotateZ(Math.PI / 2);
    parts.push(paint(at(c, x, y + h - w / 2, z + 0.02), fill));
    const r = new THREE.CylinderGeometry(w / 2 + 0.15, w / 2 + 0.15, 0.1, 12, 1, false, 0, Math.PI);
    r.rotateX(Math.PI / 2);
    r.rotateZ(Math.PI / 2);
    parts.push(paint(at(r, x, y + h - w / 2, z), trim));
  }
}

type Building = { parts: Geo[]; windows: Win[]; w: number; d: number; extraNight?: Geo[] };

/** Tuscan Romanesque church: striped marble facade, rose window, apse. */
function tuscanChurch(): Building {
  const p: Geo[] = [];
  const w = 11;
  const d = 19;
  const H = 9;
  const stone = "#e2d3b2";
  p.push(pbox(w + 0.6, 0.6, d + 0.6, "#b9aa8b", 0, -0.5, 0));
  p.push(pbox(w, H, d, stone, 0, 0, 0));
  p.push(...roofZ(w, 3.2, d, "#c4553b", "#a9432f", H));
  p.push(gableZ(w, 3.2, d - 0.2, stone, H));
  // Facade: thicker, striped white / green marble.
  const fz = d / 2;
  for (let k = 0; k < 14; k++) p.push(pbox(w + 0.5, 0.42, 0.5, k % 2 ? "#f4efe2" : "#5d7a62", 0, k * 0.85, fz));
  for (let k = 0; k < 14; k++) p.push(pbox(w + 0.52, 0.43, 0.52, "#f4efe2", 0, k * 0.85 + 0.42, fz));
  // Pediment.
  const ped = new THREE.Shape([new THREE.Vector2(-w / 2 - 0.4, 0), new THREE.Vector2(w / 2 + 0.4, 0), new THREE.Vector2(0, 3.9)]);
  const pedG = new THREE.ExtrudeGeometry(ped, { depth: 0.6, bevelEnabled: false });
  p.push(paint(at(pedG, 0, 11.9, fz - 0.3), "#f4efe2"));
  p.push(pbox(w + 1.0, 0.35, 0.8, "#d9cfb6", 0, 11.6, fz));
  // Blind arcade band.
  for (let k = 0; k < 5; k++) arch(p, -4 + k * 2, 7.2, fz + 0.26, 1.1, 2.6, "#c9b89a", "#f4efe2");
  // Portal + rose window.
  arch(p, 0, 0, fz + 0.26, 2.4, 4.2, "#5c3b22", "#d9cfb6");
  const rose = new THREE.CylinderGeometry(1.3, 1.3, 0.14, 16);
  rose.rotateX(Math.PI / 2);
  p.push(paint(at(rose, 0, 10.6, fz + 0.3), "#2f5f8a"));
  const ring = new THREE.TorusGeometry(1.35, 0.16, 6, 20);
  p.push(paint(at(ring, 0, 10.6, fz + 0.36), "#f4efe2"));
  for (let k = 0; k < 8; k++) {
    const sp = new THREE.BoxGeometry(0.08, 2.5, 0.06);
    sp.rotateZ((k * Math.PI) / 8);
    p.push(paint(at(sp, 0, 10.6, fz + 0.38), "#f4efe2"));
  }
  // Side windows + apse.
  for (const s of [-1, 1]) for (let k = 0; k < 4; k++) {
    const g = new THREE.BoxGeometry(0.14, 2.2, 0.9);
    p.push(paint(at(g, s * (w / 2 + 0.03), 5.6, -6 + k * 3.6), "#2f5f8a"));
  }
  const apse = new THREE.CylinderGeometry(4, 4, H - 1.5, 14, 1, false, Math.PI / 2, Math.PI);
  p.push(paint(at(apse, 0, (H - 1.5) / 2, -d / 2), stone));
  const apseRoof = new THREE.ConeGeometry(4.4, 2.2, 14, 1, false, Math.PI / 2, Math.PI);
  p.push(paint(at(apseRoof, 0, H - 1.5 + 1.1, -d / 2), "#b4532f"));
  return { parts: p, windows: [{ x: 0, y: 10.6, w: 2.2, h: 2.2 }], w, d };
}

/** Tall Tuscan campanile with arched belfry, clock and pyramid roof. */
function campanile(H = 24): Building {
  const p: Geo[] = [];
  const w = 4.4;
  const brick = "#c98f62";
  p.push(pbox(w + 0.5, 1.2, w + 0.5, "#b9aa8b", 0, -0.6, 0));
  p.push(pbox(w, H, w, brick, 0, 0, 0));
  for (const y of [H * 0.33, H * 0.62]) p.push(pbox(w + 0.25, 0.3, w + 0.25, "#e8d9b8", 0, y, 0));
  // Belfry: open arches on every face, bell inside.
  const by = H - 5.4;
  p.push(pbox(w + 0.3, 0.35, w + 0.3, "#e8d9b8", 0, by - 0.35, 0));
  for (let f = 0; f < 4; f++) {
    const parts: Geo[] = [];
    for (const x of [-0.95, 0.95]) arch(parts, x, by, w / 2 + 0.02, 1.25, 3.4, "#2a2228", "#e8d9b8");
    const m = new THREE.Matrix4().makeRotationY((f * Math.PI) / 2);
    for (const g of parts) p.push(g.applyMatrix4(m));
  }
  p.push(pcyl(0.55, 0.95, 1.4, "#c99a3a", 0, by + 1.0, 0, 10));
  p.push(pbox(w + 0.6, 0.45, w + 0.6, "#e8d9b8", 0, H - 0.4, 0));
  const roof = new THREE.ConeGeometry((w + 0.4) / Math.SQRT2, 4.2, 4);
  roof.rotateY(Math.PI / 4);
  p.push(paint(at(roof, 0, H + 2.1, 0), "#b4532f"));
  p.push(pcyl(0.05, 0.05, 1.6, "#3c3f4a", 0, H + 4.1, 0, 4));
  p.push(pbox(0.9, 0.08, 0.08, "#3c3f4a", 0, H + 5.2, 0));
  // Clock face.
  const face = new THREE.CylinderGeometry(1.05, 1.05, 0.1, 18);
  face.rotateX(Math.PI / 2);
  p.push(paint(at(face, 0, H * 0.72, w / 2 + 0.06), "#fbf8ef"));
  p.push(paint(at(new THREE.TorusGeometry(1.08, 0.09, 4, 18), 0, H * 0.72, w / 2 + 0.08), "#26232a"));
  p.push(pbox(0.08, 0.75, 0.04, "#26232a", 0, H * 0.72, w / 2 + 0.13));
  p.push(paint(at(new THREE.BoxGeometry(0.55, 0.08, 0.04).rotateZ(0.5), 0.22, H * 0.72 + 0.12, w / 2 + 0.14), "#26232a"));
  return { parts: p, windows: [], w, d: w };
}

/** Provençal whitewashed church with a pierced bell-gable and wrought-iron cage. */
function provencalChurch(): Building {
  const p: Geo[] = [];
  const w = 9;
  const d = 16;
  const H = 7.5;
  const wall = "#f1e6cf";
  p.push(pbox(w + 0.4, 0.6, d + 0.4, "#d6c9ae", 0, -0.5, 0));
  p.push(pbox(w, H, d, wall, 0, 0, 0));
  p.push(...roofZ(w, 2.2, d, "#d9774a", "#c4623a", H));
  p.push(gableZ(w, 2.2, d - 0.2, wall, H));
  const fz = d / 2;
  // Facade + bell-gable (clocher-mur) above it.
  p.push(pbox(w + 0.3, H + 1.2, 0.6, wall, 0, 0, fz));
  const gable = new THREE.Shape();
  gable.moveTo(-3.2, 0);
  gable.lineTo(3.2, 0);
  gable.lineTo(3.2, 2.2);
  gable.quadraticCurveTo(3.2, 5.6, 0, 6.2);
  gable.quadraticCurveTo(-3.2, 5.6, -3.2, 2.2);
  gable.closePath();
  for (const x of [-1.35, 1.35]) {
    const hole = new THREE.Path();
    hole.moveTo(x - 0.75, 1.2);
    hole.lineTo(x + 0.75, 1.2);
    hole.lineTo(x + 0.75, 2.9);
    hole.absarc(x, 2.9, 0.75, 0, Math.PI, false);
    hole.lineTo(x - 0.75, 1.2);
    gable.holes.push(hole);
  }
  const gG = new THREE.ExtrudeGeometry(gable, { depth: 0.6, bevelEnabled: false, curveSegments: 8 });
  p.push(paint(at(gG, 0, H + 1.2, fz - 0.3), wall));
  for (const x of [-1.35, 1.35]) p.push(pcyl(0.38, 0.6, 0.9, "#c99a3a", x, H + 2.5, fz, 10));
  // Iron bell cage on top.
  const cy = H + 7.4;
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    const g = new THREE.CylinderGeometry(0.03, 0.03, 2.6, 4);
    g.rotateZ(Math.cos(a) * 0.32);
    g.rotateX(Math.sin(a) * 0.32);
    p.push(paint(at(g, Math.cos(a) * 0.45, cy + 1.2, fz + Math.sin(a) * 0.45), "#26232a"));
  }
  p.push(pcyl(0.4, 0.55, 0.65, "#c99a3a", 0, cy + 0.2, fz, 10));
  p.push(pcyl(0.04, 0.04, 1.1, "#26232a", 0, cy + 2.4, fz, 4));
  p.push(pbox(0.6, 0.06, 0.06, "#26232a", 0, cy + 3.1, fz));
  // Door, oculus, steps.
  arch(p, 0, 0, fz + 0.31, 2.0, 3.6, "#6b4a30", "#e2d4b8");
  p.push(paint(at(new THREE.CylinderGeometry(0.75, 0.75, 0.14, 14).rotateX(Math.PI / 2), 0, 5.6, fz + 0.34), "#2f5f8a"));
  p.push(paint(at(new THREE.TorusGeometry(0.8, 0.12, 4, 16), 0, 5.6, fz + 0.38), "#e2d4b8"));
  for (let k = 0; k < 3; k++) p.push(pbox(4.4 - k * 0.6, 0.18, 1.4 - k * 0.35, "#d6c9ae", 0, -0.5 + k * 0.18 + 0.4, fz + 1.0 - k * 0.15));
  for (const s of [-1, 1]) for (let k = 0; k < 3; k++) p.push(paint(at(new THREE.BoxGeometry(0.14, 1.8, 0.8), s * (w / 2 + 0.03), 4.2, -4 + k * 4), "#2f5f8a"));
  return { parts: p, windows: [{ x: 0, y: 5.6, w: 1.3, h: 1.3 }], w, d };
}

/** Flemish brick church: west tower with an octagonal slate spire. */
function flemishChurch(): Building {
  const p: Geo[] = [];
  const w = 10;
  const d = 20;
  const H = 9;
  const brick = "#9c4f37";
  p.push(pbox(w + 0.4, 0.6, d + 0.4, "#7d7a74", 0, -0.5, 0));
  p.push(pbox(w, H, d - 5, brick, 0, 0, -2.5));
  p.push(...roofZ(w, 5.5, d - 5, "#4f5866", "#3f4754", H, -2.5));
  p.push(gableZ(w, 5.5, d - 5.2, brick, H, -2.5));
  // Pointed windows with white tracery.
  for (const s of [-1, 1]) for (let k = 0; k < 4; k++) {
    const parts: Geo[] = [];
    arch(parts, 0, 2.4, 0, 1.3, 4.6, "#2f5f8a", "#e9e2d4", true);
    const m = trs(s * (w / 2 + 0.02), 0, -8.5 + k * 3.3, (s * Math.PI) / 2);
    for (const g of parts) p.push(g.applyMatrix4(m));
  }
  // West tower at the front.
  const tw = 5.6;
  const TH = 19;
  const tz = d / 2 - tw / 2;
  p.push(pbox(tw, TH, tw, brick, 0, 0, tz));
  for (const y of [6, 12.5]) p.push(pbox(tw + 0.2, 0.3, tw + 0.2, "#e9e2d4", 0, y, tz));
  for (let f = 0; f < 4; f++) {
    const parts: Geo[] = [];
    arch(parts, 0, 14, tw / 2 + 0.02, 1.4, 3.6, "#2a2228", "#e9e2d4", true);
    const m = new THREE.Matrix4().makeRotationY((f * Math.PI) / 2).premultiply(new THREE.Matrix4().makeTranslation(0, 0, tz));
    for (const g of parts) p.push(g.applyMatrix4(m));
  }
  // Corner pinnacles + spire.
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    p.push(pbox(0.6, 1.6, 0.6, brick, sx * (tw / 2 - 0.1), TH, tz + sz * (tw / 2 - 0.1)));
    p.push(paint(at(new THREE.ConeGeometry(0.42, 1.6, 4).rotateY(Math.PI / 4), sx * (tw / 2 - 0.1), TH + 2.4, tz + sz * (tw / 2 - 0.1)), "#4f5866"));
  }
  p.push(pbox(tw + 0.4, 0.4, tw + 0.4, "#e9e2d4", 0, TH - 0.2, tz));
  const spire = new THREE.ConeGeometry(tw * 0.5, 15, 8);
  p.push(paint(at(spire, 0, TH + 7.5, tz), "#4f5866"));
  p.push(pcyl(0.06, 0.06, 1.6, "#c99a3a", 0, TH + 14.6, tz, 4));
  p.push(pbox(0.9, 0.08, 0.08, "#c99a3a", 0, TH + 15.6, tz));
  p.push(pball(0.22, "#c99a3a", 0, TH + 16.4, tz));
  // Clock.
  const face = new THREE.CylinderGeometry(1.1, 1.1, 0.1, 18);
  face.rotateX(Math.PI / 2);
  p.push(paint(at(face, 0, 10.5, d / 2 + 0.06), "#fbf8ef"));
  p.push(paint(at(new THREE.TorusGeometry(1.12, 0.09, 4, 18), 0, 10.5, d / 2 + 0.08), "#c99a3a"));
  p.push(pbox(0.08, 0.8, 0.04, "#26232a", 0, 10.5, d / 2 + 0.13));
  arch(p, 0, 0, d / 2 + 0.02, 2.0, 4.0, "#3b2a20", "#e9e2d4", true);
  return { parts: p, windows: [], w, d };
}

function pball(r: number, hex: string, x: number, y: number, z: number) {
  return paint(at(new THREE.SphereGeometry(r, 8, 6), x, y, z), hex);
}

/** Flemish stepped-gable town house, gable end to the street. */
function flemishHouse(rng: () => number, w: number, d: number, floors: number, wall: string, roof: [string, string], shutter: string): Building {
  const p: Geo[] = [];
  const windows: Win[] = [];
  const H = floors * FH + 0.3;
  const trim = "#f6f2ea";
  p.push(pbox(w, H, d, wall, 0, 0, 0));
  p.push(pbox(w + 0.1, 0.45, d + 0.1, "#5f5b55", 0, 0, 0)); // plinth
  const rh = w * 0.75;
  p.push(gableZ(w - 0.2, rh, d - 0.3, wall, H));
  p.push(...roofZ(w - 0.2, rh, d - 0.6, roof[0], roof[1], H, 0, 0.15));
  // Stepped gable front (and back).
  const steps = 4;
  for (const side of [-1, 1]) {
    const z = side * (d / 2 - 0.15);
    for (let k = 0; k < steps; k++) {
      const sw = w * (1 - k / steps) + 0.25;
      const sh = rh / steps;
      p.push(pbox(sw, sh + 0.05, 0.5, wall, 0, H + k * sh, z));
      p.push(pbox(sw + 0.15, 0.12, 0.6, trim, 0, H + (k + 1) * sh, z));
    }
    p.push(pbox(0.6, 0.6, 0.6, trim, 0, H + rh + 0.1, z));
  }
  const fz = d / 2 + 0.01;
  const nWin = Math.max(1, Math.round((w - 1.2) / 2.1));
  const door = rng() < 0.5 ? -1 : 1;
  for (let f = 0; f < floors; f++) {
    for (let i = 0; i < nWin; i++) {
      const x = -w / 2 + ((i + 0.5) * w) / nWin;
      if (f === 0 && i === (door < 0 ? 0 : nWin - 1)) continue;
      const y = f * FH + 0.95;
      p.push(pbox(1.05, 1.75, 0.08, trim, x, y - 0.08, fz));
      p.push(pbox(0.85, 1.55, 0.1, PAL.glass, x, y, fz + 0.02));
      p.push(pbox(0.06, 1.55, 0.06, trim, x, y, fz + 0.08));
      p.push(pbox(0.85, 0.06, 0.06, trim, x, y + 1.05, fz + 0.08));
      p.push(pbox(1.25, 0.12, 0.25, trim, x, y - 0.14, fz + 0.06));
      windows.push({ x, y: y + 0.78, w: 0.8, h: 1.5 });
      if (f === 0 && rng() < 0.6) {
        p.push(pbox(0.95, 0.22, 0.25, shutter, x, y - 0.38, fz + 0.18));
        for (let k = 0; k < 4; k++) p.push(pball(0.09, pick(rng, FLOWERS), x - 0.33 + k * 0.22, y - 0.12, fz + 0.2));
      }
    }
    if (f > 0) p.push(pbox(w + 0.04, 0.12, 0.06, trim, 0, f * FH + 0.4, fz));
  }
  // Back windows (smaller, no trim box).
  for (let f = 0; f < floors; f++) {
    for (let i = 0; i < nWin; i++) {
      const x = -w / 2 + ((i + 0.5) * w) / nWin;
      p.push(pbox(0.8, 1.2, 0.08, trim, x, f * FH + 1.1, -d / 2 - 0.02));
      p.push(pbox(0.62, 1.0, 0.08, PAL.glass, x, f * FH + 1.2, -d / 2 - 0.05));
    }
  }
  // Gable attic window.
  p.push(pbox(0.75, 0.9, 0.1, trim, 0, H + 0.9, fz + 0.05));
  p.push(pbox(0.55, 0.7, 0.1, PAL.glass, 0, H + 1.0, fz + 0.08));
  windows.push({ x: 0, y: H + 1.35, w: 0.5, h: 0.65 });
  // Door.
  const dx = door < 0 ? -w / 2 + w / nWin / 2 : w / 2 - w / nWin / 2;
  p.push(pbox(1.2, 2.5, 0.08, trim, dx, 0, fz));
  p.push(pbox(1.0, 2.3, 0.1, shutter, dx, 0, fz + 0.03));
  p.push(pbox(1.4, 0.2, 0.6, "#8f8c86", dx, -0.1, fz + 0.3));
  return { parts: p, windows, w, d };
}

/** Windows of a `houseGeometry` house (mirrors structures/villageWindows). */
function houseWindows(spec: HouseSpec): Win[] {
  const out: Win[] = [];
  const { w } = spec;
  const nWin = Math.max(1, Math.floor((w - 1.4) / 2.3));
  const slots: number[] = [];
  for (let i = 0; i < nWin + 1; i++) slots.push(-w / 2 + ((i + 0.5) * w) / (nWin + 1));
  if (spec.shop) {
    const sw = Math.min(w - 2.4, 3.2);
    const sx = spec.doorX > 0 ? spec.doorX - 0.9 - sw / 2 - 0.2 : spec.doorX + 0.9 + sw / 2 + 0.2;
    out.push({ x: sx, y: 1.35, w: sw, h: 1.7 });
  } else for (const x of slots) if (Math.abs(x - spec.doorX) > 1.3) out.push({ x, y: 1.65, w: 0.89, h: 1.24 });
  for (let f = 1; f < spec.floors; f++) {
    const balc = spec.balcony && f === 1;
    for (const x of slots) {
      const tall = balc && Math.abs(x) < w / 4 + 0.2;
      out.push(tall ? { x, y: f * FH + 0.1 + 1.05, w: 0.89, h: 2.04 } : { x, y: f * FH + 0.75 + 0.65, w: 0.89, h: 1.24 });
    }
  }
  return out;
}

// ---------------------------------------------------------------- fountains

function fountain(style: VillageStyle): Geo {
  const p: Geo[] = [];
  const water = "#5fc8e6";
  if (style === "tuscan") {
    p.push(pcyl(2.3, 2.4, 0.75, "#cdbb98", 0, 0, 0, 8));
    p.push(pcyl(2.0, 2.0, 0.05, water, 0, 0.62, 0, 8));
    p.push(pcyl(0.35, 0.45, 1.8, "#d9cfb6", 0, 0.6, 0, 8));
    p.push(pcyl(1.0, 0.4, 0.35, "#d9cfb6", 0, 2.3, 0, 10));
    p.push(pcyl(0.85, 0.85, 0.04, water, 0, 2.6, 0, 10));
    p.push(pcyl(0.18, 0.25, 0.9, "#d9cfb6", 0, 2.6, 0, 8));
    p.push(pball(0.3, "#d9cfb6", 0, 3.6, 0));
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2;
      p.push(prodRaw(new THREE.Vector3(Math.cos(a) * 0.9, 2.5, Math.sin(a) * 0.9), new THREE.Vector3(Math.cos(a) * 1.6, 0.7, Math.sin(a) * 1.6), 0.05, "#bfeaff"));
    }
  } else if (style === "provencal") {
    p.push(pcyl(2.1, 2.1, 0.7, "#c9c2a4", 0, 0, 0, 14));
    p.push(pcyl(1.85, 1.85, 0.05, water, 0, 0.58, 0, 14));
    p.push(pbox(0.9, 1.0, 0.9, "#d6cdb0", 0, 0.5, 0));
    const ob = new THREE.CylinderGeometry(0.2, 0.36, 3.2, 4);
    ob.rotateY(Math.PI / 4);
    p.push(paint(at(ob, 0, 3.1, 0), "#e2d9bf"));
    p.push(paint(at(new THREE.ConeGeometry(0.26, 0.5, 4).rotateY(Math.PI / 4), 0, 4.95, 0), "#e2d9bf"));
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2;
      p.push(prodRaw(new THREE.Vector3(Math.cos(a) * 0.48, 1.2, Math.sin(a) * 0.48), new THREE.Vector3(Math.cos(a) * 1.3, 0.62, Math.sin(a) * 1.3), 0.04, "#bfeaff"));
      p.push(pball(0.12, "#9a8f78", Math.cos(a) * 0.47, 1.22, Math.sin(a) * 0.47));
    }
  } else {
    p.push(pbox(3.2, 0.7, 3.2, "#5f6670", 0, 0, 0));
    p.push(pbox(2.8, 0.05, 2.8, water, 0, 0.6, 0));
    p.push(pcyl(0.28, 0.34, 2.4, "#2f5a4f", 0, 0.6, 0, 8));
    p.push(pcyl(0.4, 0.3, 0.3, "#2f5a4f", 0, 3.0, 0, 8));
    p.push(pball(0.3, "#c99a3a", 0, 3.55, 0));
    p.push(prodRaw(new THREE.Vector3(0, 2.2, 0.25), new THREE.Vector3(0, 2.0, 0.8), 0.06, "#2f5a4f"));
    p.push(prodRaw(new THREE.Vector3(0, 1.95, 0.82), new THREE.Vector3(0, 0.65, 0.95), 0.05, "#bfeaff"));
    p.push(prodRaw(new THREE.Vector3(0.3, 2.4, 0), new THREE.Vector3(0.85, 2.9, 0), 0.04, "#2f5a4f"));
  }
  return mergeParts(p);
}

function prodRaw(a: THREE.Vector3, b: THREE.Vector3, r: number, hex: string): Geo {
  const dir = b.clone().sub(a);
  const g = new THREE.CylinderGeometry(r, r, dir.length(), 5);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
  const m = a.clone().add(b).multiplyScalar(0.5);
  return paint(at(g, m.x, m.y, m.z), hex);
}

/** Checkered / cobbled paving slab (VC), local rect centred on origin, top at y. */
function paving(w: number, d: number, y: number, depth: number, cols: [string, string], cell = 1.6): Geo {
  const p: Geo[] = [];
  p.push(pbox(w, depth, d, shade(cols[1], 0.85), 0, y - depth, 0));
  const nx = Math.max(1, Math.round(w / cell));
  const nz = Math.max(1, Math.round(d / cell));
  const geo = new THREE.PlaneGeometry(w, d, nx, nz);
  geo.rotateX(-Math.PI / 2);
  const g = geo.toNonIndexed();
  const colors = new Float32Array(g.attributes.position.count * 3);
  const a = new THREE.Color(cols[0]);
  const b = new THREE.Color(cols[1]);
  for (let i = 0; i < g.attributes.position.count; i += 6) {
    const q = i / 6;
    const ix = q % nx;
    const iz = Math.floor(q / nx);
    const c = (ix + iz) % 2 ? a : b;
    for (let k = 0; k < 6; k++) colors.set([c.r, c.g, c.b], (i + k) * 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  g.translate(0, y + 0.005, 0);
  p.push(g);
  return mergeParts(p);
}

// ---------------------------------------------------------------- build

/** A compact roadside village (see module doc). */
export function buildVillage(ctx: SiteContext, spec: VillageSpec): VillageBuild {
  return runSteps(villageSteps(ctx, spec));
}

/** `buildVillage`, sliced (KitSteps): yields every ~2 ms of work. */
export function* villageSteps(ctx: SiteContext, spec: VillageSpec): KitSteps<VillageBuild> {
  const pace = new Pacer();
  const { heightAt } = ctx;
  const rng = createRng(ctx.seed);
  const style = spec.style;
  const pal = STYLES[style];
  const name = spec.name ?? pal.name;
  const roadW = spec.roadWidth ?? 6;
  const half = roadW / 2;
  const sampler = new PathSampler(spec.roadPath, heightAt);
  const proj = sampler.project(spec.centre.x, spec.centre.z);
  let s0 = proj.s;
  let side: 1 | -1 = spec.piazzaSide ?? (proj.d > 4 ? (proj.side as 1 | -1) : 1);
  const L = spec.halfLength ?? 62;
  if (ctx.roadDistance) {
    // The piazza (32 × 26 m) goes where no lane runs through it, as near the village's middle as possible.
    const want = side;
    const at = { x: 0, y: 0, z: 0, tx: 0, tz: 1, s: 0 };
    const room = (s: number, sd: number) => {
      let d = Infinity;
      for (let u = -17; u <= 17; u += 4.25) {
        sampler.at(s + u, at);
        for (let v = half + 2.2; v <= half + 2.2 + 28; v += 4) d = Math.min(d, ctx.roadDistance!(at.x - at.tz * v * sd, at.z + at.tx * v * sd));
      }
      return d;
    };
    let best = -Infinity;
    for (const ds of [0, 12, -12, 24, -24, 36, -36, 44, -44])
      for (const sd of [want, -want as 1 | -1]) {
        const score = Math.min(1.5, room(proj.s + ds, sd)) * 100 - Math.abs(ds) - (sd === want ? 0 : 5);
        if (score > best) {
          best = score;
          s0 = proj.s + ds;
          side = sd;
        }
      }
  }
  const sA = Math.max(0, proj.s - L);
  const sB = Math.min(sampler.length, proj.s + L);
  const root = new THREE.Group();
  root.name = `village:${style}`;
  const sink = new Sink();
  const footprints: VillageBuild["footprints"] = [];
  const f = { x: 0, y: 0, z: 0, tx: 0, tz: 1, s: 0 };
  const roadY = (s: number) => sampler.at(s, f).y;
  const PAVE = 2.2; // pavement depth
  /** On this road's own carriageway (its centreline within the half-width)? */
  const ownRoad = (x: number, z: number) => sampler.project(x, z).d < half + 0.05;
  const setback = half + PAVE;

  /** World matrix for a local frame at road arc `s`, offset `off` to `sd` side, facing the road. */
  const frameAt = (s: number, off: number, sd: number, y?: number) => {
    sampler.at(s, f);
    const r = rightOf(f.tx, f.tz);
    const x = f.x + r.x * off * sd;
    const z = f.z + r.z * off * sd;
    // Local +Z faces the road: direction (−r·sd).
    const yaw = Math.atan2(-r.x * sd, -r.z * sd);
    return { x, z, y: y ?? f.y, yaw, tx: f.tx, tz: f.tz };
  };

  // --- Piazza.
  const PW = 32;
  const PD = 26;
  sampler.at(s0, f);
  const y0 = f.y + 0.12;
  const pz = frameAt(s0, setback + PD / 2, side, y0);
  const piazzaM = trs(pz.x, 0, pz.z, pz.yaw);
  const pr = footprintRange(heightAt, pz.x, pz.z, PW, PD, pz.yaw);
  sink.vc(paving(PW, PD, y0, Math.max(0.5, y0 - pr.lo + 0.4), pal.piazza, style === "flemish" ? 1.0 : 1.8), piazzaM);
  footprints.push({ x: pz.x, z: pz.z, r: Math.hypot(PW, PD) / 2 });
  const piazzaLocal = (lx: number, lz: number) => new THREE.Vector3(lx, 0, lz).applyMatrix4(piazzaM);
  const inPiazza = (x: number, z: number) => {
    const dx = x - pz.x;
    const dz = z - pz.z;
    const c = Math.cos(pz.yaw);
    const sn = Math.sin(pz.yaw);
    return Math.abs(dx * c - dz * sn) < PW / 2 && Math.abs(dx * sn + dz * c) < PD / 2;
  };

  // --- The pavements (both sides) as ONE walkable surface (render/mainland/hardscape.ts): kerbed
  // against the village road and every lane or road running in (known by distance), a skirt at the
  // house fronts and the village's ends, a zebra + dished kerbs wherever the walking line crosses a
  // mouth. Built before the furniture: everything on the pavement stands on its top.
  const walkLine: { x: number; z: number }[] = [];
  const hardLine = { xs: [] as number[], zs: [] as number[], ys: [] as number[], kerb: half + 0.1, walk: setback - half - 0.1 };
  for (let s = Math.max(0, sA - 20); s <= Math.min(sampler.length, sB + 20) + 0.01; s += 1.5) {
    sampler.at(s, f);
    hardLine.xs.push(f.x);
    hardLine.zs.push(f.z);
    hardLine.ys.push(f.y);
    if (s >= sA && s <= sB) walkLine.push({ x: f.x, z: f.z });
  }
  const villageOuter = (x: number, z: number) => {
    const p = sampler.project(x, z);
    return Math.min(setback - p.d, p.s - sA, sB - p.s);
  };
  const preHard = new Hardscape({
    lines: [hardLine],
    ground: drawnGround(heightAt),
    outer: villageOuter,
    carriage: ctx.roadDistance ? (x, z) => ({ c: ctx.roadDistance!(x, z) - 0.1, level: ctx.roadSurface?.(x, z) ?? null }) : undefined,
    rise: 0.15,
    blend: 2,
  });
  const hard = preHard.withCrossings(preHard.crossingsAlong(walkLine, half + 0.1 + (setback - half - 0.1) / 2, [-1, 1], 30));
  /** A frame moved onto the pavement's top. */
  const onPave = <T extends { x: number; z: number; y: number }>(fr: T): T => ({ ...fr, y: hard.walkTop(fr.x, fr.z) ?? fr.y });
  const groundDrawn = drawnGround(heightAt);
  /** What stands at (x, z) stands on: the piazza, the pavement, else the drawn ground (the village's walkable top). */
  const standY = (x: number, z: number) => (inPiazza(x, z) ? y0 : (hard.walkTop(x, z) ?? groundDrawn(x, z)));
  {
    let x0 = Infinity;
    let x1 = -Infinity;
    let z0 = Infinity;
    let z1 = -Infinity;
    for (const p of walkLine) {
      x0 = Math.min(x0, p.x);
      x1 = Math.max(x1, p.x);
      z0 = Math.min(z0, p.z);
      z1 = Math.max(z1, p.z);
    }
    const r = setback + PD + 4;
    registerWalkable({
      id: `village:${name}`,
      x0: x0 - r,
      x1: x1 + r,
      z0: z0 - r,
      z1: z1 + r,
      top: (x, z) => (inPiazza(x, z) ? y0 : hard.walkTop(x, z)),
      hard,
    });
  }

  // Church at the back of the piazza, facing the road; tower beside it.
  yield* pace.tick();
  const church = style === "tuscan" ? tuscanChurch() : style === "provencal" ? provencalChurch() : flemishChurch();
  const cLocal = { x: style === "tuscan" ? 4 : 0, z: -PD / 2 - church.d / 2 + 0.5 };
  const cW = piazzaLocal(cLocal.x, cLocal.z);
  yield* pace.tick();
  const cRange = footprintRange(heightAt, cW.x, cW.z, church.w, church.d, pz.yaw);
  const churchM = trs(cW.x, y0, cW.z, pz.yaw);
  const churchFoot = Math.max(0, y0 - cRange.lo + 0.3);
  const churchGeo = mergeParts([...church.parts, pbox(church.w + 0.3, churchFoot, church.d + 0.3, "#9a8c70", 0, -churchFoot - 0.4, 0)]);
  yield* pace.tick();
  sink.vc(churchGeo, churchM);
  footprints.push({ x: cW.x, z: cW.z, r: Math.hypot(church.w, church.d) / 2 + 1 });
  for (const win of church.windows) sink.night(nightQuad(win.x, win.y, church.d / 2 + 0.45, 0, win.w, win.h, "#ffb45a", 0.35).applyMatrix4(churchM));
  yield* pace.tick();
  if (style === "tuscan") {
    const t = campanile(24);
    const tW = piazzaLocal(-church.w / 2 - 1.2 + cLocal.x - 2.6, cLocal.z + church.d / 2 - 3);
    sink.vc(mergeParts([...t.parts, pbox(t.w, 4, t.w, "#9a8c70", 0, -4, 0)]), trs(tW.x, y0, tW.z, pz.yaw));
    footprints.push({ x: tW.x, z: tW.z, r: 3.5 });
  }

  yield* pace.tick();
  // Fountain in the middle.
  const fW = piazzaLocal(style === "tuscan" ? -2 : 0, -1);
  sink.vc(fountain(style), trs(fW.x, y0, fW.z, pz.yaw));
  footprints.push({ x: fW.x, z: fW.z, r: 2.6 });

  // Trees.
  yield* pace.tick();
  const treeGeo = style === "tuscan" ? cypressGeometry() : broadleafGeometry();
  const treeSpots: [number, number, number][] =
    style === "tuscan"
      ? [
          [cLocal.x + church.w / 2 + 2.2, cLocal.z + church.d / 2 - 1.5, 0.9],
          [cLocal.x + church.w / 2 + 2.2, cLocal.z + church.d / 2 - 6, 0.8],
        ]
      : style === "provencal"
        ? [
            [-PW / 2 + 3, -PD / 2 + 4, 1.15],
            [PW / 2 - 3, -PD / 2 + 4, 1.1],
            [-PW / 2 + 3, 3, 1.05],
          ]
        : [
            [-PW / 2 + 2.5, -PD / 2 + 4, 0.85],
            [PW / 2 - 2.5, -PD / 2 + 4, 0.85],
          ];
  for (const [lx, lz, sc] of treeSpots) {
    yield* pace.tick();
    const p = piazzaLocal(lx, lz);
    sink.vc(treeGeo, trs(p.x, y0 - 0.1, p.z, rng() * 6, 0, 0, sc));
    if (style !== "tuscan") sink.vc(pcyl(0.9, 0.9, 0.25, pal.pave[1], 0, 0, 0, 10), trs(p.x, y0, p.z));
  }

  // Benches + planters around the fountain.
  for (const [lx, lz, ry] of [
    [-6, -1, Math.PI / 2],
    [5, -1, -Math.PI / 2],
  ] as [number, number, number][]) {
    yield* pace.tick();
    const p = piazzaLocal(lx, lz);
    bakeProp(sink, prop("harbour-bench"), rng, trs(p.x, y0, p.z, pz.yaw + ry));
  }

  yield* pace.tick();
  // --- Houses along both sides.
  type Lot = { s: number; w: number; d: number; sd: 1 | -1; shop?: Palette["cafe"]; cafe?: boolean };
  const lots: Lot[] = [];
  let shopIdx = 0;
  for (const sd of [-1, 1] as const) {
    let s = sA;
    while (s < sB) {
      const w = style === "flemish" ? 5.5 + rng() * 2 : 6.5 + rng() * 3;
      const mid = s + w / 2;
      const inPiazza = sd === side && Math.abs(mid - s0) < PW / 2 + w / 2;
      if (inPiazza) {
        s = s0 + PW / 2 + 0.6;
        continue;
      }
      // Café: first lot just after the piazza on the piazza side.
      const isCafe = sd === side && !lots.some((l) => l.cafe) && mid > s0 + PW / 2;
      const shop = isCafe ? pal.cafe : rng() < 0.28 && shopIdx < pal.shops.length ? pal.shops[shopIdx++] : undefined;
      lots.push({ s: mid, w, d: 8 + rng() * 3, sd, shop, cafe: isCafe });
      // Occasional alley.
      s += w + (rng() < 0.2 ? 3 + rng() * 2 : 0.15);
    }
  }
  const tmpWin: Win[] = [];
  yield* pace.tick();
  for (const lot of lots) {
    yield* pace.tick();
    const fr = frameAt(lot.s, setback + lot.d / 2, lot.sd);
    if (ctx.roadDistance) {
      // A lane branches off here: leave the gap between the houses.
      const c = Math.cos(fr.yaw);
      const s = Math.sin(fr.yaw);
      let clear = true;
      for (let i = -2; i <= 2; i += 1)
        for (let j = -2; j <= 2; j += 1) {
          const u = (i / 4) * lot.w;
          const v = (j / 4) * lot.d;
          if (ctx.roadDistance(fr.x + c * u + s * v, fr.z - s * u + c * v) < 1.2) clear = false;
        }
      if (!clear) continue;
    }
    const range = footprintRange(heightAt, fr.x, fr.z, lot.w, lot.d, fr.yaw);
    const floorY = Math.max(roadY(lot.s) + 0.15, range.hi - 0.6);
    const foundation = Math.max(0.3, floorY - range.lo + 0.4);
    const m = trs(fr.x, floorY, fr.z, fr.yaw);
    tmpWin.length = 0;
    const floors = lot.shop ? 2 + (rng() < 0.4 ? 1 : 0) : 1 + Math.floor(rng() * 2.2) + (style === "tuscan" && rng() < 0.3 ? 1 : 0);
    if (style === "flemish") {
      const b = flemishHouse(rng, lot.w, lot.d, Math.max(2, Math.min(3, floors)), pick(rng, pal.walls), pick(rng, pal.roofs), pick(rng, pal.shutters));
      b.parts.push(pbox(lot.w + 0.1, foundation, lot.d + 0.1, "#5f5b55", 0, -foundation, 0));
      if (lot.shop) {
        // Shop front: awning + lettered board over the ground floor.
        const tw = textWidth(lot.shop.text, 0.34) + 0.6;
        b.parts.push(rbox(Math.min(lot.w - 0.4, tw), 0.6, 0.12, lot.shop.board, 0, 2.55, lot.d / 2 + 0.06, 0.04));
        b.parts.push(at(textGeometry(lot.shop.text, 0.34, lot.shop.ink, 0.5), 0, 2.68, lot.d / 2 + 0.13));
        const n = 8;
        for (let i = 0; i < n; i++) {
          const g = new THREE.BoxGeometry((lot.w - 0.6) / n, 0.06, 1.3);
          g.rotateX(0.4);
          b.parts.push(paint(at(g, -(lot.w - 0.6) / 2 + (i + 0.5) * ((lot.w - 0.6) / n), 2.3, lot.d / 2 + 0.6), lot.shop.awning[i % 2]));
        }
      }
      const house = mergeParts(b.parts);
      yield* pace.tick();
      sink.vc(house, m);
      tmpWin.push(...b.windows);
    } else {
      const hs: HouseSpec = {
        w: lot.w,
        d: lot.d,
        floors: Math.max(lot.shop ? 2 : 1, Math.min(3, floors)),
        extra: 0.4 + rng() * 0.4,
        wall: pick(rng, pal.walls),
        trim: pick(rng, pal.trims),
        roof: pick(rng, pal.roofs),
        shutter: pick(rng, pal.shutters),
        roofType: pick(rng, pal.roofTypes),
        shop: lot.shop ?? null,
        balcony: style === "provencal" ? rng() < 0.5 : rng() < 0.25,
        flowers: style === "provencal" ? 0.8 : 0.4 + rng() * 0.4,
        chimney: rng() < 0.6 ? (rng() < 0.5 ? 0 : 1) : -1,
        doorX: (rng() < 0.5 ? -1 : 1) * (lot.w > 6.5 ? lot.w * 0.16 : 0),
        seed: Math.floor(rng() * 1e9),
      };
      const house = houseGeometry(hs, foundation).geo;
      yield* pace.tick();
      sink.vc(house, m);
      tmpWin.push(...houseWindows(hs));
      // Door lamp.
      sink.night(nightQuad(hs.doorX + 0.85, 2.12, lot.d / 2 + 0.16, 0, 0.22, 0.24, "#ffd08a", 0.15).applyMatrix4(m));
    }
    yield* pace.tick();
    for (const w of tmpWin) {
      const h = rng();
      if (h < 0.3) continue;
      const col = h < 0.36 ? "#6b8fff" : h < 0.7 ? "#ff8f3a" : "#ffb85c";
      sink.night(nightQuad(w.x, w.y, lot.d / 2 + 0.12, 0, w.w, w.h, new THREE.Color(col).multiplyScalar(w.w > 1.5 ? 1.25 : 1), 0.25 + rng() * 0.45).applyMatrix4(m));
    }
    footprints.push({ x: fr.x, z: fr.z, r: Math.hypot(lot.w, lot.d) / 2 });
    yield* pace.tick();

    // Café terrace + scooters + bikes on the pavement / piazza edge.
    if (lot.cafe) {
      yield* pace.tick();
      const t = frameAt(lot.s - lot.w / 2 - 3.2, setback + 3.5, lot.sd, y0);
      bakeProp(sink, prop("village-cafe-terrace"), rng, trs(t.x, standY(t.x, t.z), t.z, t.yaw));
      const t2 = frameAt(lot.s - lot.w / 2 - 3.2, setback + 8.5, lot.sd, y0);
      bakeProp(sink, prop("village-cafe-terrace"), rng, trs(t2.x, standY(t2.x, t2.z), t2.z, t2.yaw + 0.3));
      yield* pace.tick();
      const pl = onPave(frameAt(lot.s + lot.w / 2 - 0.6, half + 0.6, lot.sd, roadY(lot.s) + 0.14));
      bakeProp(sink, prop("harbour-planters"), rng, trs(pl.x, pl.y, pl.z, pl.yaw));
      for (let k = 0; k < 3; k++) {
        const sc = onPave(frameAt(lot.s + k * 1.1, half + 0.9, lot.sd, roadY(lot.s) + 0.14));
        sink.vc(scooterGeometry(pick(rng, ["#e2483d", "#7cc8b0", "#f6c945", "#f6f4ee", "#5b8fd6"])), trs(sc.x, sc.y, sc.z, sc.yaw + Math.PI / 2 + 0.25));
      }
      yield* pace.tick();
      // Riders' café: a few bikes leaning on a rack.
      const rack = onPave(frameAt(lot.s - lot.w / 2 - 0.5, half + 1.2, lot.sd, roadY(lot.s) + 0.14));
      for (let k = 0; k < 3; k++) {
        const bm = trs(0, 0, (k - 1) * 0.7).premultiply(trs(rack.x, rack.y, rack.z, rack.yaw + Math.PI / 2));
        sink.vc(bikeGeometry(pick(rng, ["#e2483d", "#26406e", "#f6f4ee", "#2aa69a"])), bm.multiply(new THREE.Matrix4().makeRotationZ(0.12)));
      }
      yield* pace.tick();
      // Fairy lights over the terrace (night), strung on a wire between two
      // posts (they hung in the air on nothing: dev/propAudit.ts).
      const wire: THREE.Vector3[] = [];
      for (let k = -1; k <= 9; k++) {
        const fl = frameAt(lot.s - lot.w / 2 - 6 + k * 0.8, setback + 5.5, lot.sd, y0);
        const end = k < 0 || k > 8;
        const fy = standY(fl.x, fl.z);
        const wy = fy + (end ? 2.85 : 2.6 + Math.sin(k * 0.8) * 0.15);
        wire.push(new THREE.Vector3(fl.x, wy + (end ? 0 : 0.06), fl.z));
        if (end) sink.vc(pcyl(0.04, 0.05, 2.95, "#3a3d42", fl.x, fy - 0.05, fl.z, 5));
        else sink.glow(paint(at(new THREE.SphereGeometry(0.06, 5, 4), 0, 0, 0), "#ffe7a0"), trs(fl.x, wy, fl.z));
      }
      for (let k = 1; k < wire.length; k++) sink.vc(prod(wire[k - 1], wire[k], 0.012, "#2a2c30", 4));
    }
  }

  // --- Pavements (both sides): the hardscape built above, meshed once; zebras across the mouths.
  {
    yield* pace.tick();
    const pos: number[] = [];
    const col: number[] = [];
    const c = new THREE.Color();
    let x0 = Infinity;
    let x1 = -Infinity;
    let z0 = Infinity;
    let z1 = -Infinity;
    for (const p of walkLine) {
      x0 = Math.min(x0, p.x);
      x1 = Math.max(x1, p.x);
      z0 = Math.min(z0, p.z);
      z1 = Math.max(z1, p.z);
    }
    const kerbCol = shade(pal.pave[1], 0.85);
    yield* hard.meshSteps(x0 - setback - 2, z0 - setback - 2, x1 + setback + 2, z1 + setback + 2, (a, b, cc, hex) => {
      c.set(hex);
      for (const p of [a, b, cc]) {
        pos.push(p[0], p[1], p[2]);
        col.push(c.r, c.g, c.b);
      }
    }, { top: () => pal.pave[0], kerb: kerbCol, face: kerbCol, tactile: "#c9a86e", skirt: kerbCol }, pace);
    if (pos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
      g.computeVertexNormals();
      sink.vc(g);
    }
    const zm = zebraMesh(hard.crossings, ctx.roadSurface);
    if (zm) root.add(zm);
  }

  // --- Street lamps (alternating sides) + their night pools.
  yield* pace.tick();
  let lampSide = 1;
  for (let s = sA + 8; s < sB - 4; s += 24) {
    yield* pace.tick();
    const fr = onPave(frameAt(s, half + 0.7, lampSide, roadY(s) + 0.14));
    if (!(lampSide === side && Math.abs(s - s0) < PW / 2)) {
      const m = trs(fr.x, fr.y, fr.z, fr.yaw);
      bakeProp(sink, prop("harbour-street-lamp"), rng, m);
      const head = new THREE.Vector3(0, 0, 0.68).applyMatrix4(m);
      sink.night(nightPool(head.x, fr.y, head.z, 5.5, "#7a4a1c", 0.12, heightAt));
    }
    lampSide = -lampSide;
  }

  // --- Bunting across the road (not for the brick town).
  if (style !== "flemish") {
    const span = setback * 2;
    for (const ds of [-PW / 2 - 8, -12, 12]) {
      const s = s0 + ds;
      if (s < sA || s > sB) continue;
      const fr = frameAt(s, 0, 1, roadY(s) + 5.6);
      // A mast at each end (the line was tied to nothing where no house front
      // stands at the setback: dev/propAudit.ts); no bunting where an end
      // would stand in a road (a side street's mouth).
      const tl = Math.hypot(fr.tx, fr.tz) || 1;
      const masts = [-1, 1].map((e) => ({ x: fr.x + ((e * span) / 2) * (fr.tz / tl), z: fr.z - ((e * span) / 2) * (fr.tx / tl) }));
      if (masts.some((q) => (ctx.roadDistance?.(q.x, q.z) ?? Infinity) < 0.6)) continue;
      for (const q of masts) {
        const g = standY(q.x, q.z) - 0.05;
        sink.vc(pcyl(0.05, 0.07, fr.y + 0.15 - g, "#5c5f66", q.x, g, q.z, 6));
      }
      // Cloth spans local X; align X with the road normal.
      const m = trs(fr.x, fr.y, fr.z, Math.atan2(fr.tx, fr.tz));
      const cols = style === "tuscan" ? ["#e2483d", "#f6f4ee", "#5aa84a"] : ["#8a7cc4", "#f6c945", "#5aa0b8", "#f6f4ee"];
      sink.cloth(buntingCloth(span, 0, 0.7, cols, ds), m);
      const lineY = (x: number) => -0.7 * (1 - ((2 * x) / span) ** 2);
      for (let k = 0; k < 8; k++) {
        const xa = -span / 2 + (k * span) / 8;
        const xb = -span / 2 + ((k + 1) * span) / 8;
        sink.vc(prodRaw(new THREE.Vector3(xa, lineY(xa), 0), new THREE.Vector3(xb, lineY(xb), 0), 0.015, "#f6f4ee"), m);
      }
    }
  }

  yield* pace.tick();
  // --- Parked cars along the piazza's road edge (nose in).
  const carKinds: CarKind[] = style === "tuscan" ? ["cinquecento", "hatch", "car", "cinquecento"] : style === "provencal" ? ["hatch", "van", "car", "hatch"] : ["car", "hatch", "car", "van"];
  const piazzaCars = new Parking({ surface: () => y0, gap: 0.3, deck: true });
  for (let k = 0; k < 4; k++) {
    const lx = PW / 2 - 2.2 - k * 2.7;
    const p = piazzaLocal(lx, PD / 2 - 3.2);
    const colour = pick(rng, ["#e8473b", "#f2b632", "#3aa0e8", "#f6f4ee", "#5cc98a", "#cfd5de", "#2f4f8f", "#ef7fb0"]);
    // Through render/props/parking.ts: the model's real footprint, clear of the other cars.
    const car = piazzaCars.place(carFootprint(carKinds[k]), p.x, p.z, pz.yaw + Math.PI + (rng() - 0.5) * 0.08, "car@piazza");
    if (car) sink.vc(carGeometry(carKinds[k], colour), trs(car.x, car.y, car.z, car.yaw));
  }
  // Parking bay lines.
  for (let k = 0; k <= 4; k++) {
    const p = piazzaLocal(PW / 2 - 0.85 - k * 2.7, PD / 2 - 3.2);
    sink.vc(pbox(0.1, 0.02, 5, "#f6f4ee", 0, 0, 0), trs(p.x, y0, p.z, pz.yaw));
  }

  yield* pace.tick();
  // (No entry boards of its own: the signage plan's place-name signs stand at the village's limits, render/workers/signagePlan.ts.)
  yield* pace.tick();
  // --- Locals: chatting by the fountain, sitting on the steps, at the café.
  const folk: FolkSpec[] = [];
  const addFolk = (lx: number, lz: number, yaw: number, anim: CrowdAnim) => {
    const p = piazzaLocal(lx, lz);
    if (ctx.roadDistance && ctx.roadDistance(p.x, p.z) < 0.6) return;
    folk.push({ x: p.x, y: standY(p.x, p.z), z: p.z, yaw: pz.yaw + yaw, anim });
  };
  addFolk(-3.2, 1.8, 2.6, CrowdAnim.Idle);
  addFolk(-2.4, 2.6, -2.8, CrowdAnim.Idle);
  addFolk(2.8, 2.2, 0.4, CrowdAnim.Wave);
  addFolk(-8, 6, 0.2, CrowdAnim.Clap);
  addFolk(7.5, 5.5, -0.3, CrowdAnim.Idle);
  addFolk(cLocal.x + 1.5, -PD / 2 + 1.8, 0.1, CrowdAnim.Idle);
  const folkMesh = createFolk(folk, createRng(ctx.seed + 7));
  folkMesh.name = "folk";
  root.add(folkMesh);
  yield;

  yield* sink.buildSteps(root);
  yield;

  // Sprint marker: road edge just past the piazza (right side of travel).
  const sSprint = Math.min(sB - 5, s0 + PW / 2 + 10);
  sampler.at(sSprint, f);
  const rr = rightOf(f.tx, f.tz);
  const sprintMarker = { x: f.x + rr.x * (half + 0.8), y: f.y, z: f.z + rr.z * (half + 0.8), heading: Math.atan2(f.tx, f.tz), s: sSprint, side: 1 as const };

  const build = finishBuild(root, (time) => tickPlateau(time), [], []);
  return { ...build, sprintMarker, footprints, range: [sA, sB], piazza: { x: pz.x, y: y0, z: pz.z } };
}
