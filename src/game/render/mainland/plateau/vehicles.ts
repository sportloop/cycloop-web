import * as THREE from "three";
import { at, mergeParts, paint, type Geo } from "../../props/countryside-geo";
import { pbox, pcyl, rbox } from "../../props/kit";

/**
 * Vertex-coloured vehicle models for the plateau kit (local space: +Z =
 * forward, ground at y = 0): parked cars and scooters, light aircraft,
 * gliders and a two-car regional train. Cached per colour.
 */

const cache = new Map<string, Geo>();
function cached(key: string, make: () => Geo) {
  let g = cache.get(key);
  if (!g) cache.set(key, (g = make()));
  return g;
}

const GLASS = "#2c3b5a";
const TRIM = "#dfe3ea";
const DARK = "#2a2c34";
const TYRE = "#24252c";

/** Box with a shrunk top (cabins), bottom at y. */
function taper(w0: number, d0: number, w1: number, d1: number, h: number, hex: string, x = 0, y = 0, z = 0, dz = 0): Geo {
  const g = new THREE.BoxGeometry(1, 1, 1);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const top = p.getY(i) > 0;
    p.setXYZ(i, p.getX(i) * (top ? w1 : w0) + x, (p.getY(i) + 0.5) * h + y, p.getZ(i) * (top ? d1 : d0) + z + (top ? dz : 0));
  }
  g.computeVertexNormals();
  return paint(g, hex);
}

function wheel(r: number, w: number, x: number, z: number, hub = "#c9cfd8"): Geo[] {
  const t = new THREE.CylinderGeometry(r, r, w, 10);
  t.rotateZ(Math.PI / 2);
  const h = new THREE.CylinderGeometry(r * 0.55, r * 0.55, w + 0.02, 6);
  h.rotateZ(Math.PI / 2);
  return [paint(at(t, x, r, z), TYRE), paint(at(h, x, r, z), hub)];
}

export type CarKind = "car" | "hatch" | "van" | "cinquecento";

/** Parked car (~4 m). */
export function carGeometry(kind: CarKind, colour: string): Geo {
  return cached(`car|${kind}|${colour}`, () => {
    const p: Geo[] = [];
    if (kind === "cinquecento") {
      p.push(rbox(1.5, 0.7, 3.0, colour, 0, 0.3, 0, 0.18));
      p.push(rbox(1.3, 0.55, 1.7, colour, 0, 0.95, -0.2, 0.2));
      p.push(taper(1.36, 1.76, 1.2, 1.4, 0.48, GLASS, 0, 0.98, -0.2));
      p.push(rbox(1.22, 0.06, 1.3, "#f6f4ee", 0, 1.5, -0.25, 0.03));
      p.push(...wheel(0.3, 0.2, 0.68, 0.95), ...wheel(0.3, 0.2, -0.68, 0.95), ...wheel(0.3, 0.2, 0.68, -0.95), ...wheel(0.3, 0.2, -0.68, -0.95));
      for (const s of [-1, 1]) p.push(pcyl(0.11, 0.11, 0.05, "#fff6d6", s * 0.5, 0.72, 1.5, 8).rotateX(0));
    } else if (kind === "van") {
      p.push(pbox(1.98, 1.75, 3.9, colour, 0, 0.45, -0.55));
      p.push(taper(1.98, 1.25, 1.9, 0.7, 1.0, colour, 0, 0.45, 1.97, -0.2));
      p.push(taper(1.9, 0.1, 1.86, 0.1, 0.72, GLASS, 0, 1.45, 2.1, -0.32));
      p.push(pbox(2.0, 0.52, 1.0, GLASS, 0, 1.52, 1.5));
      p.push(pbox(2.02, 0.26, 5.1, TRIM, 0, 0.3, -0.05));
      p.push(...wheel(0.4, 0.26, 0.88, 1.75), ...wheel(0.4, 0.26, -0.88, 1.75), ...wheel(0.4, 0.26, 0.88, -1.75), ...wheel(0.4, 0.26, -0.88, -1.75));
    } else {
      const hatch = kind === "hatch";
      const L = hatch ? 3.6 : 4.3;
      const W = hatch ? 1.68 : 1.8;
      p.push(pbox(W, 0.62, L, colour, 0, 0.33, 0));
      p.push(taper(W - 0.08, hatch ? 2.5 : 2.5, W - 0.38, hatch ? 1.9 : 1.6, 0.6, GLASS, 0, 0.95, hatch ? -0.3 : -0.25, hatch ? -0.18 : -0.1));
      p.push(pbox(W - 0.34, 0.1, hatch ? 1.95 : 1.66, colour, 0, 1.53, hatch ? -0.48 : -0.35));
      for (const s of [-1, 1]) p.push(pbox(W + 0.04, 0.24, 0.22, TRIM, 0, 0.32, (s * L) / 2));
      const wz = hatch ? 1.15 : 1.38;
      p.push(...wheel(0.35, 0.22, W / 2 - 0.08, wz), ...wheel(0.35, 0.22, -(W / 2 - 0.08), wz), ...wheel(0.35, 0.22, W / 2 - 0.08, -wz), ...wheel(0.35, 0.22, -(W / 2 - 0.08), -wz));
      for (const s of [-1, 1]) {
        p.push(pbox(0.3, 0.14, 0.05, "#fff6d6", s * (W / 2 - 0.3), 0.7, L / 2 + 0.01));
        p.push(pbox(0.3, 0.12, 0.05, "#e2483d", s * (W / 2 - 0.3), 0.72, -L / 2 - 0.01));
      }
    }
    return mergeParts(p);
  });
}

