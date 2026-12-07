import * as THREE from "three";
import { createFolk, type FolkSpec } from "../event/folk";
import { CrowdAnim } from "../event/people";
import { Item } from "../event/person";
import type { PropDefinition } from "./types";
import {
  at,
  blob,
  box,
  cached,
  faceted,
  limb,
  mergeParts,
  mesh,
  paint,
  paintGradient,
  strokeGeometry,
  textGeometry,
  textWidth,
  type Geo,
} from "./countryside-geo";

/**
 * Roadside signage + cheering spectators (crowd bodies). All lettering is real geometry
 * (stroke font in countryside-geo) — no canvas textures.
 * Everything faces +Z (toward the road with orient "face-road").
 */

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const geos = new Map<string, Geo>();

const POST = "#9aa3ad";
const SIGN_RED = "#d8262e";
const SIGN_WHITE = "#fbfaf6";
const INK = "#1d1b20";

function signPost(parts: Geo[], x: number, height: number, z = -0.05) {
  parts.push(paint(faceted(limb(v3(x, -0.4, z), v3(x, height, z), 0.05, 0.05, 8)), POST));
}

/** Equilateral triangle plate in XY (apex up), centred on its centroid. */
function trianglePlate(r: number, depth: number): Geo {
  const g = new THREE.CylinderGeometry(r, r, depth, 3);
  g.rotateX(-Math.PI / 2);
  return faceted(g);
}

// ---------------------------------------------------------------------------
// Gradient warning sign — red triangle, "10%" + slope wedge
// ---------------------------------------------------------------------------

function gradientSign(): Geo {
  const parts: Geo[] = [];
  const cy = 2.15;
  signPost(parts, 0, cy);
  const S = 1.35; // board scale
  const board: Geo[] = [];
  board.push(paint(trianglePlate(0.62, 0.05), SIGN_RED));
  board.push(paint(at(trianglePlate(0.47, 0.02), 0, 0, 0.026), SIGN_WHITE));
  // Slope wedge icon.
  const wedge = new THREE.ShapeGeometry(
    new THREE.Shape([new THREE.Vector2(-0.17, 0.01), new THREE.Vector2(0.17, 0.01), new THREE.Vector2(0.17, 0.15)])
  );
  board.push(paint(at(wedge, 0, 0, 0.04), INK));
  board.push(at(textGeometry("10%", 0.14, INK, 0.5), 0.0, -0.19, 0.04));
  for (const b of board) {
    b.scale(S, S, 1);
    parts.push(at(b, 0, cy, 0));
  }
  return mergeParts(parts);
}

const gradientSignProp: PropDefinition = {
  id: "sign-gradient",
  name: "Steep gradient warning sign (10%)",
  zones: ["roadside", "hillside"],
  radius: 0.6,
  weight: 0.25,
  maxCount: 14,
  orient: "face-road",
  build() {
    const g = new THREE.Group();
    g.add(mesh(cached(geos, "gradient", gradientSign)));
    return g;
  },
};

// ---------------------------------------------------------------------------
// Curve chevron board
// ---------------------------------------------------------------------------

function chevronSign(dir: 1 | -1): Geo {
  const parts: Geo[] = [];
  const cy = 1.3;
  signPost(parts, -0.55, cy);
  signPost(parts, 0.55, cy);
  parts.push(paint(box(1.6, 0.6, 0.05, 0, cy, 0), SIGN_RED));
  const segs: [number, number, number, number][] = [];
  for (const cx of [-0.45, 0, 0.45]) {
    segs.push([cx - 0.1 * dir, cy + 0.19, cx + 0.1 * dir, cy], [cx + 0.1 * dir, cy, cx - 0.1 * dir, cy - 0.19]);
  }
  parts.push(at(strokeGeometry(segs, 0.1, SIGN_WHITE), 0, 0, 0.03));
  // Thin white border.
  parts.push(
    at(
      strokeGeometry(
        [
          [-0.76, cy - 0.26, 0.76, cy - 0.26],
          [-0.76, cy + 0.26, 0.76, cy + 0.26],
          [-0.76, cy - 0.26, -0.76, cy + 0.26],
          [0.76, cy - 0.26, 0.76, cy + 0.26],
        ],
        0.03,
        SIGN_WHITE
      ),
      0,
      0,
      0.03
    )
  );
  return mergeParts(parts);
}

const chevronSignProp: PropDefinition = {
  id: "sign-chevron",
  name: "Curve chevron sign",
  zones: ["roadside", "hillside"],
  radius: 0.9,
  weight: 0.35,
  orient: "face-road",
  build(rng) {
    const dir: 1 | -1 = rng() < 0.5 ? 1 : -1;
    const g = new THREE.Group();
    g.add(mesh(cached(geos, `chevron${dir}`, () => chevronSign(dir))));
    return g;
  },
};

// ---------------------------------------------------------------------------
// Kilometre marker post (cycling-col style)
// ---------------------------------------------------------------------------

function kmMarker(km: number): Geo {
  const parts: Geo[] = [];
  const w = 0.42;
  const h = 0.85;
  const d = 0.2;
  parts.push(paint(box(w, h, d, 0, h / 2 - 0.05, 0), SIGN_WHITE));
  const cap = new THREE.CylinderGeometry(w / 2, w / 2, d, 14, 1, false, Math.PI / 2, Math.PI);
  cap.rotateX(Math.PI / 2);
  parts.push(paint(at(faceted(cap), 0, h - 0.05, 0), "#e2b21c"));
  parts.push(paint(box(w + 0.01, 0.07, d + 0.01, 0, h - 0.06, 0), SIGN_RED));
  parts.push(at(textGeometry(String(km), 0.2, INK, 0.5), 0, 0.42, d / 2 + 0.004));
  parts.push(at(textGeometry("KM", 0.08, INK, 0.5), 0, 0.26, d / 2 + 0.004));
  // Small grass tuft at its foot.
  parts.push(paintGradient(at(blob(0.2, 1, km, 0.2, [1.4, 0.5, 1]), 0.18, 0.02, 0.12), "#3f8c2e", "#8fd04a"));
  return mergeParts(parts);
}

