import * as THREE from "three";
import { clothMesh, mergeCloth, withSway } from "./kit";
import type { PropDefinition } from "./types";
import { glowMaterial } from "../toon";
import {
  at,
  blob,
  box,
  cached,
  doubleSided,
  faceted,
  limb,
  mergeParts,
  mesh,
  noise3,
  paint,
  paintBy,
  paintFaces,
  paintGradient,
  type Geo,
} from "./countryside-geo";

/** Beach + forest props: umbrellas & loungers, beach hut, fallen log, stone lantern. */

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const geos = new Map<string, Geo>();

// ---------------------------------------------------------------------------
// Beach umbrella with two sun loungers
// ---------------------------------------------------------------------------

const UMBRELLA_SCHEMES: [string, string, string][] = [
  ["#e63946", "#fff8ee", "#2a9df4"],
  ["#2a9df4", "#fff8ee", "#ffd23f"],
  ["#ff8c1a", "#fff4c2", "#3cb371"],
  ["#3cb371", "#fff8ee", "#ff7eb6"],
];

function lounger(): Geo {
  const parts: Geo[] = [];
  const frame = "#f4efe6";
  for (const x of [-0.3, 0.3]) {
    for (const z of [-0.8, 0.55]) parts.push(paint(limb(v3(x, 0, z), v3(x, 0.3, z), 0.025, 0.025, 5), frame));
  }
  parts.push(paint(box(0.66, 0.06, 1.45, 0, 0.32, -0.15), frame));
  const back = new THREE.BoxGeometry(0.66, 0.06, 0.65);
  back.rotateX(-0.75);
  parts.push(paint(at(back, 0, 0.55, 0.75), frame));
  return mergeParts(parts);
}

function beachSet(scheme: [string, string, string], clothOnly = false): Geo {
  const [stripeA, stripeB, cushion] = scheme;
  const parts: Geo[] = [];
  const top = 2.35;
  parts.push(paint(limb(v3(0, -0.15, 0), v3(0, top + 0.1, 0), 0.04, 0.035, 6), "#f4efe6"));
  const canopy = new THREE.ConeGeometry(1.45, 0.6, 16, 1, true);
  canopy.translate(0, top, 0);
  const seg = (Math.PI * 2) / 16;
  const striped = paintFaces(faceted(canopy), (_f, c) => {
    const a = Math.atan2(c.z, c.x) + Math.PI;
    return Math.floor(a / seg) % 2 ? stripeA : stripeB;
  });
  if (clothOnly) return mergeCloth([withSway(striped, (p) => (Math.hypot(p.x, p.z) / 1.45) ** 2 * 0.35, scheme[0].length)]);
  parts.push(paint(at(new THREE.SphereGeometry(0.07, 8, 6), 0, top + 0.33, 0), stripeA));
  // Loungers + towel cushions, angled toward the sun / sea.
  for (const s of [-1, 1]) {
    const pad = paint(box(0.58, 0.05, 1.3, 0, 0.375, -0.2), cushion);
    const both = mergeParts([lounger(), pad]);
    both.rotateY(s * 0.25);
    parts.push(at(both, s * 0.95, 0, 0.35));
  }
  // Beach bag + ball.
  parts.push(paint(at(blob(0.14, 1, 4, 0.02), 0.25, 0.14, 1.35), stripeA));
  parts.push(paintFaces(at(new THREE.IcosahedronGeometry(0.16, 1), -0.35, 0.16, 1.45), (f) => (f % 3 === 0 ? "#ffffff" : f % 3 === 1 ? "#e63946" : "#ffd23f")));
  return mergeParts(parts);
}

const beachUmbrella: PropDefinition = {
  id: "beach-umbrella",
  name: "Beach umbrella & loungers",
  zones: ["beach"],
  radius: 2.2,
  weight: 1,
  orient: "random",
  ground: "align",
  sink: 0.03,
  maxTilt: 0.15,
  build(rng) {
    const v = Math.floor(rng() * UMBRELLA_SCHEMES.length);
    const g = new THREE.Group();
    g.add(mesh(cached(geos, `beach${v}`, () => beachSet(UMBRELLA_SCHEMES[v]))));
    g.add(clothMesh(cached(geos, `beachC${v}`, () => beachSet(UMBRELLA_SCHEMES[v], true))));
    return g;
  },
};