/** Parked scooter / Vespa on its stand (~1.7 m). */
export function scooterGeometry(colour: string): Geo {
  return cached(`scooter|${colour}`, () => {
    const p: Geo[] = [];
    p.push(rbox(0.55, 0.5, 0.9, colour, 0, 0.32, -0.25, 0.2)); // rear body
    p.push(pbox(0.36, 0.08, 0.6, DARK, 0, 0.3, 0.3)); // footboard
    p.push(rbox(0.42, 0.95, 0.16, colour, 0, 0.3, 0.62, 0.06)); // leg shield
    p.push(rbox(0.38, 0.12, 0.66, "#5c3b22", 0, 0.84, -0.25, 0.05)); // seat
    p.push(pcyl(0.03, 0.03, 0.4, DARK, 0, 1.15, 0.66, 5));
    p.push(pbox(0.64, 0.05, 0.06, DARK, 0, 1.52, 0.66));
    p.push(pcyl(0.08, 0.08, 0.06, "#fff6d6", 0, 1.4, 0.74, 8));
    p.push(rbox(0.24, 0.22, 0.32, colour, 0, 0.4, 0.86, 0.08)); // front mudguard
    p.push(...wheel(0.2, 0.12, 0, 0.86), ...wheel(0.2, 0.12, 0, -0.5));
    p.push(pbox(0.04, 0.24, 0.04, DARK, 0.18, 0, -0.1));
    const g = mergeParts(p);
    g.rotateZ(0.08); // leaning on the stand
    return g;
  });
}

/** Parked road bike leaning (for café racks), ~1.75 m. */
export function bikeGeometry(colour: string): Geo {
  return cached(`bike|${colour}`, () => {
    const p: Geo[] = [];
    for (const z of [-0.5, 0.5]) {
      const t = new THREE.TorusGeometry(0.34, 0.025, 4, 16);
      t.rotateY(Math.PI / 2);
      p.push(paint(at(t, 0, 0.36, z), TYRE));
    }
    const bar = (a: [number, number], b: [number, number]) => {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const g = new THREE.CylinderGeometry(0.02, 0.02, len, 4);
      g.rotateX(Math.atan2(b[0] - a[0], b[1] - a[1]) - Math.PI / 2);
      g.rotateX(Math.PI);
      return paint(at(g, 0, (a[1] + b[1]) / 2, (a[0] + b[0]) / 2), colour);
    };
    p.push(bar([-0.5, 0.36], [-0.05, 0.36]), bar([-0.05, 0.36], [0.42, 0.88]), bar([-0.05, 0.36], [-0.12, 0.9]), bar([-0.12, 0.9], [0.42, 0.88]), bar([-0.5, 0.36], [-0.12, 0.9]), bar([0.5, 0.36], [0.42, 0.88]));
    p.push(pbox(0.06, 0.04, 0.24, DARK, 0, 0.92, -0.14));
    p.push(pbox(0.42, 0.03, 0.03, DARK, 0, 0.95, 0.45));
    return mergeParts(p);
  });
}

// ---------------------------------------------------------------- aircraft

