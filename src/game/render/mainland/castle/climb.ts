import * as THREE from "three";
import { runSteps, type KitSteps } from "../steps";
import { createRng } from "../../../core/math";
import { at, paint, paintBy } from "../../props/countryside-geo";
import { clothMaterial, merge, mergeCloth, pbox, pcyl } from "../../props/kit";
import type { KitBuild, PathXZ, SiteContext } from "../types";
import { STONE, archShape, battlements, flagCloth, houseProxy, pennantCloth, placeWindows, townhouse, townhouseSpec, type LocalWindow } from "./buildings";
import { cobbleRoadMaterial, pavedDisc } from "./cobble";
import {
  Corridors,
  KitBaker,
  Occupancy,
  keepOutSteps,
  kitLod,
  lotLevel,
  nearestOnPath,
  meshStats,
  rectHeights,
  resolvePath,
  samplePath,
  yawFacing,
  type Geo,
  type KitLamp,
} from "./common";
import { barrelGeometry, bannerPole, cartGeometry, chapelGeometry, flowerTub, hayBale, komPodiumGeometry, lawnDisc, oliveGeo, pavilionGeometry, shrineGeometry, terraceWall } from "./dressing";
import { cypressGeo, placeLamp, prop } from "./furniture";
import { Mesher } from "./house";
import { buildWindowGlow, type WindowQuad } from "./windows";

export type CastleClimbSpec = {
  /** Climb centre line, bottom → top (≈ 800 m @ ≈ 10 %), with road elevations `y` (else terrain). */
  climb: PathXZ;
  /** Closed loop road at the summit; the castle courtyard is dressed around it, the keep inside it. */
  summitLoop: PathXZ;
  /** Other roads leaving the courtyard (start on the loop, outwards): each gets a postern gatehouse in the curtain wall. */
  exits?: PathXZ[];
  /** Carriageway width (m). Default 8. */
  roadWidth?: number;
  /** Shoulder each side kept clear (m). Default 1.4. */
  shoulder?: number;
  /** Distance along the climb of the town-wall gate (m). Default min(170, 22 % of the climb). */
  gateAt?: number;
  /** Tight houses line the climb between these distances (m). Default 0 … gateAt + 120. */
  housesFrom?: number;
  housesTo?: number;
  /** Town wall length each side of the gate, following the contour (m). Default 150. */
  wallLength?: number;
  /** Courtyard width between the loop's outer shoulder and the curtain wall (m). Default 14. */
  courtyard?: number;
  /** Distance beyond which small dressing chunks hide (m). Default 170. */
  detailFar?: number;
  /** Beyond this, houses swap to low-poly proxies (m). Default 120. */
  lodFar?: number;
  /** Texture anisotropy for the courtyard paving. Default 8. */
  anisotropy?: number;
};

export type CastleClimbBuild = KitBuild & {
  lamps: KitLamp[];
  footprints: { x: number; z: number; r: number }[];
  /** Top of the keep's flag pole (landmark, world). */
  landmark: THREE.Vector3;
  /** Town gate (centre of the passage at road level) and castle gate. */
  gates: { x: number; y: number; z: number; yaw: number }[];
};

const WALL_T = 2.4;
const TAU = Math.PI * 2;

// ---------------------------------------------------------------- pieces

/** Gatehouse in local space: road along local Z through x = 0, road level y = 0. */
function gatehouseGeometry(open: number, foundation: number, castle: boolean) {
  const parts: Geo[] = [];
  const windows: LocalWindow[] = [];
  const GD = castle ? 10 : 8;
  const spring = 6.2;
  const crown = spring + open / 2;
  const top = crown + (castle ? 4.5 : 3.2);
  const TW = open + 5;
  // Arched block (extruded with the passage as a hole).
  const s = new THREE.Shape();
  s.moveTo(-TW / 2, -foundation);
  s.lineTo(TW / 2, -foundation);
  s.lineTo(TW / 2, top);
  s.lineTo(-TW / 2, top);
  s.closePath();
  const hole = new THREE.Path();
  hole.moveTo(-open / 2, -0.6);
  hole.lineTo(open / 2, -0.6);
  hole.lineTo(open / 2, spring);
  hole.absarc(0, spring, open / 2, 0, Math.PI, false);
  hole.lineTo(-open / 2, -0.6);
  s.holes.push(hole);
  const block = new THREE.ExtrudeGeometry(s, { depth: GD, bevelEnabled: false, curveSegments: 14 });
  block.translate(0, 0, -GD / 2);
  const light = new THREE.Color("#e6d8bc");
  const dark = new THREE.Color("#a8977c");
  const passage = new THREE.Color("#8f816c");
  parts.push(
    paintBy(block, (p, n, out) => {
      if (Math.abs(n.z) < 0.5 && Math.abs(p.x) < open / 2 + 0.01 && p.y < crown + 0.01) out.copy(passage);
      else out.copy(dark).lerp(light, Math.min(1, Math.max(0, (p.y + 1) / 4)));
    })
  );
  // Voussoir ring on both faces.
  for (const z of [GD / 2 + 0.05, -GD / 2 - 0.05]) {
    const r = new THREE.TorusGeometry(open / 2 + 0.45, 0.45, 4, 16, Math.PI);
    r.scale(1, 1, 0.4);
    parts.push(paint(at(r, 0, spring, z), "#d8c8aa"));
  }
  // Portcullis (raised): iron grid behind the front face, teeth showing in the arch.
  {
    const pz = GD / 2 - 1.1;
    const y0 = crown - 3.4;
    const iron = "#3a3d46";
    for (let x = -open / 2 + 0.5; x <= open / 2 - 0.4; x += 0.75) {
      parts.push(pbox(0.16, 4.6, 0.16, iron, x, y0, pz));
      const tooth = new THREE.ConeGeometry(0.12, 0.5, 4);
      tooth.rotateX(Math.PI);
      parts.push(paint(at(tooth, x, y0 - 0.25, pz), iron));
    }
    for (let y = y0 + 0.3; y < y0 + 4.6; y += 0.8) parts.push(pbox(open, 0.14, 0.14, iron, 0, y, pz));
  }
  // Battlements + machicolation corbels over the arch.
  for (const z of [GD / 2, -GD / 2]) {
    for (let x = -TW / 2 + 0.4; x <= TW / 2 - 0.4; x += 1.1) parts.push(pbox(0.35, 0.6, 0.5, "#cdbfa4", x, top - 1.1, z + Math.sign(z) * 0.3));
    const bz = z + Math.sign(z) * 0.4;
    parts.push(pbox(TW + 0.2, 0.4, 0.9, "#d8c8aa", 0, top - 0.5, bz));
    const b: Geo[] = [];
    battlements(b, TW + 0.2, top - 0.1, 0.6, bz + Math.sign(z) * 0.15, "#e6d8bc");
    parts.push(...b);
  }
  for (const x of [-TW / 2 + 0.3, TW / 2 - 0.3]) {
    const b: Geo[] = [];
    battlements(b, GD, top - 0.1, 0.6, 0, "#e6d8bc");
    for (const g of b) {
      g.rotateY(Math.PI / 2);
      g.translate(x, 0, 0);
    }
    parts.push(...b);
  }
  // Flanking round towers.
  const TR = castle ? 3.6 : 3.1;
  const TH = top + (castle ? 5 : 3.5);
  for (const sx of [-1, 1]) {
    const x = sx * (TW / 2 + TR * 0.55);
    parts.push(...roundTower(TR, TH, foundation, castle ? "cone" : "battlement", x, 0, GD * 0.05));
    // Arrow slits facing outwards.
    for (const y of [3.5, 8]) archShape(parts, x, y, GD * 0.05 + TR + 0.02, 0.35, 1.3, "#2b2530", 0.12);
    windows.push({ p: new THREE.Vector3(x, TH - 3, GD * 0.05 + TR + 0.06), w: 0.6, h: 1.1, kind: "window", arched: true });
  }
  // Heraldic shield over the arch.
  const shield = new THREE.CylinderGeometry(0.9, 0.9, 0.15, 3);
  shield.rotateX(Math.PI / 2);
  shield.rotateZ(Math.PI);
  parts.push(paint(at(shield, 0, crown + 1.3, GD / 2 + 0.12), "#c23a32"));
  parts.push(paint(at(new THREE.BoxGeometry(0.2, 1.1, 0.06), 0, crown + 1.35, GD / 2 + 0.2), STONE.gold));
  // Lanterns either side of the passage (glow quads at night).
  for (const sx of [-1, 1]) {
    parts.push(pbox(0.3, 0.42, 0.3, "#2c3138", sx * (open / 2 + 0.6), 4.2, GD / 2 + 0.25));
    windows.push({ p: new THREE.Vector3(sx * (open / 2 + 0.6), 4.42, GD / 2 + 0.41), w: 0.22, h: 0.3, kind: "lantern" });
  }
  return { geo: merge(parts), windows, width: TW + TR * 2.2, depth: Math.max(GD, TR * 2), top, towerTop: TH, towerX: TW / 2 + TR * 0.55, towerZ: GD * 0.05, towerR: TR };
}

