import * as THREE from "three";
import { at, paint } from "../../props/countryside-geo";
import { HARBOUR_PROPS } from "../../props/harbour";
import { LAMP_HEADS } from "../../props/streetlamps";
import type { PropDefinition } from "../../props/types";
import { VILLAGE_EXTRA_PROPS } from "../../props/village-extra";
import { broadleafTree, cypressGeometry } from "../../props/vegetation";
import { PAL, merge, pbox, pcyl, prod, v3 } from "../../props/kit";
import type { Geo, KitBaker, KitLamp } from "./common";

/**
 * Street furniture for the kit: reuses the island's harbour / village props
 * (café sets, stalls, bike racks, lamps…) so the mainland town reads as the
 * same world, plus a few kit-specific pieces (parked road bikes, trees).
 */

const ALL: PropDefinition[] = [...HARBOUR_PROPS, ...VILLAGE_EXTRA_PROPS];
const byId = new Map(ALL.map((p) => [p.id, p]));

export function prop(id: string, rng: () => number): THREE.Object3D {
  const def = byId.get(id);
  if (!def) throw new Error(`castle kit: unknown prop ${id}`);
  return def.build(rng);
}

/** Place a lamp prop (baked) and return its registration record. */
export function placeLamp(baker: KitBaker, id: "harbour-street-lamp" | "village-banner-lamp", rng: () => number, x: number, y: number, z: number, yaw: number): KitLamp {
  baker.object(prop(id, rng), x, y, z, yaw, "solid");
  const h = LAMP_HEADS[id];
  const s = Math.sin(yaw);
  const c = Math.cos(yaw);
  return {
    id,
    x,
    y,
    z,
    yaw,
    head: { x: x + h.x * c + h.z * s, y: y + h.y, z: z - h.x * s + h.z * c },
    range: h.range,
    intensity: h.intensity,
  };
}

/** Road bike (drop bars, skinny tyres) along local Z, wheels on the ground. */
export function roadBike(frame: string, accent = "#fbf6ec"): Geo {
  const parts: Geo[] = [];
  const wr = 0.34;
  for (const z of [-0.52, 0.52]) {
    const tyre = new THREE.TorusGeometry(wr, 0.022, 3, 12);
    tyre.rotateY(Math.PI / 2);
    parts.push(paint(at(tyre, 0, wr, z), "#26242b"));
    const rim = new THREE.TorusGeometry(wr - 0.05, 0.018, 3, 10);
    rim.rotateY(Math.PI / 2);
    parts.push(paint(at(rim, 0, wr, z), "#c7ccd6"));
  }
  const bb = v3(0, 0.3, 0);
  const seat = v3(0, 0.8, -0.16);
  const head = v3(0, 0.78, 0.4);
  const rear = v3(0, wr, -0.52);
  const front = v3(0, wr, 0.52);
  const r = 0.024;
  parts.push(prod(bb, seat, r, frame, 4), prod(seat, head, r, frame, 4), prod(bb, head, r * 1.2, frame, 4));
  parts.push(prod(bb, rear, r * 0.8, frame, 4), prod(seat, rear, r * 0.7, frame, 4), prod(head, front, r * 0.9, accent, 4));
  parts.push(prod(seat, v3(0, 0.92, -0.2), 0.016, "#3c3f4a", 4));
  parts.push(pbox(0.1, 0.04, 0.26, "#26242b", 0, 0.92, -0.22));
  // Drop bars.
  parts.push(prod(head, v3(0, 0.86, 0.48), 0.016, "#3c3f4a", 4));
  parts.push(prod(v3(-0.2, 0.86, 0.48), v3(0.2, 0.86, 0.48), 0.016, "#3c3f4a", 4));
  for (const s of [-1, 1]) parts.push(prod(v3(s * 0.2, 0.86, 0.48), v3(s * 0.2, 0.72, 0.56), 0.016, "#26242b", 4));
  return merge(parts);
}

/** A few road bikes leaning against a wall (local: wall at z = 0, bikes at +Z, along X). */
export function bikesAgainstWall(rng: () => number, n: number): Geo {
  const parts: Geo[] = [];
  const cols = [PAL.red, PAL.sky, PAL.yellow, "#26242b", PAL.teal, PAL.orange, "#fbf6ec", PAL.pink];
  for (let i = 0; i < n; i++) {
    const b = roadBike(cols[Math.floor(rng() * cols.length)]);
    b.rotateY(Math.PI / 2);
    b.rotateX(-0.12);
    b.translate(-((n - 1) * 0.8) / 2 + i * 0.8 + (rng() - 0.5) * 0.15, 0, 0.32);
    parts.push(b);
  }
  return merge(parts);
}

let planeTree: Geo | null = null;
/** Square plane tree (broadleaf, slightly smaller). */
export function treeGeo(): Geo {
  if (!planeTree) {
    planeTree = broadleafTree().hi.clone();
    for (const n of Object.keys(planeTree.attributes)) if (!["position", "normal", "color"].includes(n)) planeTree.deleteAttribute(n);
    planeTree.scale(0.85, 0.85, 0.85);
  }
  return planeTree.clone();
}

let cypress: Geo | null = null;
export function cypressGeo(scale = 1): Geo {
  if (!cypress) {
    cypress = cypressGeometry().clone();
    for (const n of Object.keys(cypress.attributes)) if (!["position", "normal", "color"].includes(n)) cypress.deleteAttribute(n);
  }
  return cypress.clone().scale(scale, scale, scale);
}

/** Round stone tree surround with a little grass. */
export function treePit(): Geo {
  return merge([pcyl(1.3, 1.35, 0.35, "#cdbfa4", 0, -0.1, 0, 12), pcyl(1.1, 1.1, 0.27, "#6fa84a", 0, 0, 0, 12)]);
}
