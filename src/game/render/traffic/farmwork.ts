import * as THREE from "three";
import { wrap } from "../../core/math";
import { getLandscape, type WorkPath } from "../../world/landscape";
import { createSurfaceSampler } from "../props/surface";
import type { FrameContext, SystemInit, WorldSystem } from "../systems";
import { toonVertexColors } from "../toon";
import { box, colorize, cyl, merge, taper, type Part } from "./kit";

/**
 * Working farm vehicles from the land-use plan (world/landscape.ts): tractors
 * ploughing / mowing a field in back-and-forth runs. Each one follows a
 * closed, smoothed loop inside its field; position is a pure function of world
 * time (no state, no teleports).
 *
 * The plan's pickup shuttle (yard → lane → road verge and back) is not
 * animated: it drove onto / alongside the race roads. The farmstead keeps its
 * parked pickup prop in the yard instead.
 */

const BODY: Record<string, [string, string]> = {
  plough: ["#e2483d", "#30333f"],
  mower: ["#3fae4a", "#ffd23f"],
};

function tractorBody(body: string, trim: string): Part {
  return merge([
    box(1.1, 0.8, 2.2, 0, 1.3, 0.8, body),
    box(1.12, 0.1, 2.22, 0, 1.75, 0.8, trim),
    box(1.5, 0.4, 1.5, 0, 0.95, -0.6, "#30333f"),
    box(1.45, 1.5, 1.35, 0, 2.1, -0.7, "#2c3b5a"),
    box(1.5, 0.12, 1.5, 0, 2.9, -0.7, body),
    box(1.2, 0.8, 0.06, 0, 2.2, 0.0, "#9fd8ff"),
    box(0.06, 0.8, 1.1, 0.73, 2.2, -0.7, "#9fd8ff"),
    box(0.06, 0.8, 1.1, -0.73, 2.2, -0.7, "#9fd8ff"),
    cyl(0.07, 0.07, 1.1, 0.35, 2.2, 1.3, "#30333f", 6),
    box(0.95, 0.3, 0.2, 0, 0.9, 1.95, "#d9dde3"),
    box(1.9, 0.1, 0.9, 0, 1.65, -0.8, body),
    // Driver.
    box(0.5, 0.55, 0.4, 0, 2.0, -0.75, "#2f7fd1"),
    cyl(0.17, 0.17, 0.3, 0, 2.45, -0.72, "#f3c9a0", 8),
  ]);
}

function axle(r: number, w: number, track: number, hub: string): Part {
  const parts: Part[] = [];
  for (const s of [-1, 1]) {
    const g = new THREE.CylinderGeometry(r, r, w, 12);
    g.rotateZ(Math.PI / 2);
    g.translate(s * track, 0, 0);
    parts.push(colorize(g, "#26272e"));
    const h = new THREE.CylinderGeometry(r * 0.5, r * 0.5, w + 0.04, 6);
    h.rotateZ(Math.PI / 2);
    h.translate(s * track, 0, 0);
    parts.push(colorize(h, hub));
    // A lug so the spin reads.
    parts.push(box(w + 0.06, r * 0.25, r * 0.25, s * track, r * 0.62, 0, "#30333f"));
  }
  return merge(parts);
}

function plough(): Part {
  const parts: Part[] = [box(0.14, 0.14, 3.0, 0.3, 0.75, -1.5, "#e2483d"), box(1.4, 0.12, 0.14, 0, 0.75, 0, "#e2483d")];
  for (let k = 0; k < 3; k += 1) {
    parts.push(box(0.08, 0.6, 0.08, 0.1 + k * 0.2, 0.45, -0.6 - k * 0.9, "#30333f"));
    parts.push(taper(0.5, 0.6, 0.08, 0.6, 0.5, 0.25 + k * 0.2, 0.05, -0.75 - k * 0.9, "#b9c2cc"));
  }
  // Clods of turned earth behind.
  for (let k = 0; k < 4; k += 1) parts.push(box(0.35, 0.18, 0.35, 0.5 - k * 0.3, 0.05, -3.2 - k * 0.4, "#8a5c3a"));
  return merge(parts);
}