/** Round tower centred at (x, z), base y = -foundation, top at h. */
function roundTower(r: number, h: number, foundation: number, crown: "cone" | "battlement", x = 0, y = 0, z = 0): Geo[] {
  const parts: Geo[] = [];
  const body = new THREE.CylinderGeometry(r, r * 1.08, h + foundation, 14);
  body.translate(x, y + (h - foundation) / 2, z);
  const light = new THREE.Color("#e6d8bc");
  const dark = new THREE.Color("#a8977c");
  parts.push(paintBy(body, (p, _n, out) => out.copy(dark).lerp(light, Math.min(1, Math.max(0, (p.y - y + 1) / 5)))));
  parts.push(pcyl(r + 0.5, r + 0.5, 0.6, "#d8c8aa", x, y + h - 0.6, z, 14));
  if (crown === "cone") {
    parts.push(pcyl(r + 0.35, r + 0.35, 1.1, "#e6d8bc", x, y + h, z, 14));
    const cone = new THREE.ConeGeometry(r + 0.75, r * 2.3, 14);
    parts.push(paintBy(at(cone, x, y + h + 1.1 + r * 1.15, z), (p, n, out) => out.set(n.x - n.z > 0 ? STONE.slate : STONE.slateDark)));
  } else {
    const n = Math.max(6, Math.round((2 * Math.PI * (r + 0.3)) / 1.6));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const g = new THREE.BoxGeometry(0.9, 1.0, 0.6);
      g.rotateY(-a + Math.PI / 2);
      parts.push(paint(at(g, x + Math.cos(a) * (r + 0.2), y + h + 0.5, z + Math.sin(a) * (r + 0.2)), "#e6d8bc"));
    }
    parts.push(pcyl(r + 0.1, r + 0.1, 0.1, "#b5a68c", x, y + h - 0.05, z, 14));
  }
  return parts;
}

/** Straight crenellated wall segment along local X (length L), base at -foundation, walkway at h. */
function wallSegment(L: number, h: number, foundation: number): Geo[] {
  const parts: Geo[] = [];
  const g = new THREE.BoxGeometry(L, h + foundation, WALL_T);
  g.translate(0, (h - foundation) / 2, 0);
  const light = new THREE.Color("#e3d5b8");
  const dark = new THREE.Color("#a8977c");
  parts.push(paintBy(g, (p, _n, out) => out.copy(dark).lerp(light, Math.min(1, Math.max(0, (p.y + 1.5) / 5)))));
  parts.push(pbox(L, 0.3, WALL_T + 0.3, "#d8c8aa", 0, h - 0.3, 0));
  battlements(parts, L - 0.2, h, 0.55, WALL_T / 2 - 0.1, "#e3d5b8");
  battlements(parts, L - 0.2, h, 0.45, -WALL_T / 2 + 0.1, "#e3d5b8", 0.6, 2.2);
  return parts;
}

// ---------------------------------------------------------------- builder

export function buildCastleClimb(ctx: SiteContext, spec: CastleClimbSpec): CastleClimbBuild {
  return runSteps(castleClimbSteps(ctx, spec));
}

