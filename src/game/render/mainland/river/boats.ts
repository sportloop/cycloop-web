import * as THREE from "three";
import { at, faceted, mergeParts, paint, paintFaces, type Geo } from "../../props/countryside-geo";
import { pball, pbox, pcyl, prod, v3 } from "../../props/kit";

/**
 * Painted canal narrowboat (≈ 18 m × 2.1 m): black hull, coloured cabin with
 * coach lines, roses-and-castles panels, brass portholes, a roof garden,
 * chimney, life ring and tiller. Origin = waterline, centre; bow towards +Z.
 */

export type BoatScheme = { body: string; trim: string; panel: string; roof: string };

export const BOAT_SCHEMES: BoatScheme[] = [
  { body: "#2e6b4a", trim: "#f2c94c", panel: "#c8372d", roof: "#8a3b2e" },
  { body: "#24427a", trim: "#f2c94c", panel: "#d9483b", roof: "#5d6b7a" },
  { body: "#8c2a2e", trim: "#f6e7c4", panel: "#2e6b4a", roof: "#4a3a32" },
  { body: "#2a8a86", trim: "#f6e7c4", panel: "#f08a2b", roof: "#7a3a2e" },
];

/** Hull plan: pointed bow (+z), rounded stern. Extruded up from y0 to y1. */
function hullSlice(len: number, w: number, y0: number, y1: number, hex: string): Geo {
  const s = new THREE.Shape();
  const hw = w / 2;
  const bowStart = len / 2 - 2.6;
  // Plan in (x, z) — shape y = −z (rotateX below maps shape y → −z, extrusion → +y).
  const P = (x: number, z: number) => [x, -z] as const;
  s.moveTo(...P(-hw, -len / 2 + 0.9));
  s.quadraticCurveTo(...P(-hw * 0.9, -len / 2), ...P(0, -len / 2));
  s.quadraticCurveTo(...P(hw * 0.9, -len / 2), ...P(hw, -len / 2 + 0.9));
  s.lineTo(...P(hw, bowStart));
  s.quadraticCurveTo(...P(hw, len / 2 - 0.4), ...P(0, len / 2));
  s.quadraticCurveTo(...P(-hw, len / 2 - 0.4), ...P(-hw, bowStart));
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: y1 - y0, bevelEnabled: false, curveSegments: 5 });
  g.rotateX(-Math.PI / 2);
  g.translate(0, y0, 0);
  return paint(faceted(g), hex);
}