// ---------------------------------------------------------------------------
// Beach hut — striped plank hut with a porthole door
// ---------------------------------------------------------------------------

const HUT_SCHEMES: [string, string, string][] = [
  ["#5bb5e6", "#fbfaf6", "#e63946"],
  ["#ff9fb8", "#fbfaf6", "#2a9df4"],
  ["#ffd84a", "#fbfaf6", "#3cb371"],
  ["#7fd6b0", "#fbfaf6", "#ff8c1a"],
];

function beachHut(scheme: [string, string, string]): Geo {
  const [stripe, white, roof] = scheme;
  const parts: Geo[] = [];
  const W = 1.9;
  const D = 2.0;
  const H = 2.1;
  // Stilts + deck.
  for (const x of [-0.85, 0.85]) for (const z of [-0.85, 1.25]) parts.push(paint(box(0.12, 1.35, 0.12, x, -0.38, z), "#8a6a48"));
  parts.push(paint(box(W + 0.1, 0.1, D + 0.5, 0, 0.32, 0.2), "#c49a6c"));
  // Plank walls (front/back striped, sides plain).
  const planks = 7;
  for (let i = 0; i < planks; i += 1) {
    const x = -W / 2 + (W / planks) * (i + 0.5);
    const c = i % 2 ? white : stripe;
    parts.push(paint(box(W / planks + 0.002, H, 0.08, x, 0.37 + H / 2, D / 2 - 0.04), c));
    parts.push(paint(box(W / planks + 0.002, H, 0.08, x, 0.37 + H / 2, -D / 2 + 0.04), c));
  }
  for (const s of [-1, 1]) parts.push(paint(box(0.08, H, D - 0.16, s * (W / 2 - 0.04), 0.37 + H / 2, 0), stripe));
  // Gable ends + roof.
  const gable = new THREE.Shape([new THREE.Vector2(-W / 2, 0), new THREE.Vector2(W / 2, 0), new THREE.Vector2(0, 0.75)]);
  for (const z of [D / 2 - 0.08, -D / 2]) {
    const gg = new THREE.ExtrudeGeometry(gable, { depth: 0.08, bevelEnabled: false });
    parts.push(paint(at(faceted(gg), 0, 0.37 + H, z), white));
  }
  const slope = Math.atan2(0.75, W / 2);
  const len = Math.hypot(0.75, W / 2) + 0.25;
  for (const s of [-1, 1]) {
    const r = new THREE.BoxGeometry(len, 0.1, D + 0.35);
    r.rotateZ(-s * slope);
    parts.push(paint(at(r, s * (W / 4 + 0.03), 0.37 + H + 0.42, 0), roof));
  }
  // Door with porthole, framed.
  const fz = D / 2 + 0.005;
  parts.push(paint(box(0.8, 1.6, 0.05, 0, 0.37 + 0.82, fz), white));
  parts.push(paint(box(0.68, 1.48, 0.05, 0, 0.37 + 0.8, fz + 0.02), stripe));
  const port = new THREE.CylinderGeometry(0.15, 0.15, 0.06, 12);
  port.rotateX(Math.PI / 2);
  parts.push(paint(at(port, 0, 0.37 + 1.25, fz + 0.04), white));
  const glass = new THREE.CylinderGeometry(0.1, 0.1, 0.06, 12);
  glass.rotateX(Math.PI / 2);
  parts.push(paint(at(glass, 0, 0.37 + 1.25, fz + 0.06), "#2c4a6b"));
  parts.push(paint(at(new THREE.SphereGeometry(0.04, 6, 4), 0.24, 0.37 + 0.8, fz + 0.06), "#f2c14e"));
  // Towel on the railing-less deck, flip-flops.
  parts.push(paint(box(0.5, 0.03, 0.35, -0.5, 0.385, 1.2), roof));
  return mergeParts(parts);
}

