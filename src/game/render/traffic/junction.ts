import * as THREE from "three";
import { ROAD_WIDTH, WORLD_SEED } from "../../world/island";
import {
  HIGHWAY_HALF,
  PATH_STEP,
  samplePath,
  type CorridorPath,
  type PathSample,
  type Portal,
} from "../../world/traffic";
import { createRng } from "../../core/math";
import { createAdSurface } from "../ads";
import { createFolk } from "../event/folk";
import { CrowdAnim } from "../event/people";
import { Bottom, Hat, Item, Top } from "../event/person";
import { roadGeometry } from "../roads";
import type { FrameContext, SystemInit, WorldSystem } from "../systems";
import { glowMaterial, toonMaterial, toonVertexColors } from "../toon";
import { box, colorize, cyl, merge, taper, type Part } from "./kit";

/**
 * The grade-separated junction: dual carriageway ribbon + median + crash
 * barriers, the race route's overbridge (deck, parapets, piers, abutments,
 * ad slots), tunnel portals at both ends, and the event closure of the slip
 * roads (cones, ROAD CLOSED barriers, marshals with flags, a police car).
 */

const CONCRETE = "#e9e3d7";
const CONCRETE_DARK = "#c9c1b3";
const STONE = "#d6cbb8";
const EVENT_RED = "#e8473b";
const EVENT_BLUE = "#2f6fe0";
const CONE = "#ff6a1f";
/** Hi-vis tee + cap; the flag takes the shirt colour with an orange band. */
export const MARSHAL = { adult: true, hat: Hat.Cap, top: Top.Tee, bottom: Bottom.Trousers, shirt: "#d9ff3a", accent: CONE };

type Frame = { x: number; y: number; z: number; rx: number; rz: number };