function mower(): Part {
  const parts: Part[] = [box(2.8, 0.12, 0.3, -1.3, 0.55, -0.2, "#f08a2b"), box(0.12, 0.12, 1.2, 0, 0.7, 0.3, "#f08a2b")];
  for (const x of [-2.3, -1.3, -0.3]) parts.push(cyl(0.38, 0.42, 0.26, x, 0.2, -0.45, "#f08a2b", 10));
  // Cut grass swath trailing behind.
  parts.push(box(2.2, 0.08, 1.6, -1.3, 0.04, -1.6, "#c4e37a"));
  return merge(parts);
}

function pickupBody(): Part {
  return merge([
    box(1.9, 0.7, 4.8, 0, 0.9, 0, "#2f7fd1"),
    box(1.8, 0.85, 1.9, 0, 1.65, 0.5, "#2f7fd1"),
    box(1.84, 0.55, 0.06, 0, 1.7, 1.45, "#9fd8ff"),
    box(0.06, 0.45, 1.5, 0.91, 1.7, 0.5, "#9fd8ff"),
    box(0.06, 0.45, 1.5, -0.91, 1.7, 0.5, "#9fd8ff"),
    box(1.7, 0.08, 1.8, 0, 1.27, -1.4, "#30333f"),
    box(1.94, 0.2, 0.15, 0, 0.6, 2.42, "#d9dde3"),
    box(0.3, 0.14, 0.05, 0.6, 1.0, 2.41, "#fff6c8"),
    box(0.3, 0.14, 0.05, -0.6, 1.0, 2.41, "#fff6c8"),
    box(0.8, 0.5, 0.6, 0.3, 1.55, -1.6, "#d8a96a"),
    box(0.6, 0.4, 0.5, -0.4, 1.5, -1.0, "#e9dcc4"),
  ]);
}

type Rig = {
  root: THREE.Group;
  axles: { mesh: THREE.Mesh; r: number; z: number }[];
  /** Wheelbase half-length for pitch sampling. */
  half: number;
};

function buildRig(kind: WorkPath["kind"], mat: THREE.Material): Rig {
  const root = new THREE.Group();
  const add = (g: Part, z = 0, y = 0) => {
    const m = new THREE.Mesh(g, mat);
    m.position.set(0, y, z);
    m.castShadow = true;
    root.add(m);
    return m;
  };
  if (kind === "pickup") {
    add(pickupBody());
    const front = add(axle(0.42, 0.3, 0.9, "#d9dde3"), 1.45, 0.42);
    const back = add(axle(0.42, 0.3, 0.9, "#d9dde3"), -1.5, 0.42);
    return { root, axles: [{ mesh: front, r: 0.42, z: 1.45 }, { mesh: back, r: 0.42, z: -1.5 }], half: 1.5 };
  }
  const [body, trim] = BODY[kind];
  // Implement rides rigidly behind the tractor: one draw with the body.
  const tool = kind === "plough" ? plough() : mower();
  tool.translate(0, 0, -1.6);
  add(merge([tractorBody(body, trim), tool]));
  const rear = add(axle(0.85, 0.5, 0.98, trim), -0.7, 0.85);
  const front = add(axle(0.45, 0.3, 0.72, trim), 1.35, 0.45);
  return { root, axles: [{ mesh: rear, r: 0.85, z: -0.7 }, { mesh: front, r: 0.45, z: 1.35 }], half: 1.1 };
}

/** Arc-length table for a closed polyline. */
function loopTable(pts: number[]) {
  const n = pts.length / 2;
  const cum = new Float32Array(n + 1);
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    cum[i + 1] = cum[i] + Math.hypot(pts[j * 2] - pts[i * 2], pts[j * 2 + 1] - pts[i * 2 + 1]);
  }
  return cum;
}