const beachHutProp: PropDefinition = {
  id: "beach-hut",
  name: "Striped beach hut",
  zones: ["beach"],
  radius: 1.7,
  weight: 0.35,
  maxCount: 14,
  orient: "face-road",
  build(rng) {
    const v = Math.floor(rng() * HUT_SCHEMES.length);
    const g = new THREE.Group();
    g.add(mesh(cached(geos, `hut${v}`, () => beachHut(HUT_SCHEMES[v]))));
    return g;
  },
};

// ---------------------------------------------------------------------------
// Fallen mossy log with toadstools
// ---------------------------------------------------------------------------

function mushroom(x: number, z: number, s: number, seed: number): Geo[] {
  const parts: Geo[] = [];
  parts.push(paint(limb(v3(x, 0, z), v3(x, 0.16 * s, z), 0.045 * s, 0.035 * s, 6), "#f7efdc"));
  const cap = new THREE.SphereGeometry(0.12 * s, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2);
  cap.scale(1, 0.75, 1);
  parts.push(paintGradient(at(cap, x, 0.15 * s, z), "#c8202a", "#ef3b3b"));
  for (let k = 0; k < 4; k += 1) {
    const a = seed + k * 1.7;
    const r = 0.07 * s;
    parts.push(paint(at(new THREE.IcosahedronGeometry(0.018 * s, 0), x + Math.cos(a) * r, 0.15 * s + 0.055 * s, z + Math.sin(a) * r), "#ffffff"));
  }
  return parts;
}

function fallenLog(): Geo {
  const parts: Geo[] = [];
  const L = 3.2;
  const r = 0.36;
  const log = new THREE.CylinderGeometry(r * 0.9, r, L, 10, 4);
  log.rotateZ(Math.PI / 2);
  // Gentle lumpiness.
  const pos = log.attributes.position;
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const k = 1 + 0.07 * noise3(x * 1.3, y * 3, z * 3, 8);
    pos.setXYZ(i, x, y * k, z * k);
  }
  log.computeVertexNormals();
  const bark = new THREE.Color("#6e4a2e");
  const barkLight = new THREE.Color("#8d6440");
  const moss = new THREE.Color("#5fae3c");
  const wood = new THREE.Color("#e3c38e");
  const ring = new THREE.Color("#c49a62");
  parts.push(
    paintBy(at(faceted(log), 0, r * 0.92, 0), (p, n, out) => {
      if (Math.abs(n.x) > 0.85) {
        const rr = Math.hypot(p.y - r * 0.92, p.z);
        out.copy(Math.sin(rr * 40) > 0.3 ? ring : wood);
        return;
      }
      out.copy(bark).lerp(barkLight, (n.y + 1) / 2);
      if (n.y > 0.45 && noise3(p.x * 2, 0, p.z * 2, 3) > -0.2) out.copy(moss);
    })
  );
  // Broken branch stubs.
  parts.push(paint(faceted(limb(v3(0.5, r * 1.2, 0.1), v3(0.8, r * 2.4, 0.4), 0.08, 0.05, 5)), "#6e4a2e"));
  parts.push(paint(faceted(limb(v3(-0.9, r * 0.9, -0.2), v3(-1.2, r * 1.4, -0.75), 0.07, 0.04, 5)), "#6e4a2e"));
  // Moss cushions + toadstools.
  parts.push(paintGradient(at(blob(0.3, 1, 5, 0.15, [1.6, 0.45, 1]), -0.4, r * 1.75, 0), "#4f9a36", "#93d055"));
  parts.push(...mushroom(0.6, 0.62, 1.2, 1), ...mushroom(0.95, 0.55, 0.85, 2), ...mushroom(-1.3, -0.55, 1.0, 3), ...mushroom(-1.1, -0.7, 0.7, 4));
  return mergeParts(parts);
}