/** High-wing light aircraft (~7.3 m long, 11 m span). Propeller separate (`propellerGeometry`). */
export function lightAircraftGeometry(colour: string, stripe: string): Geo {
  return cached(`plane|${colour}|${stripe}`, () => {
    const p: Geo[] = [];
    // Fuselage: cabin box tapering to the tail.
    p.push(taper(1.15, 2.6, 1.05, 2.4, 1.3, colour, 0, 0.75, 0.9));
    p.push(taper(1.1, 0.9, 0.9, 0.7, 1.0, colour, 0, 0.75, 2.6, 0.05)); // cowling
    const tail = new THREE.CylinderGeometry(0.55, 0.18, 4.2, 8);
    tail.rotateX(Math.PI / 2);
    tail.scale(1, 1.25, 1);
    p.push(paint(at(tail, 0, 1.45, -2.4), colour));
    p.push(pbox(1.18, 0.16, 6.6, stripe, 0, 1.15, -0.4)); // cheat line
    // Windows.
    p.push(taper(1.17, 1.6, 1.0, 1.2, 0.55, GLASS, 0, 1.5, 1.0, -0.15));
    // High wing + struts.
    p.push(rbox(11, 0.16, 1.45, colour, 0, 2.08, 0.75, 0.06));
    for (const s of [-1, 1]) {
      p.push(pbox(1.6, 0.17, 1.47, stripe, s * 4.6, 2.075, 0.75));
      const strut = new THREE.CylinderGeometry(0.04, 0.04, 2.2, 4);
      strut.rotateZ(s * 1.05);
      p.push(paint(at(strut, s * 1.45, 1.55, 0.8), "#c7ccd6"));
    }
    // Tail feathers.
    const fin = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(1.5, 0), new THREE.Vector2(1.1, 1.4), new THREE.Vector2(0.55, 1.4)]);
    const finG = new THREE.ExtrudeGeometry(fin, { depth: 0.08, bevelEnabled: false });
    finG.rotateY(Math.PI / 2);
    p.push(paint(at(finG, -0.04, 1.7, -3.1), stripe));
    p.push(rbox(3.4, 0.08, 0.95, colour, 0, 1.55, -4.0, 0.03));
    // Gear.
    p.push(...wheel(0.26, 0.14, 1.0, 0.6, "#f6f4ee"), ...wheel(0.26, 0.14, -1.0, 0.6, "#f6f4ee"), ...wheel(0.18, 0.1, 0, 2.6, "#f6f4ee"));
    for (const s of [-1, 1]) {
      const leg = new THREE.CylinderGeometry(0.035, 0.035, 0.9, 4);
      leg.rotateZ(s * 0.9);
      p.push(paint(at(leg, s * 0.7, 0.55, 0.6), "#c7ccd6"));
    }
    p.push(pcyl(0.03, 0.03, 0.6, "#c7ccd6", 0, 0.25, 2.6, 4));
    p.push(paint(at(new THREE.ConeGeometry(0.16, 0.35, 8).rotateX(Math.PI / 2), 0, 1.25, 3.25), "#c7ccd6")); // spinner
    return mergeParts(p);
  });
}

/** Two-blade propeller in the XY plane (spin about Z), hub at origin. */
export function propellerGeometry(): Geo {
  return cached("prop", () => mergeParts([paint(new THREE.BoxGeometry(1.9, 0.14, 0.05), "#26232a"), paint(at(new THREE.BoxGeometry(0.1, 0.14, 0.06), 0.9, 0, 0), "#f6c945"), paint(at(new THREE.BoxGeometry(0.1, 0.14, 0.06), -0.9, 0, 0), "#f6c945")]));
}

/** Glider (~7.5 m long, 15 m span), T-tail. Resting with one wing tip on the ground when `parked`. */
export function gliderGeometry(trim: string): Geo {
  return cached(`glider|${trim}`, () => {
    const p: Geo[] = [];
    const nose = new THREE.SphereGeometry(0.42, 10, 6);
    nose.scale(1, 1, 2.6);
    p.push(paint(at(nose, 0, 0.9, 1.6), "#f8f8f4"));
    const boom = new THREE.CylinderGeometry(0.4, 0.1, 5.2, 8);
    boom.rotateX(-Math.PI / 2);
    p.push(paint(at(boom, 0, 0.98, -1.4), "#f8f8f4"));
    const canopy = new THREE.SphereGeometry(0.34, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2);
    canopy.scale(1, 0.9, 2.4);
    p.push(paint(at(canopy, 0, 1.12, 1.55), "#6fa8c8"));
    // Long tapered wings.
    for (const s of [-1, 1]) {
      const w = new THREE.BoxGeometry(7.5, 0.1, 1.0);
      const pos = w.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const tip = pos.getX(i) > 0;
        pos.setZ(i, pos.getZ(i) * (tip ? 0.5 : 1));
        pos.setY(i, pos.getY(i) + (tip ? 0.25 : 0));
      }
      w.computeVertexNormals();
      w.translate(3.75, 0, 0);
      if (s < 0) w.scale(-1, 1, 1);
      p.push(paint(at(w, 0, 1.25, 0.55), "#f8f8f4"));
      p.push(pbox(0.9, 0.11, 0.52, trim, s * 7.3, 1.45, 0.55));
    }
    const fin = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(1.0, 0), new THREE.Vector2(0.75, 1.3), new THREE.Vector2(0.35, 1.3)]);
    const finG = new THREE.ExtrudeGeometry(fin, { depth: 0.07, bevelEnabled: false });
    finG.rotateY(Math.PI / 2);
    p.push(paint(at(finG, -0.035, 0.95, -4.0), "#f8f8f4"));
    p.push(rbox(2.6, 0.06, 0.6, trim, 0, 2.2, -3.6, 0.02));
    p.push(...wheel(0.18, 0.1, 0, 0.6));
    return mergeParts(p);
  });
}