/** `buildCastleClimb`, sliced (see mainland/steps.ts). */
export function* castleClimbSteps(ctx: SiteContext, spec: CastleClimbSpec): KitSteps<CastleClimbBuild> {
  const rng = createRng(ctx.seed ^ 0x63617374);
  const rw = spec.roadWidth ?? 8;
  const shoulder = spec.shoulder ?? 1.4;
  const half = rw / 2 + shoulder;
  const climb = resolvePath(spec.climb, ctx);
  const loop = resolvePath(spec.summitLoop, ctx, true);
  const L = climb.length;
  const gateAt = spec.gateAt ?? Math.min(170, L * 0.22);
  const housesFrom = spec.housesFrom ?? 0;
  const housesTo = spec.housesTo ?? gateAt + 120;
  const wallLen = spec.wallLength ?? 150;
  const courtyard = spec.courtyard ?? 14;
  const corr = new Corridors();
  corr.add(climb, half);
  corr.add(loop, half);
  const exits = (spec.exits ?? []).map((p) => resolvePath(p, ctx));
  for (const e of exits) corr.add(e, half);
  const occ = new Occupancy();
  const baker = new KitBaker(160);
  const windows: WindowQuad[] = [];
  const lamps: KitLamp[] = [];
  const gates: CastleClimbBuild["gates"] = [];
  const m4 = new THREE.Matrix4();
  const flagParts: Geo[] = [];
  const open = rw + 2 * shoulder;

  const flagPole = (x: number, y: number, z: number, h: number, colours: [string, string], big = false) => {
    baker.geo(merge([pcyl(0.07, 0.09, h, "#5c3b22", 0, 0, 0, 6), pcyl(0.14, 0.14, 0.14, STONE.gold, 0, h, 0, 6)]), m4.makeTranslation(x, y, z), "solid");
    const f = big ? flagCloth(4.2, 2.6, colours, true, rng() * 6) : pennantCloth(2.6, 1.0, colours[0], rng() * 6);
    f.translate(x, y + h - (big ? 1.4 : 0.6), z);
    flagParts.push(f);
  };

  // ------------------------------------------------------------ castle (first: it owns the summit)
  let cx = 0;
  let cz = 0;
  const nLoop = loop.xs.length - 1;
  for (let i = 0; i < nLoop; i++) {
    cx += loop.xs[i] / nLoop;
    cz += loop.zs[i] / nLoop;
  }
  let rMin = Infinity;
  let rMax = 0;
  for (let i = 0; i < nLoop; i++) {
    const r = Math.hypot(loop.xs[i] - cx, loop.zs[i] - cz);
    rMin = Math.min(rMin, r);
    rMax = Math.max(rMax, r);
  }
  let summitY = 0;
  for (let i = 0; i < nLoop; i++) summitY = Math.max(summitY, loop.ys[i]);
  const Rw = rMax + half + courtyard;
  let landmark = new THREE.Vector3(cx, summitY + 40, cz);
  let keep: { x: number; z: number; y: number; K: number } | null = null;

  // Courtyard paving (inside the curtain wall, around and inside the loop).
  const yard = pavedDisc(ctx, cx, cz, 0, Rw - 1, cobbleRoadMaterial({ anisotropy: spec.anisotropy, style: "plaza", tint: "#e8e2d6" }), 0.04);
  yard.name = "castle-courtyard";

  // Keep inside the loop.
  yield;
  {
    const free = rMin - half - 2.5;
    const K = Math.max(8, Math.min(18, free * 1.35));
    if (free > 5) {
      const { lo, hi } = rectHeights(ctx, cx, cz, 0, K + 4, K + 4);
      const y = hi + 0.2;
      const parts: Geo[] = [];
      const kw: LocalWindow[] = [];
      const KH = 32;
      const lightC = new THREE.Color("#e9dcc1");
      const darkC = new THREE.Color("#a8977c");
      const body = new THREE.BoxGeometry(K, KH + (y - lo) + 1, K);
      body.translate(0, (KH - (y - lo) - 1) / 2, 0);
      parts.push(paintBy(body, (p, _n, out) => out.copy(darkC).lerp(lightC, Math.min(1, Math.max(0, (p.y + 1) / 6)))));
      // Plinth batter.
      parts.push(merge([pbox(K + 1.6, 2.2 + (y - lo), K + 1.6, "#b8a68a", 0, -(y - lo) - 0.5, 0)]));
      // String courses + corbelled parapet + battlements.
      parts.push(pbox(K + 0.4, 0.35, K + 0.4, "#d8c8aa", 0, 8, 0));
      parts.push(pbox(K + 1.0, 0.7, K + 1.0, "#d8c8aa", 0, KH - 0.4, 0));
      for (let k = 0; k < 4; k++) {
        const b: Geo[] = [];
        battlements(b, K + 0.6, KH + 0.3, 0.6, K / 2 + 0.2, "#e9dcc1", 1.0, 0.75);
        for (const g of b) g.rotateY((k * Math.PI) / 2);
        parts.push(...b);
      }
      // Windows: arched, two storeys, each face; door with stair.
      for (let k = 0; k < 4; k++) {
        const a = (k * Math.PI) / 2;
        const nx = Math.sin(a);
        const nz = Math.cos(a);
        const rx = Math.cos(a);
        const rz = -Math.sin(a);
        for (const [o, yy, w, h] of [
          [-K / 4, 11, 1.1, 2.2],
          [K / 4, 11, 1.1, 2.2],
          [0, 16, 1.3, 2.6],
          [0, 21, 1.1, 2.2],
          [-K / 4, 26, 1.0, 2.0],
          [K / 4, 26, 1.0, 2.0],
        ]) {
          archShape(parts, nx * (K / 2 + 0.02) + rx * o, yy, nz * (K / 2 + 0.02) + rz * o, w, h, STONE.glass, 0.12, a);
          kw.push({ p: new THREE.Vector3(nx * (K / 2 + 0.08) + rx * o, yy + h / 2, nz * (K / 2 + 0.08) + rz * o), w: w * 0.95, h: h * 0.97, kind: "window", arched: true, yaw: a });
        }
        for (const o of [-K / 3, K / 3]) archShape(parts, nx * (K / 2 + 0.02) + rx * o, 4, nz * (K / 2 + 0.02) + rz * o, 0.35, 1.4, "#2b2530", 0.12, a);
      }
      archShape(parts, 0, 0, K / 2 + 0.04, 2.0, 3.4, "#6a3f22", 0.14);
      for (let i = 0; i < 3; i++) parts.push(pbox(3.2 - i * 0.4, 0.2, 1.2 - i * 0.3, "#d8c8aa", 0, -0.4 + i * 0.2, K / 2 + 0.7 - i * 0.15));
      // Corner turrets with slate cones; the corner facing the gate carries the
      // tall round donjon so the keep reads from the climb over the curtain wall.
      const gA = Math.atan2(climb.zs[climb.zs.length - 1] - cz, climb.xs[climb.xs.length - 1] - cx);
      const dsx = Math.cos(gA) >= 0 ? 1 : -1;
      const dsz = Math.sin(gA) >= 0 ? 1 : -1;
      const DH = KH + 16;
      const DR = 2.6;
      const DO = K / 2 - 1.0;
      for (const sx of [-1, 1])
        for (const sz of [-1, 1]) {
          if (sx === dsx && sz === dsz) parts.push(...roundTower(DR, DH, 2, "cone", sx * DO, 0, sz * DO));
          else parts.push(...roundTower(1.7, KH + 4.5, 2, "cone", sx * (K / 2), 0, sz * (K / 2)));
        }
      // Donjon windows (lit at night) facing out of the corner.
      {
        const a = Math.atan2(dsx, dsz);
        const tx = dsx * DO;
        const tz = dsz * DO;
        for (const yy of [KH + 3, KH + 9]) {
          archShape(parts, tx + Math.sin(a) * (DR + 0.02), yy, tz + Math.cos(a) * (DR + 0.02), 0.9, 1.8, STONE.glass, 0.12, a);
          kw.push({ p: new THREE.Vector3(tx + Math.sin(a) * (DR + 0.1), yy + 0.9, tz + Math.cos(a) * (DR + 0.1)), w: 0.85, h: 1.75, kind: "window", arched: true, yaw: a });
        }
      }
      m4.makeTranslation(cx, y, cz);
      baker.geo(merge(parts), m4, "solid");
      placeWindows(kw, m4, 0, 0.37, windows);
      occ.add(cx, cz, (K * Math.SQRT2) / 2 + 1);
      // Flags: big banner on the roof, pennants on the turrets.
      flagPole(cx, y + KH + 0.3, cz, 9, ["#c23a32", "#f6c945"], true);
      for (const sx of [-1, 1])
        for (const sz of [-1, 1]) {
          if (sx === dsx && sz === dsz) flagPole(cx + sx * DO, y + DH + 1.1 + DR * 2.3, cz + sz * DO, 6, ["#f6c945", "#c23a32"], true);
          else flagPole(cx + sx * (K / 2), y + KH + 4.5 + 1.1 + 1.7 * 2.3, cz + sz * (K / 2), 2.2, sx * sz > 0 ? ["#2f5a9a", "#fbf6ec"] : ["#c23a32", "#fbf6ec"]);
        }
      landmark = new THREE.Vector3(cx + dsx * DO, y + DH + 1.1 + DR * 2.3 + 6, cz + dsz * DO);
      keep = { x: cx, z: cz, y, K };
    }
  }

  // Where the climb meets the curtain wall: last crossing of the circle Rw.
  let gateD = L;
  for (let d = L; d > 0; d -= 1) {
    const s = samplePath(climb, d);
    if (Math.hypot(s.x - cx, s.z - cz) > Rw) {
      gateD = d;
      break;
    }
  }
  const castleGate = samplePath(climb, gateD);
  const gateAng = Math.atan2(castleGate.z - cz, castleGate.x - cx);

  // Postern gates: where each extra road leaving the courtyard crosses the circle Rw (first crossing outwards).
  const posterns = exits.map((path) => {
    let d = 0;
    while (d < path.length && Math.hypot(samplePath(path, d).x - cx, samplePath(path, d).z - cz) <= Rw) d += 1;
    const g = samplePath(path, Math.min(d, path.length));
    return { g, ry: yawFacing(g.tx, g.tz) }; // gate front faces down the road
  });

  // Curtain wall + towers (gaps for the castle gatehouse and any posterns).
  yield;
  {
    const gw0 = gatehouseGeometry(open, 6, true);
    // Gatehouses; each returns its two side points (where the curtain wall attaches) as angles round the centre.
    const gaps: { lo: number; hi: number; pLo: { x: number; z: number }; pHi: { x: number; z: number } }[] = [];
    const gatehouse = (g: { x: number; y: number; z: number }, ry: number) => {
      const gy = g.y;
      const { lo } = rectHeights(ctx, g.x, g.z, ry, gw0.width, gw0.depth);
      const ghf = gatehouseGeometry(open, gy - lo + 2, true);
      m4.makeRotationY(ry).setPosition(g.x, gy, g.z);
      baker.geo(ghf.geo, m4, "solid");
      placeWindows(ghf.windows, m4, ry, 0.8, windows);
      gates.push({ x: g.x, y: gy, z: g.z, yaw: ry });
      occ.add(g.x, g.z, 1);
      flagPole(g.x + Math.cos(ry) * (ghf.width / 2 - 1), gy + ghf.towerTop + 4.5, g.z - Math.sin(ry) * (ghf.width / 2 - 1), 2.4, ["#c23a32", "#fbf6ec"]);
      flagPole(g.x - Math.cos(ry) * (ghf.width / 2 - 1), gy + ghf.towerTop + 4.5, g.z + Math.sin(ry) * (ghf.width / 2 - 1), 2.4, ["#2f5a9a", "#fbf6ec"]);
      const gx = Math.cos(ry);
      const gz = -Math.sin(ry);
      const gw = ghf.width / 2 - 0.5;
      const sA = { x: g.x + gx * gw, z: g.z + gz * gw };
      const sB = { x: g.x - gx * gw, z: g.z - gz * gw };
      const aA = Math.atan2(sA.z - cz, sA.x - cx);
      const aB = Math.atan2(sB.z - cz, sB.x - cx);
      // The gap is the short way between the two sides.
      const dAB = (((aB - aA) % TAU) + TAU) % TAU;
      if (dAB < Math.PI) gaps.push({ lo: aA, hi: aA + dAB, pLo: sA, pHi: sB });
      else gaps.push({ lo: aB, hi: aB + (TAU - dAB), pLo: sB, pHi: sA });
    };
    gatehouse(castleGate, yawFacing(-castleGate.tx, -castleGate.tz)); // gate front faces down the climb
    for (const p of posterns) gatehouse(p.g, p.ry);
    gaps.sort((a, b) => a.lo - b.lo);

    // Wall runs: from each gap's far side round (increasing angle) to the next gap's near side.
    const runs: { x: number; z: number }[][] = [];
    for (let k = 0; k < gaps.length; k++) {
      const a = gaps[k];
      const b = gaps[(k + 1) % gaps.length];
      const span = (((b.lo - a.hi) % TAU) + TAU) % TAU || TAU;
      const N = Math.max(gaps.length > 1 ? 2 : 6, Math.round((span * Rw) / 26));
      const pts: { x: number; z: number }[] = [a.pHi];
      for (let i = 1; i < N; i++) {
        yield;
        const ang = a.hi + (span * i) / N;
        const r = Rw * (1 + Math.sin(i * 2.3) * 0.04);
        pts.push({ x: cx + Math.cos(ang) * r, z: cz + Math.sin(ang) * r });
      }
      pts.push(b.pLo);
      runs.push(pts);
    }
    const H = 8.5;
    for (const pts of runs)
    for (let i = 0; i + 1 < pts.length; i++) {
      yield;
      const p = pts[i];
      const q = pts[i + 1];
      const len = Math.hypot(q.x - p.x, q.z - p.z);
      const mx = (p.x + q.x) / 2;
      const mz = (p.z + q.z) / 2;
      const wy = Math.atan2(-(q.z - p.z), q.x - p.x);
      const { lo, hi } = rectHeights(ctx, mx, mz, wy, len, WALL_T);
      const y = Math.max(hi, summitY - 0.5);
      const seg = wallSegment(len + 0.6, H, y - lo + 1.5);
      // Battlements (outer) must face away from the centre.
      // Local +Z of the segment is (sin wy, cos wy); the outer battlements sit on +Z.
      const outward = (mx - cx) * Math.sin(wy) + (mz - cz) * Math.cos(wy) > 0 ? 1 : -1;
      m4.makeRotationY(wy).setPosition(mx, y, mz);
      if (outward < 0) m4.multiply(new THREE.Matrix4().makeRotationY(Math.PI));
      baker.geo(merge(seg), m4, "solid");
      occ.addRect(mx, mz, wy, len, WALL_T + 0.4);
      if (i > 0) {
        const th = rectHeights(ctx, p.x, p.z, 0, 7, 7);
        const ty = Math.max(th.hi, summitY - 0.5);
        const cone = i % 2 === 0;
        baker.geo(merge(roundTower(3.4, H + 4, ty - th.lo + 1.5, cone ? "cone" : "battlement")), m4.makeTranslation(p.x, ty, p.z), "solid");
        if (cone) flagPole(p.x, ty + H + 4 + 1.1 + 3.4 * 2.3, p.z, 2.2, i % 4 === 0 ? ["#c23a32", "#fbf6ec"] : ["#f6c945", "#c23a32"]);
        else flagPole(p.x, ty + H + 4, p.z, 4.5, ["#2f5a9a", "#fbf6ec"]);
        // Lit window high in the tower, facing the centre.
        const a = Math.atan2(cx - p.x, cz - p.z);
        windows.push({ x: p.x + Math.sin(a) * 3.45, y: ty + H + 1, z: p.z + Math.cos(a) * 3.45, yaw: a, w: 0.6, h: 1.1, kind: "window", seed: i * 0.13, arched: true });
        occ.add(p.x, p.z, 3.6);
      }
    }

    // Courtyard buildings against the inside of the wall, away from the gate.
    const yardRing = rMax + half + 1;
    const bandMid = (yardRing + Rw - WALL_T) / 2;
    const bandW = Rw - WALL_T / 2 - yardRing - 0.5;
    const places: { a: number; kind: "hall" | "stable" | "well" | "smithy" }[] = [
      { a: gateAng + Math.PI, kind: "hall" },
      { a: gateAng + Math.PI * 0.55, kind: "stable" },
      { a: gateAng - Math.PI * 0.55, kind: "smithy" },
    ];
    const nearPostern = (a: number) => posterns.some((p) => Math.abs(Math.atan2(Math.sin(Math.atan2(p.g.z - cz, p.g.x - cx) - a), Math.cos(Math.atan2(p.g.z - cz, p.g.x - cx) - a))) < Math.PI * 0.3);
    for (const pl of places) {
      yield;
      if (bandW < 5) break;
      if (nearPostern(pl.a)) continue;
      const depth = Math.min(bandW, pl.kind === "hall" ? 8 : 6);
      const len = pl.kind === "hall" ? 18 : 11;
      const r = Rw - WALL_T / 2 - depth / 2 - 0.2;
      const x = cx + Math.cos(pl.a) * r;
      const z = cz + Math.sin(pl.a) * r;
      const ry2 = yawFacing(cx - x, cz - z);
      if (!corr.rectClear(x, z, ry2, len, depth, 0.8)) continue;
      const { lo, hi } = rectHeights(ctx, x, z, ry2, len, depth);
      const y = hi + 0.15;
      const parts: Geo[] = [];
      const wl: LocalWindow[] = [];
      const H2 = pl.kind === "hall" ? 7 : 4.2;
      parts.push(pbox(len + 0.3, y - lo + 0.5, depth + 0.3, "#b8a68a", 0, -(y - lo) - 0.2, 0));
      parts.push(pbox(len, H2, depth, pl.kind === "stable" ? "#c9a878" : "#e6d8bc", 0, 0, 0));
      if (pl.kind === "stable") for (let i = 0; i < 4; i++) parts.push(pbox(len, 0.12, 0.05, "#8a5a34", 0, 0.5 + i * 0.9, depth / 2 + 0.02));
      const rh = depth * 0.45;
      const shape = new THREE.Shape([new THREE.Vector2(-depth / 2 - 0.5, 0), new THREE.Vector2(depth / 2 + 0.5, 0), new THREE.Vector2(0, rh)]);
      const roof = new THREE.ExtrudeGeometry(shape, { depth: len + 0.8, bevelEnabled: false });
      roof.translate(0, 0, -(len + 0.8) / 2);
      roof.rotateY(Math.PI / 2);
      parts.push(paintBy(at(roof, 0, H2, 0), (p, n, out) => out.set(Math.abs(n.x) > 0.9 ? "#e6d8bc" : pl.kind === "hall" ? (Math.floor((p.y - H2) * 1.6) % 2 ? STONE.slate : STONE.slateDark) : Math.floor((p.y - H2) * 1.6) % 2 ? STONE.roof : STONE.roofDark)));
      const nWin = Math.floor(len / 3.2);
      for (let i = 0; i < nWin; i++) {
        const u = -len / 2 + (i + 0.5) * (len / nWin);
        if (pl.kind === "hall") {
          archShape(parts, u, 2.2, depth / 2 + 0.02, 1.1, 3.2, STONE.glass, 0.1);
          wl.push({ p: new THREE.Vector3(u, 2.2 + 1.6, depth / 2 + 0.06), w: 1.05, h: 3.1, kind: "window", arched: true });
        } else if (i % 2 === 0) {
          archShape(parts, u, 0, depth / 2 + 0.02, 2.0, 2.8, "#6a3f22", 0.1);
        } else {
          parts.push(pbox(1.0, 1.0, 0.1, STONE.glass, u, 2.0, depth / 2 + 0.03));
          wl.push({ p: new THREE.Vector3(u, 2.5, depth / 2 + 0.08), w: 0.9, h: 0.9, kind: "window" });
        }
      }
      if (pl.kind === "hall") {
        archShape(parts, 0, 0, depth / 2 + 0.05, 1.8, 3.0, "#6a3f22", 0.12);
        parts.push(pbox(len + 0.6, 0.4, depth + 0.6, "#d8c8aa", 0, H2 - 0.2, 0));
      }
      if (pl.kind === "smithy") parts.push(pbox(0.9, 3.0, 0.9, "#a8977c", len / 2 - 1.2, H2, -depth / 4));
      m4.makeRotationY(ry2).setPosition(x, y, z);
      baker.geo(merge(parts), m4, "solid");
      placeWindows(wl, m4, ry2, 0.2 + pl.a * 0.01, windows);
      occ.addRect(x, z, ry2, len, depth);
    }
    // Well + a few props + trees in the courtyard band.
    const yardSpot = (a: number, r: number) => ({ x: cx + Math.cos(a) * r, z: cz + Math.sin(a) * r });
    const extras: [number, string][] = [
      [gateAng + Math.PI * 0.8, "village-well"],
      [gateAng - Math.PI * 0.8, "harbour-crates"],
      [gateAng + Math.PI * 0.3, "harbour-bench"],
      [gateAng - Math.PI * 0.3, "harbour-bench"],
      [gateAng + Math.PI * 1.2, "harbour-crates"],
    ];
    for (const [a, id] of extras) {
      yield;
      const p = yardSpot(a, bandMid - 0.5);
      if (!corr.clear(p.x, p.z, 1.4, 0.5) || !occ.free(p.x, p.z, 1.4)) continue;
      baker.object(prop(id, rng), p.x, ctx.heightAt(p.x, p.z) + 0.04, p.z, yawFacing(cx - p.x, cz - p.z));
      occ.add(p.x, p.z, 1.4);
    }
    for (let k = 0; k < 6; k++) {
      yield;
      const a = gateAng + 0.6 + k * 0.85;
      const p = yardSpot(a, bandMid + 1);
      if (!corr.clear(p.x, p.z, 1.2, 0.5) || !occ.free(p.x, p.z, 1.2)) continue;
      baker.geo(cypressGeo(0.8), m4.makeTranslation(p.x, ctx.heightAt(p.x, p.z), p.z), "solid");
      occ.add(p.x, p.z, 1.2);
    }
    // Lamps round the courtyard (outside edge of the loop).
    for (let k = 0; k < 6; k++) {
      yield;
      const s = samplePath(loop, (loop.length * (k + 0.5)) / 6);
      const ox = s.x - cx;
      const oz = s.z - cz;
      const l = Math.hypot(ox, oz) || 1;
      const x = s.x + (ox / l) * (half + 0.6);
      const z = s.z + (oz / l) * (half + 0.6);
      if (!corr.clear(x, z, 0.3, 0.2) || !occ.free(x, z, 0.5)) continue;
      lamps.push(placeLamp(baker, "harbour-street-lamp", rng, x, ctx.heightAt(x, z) + 0.04, z, yawFacing(-ox, -oz)));
      occ.add(x, z, 0.5);
    }

    // Fête on the courtyard: KOM podium by the gate, striped pavilions, market
    // stalls, carts, barrels, hay bales, flower tubs and benches round the band;
    // gardens, banners and tubs round the keep inside the loop.
    const yardY = (x: number, z: number) => ctx.heightAt(x, z) + 0.04;
    const spot = (a: number, r: number, rad: number) => {
      const p = yardSpot(a, r);
      return corr.clear(p.x, p.z, rad, 0.6) && occ.free(p.x, p.z, rad, 0.3) ? p : null;
    };
    const facingIn = (p: { x: number; z: number }) => yawFacing(cx - p.x, cz - p.z);
    for (const da of [0.3, -0.3, 0.45, -0.45, 0.6, -0.6]) {
      yield;
      const p = spot(gateAng + da, bandMid, 3.9);
      if (!p) continue;
      baker.geo(komPodiumGeometry(rng), m4.makeRotationY(facingIn(p)).setPosition(p.x, yardY(p.x, p.z), p.z), "solid");
      occ.add(p.x, p.z, 3.9);
      break;
    }
    if (bandW >= 5) {
      const TENTS: [string, string][] = [
        ["#c23a32", "#fbf6ec"],
        ["#2f5a9a", "#f6c945"],
        ["#3b8f6a", "#fbf6ec"],
        ["#f6c945", "#c23a32"],
        ["#7a5aa0", "#fbf6ec"],
      ];
      const kinds = ["tent", "stalls", "tent", "cart", "tubs", "tent", "barrels", "tent", "hay", "stalls", "tent", "tubs"] as const;
      const stepA = 9 / bandMid;
      let k = 0;
      for (let a = gateAng + 0.8; a < gateAng + Math.PI * 2 - 0.8; a += stepA) {
        const kind = kinds[k % kinds.length];
        const r = bandMid + (kind === "tent" ? 0.6 : 0);
        const rad = kind === "tent" ? 3.6 : kind === "stalls" ? 3.4 : 1.8;
        const p = spot(a, r, rad);
        if (!p) continue;
        k += 1;
        const yaw = facingIn(p);
        const y = yardY(p.x, p.z);
        if (kind === "tent") {
          const t = pavilionGeometry(TENTS[k % TENTS.length], 3.0 + rng() * 0.6, 2.7);
          m4.makeRotationY(yaw).setPosition(p.x, y, p.z);
          baker.geo(t.geo, m4, "solid");
          t.cloth.applyMatrix4(m4);
          flagParts.push(t.cloth);
        } else if (kind === "stalls") {
          for (const o of [-1.7, 1.7]) {
            const q = { x: p.x + Math.cos(yaw) * o, z: p.z - Math.sin(yaw) * o };
            baker.object(prop("harbour-market-stall", rng), q.x, yardY(q.x, q.z), q.z, yaw);
          }
          const q = { x: p.x + Math.sin(yaw) * 2.0 + Math.cos(yaw) * 3.4, z: p.z + Math.cos(yaw) * 2.0 - Math.sin(yaw) * 3.4 };
          baker.object(prop("harbour-crates", rng), q.x, yardY(q.x, q.z), q.z, rng() * 6);
        } else if (kind === "cart") {
          baker.geo(cartGeometry(rng, rng() < 0.6), m4.makeRotationY(yaw + Math.PI / 2 + (rng() - 0.5) * 0.6).setPosition(p.x, y, p.z), "detail");
        } else if (kind === "barrels") {
          for (const [ox, oz] of [
            [0, 0],
            [0.75, 0.2],
            [0.3, 0.75],
          ])
            baker.geo(barrelGeometry(), m4.makeTranslation(p.x + ox, yardY(p.x + ox, p.z + oz), p.z + oz), "detail");
        } else if (kind === "hay") {
          for (const [ox, oz, oy] of [
            [-0.65, 0, 0],
            [0.65, 0, 0],
            [0, 0.1, 0.5],
          ])
            baker.geo(hayBale(), new THREE.Matrix4().makeRotationY(yaw).setPosition(p.x + Math.cos(yaw) * ox, yardY(p.x, p.z) + oy, p.z - Math.sin(yaw) * ox + oz), "detail");
        } else {
          for (const o of [-1.4, 1.4]) {
            const q = { x: p.x + Math.cos(yaw) * o, z: p.z - Math.sin(yaw) * o };
            baker.geo(flowerTub(rng), m4.makeTranslation(q.x, yardY(q.x, q.z), q.z), "detail");
          }
          baker.object(prop("harbour-bench", rng), p.x, y, p.z, yaw);
        }
        occ.add(p.x, p.z, rad);
      }
    }
    // Inside the loop: lawns with olive trees and tubs before each keep face, banners round the inner edge.
    if (keep) {
      const kp = keep;
      const inner = rMin - half - 0.8;
      const r = Math.min(inner - 3.2, kp.K / 2 + 4.5);
      // Ring of round garden beds between the keep and the loop: olive or cypress pair, flowers.
      const rg = Math.max(r + 2, (kp.K * 0.75 + 2 + inner) / 2);
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4 + Math.PI / 8;
        const p = { x: cx + Math.cos(a) * rg, z: cz + Math.sin(a) * rg };
        const R = Math.min(3.6, inner - rg - 0.6);
        if (R < 1.8 || !corr.clear(p.x, p.z, R, 0.4) || !occ.free(p.x, p.z, R)) continue;
        const gy = yardY(p.x, p.z);
        baker.geo(lawnDisc(R), m4.makeTranslation(p.x, gy + 0.03, p.z), "solid", undefined, false);
        if (k % 2 === 0) {
          const o = oliveGeo();
          m4.makeRotationY(rng() * 6).setPosition(p.x, gy, p.z);
          baker.geo(o.hi.scale(0.85, 0.85, 0.85), m4, "near");
          baker.geo(o.lo.scale(0.85, 0.85, 0.85), m4, "far");
        } else {
          for (const o of [-1, 1]) {
            const q = { x: p.x + Math.sin(a) * o * 1.2, z: p.z - Math.cos(a) * o * 1.2 };
            baker.geo(cypressGeo(0.65), m4.makeTranslation(q.x, gy - 0.1, q.z), "solid");
          }
        }
        for (let f = 0; f < 3; f++) {
          const b = a + 2.1 * f + 0.6;
          const q = { x: p.x + Math.cos(b) * (R - 0.8), z: p.z + Math.sin(b) * (R - 0.8) };
          baker.geo(flowerTub(rng).scale(0.8, 0.8, 0.8), m4.makeTranslation(q.x, gy, q.z), "detail");
        }
        occ.add(p.x, p.z, R);
      }
      for (let k = 0; k < 4; k++) {
        const a = (k * Math.PI) / 2;
        const p = { x: cx + Math.cos(a) * r, z: cz + Math.sin(a) * r };
        if (!corr.clear(p.x, p.z, 1.6, 0.4) || !occ.free(p.x, p.z, 1.2)) continue;
        const yaw = yawFacing(p.x - cx, p.z - cz);
        for (const o of [-2.2, 2.2]) {
          const q = { x: p.x + Math.cos(yaw) * o, z: p.z - Math.sin(yaw) * o };
          baker.geo(flowerTub(rng), m4.makeTranslation(q.x, yardY(q.x, q.z), q.z), "detail");
        }
        baker.object(prop("harbour-bench", rng), p.x, yardY(p.x, p.z), p.z, yaw);
        occ.add(p.x, p.z, 1.6);
      }
      const nB = Math.max(6, Math.round((2 * Math.PI * inner) / 16));
      for (let k = 0; k < nB; k++) {
        const a = gateAng + ((k + 0.5) / nB) * Math.PI * 2;
        const p = { x: cx + Math.cos(a) * inner, z: cz + Math.sin(a) * inner };
        if (!corr.clear(p.x, p.z, 0.3, 0.3) || !occ.free(p.x, p.z, 0.5)) continue;
        const b = bannerPole(6.5, k % 2 ? ["#c23a32", "#f6c945"] : ["#2f5a9a", "#fbf6ec"], k * 0.9);
        m4.makeRotationY(yawFacing(p.x - cx, p.z - cz)).setPosition(p.x, yardY(p.x, p.z), p.z);
        baker.geo(b.pole, m4, "solid");
        b.cloth.applyMatrix4(m4);
        flagParts.push(b.cloth);
        occ.add(p.x, p.z, 0.5);
      }
    }
  }

  // ------------------------------------------------------------ town gate + walls
  const gate = samplePath(climb, gateAt);
  yield;
  {
    const ry = yawFacing(-gate.tx, -gate.tz);
    const gh0 = gatehouseGeometry(open, 4, false);
    const { lo } = rectHeights(ctx, gate.x, gate.z, ry, gh0.width, gh0.depth);
    const gh = gatehouseGeometry(open, gate.y - lo + 2, false);
    m4.makeRotationY(ry).setPosition(gate.x, gate.y, gate.z);
    baker.geo(gh.geo, m4, "solid");
    placeWindows(gh.windows, m4, ry, 0.6, windows);
    gates.unshift({ x: gate.x, y: gate.y, z: gate.z, yaw: ry });
    occ.add(gate.x, gate.z, 1);
    // Banners hanging on the gate towers.
    for (const sx of [-1, 1]) {
      yield;
      const f = flagCloth(4.2, 1.6, sx > 0 ? ["#c23a32", "#f6c945"] : ["#2f5a9a", "#fbf6ec"], true, sx);
      f.rotateZ(-Math.PI / 2);
      const fm = new THREE.Matrix4().makeRotationY(ry).setPosition(gate.x, gate.y, gate.z);
      const local = new THREE.Matrix4().makeTranslation(sx * gh.towerX, gh.towerTop - 2.2, gh.towerZ + gh.towerR + 0.15);
      f.applyMatrix4(fm.multiply(local));
      flagParts.push(f);
    }
    // Lamps just outside the gate.
    for (const sx of [-1, 1]) {
      yield;
      const s2 = samplePath(climb, gateAt - 9);
      const x = s2.x - s2.tz * sx * (half + 0.6);
      const z = s2.z + s2.tx * sx * (half + 0.6);
      lamps.push(placeLamp(baker, "harbour-street-lamp", rng, x, Math.max(s2.y, ctx.heightAt(x, z)) + 0.1, z, yawFacing(s2.tz * sx, -s2.tx * sx)));
      occ.add(x, z, 0.5);
    }

    // Wall runs both ways along the terrain contour.
    const H = 7;
    for (const side of [-1, 1]) {
      yield;
      let px = gate.x + Math.cos(ry) * side * (gh.width / 2 - 0.4);
      let pz = gate.z - Math.sin(ry) * side * (gh.width / 2 - 0.4);
      let dx = Math.cos(ry) * side;
      let dz = -Math.sin(ry) * side;
      let run = 0;
      let sinceTower = 0;
      const step = 6;
      while (run < wallLen) {
        // Contour direction: perpendicular to the terrain gradient, keep heading.
        const e = 1.5;
        const gx = (ctx.heightAt(px + e, pz) - ctx.heightAt(px - e, pz)) / (2 * e);
        const gz = (ctx.heightAt(px, pz + e) - ctx.heightAt(px, pz - e)) / (2 * e);
        const gl = Math.hypot(gx, gz);
        if (gl > 0.01) {
          let tx = -gz / gl;
          let tz = gx / gl;
          if (tx * dx + tz * dz < 0) {
            tx = -tx;
            tz = -tz;
          }
          dx = dx * 0.4 + tx * 0.6;
          dz = dz * 0.4 + tz * 0.6;
          const l = Math.hypot(dx, dz);
          dx /= l;
          dz /= l;
        }
        const qx = px + dx * step;
        const qz = pz + dz * step;
        if (corr.clearance(qx, qz, 10) < WALL_T + 0.5) break;
        if (Math.hypot(qx - cx, qz - cz) < Rw + 8) break;
        const mx = (px + qx) / 2;
        const mz = (pz + qz) / 2;
        const wy = Math.atan2(-dz, dx);
        const { lo, hi } = rectHeights(ctx, mx, mz, wy, step, WALL_T);
        const seg = wallSegment(step + 0.5, H, hi - lo + 1.5);
        // Battlements outward = downhill (away from the climb's upper side).
        const downhill = gx * Math.sin(wy) + gz * Math.cos(wy) > 0 ? -1 : 1;
        m4.makeRotationY(wy).setPosition(mx, hi, mz);
        if (downhill < 0) m4.multiply(new THREE.Matrix4().makeRotationY(Math.PI));
        baker.geo(merge(seg), m4, "solid");
        occ.add(mx, mz, step / 2 + 0.5);
        run += step;
        sinceTower += step;
        px = qx;
        pz = qz;
        if (sinceTower >= 36 || run >= wallLen) {
          sinceTower = 0;
          const th = rectHeights(ctx, px, pz, 0, 6, 6);
          baker.geo(merge(roundTower(3.0, H + 3.5, th.hi - th.lo + 1.5, run >= wallLen ? "cone" : "battlement")), m4.makeTranslation(px, th.hi, pz), "solid");
          if (run >= wallLen) flagPole(px, th.hi + H + 3.5 + 1.1 + 3 * 2.3, pz, 2.2, ["#c23a32", "#fbf6ec"]);
          occ.add(px, pz, 3.3);
        }
      }
    }
  }

  // ------------------------------------------------------------ tight houses near the bottom
  for (const side of [-1, 1]) {
    yield;
    let d = housesFrom + rng() * 4;
    while (d < housesTo) {
      if (Math.abs(d - gateAt) < 14) {
        d = gateAt + 14;
        continue;
      }
      const w = 4.4 + rng() * 1.6;
      const s = samplePath(climb, d + w / 2);
      const nx = -s.tz * side;
      const nz = s.tx * side;
      const ry = yawFacing(-nx, -nz);
      const hd = 7 + rng() * 1.5;
      const off = half + 1.4 + hd / 2;
      const x = s.x + nx * off;
      const z = s.z + nz * off;
      d += w + (rng() < 0.15 ? 3 + rng() * 4 : 0.05);
      if (!occ.rectFree(x, z, ry, w, hd, 0.9) || !corr.rectClear(x, z, ry, w, hd, 1.2)) continue;
      // Floor at the pavement in front; skip lots the hill would bury or leave floating.
      const fr = nearestOnPath(climb, x - nx * (hd / 2 + 0.6), z - nz * (hd / 2 + 0.6));
      const lot = lotLevel(ctx, x, z, ry, w, hd, Math.max(fr.y, ctx.heightAt(x - nx * (hd / 2 + 0.6), z - nz * (hd / 2 + 0.6))) + 0.15);
      if (!lot) continue;
      const hs = townhouseSpec(rng, w, hd, { minFloors: 2, maxFloors: 3, tight: true });
      const { y, lo, frontStep } = lot;
      const { geo, windows: wl } = townhouse(hs, y - lo + 0.3, frontStep);
      m4.makeRotationY(ry).setPosition(x, y, z);
      baker.geo(geo, m4, "near");
      baker.geo(houseProxy(hs, y - lo + 0.3), m4, "far");
      placeWindows(wl, m4, ry, (hs.seed % 1000) / 1000, windows);
      occ.addRect(x, z, ry, w, hd);
    }
  }

  // ------------------------------------------------------------ middle of the climb (between the town gate houses and the castle)
  // Placed before the low roadside walls so the walls open up in front of them.
  const midFrom = housesTo + 12;
  const midTo = gateD - 30;
  const side0 = rng() < 0.5 ? -1 : 1;
  const nrm = (d: number, side: number) => {
    const s = samplePath(climb, d);
    return { s, nx: -s.tz * side, nz: s.tx * side };
  };
  /** Open the low roadside wall at distance d / side (radius r). */
  const wallGap = (d: number, side: number, r: number) => {
    const { s, nx, nz } = nrm(d, side);
    occ.add(s.x + nx * (half + 0.55), s.z + nz * (half + 0.55), r);
  };
  yield;
  {
    // Hillside chapel facing the road, with a short paved path and cypresses at the door.
    let done = false;
    const cands: { d: number; side: number }[] = [];
    for (let d = midFrom + 60; d < midTo - 40; d += 8) for (const side of [side0, -side0]) cands.push({ d, side });
    // Prefer the middle of the section.
    const mid = (midFrom + midTo) / 2;
    cands.sort((a, b) => Math.abs(a.d - mid) - Math.abs(b.d - mid));
    for (const { d, side } of cands) {
      yield;
      if (done) break;
      const { s, nx, nz } = nrm(d, side);
      const ry = yawFacing(-nx, -nz);
      const ch0 = chapelGeometry(1);
      const D = ch0.size.d;
      const off = half + 4.2;
      const ox = s.x + nx * off;
      const oz = s.z + nz * off;
      const mx = ox + nx * (D / 2 - 0.8);
      const mz = oz + nz * (D / 2 - 0.8);
      if (!corr.rectClear(mx, mz, ry, ch0.size.w + 1, D, 1.2) || !occ.rectFree(mx, mz, ry, ch0.size.w + 1, D, 1)) continue;
      const frontGround = ctx.heightAt(ox - nx * 1.2, oz - nz * 1.2) + 0.05;
      const lot = lotLevel(ctx, mx, mz, ry, ch0.size.w, D, frontGround, { maxStep: 0.5, backBury: 1.6, maxPlinth: 3.5 });
      if (!lot) continue;
      const ch = chapelGeometry(lot.y - lot.lo + 0.4);
      // Origin is the front of the nave.
      m4.makeRotationY(ry).setPosition(ox, lot.y, oz);
      baker.geo(ch.geo, m4, "solid");
      placeWindows(ch.windows, m4, ry, 0.55, windows);
      occ.addRect(mx, mz, ry, ch0.size.w + 1, D);
      // Path from the road to the door.
      {
        const pm = new Mesher();
        const lx = Math.cos(ry);
        const lz = -Math.sin(ry);
        let prev: [number, number, number][] | null = null;
        for (let t = half; t <= off + 0.6; t += 1) {
          const px = s.x + nx * t;
          const pz = s.z + nz * t;
          const py = Math.max(ctx.heightAt(px, pz), t < half + 1 ? s.y : -Infinity) + 0.06;
          const row: [number, number, number][] = [
            [px - lx * 0.9, py, pz - lz * 0.9],
            [px + lx * 0.9, py, pz + lz * 0.9],
          ];
          if (prev) pm.quadFacing(prev[0], prev[1], row[1], row[0], 0, 1, 0, "#d8ccb4");
          prev = row;
        }
        baker.geo(pm.build(), undefined, "solid", undefined, false);
      }
      wallGap(d, side, 1.6);
      for (const sx of [-1, 1]) {
        const px = ox + Math.cos(ry) * sx * 2.6 - nx * 0.6;
        const pz = oz - Math.sin(ry) * sx * 2.6 - nz * 0.6;
        baker.geo(cypressGeo(0.8), m4.makeTranslation(px, ctx.heightAt(px, pz) - 0.2, pz), "solid");
        occ.add(px, pz, 1);
      }
      done = true;
    }
  }
  yield;
  {
    // Wayside shrines and spectators' terraces on the bank, the wall opened in front of them.
    const span = midTo - midFrom;
    const shrines = [midFrom + span * 0.18, midFrom + span * 0.72];
    shrines.forEach((d, i) => {
      const side = i % 2 ? side0 : -side0;
      const { s, nx, nz } = nrm(d, side);
      const x = s.x + nx * (half + 1.9);
      const z = s.z + nz * (half + 1.9);
      if (!occ.free(x, z, 1.2) || !corr.clear(x, z, 0.8, 0.6)) return;
      const y = Math.max(ctx.heightAt(x, z), s.y) + 0.02;
      baker.geo(shrineGeometry(rng), m4.makeRotationY(yawFacing(-nx, -nz)).setPosition(x, y, z), "solid");
      occ.add(x, z, 1.0);
      wallGap(d, side, 1.3);
    });
    const terraces = [midFrom + span * 0.38, midFrom + span * 0.88];
    terraces.forEach((d, i) => {
      const side = i % 2 ? -side0 : side0;
      const { s, nx, nz } = nrm(d, side);
      const ry = yawFacing(-nx, -nz);
      const PW = 8;
      const PD = 3.6;
      const off = half + 0.5 + PD / 2;
      const x = s.x + nx * off;
      const z = s.z + nz * off;
      if (!occ.rectFree(x, z, ry, PW, PD) || !corr.rectClear(x, z, ry, PW, PD, 0.3)) return;
      const { lo, hi } = rectHeights(ctx, x, z, ry, PW, PD);
      if (hi - s.y > 1.2) return;
      const y = Math.max(s.y + 0.18, hi + 0.05);
      const pm = new Mesher();
      pm.box(0, -(y - lo) - 0.3, 0, PW, y - lo + 0.3, PD, "#d8ccb4", "+x-x+y+z-z", { low: "#b9ab93", top: "#e6dac4" });
      pm.box(0, 0, -PD / 2 + 0.2, PW, 0.7, 0.4, "#cdbfa4", "+x-x+y+z-z");
      m4.makeRotationY(ry).setPosition(x, y, z);
      baker.geo(pm.build(), m4, "solid");
      const lx = Math.cos(ry);
      const lz = -Math.sin(ry);
      for (const u of [-2.6, -1.3, 1.3, 2.6]) {
        const g = hayBale();
        baker.geo(g, new THREE.Matrix4().makeRotationY(ry).setPosition(x + lx * u - nx * 0.2, y, z + lz * u - nz * 0.2), "detail");
      }
      for (const u of [-3.6, 3.6]) baker.geo(flowerTub(rng), new THREE.Matrix4().makeTranslation(x + lx * u + nx * 0.9, y, z + lz * u + nz * 0.9), "detail");
      const f = { x: x + nx * 1.3, z: z + nz * 1.3 };
      flagPole(f.x, y, f.z, 6, i % 2 ? ["#c23a32", "#fbf6ec"] : ["#f6c945", "#2f5a9a"], true);
      occ.addRect(x, z, ry, PW, PD);
      for (const dd of [-3, 0, 3]) wallGap(d + dd, side, 1.4);
    });
  }

  // ------------------------------------------------------------ low walls, steps, lamps, cypresses along the climb
  yield;
  {
    const startD = housesTo + 4;
    const endD = gateD - 12;
    const stairsAt: number[] = [];
    for (let d = startD + 40; d < endD - 30; d += 110 + rng() * 60) stairsAt.push(d);
    for (const side of [-1, 1]) {
      yield;
      const parts: Geo[] = [];
      const off = half + 0.55;
      const step = 3;
      for (let d = startD; d < endD; d += step) {
        if (stairsAt.some((a) => Math.abs(a - d) < 2.5)) continue;
        if (rng() < 0.05) continue;
        const a = samplePath(climb, d);
        const b = samplePath(climb, Math.min(endD, d + step));
        const ax = a.x - a.tz * side * off;
        const az = a.z + a.tx * side * off;
        const bx = b.x - b.tz * side * off;
        const bz = b.z + b.tx * side * off;
        const mx = (ax + bx) / 2;
        const mz = (az + bz) / 2;
        if (!occ.free(mx, mz, 1.2)) continue;
        const len = Math.hypot(bx - ax, bz - az);
        const ground = (ctx.heightAt(ax, az) + ctx.heightAt(bx, bz)) / 2;
        const road = (a.y + b.y) / 2;
        const top = Math.max(ground, road) + 0.85;
        const bottom = Math.min(ground, road) - 0.6;
        const wy = Math.atan2(-(bz - az), bx - ax);
        const pitch = Math.atan2(b.y - a.y, len);
        const g = merge([pbox(len + 0.12, top - bottom, 0.7, "#cdbfa4", 0, bottom - top, 0), pbox(len + 0.16, 0.16, 0.84, "#e6dac4", 0, 0, 0)]);
        g.rotateZ(pitch);
        g.rotateY(wy);
        parts.push(at(g, mx, top - 0.16, mz));
        if (rng() < 0.12) parts.push(paint(at(new THREE.IcosahedronGeometry(0.45, 1).scale(1.5, 0.6, 0.9), mx, top + 0.05, mz), rng() < 0.5 ? "#4f9a3f" : "#3f8f3d"));
      }
      if (parts.length) baker.geo(merge(parts), undefined, "solid");
    }
    // Stair flights up / down the bank, on alternating sides.
    stairsAt.forEach((d, i) => {
      const side = i % 2 ? 1 : -1;
      const s = samplePath(climb, d);
      const nx = -s.tz * side;
      const nz = s.tx * side;
      const ry = yawFacing(nx, nz);
      const parts: Geo[] = [];
      const n = 10;
      const run = 0.55;
      let prevTop = s.y + 0.15;
      for (let k = 0; k < n; k++) {
        const o = half + 0.6 + k * run;
        const x = s.x + nx * o;
        const z = s.z + nz * o;
        const t = ctx.heightAt(x, z) + 0.12;
        const top = Math.abs(t - prevTop) > 0.3 ? prevTop + Math.sign(t - prevTop) * 0.3 : t;
        prevTop = top;
        const g = pbox(1.8, top - (Math.min(top, ctx.heightAt(x, z)) - 0.5), run + 0.05, "#d8ccb4", 0, -(top - Math.min(top, ctx.heightAt(x, z)) + 0.5), 0);
        g.rotateY(ry);
        parts.push(at(g, x, top, z));
        for (const sx of [-1, 1]) {
          const cg = pbox(0.35, 0.9, run + 0.05, "#cdbfa4", sx * 1.05, -0.6, 0);
          cg.rotateY(ry);
          parts.push(at(cg, x, top, z));
        }
      }
      baker.geo(merge(parts), undefined, "solid");
      const lx = s.x + nx * (half + 0.4) + s.tx * 1.6;
      const lz = s.z + nz * (half + 0.4) + s.tz * 1.6;
      lamps.push(placeLamp(baker, "harbour-street-lamp", rng, lx, Math.max(s.y, ctx.heightAt(lx, lz)) + 0.1, lz, yawFacing(-nx, -nz)));
    });
    // Cypress avenue on the banks (outside the low walls), with a few gaps.
    for (let d = startD + 6; d < endD; d += 11 + rng() * 7) {
      yield;
      if (rng() < 0.18) continue;
      for (const side of [-1, 1]) {
        if (rng() < 0.3) continue;
        const s = samplePath(climb, d + side * 2);
        const o = half + 2.6 + rng() * 2.2;
        const x = s.x - s.tz * side * o;
        const z = s.z + s.tx * side * o;
        if (!corr.clear(x, z, 1.0, 1.2) || !occ.free(x, z, 1.0)) continue;
        baker.geo(cypressGeo(0.75 + rng() * 0.45), m4.makeTranslation(x, ctx.heightAt(x, z) - 0.2, z), "solid");
        occ.add(x, z, 1.0);
      }
    }
    // Lamps on the lower climb (houses section), alternating sides.
    let side = 1;
    for (let d = housesFrom + 10; d < housesTo; d += 30) {
      yield;
      if (Math.abs(d - gateAt) < 12) continue;
      side = -side;
      const s = samplePath(climb, d);
      const x = s.x - s.tz * side * (half + 0.6);
      const z = s.z + s.tx * side * (half + 0.6);
      if (!occ.free(x, z, 0.4)) continue;
      lamps.push(placeLamp(baker, "harbour-street-lamp", rng, x, Math.max(s.y, ctx.heightAt(x, z)) + 0.1, z, yawFacing(s.tz * side, -s.tx * side)));
      occ.add(x, z, 0.4);
    }
  }

  // ------------------------------------------------------------ middle of the climb, after the walls:
  // terraced olive gardens on the banks, heraldic banners and lanterns along the road.
  yield;
  {
    const garden = (d: number, side: number) => Math.sin(d * 0.019 + side * 1.7) + Math.sin(d * 0.047 + side) * 0.5 > -0.45;
    for (const side of [-1, 1]) {
      yield;
      const walls: Geo[] = [];
      for (let k = 0; k < 3; k++) {
        const off = half + 7 + k * 6.5;
        const seg = 6;
        for (let d = midFrom; d + seg <= midTo; d += seg) {
          if (!garden(d, side)) continue;
          const a = nrm(d, side);
          const b = nrm(d + seg, side);
          const ax = a.s.x + a.nx * off;
          const az = a.s.z + a.nz * off;
          const bx = b.s.x + b.nx * off;
          const bz = b.s.z + b.nz * off;
          const mx = (ax + bx) / 2;
          const mz = (az + bz) / 2;
          if (corr.clearance(mx, mz, 8) < 3.5 || !occ.free(mx, mz, 3)) continue;
          // Only where the bank actually slopes across the row (a terrace step).
          const up = ctx.heightAt(mx + a.nx * 3, mz + a.nz * 3);
          const dn = ctx.heightAt(mx - a.nx * 3, mz - a.nz * 3);
          if (Math.abs(up - dn) < 0.5) continue;
          walls.push(terraceWall(ax, ctx.heightAt(ax, az), az, bx, ctx.heightAt(bx, bz), bz, 0.6 + Math.min(0.8, Math.abs(up - dn) * 0.35)));
        }
        // Olive trees in the row above each wall (a few cypresses mixed in).
        for (let d = midFrom + 4 + k * 5; d < midTo; d += 13 + rng() * 6) {
          if (!garden(d, side) || rng() < 0.3) continue;
          const t = nrm(d, side);
          const o2 = off + 3.2 + (rng() - 0.5) * 1.2;
          const x = t.s.x + t.nx * o2;
          const z = t.s.z + t.nz * o2;
          if (corr.clearance(x, z, 8) < 3.5 || !occ.free(x, z, 2.2)) continue;
          const y = ctx.heightAt(x, z) - 0.15;
          if (rng() < 0.18) baker.geo(cypressGeo(0.75 + rng() * 0.35), m4.makeTranslation(x, y, z), "solid");
          else {
            const o = oliveGeo();
            const sc = 0.8 + rng() * 0.35;
            m4.makeRotationY(rng() * 6.28).setPosition(x, y, z);
            baker.geo(o.hi.scale(sc, sc, sc), m4, "near");
            baker.geo(o.lo.scale(sc, sc, sc), m4, "far");
          }
          occ.add(x, z, 2.2);
        }
      }
      if (walls.length) baker.geo(merge(walls), undefined, "solid");
    }
    // Banners on tall poles, alternating sides, behind the low wall.
    let i = 0;
    for (let d = midFrom + 10; d < gateD - 14; d += 34) {
      yield;
      const side = i % 2 ? 1 : -1;
      i += 1;
      const { s, nx, nz } = nrm(d, side);
      const x = s.x + nx * (half + 1.4);
      const z = s.z + nz * (half + 1.4);
      if (!occ.free(x, z, 0.6) || !corr.clear(x, z, 0.3, 0.6)) continue;
      const b = bannerPole(7, i % 3 === 0 ? ["#f6c945", "#c23a32"] : i % 3 === 1 ? ["#c23a32", "#fbf6ec"] : ["#2f5a9a", "#fbf6ec"], i * 0.7);
      m4.makeRotationY(yawFacing(-nx, -nz)).setPosition(x, Math.max(ctx.heightAt(x, z), s.y) - 0.1, z);
      baker.geo(b.pole, m4, "solid");
      b.cloth.applyMatrix4(m4);
      flagParts.push(b.cloth);
      occ.add(x, z, 0.6);
    }
    // Lanterns: a wrought-iron lamp every ~60 m, alternating, arm over the road.
    let side = side0;
    for (let d = midFrom + 25; d < midTo; d += 60) {
      yield;
      side = -side;
      const { s, nx, nz } = nrm(d, side);
      const x = s.x + nx * (half + 1.1);
      const z = s.z + nz * (half + 1.1);
      if (!occ.free(x, z, 0.5) || !corr.clear(x, z, 0.3, 0.4)) continue;
      lamps.push(placeLamp(baker, "harbour-street-lamp", rng, x, Math.max(s.y, ctx.heightAt(x, z)) + 0.1, z, yawFacing(-nx, -nz)));
      occ.add(x, z, 0.5);
    }
  }

  yield;
  if (flagParts.length) baker.geo(mergeCloth(flagParts), undefined, "solid", clothMaterial(), false);

  // ------------------------------------------------------------ assemble
  const built = yield* baker.buildSteps("castle-climb");
  const root = built.root;
  root.add(yard);
  const win = buildWindowGlow(windows, "castle-climb-windows");
  if (win) root.add(win);
  const lod = kitLod(built, spec.detailFar ?? 170, spec.lodFar ?? 120);

  // No grass/flowers/trees sprouting through the courtyard paving or the props.
  yield* keepOutSteps([...occ.items, { x: cx, z: cz, r: Rw }]);
  return {
    object: root,
    update: (_t, camera) => lod(camera),
    dispose() {
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.geometry.dispose();
      });
      if (win) (win.material as THREE.Material).dispose();
    },
    stats: meshStats(root),
    lamps,
    footprints: occ.items.slice(),
    landmark,
    gates,
  };
}