export function narrowboatGeometry(scheme: BoatScheme, variant = 0): Geo {
  const parts: Geo[] = [];
  const L = 18;
  const W = 2.08;
  // Hull: black below, body colour gunwale band, cream coach line.
  parts.push(hullSlice(L, W, -0.55, 0.3, "#26242b"));
  parts.push(hullSlice(L + 0.02, W + 0.02, 0.3, 0.5, scheme.body));
  parts.push(hullSlice(L + 0.04, W + 0.04, 0.5, 0.56, scheme.trim));
  // Deck boards over the bow / stern wells (leaves a thin painted gunwale).
  parts.push(hullSlice(L - 0.3, W - 0.24, 0.56, 0.58, "#8a5a34"));
  // Red/white bow flash.
  for (const s of [-1, 1]) {
    const flash = new THREE.CircleGeometry(0.32, 10);
    flash.rotateY((s * Math.PI) / 2);
    parts.push(paint(at(flash, s * (W / 2 + 0.03), 0.15, L / 2 - 2.0), "#f6e7c4"));
  }
  // Cabin.
  const cab0 = -L / 2 + 1.6;
  const cab1 = L / 2 - 3.2;
  const cabL = cab1 - cab0;
  const cz = (cab0 + cab1) / 2;
  parts.push(pbox(W - 0.14, 1.15, cabL, scheme.body, 0, 0.55, cz));
  // Coach lines + panels on both sides.
  for (const s of [-1, 1]) {
    const x = s * ((W - 0.14) / 2 + 0.005);
    parts.push(pbox(0.02, 0.05, cabL - 0.3, scheme.trim, x, 0.66, cz));
    parts.push(pbox(0.02, 0.05, cabL - 0.3, scheme.trim, x, 1.5, cz));
    // Painted panels with "roses": a field + dots.
    for (const pz of [cab0 + 1.5, cab1 - 1.6]) {
      parts.push(pbox(0.025, 0.55, 1.6, scheme.panel, x, 0.8, pz));
      parts.push(pbox(0.03, 0.45, 1.45, scheme.trim, x, 0.85, pz));
      parts.push(pbox(0.035, 0.4, 1.35, scheme.panel, x, 0.875, pz));
      for (const [dz, dy, c] of [
        [-0.35, 1.08, "#f04a5a"],
        [0.0, 1.0, "#fbe39a"],
        [0.35, 1.1, "#f04a5a"],
        [-0.12, 1.16, "#5fae4a"],
        [0.2, 0.95, "#5fae4a"],
      ] as const) {
        const d = new THREE.CircleGeometry(0.09, 7);
        d.rotateY((s * Math.PI) / 2);
        parts.push(paint(at(d, x + s * 0.025, dy, pz + dz), c));
      }
    }
    // Portholes (brass rings, dark glass) along the middle.
    const n = 5 + (variant % 2);
    for (let k = 0; k < n; k += 1) {
      const pz = cab0 + 3.4 + (k * (cabL - 6.6)) / (n - 1);
      const ring = new THREE.TorusGeometry(0.17, 0.035, 5, 10);
      ring.rotateY((s * Math.PI) / 2);
      parts.push(paint(at(ring, x + s * 0.02, 1.12, pz), "#d9a43c"));
      const glass = new THREE.CircleGeometry(0.15, 10);
      glass.rotateY((s * Math.PI) / 2);
      parts.push(paint(at(glass, x + s * 0.012, 1.12, pz), "#2f5f8a"));
    }
  }
  // Roof (slight camber: two slabs) + handrails.
  parts.push(pbox(W - 0.06, 0.08, cabL + 0.1, scheme.roof, 0, 1.7, cz));
  parts.push(pbox(W - 0.5, 0.05, cabL, scheme.roof, 0, 1.78, cz));
  for (const s of [-1, 1]) parts.push(pbox(0.05, 0.06, cabL - 0.4, "#d9a43c", s * (W / 2 - 0.12), 1.8, cz));
  // Front + back cabin ends (doors with trim).
  parts.push(pbox(0.7, 0.95, 0.04, scheme.panel, 0, 0.65, cab1 + 0.01));
  parts.push(pbox(0.6, 0.85, 0.05, scheme.trim, 0, 0.7, cab1 + 0.02));
  parts.push(pbox(0.7, 0.95, 0.04, scheme.panel, 0, 0.65, cab0 - 0.01));
  // Chimney (black, brass band) + roof garden + box + bike (variant).
  parts.push(pcyl(0.07, 0.08, 0.55, "#26242b", 0.3, 1.78, cab1 - 1.2, 8));
  parts.push(pcyl(0.085, 0.085, 0.06, "#d9a43c", 0.3, 2.15, cab1 - 1.2, 8));
  for (let k = 0; k < 3; k += 1) {
    const pz = cz + (k - 1) * 1.3 + 0.4;
    parts.push(pcyl(0.17, 0.13, 0.2, k === 1 ? "#d9683b" : "#5d6b7a", -0.35, 1.8, pz, 8));
    parts.push(pball(0.17, "#4f9a3a", -0.35, 2.06, pz, 0.7, 6));
    for (let f = 0; f < 3; f += 1) parts.push(pball(0.05, ["#f04a5a", "#ffffff", "#f6c945"][(f + k + variant) % 3], -0.35 + (f - 1) * 0.08, 2.15, pz + (f % 2) * 0.06, 1, 4));
  }
  parts.push(pbox(0.8, 0.35, 0.6, "#a8703f", 0.25, 1.8, cz - 2.2));
  if (variant % 2 === 0) {
    // Life ring on the cabin side.
    const ring = new THREE.TorusGeometry(0.28, 0.07, 6, 12);
    ring.rotateY(Math.PI / 2);
    parts.push(paintFaces(at(ring, W / 2 - 0.02, 1.1, cab0 + 0.6), (f) => (Math.floor(f / 12) % 2 ? "#e2483d" : "#fbf6ec")));
  }
  // Stern deck: tiller + rudder post + brass swan neck.
  parts.push(pcyl(0.05, 0.05, 0.9, "#d9a43c", 0, 0.5, -L / 2 + 0.5, 6));
  parts.push(prod(v3(0, 1.38, -L / 2 + 0.5), v3(0, 1.3, -L / 2 + 1.5), 0.035, "#d9a43c"));
  parts.push(pball(0.06, "#fbf6ec", 0, 1.3, -L / 2 + 1.5));
  parts.push(pbox(0.06, 0.8, 0.6, "#26242b", 0, -0.5, -L / 2 - 0.2));
  // Bow: well deck cratch board + rope fender.
  parts.push(pbox(W - 0.3, 0.06, 1.6, "#a8703f", 0, 0.5, cab1 + 1.0));
  const cratch = new THREE.ConeGeometry(0.95, 1.1, 3);
  cratch.scale(1, 1, 0.08);
  parts.push(paint(at(cratch, 0, 1.1, cab1 + 0.5), scheme.trim));
  parts.push(pball(0.22, "#d9bf86", 0, 0.25, L / 2 + 0.05, 1.2, 6));
  parts.push(pball(0.24, "#d9bf86", 0, 0.25, -L / 2 - 0.05, 1.1, 6));
  // Gang plank / pole on the roof.
  parts.push(pbox(0.25, 0.05, 4.2, "#c08a55", -0.55, 1.83, cz + 2.8));
  return mergeParts(parts);
}