/** Sweep an axis-aligned rectangle (lat0..lat1 × h0..h1) along a list of frames. */
function sweepRect(frames: Frame[], lat0: number, lat1: number, h0: number, h1: number, hex: string, caps = true): Part {
  const pos: number[] = [];
  const corner = (f: Frame, lat: number, h: number) => [f.x + f.rx * lat, f.y + h, f.z + f.rz * lat];
  const quad = (a: number[], b: number[], c: number[], d: number[]) => pos.push(...a, ...b, ...c, ...a, ...c, ...d);
  for (let i = 0; i < frames.length - 1; i += 1) {
    const f = frames[i];
    const g = frames[i + 1];
    const A = [corner(f, lat0, h0), corner(f, lat1, h0), corner(f, lat1, h1), corner(f, lat0, h1)];
    const B = [corner(g, lat0, h0), corner(g, lat1, h0), corner(g, lat1, h1), corner(g, lat0, h1)];
    quad(A[3], A[2], B[2], B[3]); // top
    quad(A[0], B[0], B[1], A[1]); // bottom
    quad(A[0], A[3], B[3], B[0]); // lat0 side
    quad(A[1], B[1], B[2], A[2]); // lat1 side
  }
  if (caps && frames.length > 1) {
    const f = frames[0];
    const g = frames[frames.length - 1];
    quad(corner(f, lat0, h0), corner(f, lat1, h0), corner(f, lat1, h1), corner(f, lat0, h1));
    quad(corner(g, lat1, h0), corner(g, lat0, h0), corner(g, lat0, h1), corner(g, lat1, h1));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return colorize(geo, hex);
}

function pathFrames(p: CorridorPath, s0: number, s1: number, step = 2, yOff = 0): Frame[] {
  const out: Frame[] = [];
  const smp: PathSample = { x: 0, y: 0, z: 0, tx: 0, tz: 1, grade: 0 };
  const n = Math.max(1, Math.ceil(Math.abs(s1 - s0) / step));
  for (let i = 0; i <= n; i += 1) {
    samplePath(p, s0 + ((s1 - s0) * i) / n, smp);
    out.push({ x: smp.x, y: smp.y + yOff, z: smp.z, rx: -smp.tz, rz: smp.tx });
  }
  return out;
}

/** Place a local-space part at a world point with heading (local +z → (dx, dz)). */
function place(part: Part, x: number, y: number, z: number, dx: number, dz: number) {
  const m = new THREE.Matrix4().makeRotationY(Math.atan2(dx, dz));
  m.setPosition(x, y, z);
  part.applyMatrix4(m);
  return part;
}

export function coneParts(): Part[] {
  return [
    box(0.42, 0.05, 0.42, 0, 0.025, 0, "#2a2c34"),
    cyl(0.05, 0.17, 0.7, 0, 0.4, 0, CONE, 8),
    cyl(0.1, 0.13, 0.13, 0, 0.42, 0, "#ffffff", 8),
  ];
}

export function barrierTexture() {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 128;
  const g = c.getContext("2d")!;
  for (let i = -4; i < 20; i += 1) {
    g.fillStyle = i % 2 ? "#ffffff" : EVENT_RED;
    g.beginPath();
    g.moveTo(i * 40, 128);
    g.lineTo(i * 40 + 40, 128);
    g.lineTo(i * 40 + 100, 0);
    g.lineTo(i * 40 + 60, 0);
    g.fill();
  }
  g.fillStyle = "#ffffff";
  g.beginPath();
  g.roundRect(46, 16, 420, 96, 18);
  g.fill();
  g.fillStyle = EVENT_RED;
  g.font = "900 46px system-ui, sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText("ROAD CLOSED", 256, 50);
  g.fillStyle = "#1d2a4a";
  g.font = "800 26px system-ui, sans-serif";
  g.fillText("CYCLE EVENT · NO ENTRY", 256, 90);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function signTexture() {
  const c = document.createElement("canvas");
  c.width = 384;
  c.height = 256;
  const g = c.getContext("2d")!;
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, 384, 256);
  g.strokeStyle = EVENT_RED;
  g.lineWidth = 22;
  g.strokeRect(16, 16, 352, 224);
  g.fillStyle = "#1d2a4a";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = "900 46px system-ui, sans-serif";
  g.fillText("SLIP ROAD", 192, 78);
  g.fillStyle = EVENT_RED;
  g.font = "900 58px system-ui, sans-serif";
  g.fillText("CLOSED", 192, 138);
  g.fillStyle = "#1d2a4a";
  g.font = "800 26px system-ui, sans-serif";
  g.fillText("CYCLE EVENT · KEEP AHEAD", 192, 196);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function policeCar(): Part[] {
  return [
    box(1.84, 0.62, 4.5, 0, 0.66, 0, "#f7f7f4"),
    box(1.86, 0.22, 4.52, 0, 0.74, 0, EVENT_BLUE),
    box(1.86, 0.08, 4.52, 0, 0.88, 0, "#ffd23f"),
    taper(1.76, 2.6, 1.46, 1.7, 0.6, 0, 0.97, -0.25, "#2c3b5a", 0, -0.1),
    box(1.5, 0.1, 1.74, 0, 1.6, -0.35, "#f7f7f4"),
    box(1.2, 0.12, 0.36, 0, 1.7, -0.3, "#30333f"),
    box(1.88, 0.24, 0.22, 0, 0.44, 2.28, "#30333f"),
    box(1.88, 0.24, 0.22, 0, 0.44, -2.28, "#30333f"),
    ...[0.84, -0.84].flatMap((x) =>
      [1.45, -1.45].map((z) => {
        const g = new THREE.CylinderGeometry(0.36, 0.36, 0.26, 12);
        g.rotateZ(Math.PI / 2);
        g.translate(x, 0.36, z);
        return colorize(g, "#24252c");
      })
    ),
  ];
}

function portalParts(portal: Portal): { solid: Part[]; inner: Part[]; lamps: Part[] } {
  const ox = portal.tx * portal.facing;
  const oz = portal.tz * portal.facing;
  const solid: Part[] = [];
  // Head wall with an arched opening.
  const shape = new THREE.Shape();
  shape.moveTo(-17, -1.5);
  shape.lineTo(17, -1.5);
  shape.lineTo(17, 16);
  shape.lineTo(-17, 16);
  shape.lineTo(-17, -1.5);
  const hole = new THREE.Path();
  hole.moveTo(-10.2, 0);
  hole.lineTo(-10.2, 4.6);
  hole.absellipse(0, 4.6, 10.2, 4.4, Math.PI, 0, true, 0);
  hole.lineTo(10.2, 0);
  hole.lineTo(-10.2, 0);
  shape.holes.push(hole);
  const wall = new THREE.ExtrudeGeometry(shape, { depth: 2.2, bevelEnabled: false, curveSegments: 18 });
  wall.translate(0, 0, -2.2);
  solid.push(place(colorize(wall, STONE), portal.x, portal.y, portal.z, ox, oz));
  // Ring of voussoirs + cornice in a contrasting tone.
  const ring = new THREE.Shape();
  ring.absellipse(0, 4.6, 11.6, 5.8, Math.PI, 0, true, 0);
  ring.lineTo(11.6, 0);
  ring.lineTo(10.2, 0);
  ring.absellipse(0, 4.6, 10.2, 4.4, 0, Math.PI, false, 0);
  ring.lineTo(-11.6, 0);
  const ringGeo = new THREE.ExtrudeGeometry(ring, { depth: 0.5, bevelEnabled: false, curveSegments: 18 });
  solid.push(place(colorize(ringGeo, CONCRETE_DARK), portal.x, portal.y, portal.z, ox, oz));
  solid.push(place(box(35, 1.0, 3.2, 0, 16.3, -1.0, CONCRETE_DARK), portal.x, portal.y, portal.z, ox, oz));
  solid.push(place(box(14, 1.3, 0.3, 0, 12.2, 0.12, EVENT_BLUE), portal.x, portal.y, portal.z, ox, oz));
  // Wing walls splayed outwards.
  for (const s of [-1, 1]) {
    const w = box(1.6, 14, 18, 0, 6.5, 0, STONE);
    w.rotateY(s * 0.42);
    w.translate(s * 21, 0, 6.5);
    solid.push(place(w, portal.x, portal.y, portal.z, ox, oz));
  }
  // Interior vault (dark), lamps, and an end cap so the far end reads as depth.
  const prof: [number, number][] = [];
  prof.push([-10, -0.3]);
  for (let k = 0; k <= 12; k += 1) {
    const a = Math.PI - (k / 12) * Math.PI;
    prof.push([Math.cos(a) * 10, 4.6 + Math.sin(a) * 4.3]);
  }
  prof.push([10, -0.3]);
  const depth = 56;
  const inPos: number[] = [];
  const segs = 14;
  const lampsP: Part[] = [];
  for (let i = 0; i < segs; i += 1) {
    const a0 = (i / segs) * depth;
    const a1 = ((i + 1) / segs) * depth;
    for (let k = 0; k < prof.length - 1; k += 1) {
      const [l0, h0] = prof[k];
      const [l1, h1] = prof[k + 1];
      inPos.push(l0, h0, -a0, l1, h1, -a0, l1, h1, -a1, l0, h0, -a0, l1, h1, -a1, l0, h0, -a1);
    }
  }
  inPos.push(-10, -0.3, -depth, 10, -0.3, -depth, 10, 9, -depth, -10, -0.3, -depth, 10, 9, -depth, -10, 9, -depth);
  const inner = new THREE.BufferGeometry();
  inner.setAttribute("position", new THREE.Float32BufferAttribute(inPos, 3));
  inner.computeVertexNormals();
  const innerC = colorize(inner, "#3a3e4c");
  // darken towards the far end
  const col = innerC.attributes.color as THREE.BufferAttribute;
  const ip = innerC.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < col.count; i += 1) {
    const f = 1 - Math.min(1, -ip.getZ(i) / depth) * 0.85;
    col.setXYZ(i, col.getX(i) * f, col.getY(i) * f, col.getZ(i) * f);
  }
  place(innerC, portal.x, portal.y, portal.z, ox, oz);
  for (let a = 4; a < depth - 4; a += 7) {
    for (const s of [-1, 1]) lampsP.push(place(box(0.25, 0.25, 1.4, s * 8.3, 6.9, -a, "#ffd27a"), portal.x, portal.y, portal.z, ox, oz));
  }
  return { solid, inner: [innerC], lamps: lampsP };
}

export function createJunctionSystem(init: SystemInit): WorldSystem | null {
  const net = init.world.traffic;
  if (!net) return null;
  const route = init.world.route;
  const root = new THREE.Group();
  root.name = "traffic-junction";
  const hw = net.highway;
  const J = net.junction;

  // Carriageway and slip-road surfaces come with the road network (render/roads.ts).

  const solid: Part[] = [];
  const inner: Part[] = [];
  const lampParts: Part[] = [];

  const sA = net.portals[0].pathS - 50;
  const sB = net.portals[1].pathS + 50;
  // Median: concrete step barrier (base + stem + cap).
  const med = pathFrames(hw, sA, sB, 4, 0.06);
  solid.push(sweepRect(med, -0.32, 0.32, 0, 0.32, CONCRETE));
  solid.push(sweepRect(med, -0.14, 0.14, 0.32, 0.86, CONCRETE));
  solid.push(sweepRect(med, -0.17, 0.17, 0.86, 0.94, CONCRETE_DARK));

  // Crash barriers on the outer edges (gaps where the slip roads join).
  // Gaps: each slip-road junction on that side, from its taper to its island's end.
  const gapsFor = (side: number): [number, number][] =>
    init.world.roads.nodes
      .filter((n) => n.parent.id === hw.id && n.side === side)
      .map((n) => {
        const sOf = (u: number) => n.iA * PATH_STEP + n.alongA + n.away * u;
        const a = sOf(n.rows[0].u);
        const b = sOf(n.uEnd + 4);
        return [Math.min(a, b) - 2, Math.max(a, b)] as [number, number];
      })
      .sort((x, y) => x[0] - y[0]);
  for (const side of [-1, 1]) {
    const gaps = gapsFor(side);
    let s = net.portals[0].pathS + 3;
    const end = net.portals[1].pathS - 3;
    while (s < end) {
      const gap = gaps.find(([a, b]) => s >= a && s < b);
      if (gap) {
        s = gap[1];
        continue;
      }
      const nextGap = gaps.find(([a]) => a > s);
      const stop = Math.min(end, nextGap ? nextGap[0] : end, s + 120);
      const fr = pathFrames(hw, s, stop, 4, 0.06);
      const lat = side * (HIGHWAY_HALF + 0.5);
      solid.push(sweepRect(fr, lat - 0.06, lat + 0.06, 0.45, 0.8, "#c3ccd8", false));
      solid.push(sweepRect(fr, lat - 0.04, lat + 0.04, 0.58, 0.66, EVENT_RED, false));
      for (let k = 0; k < fr.length; k += 1) {
        const f = fr[k];
        solid.push(box(0.12, 0.8, 0.12, f.x + f.rx * (lat + side * 0.1), f.y + 0.4, f.z + f.rz * (lat + side * 0.1), "#8f98a6"));
      }
      s = stop;
    }
  }

  // --- Overbridge carrying the race route.
  const dA = J.routeD - 34;
  const dB = J.routeD + 34;
  const rs = { x: 0, y: 0, z: 0, tx: 0, tz: 1, grade: 0 };
  const deck: Frame[] = [];
  for (let d = dA; d <= dB + 0.01; d += 2) {
    route.sample(d, rs);
    deck.push({ x: rs.x, y: rs.y, z: rs.z, rx: -rs.tz, rz: rs.tx });
  }
  const H = ROAD_WIDTH / 2;
  solid.push(sweepRect(deck, -H - 1.8, H + 1.8, -1.55, 0.02, CONCRETE));
  solid.push(sweepRect(deck, -H - 1.85, -H - 1.6, -1.1, -0.45, EVENT_RED));
  solid.push(sweepRect(deck, H + 1.6, H + 1.85, -1.1, -0.45, EVENT_RED));
  for (const s of [-1, 1]) {
    const a = s * H;
    const b = s * (H + 1.3);
    solid.push(sweepRect(deck, Math.min(a, b), Math.max(a, b), 0, 0.16, "#d4ccbf")); // footway
    const p0 = s * (H + 1.3);
    const p1 = s * (H + 1.8);
    solid.push(sweepRect(deck, Math.min(p0, p1), Math.max(p0, p1), 0, 1.05, CONCRETE)); // parapet
    const r0 = s * (H + 1.25);
    const r1 = s * (H + 1.85);
    solid.push(sweepRect(deck, Math.min(r0, r1), Math.max(r0, r1), 1.05, 1.2, EVENT_RED)); // coping rail
  }
  // Piers: a blade pier on the median, aligned with the carriageway.
  {
    const hs: PathSample = { x: 0, y: 0, z: 0, tx: 0, tz: 1, grade: 0 };
    samplePath(hw, J.highwayS, hs);
    const top = J.routeY - 1.55;
    const h = top - (J.highwayY + 0.06);
    const blade = merge([
      box(0.9, h, 7.4, 0, h / 2, 0, CONCRETE_DARK),
      cyl(0.45, 0.45, h, 0, h / 2, 3.7, CONCRETE_DARK, 10),
      cyl(0.45, 0.45, h, 0, h / 2, -3.7, CONCRETE_DARK, 10),
      box(1.6, 0.7, 10.5, 0, h - 0.35, 0, CONCRETE),
    ]);
    solid.push(place(blade, hs.x, J.highwayY + 0.06, hs.z, hs.tx, hs.tz));
    // Bank seat abutments at both ends + wing walls.
    for (const d of [dA + 1.5, dB - 1.5]) {
      route.sample(d, rs);
      const ground = init.world.heightAt(rs.x, rs.z);
      const depth = Math.max(3, rs.y - ground + 3);
      const ab = merge([
        box(H * 2 + 4.6, depth, 3, 0, -depth / 2 - 0.2, 0, STONE),
        box(1.2, depth, 6, H + 2.6, -depth / 2 - 0.2, d < J.routeD ? -1.5 : 1.5, STONE),
        box(1.2, depth, 6, -H - 2.6, -depth / 2 - 0.2, d < J.routeD ? -1.5 : 1.5, STONE),
      ]);
      solid.push(place(ab, rs.x, rs.y, rs.z, rs.tx, rs.tz));
    }
  }

  // --- Tunnel portals.
  for (const p of net.portals) {
    const parts = portalParts(p);
    solid.push(...parts.solid);
    inner.push(...parts.inner);
    lampParts.push(...parts.lamps);
  }

  // --- Event closure on the slip roads.
  const cone = coneParts();
  const addCone = (x: number, y: number, z: number) => {
    for (const c of cone) {
      const g = c.clone();
      g.translate(x, y + 0.06, z);
      solid.push(g);
    }
  };
  const barrierSpots: { x: number; y: number; z: number; dx: number; dz: number; w: number }[] = [];
  const marshalSpots: { x: number; y: number; z: number; dx: number; dz: number }[] = [];
  // Closures straight from the road graph: at each slip road's gore, a cone
  // taper along the lane-drop line, a cone line across the whole mouth,
  // barrier boards across the lane right behind it, a marshal on the verge,
  // a police car on the closed lane, and an advance sign where open traffic
  // could turn in.
  const signSpots: { x: number; y: number; z: number; dx: number; dz: number }[] = [];
  const beacons: THREE.Group[] = [];
  const blueMat = glowMaterial("#3a7bff");
  const redMat = glowMaterial("#ff3b3b");
  const bGeo = new THREE.BoxGeometry(0.5, 0.18, 0.3);
  const beaconLights: { blue: THREE.Mesh; red: THREE.Mesh }[] = [];
  for (const c of roadGeometry(init.world, init.quality === "high" ? 360 : 240).closures) {
    for (const p of c.cones) addCone(p[0], p[1], p[2]);
    for (const b of c.boards) barrierSpots.push(b);
    marshalSpots.push(c.marshal);
    if (c.sign) signSpots.push(c.sign);
    const pc = c.police;
    solid.push(place(merge(policeCar()), pc.x, pc.y + 0.06, pc.z, pc.dx, pc.dz));
    const beacon = new THREE.Group();
    const blue = new THREE.Mesh(bGeo, blueMat);
    const red = new THREE.Mesh(bGeo, redMat);
    blue.position.set(0.32, 1.84, -0.3);
    red.position.set(-0.32, 1.84, -0.3);
    beacon.add(blue, red);
    beacon.position.set(pc.x, pc.y + 0.06, pc.z);
    beacon.rotation.y = Math.atan2(pc.dx, pc.dz);
    root.add(beacon);
    beacons.push(beacon);
    beaconLights.push({ blue, red });
  }
  // Advance warning signs: board on two posts, printed face towards traffic.
  const signGeos: THREE.BufferGeometry[] = [];
  for (const sp of signSpots) {
    for (const l of [-0.8, 0.8]) {
      const rx = -sp.dz;
      const rz = sp.dx;
      solid.push(place(box(0.09, 2.3, 0.09, 0, 1.15, -0.05, "#8f98a6"), sp.x + rx * l, sp.y, sp.z + rz * l, sp.dx, sp.dz));
    }
    const board = new THREE.PlaneGeometry(2.4, 1.6);
    board.translate(0, 2.0, 0);
    place(board, sp.x, sp.y, sp.z, sp.dx, sp.dz);
    signGeos.push(board);
    solid.push(place(box(2.5, 1.7, 0.05, 0, 2.0, -0.04, "#30333f"), sp.x, sp.y, sp.z, sp.dx, sp.dz));
  }
  if (signGeos.length) {
    const signs = new THREE.Mesh(merge(signGeos as Part[]), toonMaterial({ map: signTexture() }, { thickness: 0.003 }));
    signs.castShadow = true;
    root.add(signs);
  }

  // Barrier boards: A-frame legs (solid) + printed boards (textured).
  const boardGeos: THREE.BufferGeometry[] = [];
  for (const b of barrierSpots) {
    const rx = -b.dz;
    const rz = b.dx;
    for (const l of [-b.w / 2 + 0.2, b.w / 2 - 0.2]) {
      for (const f of [-1, 1]) {
        const leg = box(0.08, 1.25, 0.08, 0, 0.6, 0, "#f4f4f4");
        leg.rotateX(f * 0.25);
        solid.push(place(leg, b.x + rx * l, b.y + 0.06, b.z + rz * l, b.dx, b.dz));
      }
    }
    const board = new THREE.BoxGeometry(b.w, b.w / 4, 0.06);
    board.translate(0, 0.72 + b.w / 8, 0);
    place(board, b.x, b.y + 0.06, b.z, b.dx, b.dz);
    boardGeos.push(board);
  }

  const solidMesh = new THREE.Mesh(merge(solid), toonVertexColors({ thickness: 0.003 }));
  solidMesh.castShadow = true;
  solidMesh.receiveShadow = true;
  solidMesh.name = "junction-solid";
  root.add(solidMesh);

  const innerMat = toonMaterial({ vertexColors: true, side: THREE.DoubleSide }, { thickness: 0 });
  root.add(new THREE.Mesh(merge(inner), innerMat));
  root.add(new THREE.Mesh(merge(lampParts), glowMaterial("#ffd27a")));

  if (boardGeos.length) {
    const boards = new THREE.Mesh(
      (() => {
        const m = boardGeos.length > 1 ? (merge(boardGeos as Part[]) as THREE.BufferGeometry) : boardGeos[0];
        return m;
      })(),
      toonMaterial({ map: barrierTexture() }, { thickness: 0.003 })
    );
    boards.castShadow = true;
    root.add(boards);
  }

  // --- Ad slots on the bridge.
  {
    const mid = route.sample(J.routeD);
    const rx = -mid.tz;
    const rz = mid.tx;
    const yaw = Math.atan2(mid.tx, mid.tz);
    // Outer fascia headers, visible to drivers on the carriageway.
    for (const s of [-1, 1]) {
      const ad = createAdSurface({ id: `bridge-fascia-${s < 0 ? "left" : "right"}`, format: "header", width: 12, area: "bridge" });
      ad.position.set(mid.x + rx * s * (H + 1.9), mid.y - 1.45, mid.z + rz * s * (H + 1.9));
      ad.rotation.y = Math.atan2(rx * s, rz * s);
      root.add(ad);
    }
    // Inner parapet boards, visible to riders.
    let n = 0;
    for (const off of [-14, 14]) {
      const p = route.sample(J.routeD + off);
      const prx = -p.tz;
      const prz = p.tx;
      for (const s of [-1, 1]) {
        const ad = createAdSurface({ id: `bridge-parapet-${String(++n).padStart(2, "0")}`, format: "barrier", width: 4, area: "bridge" });
        ad.position.set(p.x + prx * s * (H + 1.27), p.y + 0.06, p.z + prz * s * (H + 1.27));
        ad.rotation.y = Math.atan2(-prx * s, -prz * s);
        root.add(ad);
      }
    }
    void yaw;
  }

  // --- Marshals with waving flags (crowd bodies, one instanced draw).
  root.add(
    createFolk(
      marshalSpots.map((m) => ({ x: m.x, y: m.y + 0.06, z: m.z, yaw: Math.atan2(m.dx, m.dz), anim: CrowdAnim.Marshal, item: Item.Flag, dress: MARSHAL })),
      createRng(WORLD_SEED + 4862)
    )
  );

  return {
    name: "traffic-junction",
    object: root,
    update(ctx: FrameContext) {
      const d = Math.hypot(ctx.cameraPosition.x - J.x, ctx.cameraPosition.z - J.z);
      if (d > 600) return;
      const t = ctx.time;
      const flash = Math.floor(t * 4) % 2 === 0;
      for (const b of beaconLights) {
        b.blue.visible = flash;
        b.red.visible = !flash;
      }
    },
  };
}
