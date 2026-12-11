import * as THREE from "three";
import type { World } from "../world/island";
import type { RoadEdge } from "../world/roadNetwork";
import { setOutline, toonGradient } from "./toon";

/**
 * Generic decks for road spans carried over water (`RoadEdge.bridges`): a
 * slab under the road surface, railings / parapets either side and piers down
 * to the bed. Looks by edge kind: timber (bridge-wood), stone parapets
 * (bridge-stone, and ordinary roads' river crossings), steel rails otherwise.
 *
 * One merged mesh per span (vertex colours, one shared material). Feature
 * kits that build a bespoke bridge for a crossing (render/mainland/river
 * `buildBridge`) hide the generic one: `group.getObjectByName(bridgeName(edge, i))`.
 */

export const bridgeName = (edge: string, span: number) => `bridge:${edge}:${span}`;

type Look = { deck: string; rail: string; post: string; pier: string; parapet: boolean; postStep: number };

const LOOKS: Record<"wood" | "stone" | "steel", Look> = {
  wood: { deck: "#8a5a36", rail: "#b07a4a", post: "#7a4e2e", pier: "#6b4a32", parapet: false, postStep: 2.5 },
  stone: { deck: "#a59a8c", rail: "#c9bfae", post: "#b3a896", pier: "#9c9184", parapet: true, postStep: 3 },
  steel: { deck: "#8d939c", rail: "#e8e4dc", post: "#5f6b78", pier: "#a59a8c", parapet: false, postStep: 2.2 },
};