// ---------------------------------------------------------------- train

/**
 * Two-car regional diesel unit along +Z (front at +Z), 46 m long, rails at y = 0.
 * Livery: white body, `colour` band + front.
 */
export function regionalTrainGeometry(colour: string): { body: Geo; length: number; windows: { x: number; y: number; z: number; w: number; h: number }[] } {
  const L = 22.5;
  const gap = 0.9;
  const length = L * 2 + gap;
  const windows: { x: number; y: number; z: number; w: number; h: number }[] = [];
  const body = cached(`train|${colour}`, () => {
    const p: Geo[] = [];
    for (let car = 0; car < 2; car++) {
      const zc = car === 0 ? L / 2 + gap / 2 : -(L / 2 + gap / 2);
      p.push(pbox(2.85, 2.7, L, "#f4f4ee", 0, 1.05, zc));
      const roof = new THREE.CylinderGeometry(1.43, 1.43, L - 0.2, 10, 1, false, -Math.PI / 2, Math.PI);
      roof.rotateX(Math.PI / 2);
      roof.rotateZ(Math.PI / 2);
      roof.scale(1, 0.32, 1);
      p.push(paint(at(roof, 0, 3.75, zc), "#d7dbe2"));
      p.push(pbox(2.88, 0.45, L, colour, 0, 1.05, zc)); // skirt band
      p.push(pbox(2.88, 0.12, L, colour, 0, 3.2, zc)); // upper stripe
      p.push(pbox(2.87, 0.85, L - 2.4, GLASS, 0, 2.15, zc)); // window band
      {
        for (const dz of [-L / 2 + 2.8, L / 2 - 2.8]) {
          p.push(pbox(2.9, 2.35, 1.3, colour, 0, 1.15, zc + dz)); // doors
          p.push(pbox(2.91, 1.3, 0.5, GLASS, 0, 1.95, zc + dz - 0.33));
          p.push(pbox(2.91, 1.3, 0.5, GLASS, 0, 1.95, zc + dz + 0.33));
        }
        // Window pillars over the band.
        for (let k = 0; k < 7; k++) p.push(pbox(2.89, 0.85, 0.16, "#f4f4ee", 0, 2.15, zc - L / 2 + 4.2 + k * 2.35));
      }
      // Bogies.
      for (const dz of [-L / 2 + 3.2, L / 2 - 3.2]) {
        p.push(pbox(2.3, 0.6, 2.8, DARK, 0, 0.35, zc + dz));
        for (const wz of [-0.9, 0.9]) for (const wx of [-0.72, 0.72]) p.push(...wheel(0.43, 0.14, wx, zc + dz + wz, "#6b6f78").map((g) => g.translate(0, -0.02, 0)));
      }
      // Underframe tanks.
      p.push(pbox(2.2, 0.55, L - 9, "#3c3f4a", 0, 0.55, zc));
      // Cab end.
      const end = car === 0 ? 1 : -1;
      const ze = zc + (end * L) / 2;
      const nose = taper(2.85, 1.6, 2.6, 0.7, 2.3, colour, 0, 1.05, ze + end * 0.75, -end * 0.3);
      p.push(nose);
      const screen = taper(2.6, 0.5, 2.3, 0.2, 1.0, GLASS, 0, 2.3, ze + end * 1.05, -end * 0.25);
      p.push(screen);
      for (const s of [-1, 1]) p.push(pbox(0.28, 0.16, 0.08, "#fff6d6", s * 0.9, 1.5, ze + end * 1.58));
      p.push(pbox(0.9, 0.5, 0.4, DARK, 0, 0.6, ze + end * 1.5)); // coupler
    }
    // Gangway bellows.
    p.push(pbox(2.2, 2.6, gap + 0.2, "#3c3f4a", 0, 1.1, 0));
    return mergeParts(p);
  });
  for (let car = 0; car < 2; car++) {
    const zc = car === 0 ? L / 2 + gap / 2 : -(L / 2 + gap / 2);
    for (const s of [-1, 1]) windows.push({ x: s * 1.45, y: 2.57, z: zc, w: L - 2.6, h: 0.8 });
  }
  return { body, length: length + 3, windows };
}
