import * as THREE from "three";

/**
 * Tiny flat-shaded triangle writer for the Port Cadence kit. City buildings
 * are hundreds of boxes and window quads each; writing the triangles
 * straight into arrays (position / normal / colour, non-indexed — what the
 * kit baker merges anyway) is an order of magnitude faster than building
 * and merging a BoxGeometry per part.
 */

const tmp = new THREE.Color();
const colourCache = new Map<string, [number, number, number]>();

/** Linear RGB of a hex colour (cached; same conversion as `paint`). */
export function rgb(hex: string): [number, number, number] {
  let c = colourCache.get(hex);
  if (!c) {
    tmp.set(hex);
    c = [tmp.r, tmp.g, tmp.b];
    colourCache.set(hex, c);
  }
  return c;
}

/** Linear RGB scaled (shade a colour without a new hex). */
export function shade(hex: string, k: number): [number, number, number] {
  const c = rgb(hex);
  return [c[0] * k, c[1] * k, c[2] * k];
}

export type Col = string | [number, number, number];
const col3 = (c: Col) => (typeof c === "string" ? rgb(c) : c);

export type V = [number, number, number];

export class Mesher {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];

  get triangles() {
    return this.pos.length / 9;
  }

  tri(a: V, b: V, c: V, colour: Col) {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    const k = col3(colour);
    this.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    this.nor.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.col.push(k[0], k[1], k[2], k[0], k[1], k[2], k[0], k[1], k[2]);
  }

  /** Quad a-b-c-d, counter-clockwise seen from the front. */
  quad(a: V, b: V, c: V, d: V, colour: Col) {
    this.tri(a, b, c, colour);
    this.tri(a, c, d, colour);
  }

  /**
   * Axis-aligned box. `faces` bit mask: 1 +x, 2 −x, 4 +y, 8 −y, 16 +z, 32 −z
   * (default: everything but the bottom).
   */
  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, colour: Col, faces = 0b110111, top?: Col) {
    if (faces & 16) this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], colour);
    if (faces & 32) this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], colour);
    if (faces & 1) this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], colour);
    if (faces & 2) this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], colour);
    if (faces & 4) this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], top ?? colour);
    if (faces & 8) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], colour);
  }

  /** Box centred on (x, z) with its bottom at y. */
  cbox(x: number, y: number, z: number, w: number, h: number, d: number, colour: Col, faces = 0b110111, top?: Col) {
    this.box(x - w / 2, x + w / 2, y, y + h, z - d / 2, z + d / 2, colour, faces, top);
  }

  /** Vertical prism (n sides) centred on (x, z), bottom y — posts, tanks, columns. */
  prism(x: number, y: number, z: number, r: number, h: number, n: number, colour: Col, top = true, rTop = r) {
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2;
      const a1 = ((i + 1) / n) * Math.PI * 2;
      const p0: V = [x + Math.cos(a0) * r, y, z + Math.sin(a0) * r];
      const p1: V = [x + Math.cos(a1) * r, y, z + Math.sin(a1) * r];
      const q0: V = [x + Math.cos(a0) * rTop, y + h, z + Math.sin(a0) * rTop];
      const q1: V = [x + Math.cos(a1) * rTop, y + h, z + Math.sin(a1) * rTop];
      this.quad(p1, p0, q0, q1, colour);
      if (top && rTop > 0) this.tri([x, y + h, z], q1, q0, colour);
    }
  }

  /** Thin bar between two points (square section, 4 sides). */
  bar(a: V, b: V, w: number, colour: Col) {
    const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = d.length() || 1;
    d.divideScalar(len);
    const up = Math.abs(d.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const s = new THREE.Vector3().crossVectors(d, up).normalize().multiplyScalar(w / 2);
    const t = new THREE.Vector3().crossVectors(s, d).normalize().multiplyScalar(w / 2);
    const corners = [
      [s.x + t.x, s.y + t.y, s.z + t.z],
      [-s.x + t.x, -s.y + t.y, -s.z + t.z],
      [-s.x - t.x, -s.y - t.y, -s.z - t.z],
      [s.x - t.x, s.y - t.y, s.z - t.z],
    ];
    for (let i = 0; i < 4; i++) {
      const c0 = corners[i];
      const c1 = corners[(i + 1) % 4];
      // Wound to face out (c0 → c1 turns about d the other way).
      this.quad(
        [a[0] + c1[0], a[1] + c1[1], a[2] + c1[2]],
        [a[0] + c0[0], a[1] + c0[1], a[2] + c0[2]],
        [b[0] + c0[0], b[1] + c0[1], b[2] + c0[2]],
        [b[0] + c1[0], b[1] + c1[1], b[2] + c1[2]],
        colour
      );
    }
  }

  /** Reverse the winding (and normals) of every triangle written since `start` (a `pos.length`). */
  flip(start = 0) {
    const P = this.pos;
    const N = this.nor;
    const C = this.col;
    for (let t = start; t < P.length; t += 9) {
      for (let c = 0; c < 3; c++) {
        const a = t + 3 + c;
        const b = t + 6 + c;
        [P[a], P[b]] = [P[b], P[a]];
        [N[a], N[b]] = [N[b], N[a]];
        [C[a], C[b]] = [C[b], C[a]];
      }
      for (let c = 0; c < 9; c++) N[t + c] = -N[t + c];
    }
  }

  isEmpty() {
    return this.pos.length === 0;
  }

  /** Emit (optionally transformed) and reset. */
  geometry(m?: THREE.Matrix4): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    if (m) g.applyMatrix4(m);
    this.pos = [];
    this.nor = [];
    this.col = [];
    return g;
  }
}