function sampleLoop(pts: number[], cum: Float32Array, s: number, out: { x: number; z: number }) {
  const n = pts.length / 2;
  const L = cum[n];
  const d = wrap(s, L);
  let lo = 0;
  let hi = n;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= d) lo = mid;
    else hi = mid;
  }
  const j = (lo + 1) % n;
  const f = (d - cum[lo]) / (cum[lo + 1] - cum[lo] || 1);
  out.x = pts[lo * 2] + (pts[j * 2] - pts[lo * 2]) * f;
  out.z = pts[lo * 2 + 1] + (pts[j * 2 + 1] - pts[lo * 2 + 1]) * f;
  return out;
}

/** Distance along the loop at time t. Pickups pause in the yard (smooth stop/start). */
function travel(w: WorkPath, L: number, t: number) {
  if (w.kind !== "pickup") return t * w.speed;
  const dwell = 25;
  const drive = L / w.speed;
  const period = drive + dwell;
  const u = wrap(t + w.estate * 37, period);
  // Stop point: half way round (the far side of the yard lap).
  if (u < dwell) return L * 0.5;
  const v = (u - dwell) / drive;
  return L * 0.5 + L * (v - Math.sin(2 * Math.PI * v) / (2 * Math.PI));
}

export function createFarmWorkSystem(init: SystemInit): WorldSystem | null {
  const plan = getLandscape();
  // In-field work only: nothing that drives out onto the roads riders use.
  const work = plan.work.filter((w) => w.kind !== "pickup");
  if (!work.length) return null;
  const root = new THREE.Group();
  root.name = "traffic-farmwork";
  const mat = toonVertexColors({ thickness: 0.003 });
  const surface = createSurfaceSampler(init.world);
  const items = work.map((w) => {
    const rig = buildRig(w.kind, mat);
    root.add(rig.root);
    const cum = loopTable(w.pts);
    let cx = 0;
    let cz = 0;
    for (let i = 0; i < w.pts.length; i += 2) {
      cx += w.pts[i] / (w.pts.length / 2);
      cz += w.pts[i + 1] / (w.pts.length / 2);
    }
    return { w, rig, cum, L: cum[cum.length - 1], cx, cz };
  });
  const a = { x: 0, z: 0 };
  const b = { x: 0, z: 0 };
  const c = { x: 0, z: 0 };
  return {
    name: "traffic-farmwork",
    object: root,
    update(ctx: FrameContext) {
      const cam = ctx.cameraPosition;
      for (const it of items) {
        const far = (cam.x - it.cx) ** 2 + (cam.z - it.cz) ** 2 > 480 * 480;
        it.rig.root.visible = !far;
        if (far) continue;
        const s = travel(it.w, it.L, ctx.time);
        const h = it.rig.half;
        sampleLoop(it.w.pts, it.cum, s + h, a);
        sampleLoop(it.w.pts, it.cum, s - h, b);
        sampleLoop(it.w.pts, it.cum, s, c);
        const ya = surface(a.x, a.z);
        const yb = surface(b.x, b.z);
        const dx = a.x - b.x;
        const dz = a.z - b.z;
        const len = Math.hypot(dx, dz) || 1;
        // Roll from the terrain either side of the centre.
        const nx = -dz / len;
        const nz = dx / len;
        const yl = surface(c.x + nx, c.z + nz);
        const yr = surface(c.x - nx, c.z - nz);
        const g = it.rig.root;
        g.position.set(c.x, (ya + yb) / 2 + 0.02 + (it.w.kind === "pickup" ? 0 : Math.sin(ctx.time * 9 + it.w.estate) * 0.015), c.z);
        g.rotation.set(-Math.atan2(ya - yb, len), Math.atan2(dx, dz), Math.atan2(yr - yl, 2) * 0.8, "YXZ");
        for (const ax of it.rig.axles) ax.mesh.rotation.x = (s / ax.r) % (Math.PI * 2);
      }
    },
  };
}