class Mesher {
  pos: number[] = [];
  col: number[] = [];
  idx: number[] = [];
  private c = new THREE.Color();
  /** Axis-free box from 8 corners: bottom ring a,b,c,d then top ring (same order). */
  box(p: number[][], hex: string) {
    this.c.set(hex);
    const faces = [
      [0, 1, 2, 3],
      [7, 6, 5, 4],
      [0, 4, 5, 1],
      [1, 5, 6, 2],
      [2, 6, 7, 3],
      [3, 7, 4, 0],
    ];
    for (const f of faces) {
      const base = this.pos.length / 3;
      for (const k of f) {
        this.pos.push(p[k][0], p[k][1], p[k][2]);
        this.col.push(this.c.r, this.c.g, this.c.b);
      }
      this.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    }
  }
  /** A prism along a polyline segment: centre a→b, half width w, from y0 to y1 offsets per end. */
  beam(ax: number, az: number, bx: number, bz: number, ay0: number, ay1: number, by0: number, by1: number, w: number, hex: string) {
    let dx = bx - ax;
    let dz = bz - az;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    const nx = -dz * w;
    const nz = dx * w;
    this.box(
      [
        [ax - nx, ay0, az - nz],
        [ax + nx, ay0, az + nz],
        [bx + nx, by0, bz + nz],
        [bx - nx, by0, bz - nz],
        [ax - nx, ay1, az - nz],
        [ax + nx, ay1, az + nz],
        [bx + nx, by1, bz + nz],
        [bx - nx, by1, bz - nz],
      ],
      hex
    );
  }
  post(x: number, z: number, y0: number, y1: number, r: number, hex: string) {
    this.box(
      [
        [x - r, y0, z - r],
        [x + r, y0, z - r],
        [x + r, y0, z + r],
        [x - r, y0, z + r],
        [x - r, y1, z - r],
        [x + r, y1, z - r],
        [x + r, y1, z + r],
        [x - r, y1, z + r],
      ],
      hex
    );
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

function lookOf(e: RoadEdge): Look {
  if (e.kind === "bridge-wood" || e.surface === "wood") return LOOKS.wood;
  if (e.kind === "bridge-stone" || e.kind === "cobble" || e.kind === "lane" || e.kind === "towpath") return LOOKS.stone;
  return LOOKS.steel;
}

/** Deck + railings + piers for one span [s0, s1] of an edge. */
function buildSpan(world: World, e: RoadEdge, s0: number, s1: number) {
  const L = e.line;
  const look = lookOf(e);
  const m = new Mesher();
  const half = e.style.half + 0.45;
  const i0 = Math.max(0, Math.floor(s0 / L.step) - 1);
  const i1 = Math.min(L.count - 1, Math.ceil(s1 / L.step) + 1);
  const at = (i: number) => ({ x: L.xs[i], z: L.zs[i], y: L.ys[i], tx: L.txs[i], tz: L.tzs[i] });
  /** On a road this span's own road joins (no railing across the mouth of the junction). */
  const onOtherRoad = (x: number, z: number) => world.traffic.roadsNear(x, z, 0.4).some((r) => r.id !== e.id) || world.route.nearest(x, z, 4.6) !== null;
  // Deck slab (just under the road surface) and the rails, segment by segment.
  const railH = look.parapet ? 0.85 : 1.05;
  for (let i = i0; i < i1; i += 1) {
    const a = at(i);
    const b = at(i + 1);
    if (!onOtherRoad(a.x, a.z) && !onOtherRoad(b.x, b.z)) m.beam(a.x, a.z, b.x, b.z, a.y - 0.95, a.y - 0.04, b.y - 0.95, b.y - 0.04, half, look.deck);
    for (const side of [-1, 1]) {
      if (onOtherRoad(a.x - a.tz * side * half, a.z + a.tx * side * half) || onOtherRoad(b.x - b.tz * side * half, b.z + b.tx * side * half)) continue;
      const ox = -a.tz * side * (half - 0.15);
      const oz = a.tx * side * (half - 0.15);
      const pxB = -b.tz * side * (half - 0.15);
      const pzB = b.tx * side * (half - 0.15);
      if (look.parapet) m.beam(a.x + ox, a.z + oz, b.x + pxB, b.z + pzB, a.y - 0.05, a.y + railH, b.y - 0.05, b.y + railH, 0.22, look.rail);
      else {
        m.beam(a.x + ox, a.z + oz, b.x + pxB, b.z + pzB, a.y + railH - 0.12, a.y + railH, b.y + railH - 0.12, b.y + railH, 0.07, look.rail);
        m.beam(a.x + ox, a.z + oz, b.x + pxB, b.z + pzB, a.y + railH * 0.5 - 0.05, a.y + railH * 0.5 + 0.03, b.y + railH * 0.5 - 0.05, b.y + railH * 0.5 + 0.03, 0.05, look.rail);
      }
    }
  }
  // Posts along the rails.
  if (!look.parapet) {
    for (let s = Math.max(0, s0 - L.step); s <= Math.min(L.length, s1 + L.step); s += look.postStep) {
      const i = Math.min(L.count - 1, Math.round(s / L.step));
      const a = at(i);
      for (const side of [-1, 1]) {
        const x = a.x - a.tz * side * (half - 0.15);
        const z = a.z + a.tx * side * (half - 0.15);
        if (onOtherRoad(x, z)) continue;
        m.post(x, z, a.y - 0.3, a.y + railH + 0.06, 0.09, look.post);
      }
    }
  }
  // Piers down to the bed (at least 2 per span, ~every 18 m).
  const n = Math.max(2, Math.round((s1 - s0) / 18) + 1);
  for (let k = 0; k < n; k += 1) {
    const s = s0 + ((s1 - s0) * (k + 0.5)) / n;
    const i = Math.min(L.count - 1, Math.round(s / L.step));
    const a = at(i);
    const bed = Math.min(world.heightAt(a.x, a.z), a.y - 2) - 1.5;
    const w = look === LOOKS.wood ? 0.22 : 0.55;
    for (const side of look === LOOKS.wood ? [-0.7, 0, 0.7] : [-0.45, 0.45]) {
      const x = a.x - a.tz * side * half;
      const z = a.z + a.tx * side * half;
      m.post(x, z, bed, a.y - 0.9, w, look.pier);
    }
  }
  return m.geometry();
}

/** Every bridge span of the road graph (one mesh each, named `bridge:<edge>:<i>`). */
export function createBridgeDecks(world: World): THREE.Group {
  const group = new THREE.Group();
  group.name = "road-bridges";
  const material = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient(), side: THREE.DoubleSide });
  setOutline(material, { thickness: 0.003 });
  material.userData.nightLit = true;
  for (const e of world.roads.edges) {
    // Hidden edges (velodrome track, drawbridge): their kit draws the structure.
    if (e.hidden) continue;
    e.bridges.forEach(([s0, s1], i) => {
      const mesh = new THREE.Mesh(buildSpan(world, e, s0, s1), material);
      mesh.name = bridgeName(e.id, i);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    });
  }
  return group;
}