const fallenLogProp: PropDefinition = {
  id: "fallen-log",
  name: "Mossy fallen log with toadstools",
  zones: ["forest"],
  radius: 1.8,
  weight: 0.8,
  orient: "random",
  ground: "align",
  sink: 0.14,
  maxTilt: 0.4,
  build() {
    const g = new THREE.Group();
    g.add(mesh(cached(geos, "log", fallenLog)));
    return g;
  },
};

// ---------------------------------------------------------------------------
// Stone lantern (wayside shrine) with a warm glow
// ---------------------------------------------------------------------------

function stoneLantern(): Geo {
  const parts: Geo[] = [];
  const stone = "#b3ab9c";
  const dark = "#958d80";
  const tier = (rt: number, rb: number, h: number, y: number, c: string, seg = 6) =>
    parts.push(paint(at(faceted(new THREE.CylinderGeometry(rt, rb, h, seg)), 0, y + h / 2, 0), c));
  tier(0.42, 0.48, 0.18, -0.05, dark);
  tier(0.3, 0.38, 0.14, 0.13, stone);
  tier(0.12, 0.15, 0.6, 0.27, stone, 8);
  tier(0.36, 0.2, 0.16, 0.87, stone);
  // Light box: four corner pillars around the glow core.
  for (const [x, z] of [
    [0.19, 0.19],
    [-0.19, 0.19],
    [0.19, -0.19],
    [-0.19, -0.19],
  ]) {
    parts.push(paint(box(0.09, 0.34, 0.09, x, 1.2, z), stone));
  }
  // Roof: wide flat hexagonal cap with mossy top, curled-up finial.
  const roof = new THREE.ConeGeometry(0.62, 0.32, 6);
  parts.push(
    paintBy(at(faceted(roof), 0, 1.53, 0), (p, n, out) => {
      out.set(n.y > 0.5 && p.y < 1.6 ? "#7fae4a" : stone);
    })
  );
  parts.push(paint(at(faceted(new THREE.CylinderGeometry(0.6, 0.6, 0.06, 6)), 0, 1.38, 0), dark));
  parts.push(paint(at(new THREE.SphereGeometry(0.09, 8, 6), 0, 1.74, 0), stone));
  parts.push(paint(at(new THREE.ConeGeometry(0.06, 0.12, 8), 0, 1.86, 0), stone));
  // Moss & ferns at the foot.
  parts.push(paintGradient(at(blob(0.25, 1, 7, 0.2, [1.5, 0.45, 1]), 0.35, 0.03, 0.2), "#3f8c2e", "#8fd04a"));
  parts.push(paintGradient(at(blob(0.2, 1, 8, 0.2, [1.5, 0.45, 1]), -0.35, 0.03, -0.15), "#3f8c2e", "#8fd04a"));
  return mergeParts(parts);
}

let glowGeo: THREE.BufferGeometry | null = null;
let glowMat: THREE.MeshBasicMaterial | null = null;

const stoneLanternProp: PropDefinition = {
  id: "stone-lantern",
  name: "Stone lantern shrine",
  zones: ["forest", "hillside"],
  radius: 0.8,
  weight: 0.15,
  maxCount: 10,
  orient: "face-road",
  sink: 0.08,
  build() {
    const g = new THREE.Group();
    g.add(mesh(cached(geos, "lantern", stoneLantern)));
    glowGeo ??= new THREE.BoxGeometry(0.3, 0.26, 0.3);
    glowMat ??= glowMaterial("#ffcf6e");
    const glow = new THREE.Mesh(glowGeo, glowMat);
    glow.position.y = 1.2;
    g.add(glow);
    g.userData.glow = glow;
    return g;
  },
  animate(object, time) {
    const glow = object.userData.glow as THREE.Object3D | undefined;
    if (glow) glow.scale.setScalar(0.92 + 0.08 * Math.sin(time * 2.3 + object.id) * Math.sin(time * 3.7));
  },
};

export const MISC_PROPS: PropDefinition[] = [beachUmbrella, beachHutProp, fallenLogProp, stoneLanternProp];