const kmMarkerProp: PropDefinition = {
  id: "km-marker",
  name: "Kilometre marker",
  zones: ["roadside"],
  radius: 0.4,
  weight: 0.5,
  orient: "face-road",
  build(rng) {
    const km = 1 + Math.floor(rng() * 12);
    const g = new THREE.Group();
    g.add(mesh(cached(geos, `km${km}`, () => kmMarker(km))));
    return g;
  },
};

// ---------------------------------------------------------------------------
// "SUMMIT 2 KM" wooden trail sign
// ---------------------------------------------------------------------------

function summitSign(): Geo {
  const parts: Geo[] = [];
  for (const x of [-0.85, 0.85]) {
    parts.push(paint(faceted(limb(v3(x, -0.1, -0.06), v3(x, 2.35, -0.06), 0.09, 0.08, 7)), "#7a5232"));
    parts.push(paint(at(new THREE.ConeGeometry(0.085, 0.14, 7), x, 2.42, -0.06), "#7a5232"));
  }
  const cy = 1.75;
  parts.push(paint(box(2.05, 1.0, 0.08, 0, cy, 0), "#7a5232"));
  parts.push(paint(box(1.9, 0.86, 0.02, 0, cy, 0.045), "#2c6b45"));
  // Mountain pictogram.
  const peak = new THREE.ShapeGeometry(
    new THREE.Shape([new THREE.Vector2(-0.82, 1.5), new THREE.Vector2(-0.38, 1.5), new THREE.Vector2(-0.6, 1.98)])
  );
  parts.push(paint(at(peak, 0, 0, 0.058), SIGN_WHITE));
  const snow = new THREE.ShapeGeometry(
    new THREE.Shape([new THREE.Vector2(-0.66, 1.85), new THREE.Vector2(-0.54, 1.85), new THREE.Vector2(-0.6, 1.98)])
  );
  parts.push(paint(at(snow, 0, 0, 0.06), "#2c6b45"));
  const tx = 0.22;
  parts.push(at(textGeometry("SUMMIT", 0.2, SIGN_WHITE, 0.48), tx, 1.84, 0.058));
  parts.push(at(textGeometry("2 KM", 0.2, "#ffd84a", 0.48), tx, 1.52, 0.058));
  // Little arrow under the text.
  const aw = textWidth("SUMMIT", 0.2) / 2;
  parts.push(
    at(
      strokeGeometry(
        [
          [tx - aw, 1.4, tx + aw, 1.4],
          [tx + aw, 1.4, tx + aw - 0.1, 1.46],
          [tx + aw, 1.4, tx + aw - 0.1, 1.34],
        ],
        0.03,
        SIGN_WHITE
      ),
      0,
      0,
      0.058
    )
  );
  return mergeParts(parts);
}

const summitSignProp: PropDefinition = {
  id: "sign-summit",
  name: "Summit 2 km sign",
  zones: ["roadside", "hillside"],
  radius: 1.1,
  weight: 0.1,
  maxCount: 2,
  orient: "face-road",
  build() {
    const g = new THREE.Group();
    g.add(mesh(cached(geos, "summit", summitSign)));
    return g;
  },
};

// ---------------------------------------------------------------------------
// Cheering spectators: a little group of fans, same bodies and vertex-shader
// animation as the race-day crowds (`event/folk.ts`), one draw call a group.
// ---------------------------------------------------------------------------

const FAN_SHIRTS = ["#e63946", "#ffd23f", "#2a9df4", "#3cb371", "#ff7eb6", "#ffffff", "#ff8c1a"];
const FAN_ANIMS = [CrowdAnim.Wave, CrowdAnim.Jump, CrowdAnim.Clap, CrowdAnim.Idle];

const spectators: PropDefinition = {
  id: "spectators",
  name: "Cheering roadside fans",
  zones: ["roadside"],
  radius: 1.6,
  weight: 0.45,
  orient: "face-road",
  build(rng) {
    const g = new THREE.Group();
    const n = 2 + Math.floor(rng() * 2);
    const specs: FolkSpec[] = [];
    for (let i = 0; i < n; i += 1) {
      const flag = rng() < 0.4;
      const x = (i - (n - 1) / 2) * 0.8 + (rng() - 0.5) * 0.2;
      specs.push({
        x,
        y: 0,
        z: (rng() - 0.5) * 0.5,
        yaw: -x * 0.25 + (rng() - 0.5) * 0.3,
        anim: flag ? CrowdAnim.Flag : FAN_ANIMS[Math.floor(rng() * FAN_ANIMS.length)],
        item: flag ? Item.Flag : Item.None,
      });
    }
    g.add(createFolk(specs, rng, FAN_SHIRTS));
    return g;
  },
  // Animated in the vertex shader; having `animate` keeps the group live
  // (not baked into the static chunks) and distance culled.
  animate() {},
};

export const SIGN_PROPS: PropDefinition[] = [gradientSignProp, chevronSignProp, kmMarkerProp, summitSignProp, spectators];
