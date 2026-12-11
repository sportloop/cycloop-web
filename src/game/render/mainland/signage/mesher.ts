import * as THREE from "three";
import { addShaderPatch, setOutline, toonMaterial } from "../../toon";
import type { AtlasRect } from "./atlas";

/**
 * Accumulates the whole signage build into two merged geometries:
 *  - **solid**: posts, boards, stones (vertex-coloured, inked toon) — 1 draw;
 *  - **print**: every textured quad (text, pictograms, printed panels) from
 *    the one atlas, tinted per vertex — 1 draw.
 * Each vertex carries `aSign`, its sign's anchor; a vertex-shader patch
 * collapses signs beyond a cull distance from the camera (updated per frame),
 * so distance culling is per sign without splitting draw calls.
 */

const tmpN = new THREE.Matrix3();
const v = new THREE.Vector3();
const n = new THREE.Vector3();

export type QuadOpts = {
  /** Face -Z instead of +Z (u still runs along local +X, so world-space direction is preserved). */
  back?: boolean;
  flipU?: boolean;
  /** In-plane rotation (radians, counter-clockwise seen from the front). */
  rot?: number;
  /** Columns along u (for cloth that waves). */
  cols?: number;
  /** Cloth wave: displacement along the quad normal, amplitude growing with u (0 at u=0). */
  wave?: { amp: number; phase: number };
};

export class Mesher {
  private sp: number[] = [];
  private sn: number[] = [];
  private sc: number[] = [];
  private sa: number[] = [];
  private tp: number[] = [];
  private tn: number[] = [];
  private tc: number[] = [];
  private tu: number[] = [];
  private ta: number[] = [];
  private tw: number[] = [];
  private col = new THREE.Color();
  anchor = new THREE.Vector3();
  triangles = 0;

  /** Adds a geometry (any; indexed is expanded), coloured flat, transformed by `m`. */
  solid(geo: THREE.BufferGeometry, hex: string, m: THREE.Matrix4) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const pos = g.attributes.position;
    if (!g.attributes.normal) g.computeVertexNormals();
    const nor = g.attributes.normal;
    tmpN.getNormalMatrix(m);
    this.col.set(hex);
    const { r, g: gg, b } = this.col;
    for (let i = 0; i < pos.count; i += 1) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m);
      n.fromBufferAttribute(nor, i).applyMatrix3(tmpN).normalize();
      this.sp.push(v.x, v.y, v.z);
      this.sn.push(n.x, n.y, n.z);
      this.sc.push(r, gg, b);
      this.sa.push(this.anchor.x, this.anchor.y, this.anchor.z);
    }
    this.triangles += pos.count / 3;
    if (g !== geo) g.dispose();
  }

  /** A textured quad centred at (cx, cy, z) in the frame `m`. */
  quad(m: THREE.Matrix4, cx: number, cy: number, z: number, w: number, h: number, rect: AtlasRect, hex: string, o: QuadOpts = {}) {
    const c = Math.cos(o.rot ?? 0);
    const s = Math.sin(o.rot ?? 0);
    const cols = o.cols ?? 1;
    tmpN.getNormalMatrix(m);
    n.set(0, 0, o.back ? -1 : 1).applyMatrix3(tmpN).normalize();
    this.col.set(hex);
    const vert = (u: number, vv: number) => {
      const x = (u - 0.5) * w;
      const y = (vv - 0.5) * h;
      v.set(cx + x * c - y * s, cy + x * s + y * c, z).applyMatrix4(m);
      this.tp.push(v.x, v.y, v.z);
      this.tn.push(n.x, n.y, n.z);
      this.tc.push(this.col.r, this.col.g, this.col.b);
      const uu = o.flipU ? 1 - u : u;
      this.tu.push(rect.u0 + (rect.u1 - rect.u0) * uu, rect.v0 + (rect.v1 - rect.v0) * vv);
      this.ta.push(this.anchor.x, this.anchor.y, this.anchor.z);
      if (o.wave) {
        const k = o.wave.amp * (o.flipU ? 1 - u : u);
        this.tw.push(n.x * k, n.y * k, n.z * k, o.wave.phase - (o.flipU ? 1 - u : u) * 2.2);
      } else this.tw.push(0, 0, 0, 0);
    };
    for (let i = 0; i < cols; i += 1) {
      const u0 = i / cols;
      const u1 = (i + 1) / cols;
      const quad: [number, number][] = o.back
        ? [[u0, 0], [u1, 1], [u1, 0], [u0, 0], [u0, 1], [u1, 1]]
        : [[u0, 0], [u1, 0], [u1, 1], [u0, 0], [u1, 1], [u0, 1]];
      for (const [u, vv] of quad) vert(u, vv);
    }
    this.triangles += 2 * cols;
  }

  /** `build`, copying the attribute arrays a slice per step (same result). */
  *buildSteps(): Generator<void, { solid: THREE.BufferGeometry; print: THREE.BufferGeometry }, void> {
    const CHUNK = 60_000;
    function* f32(src: number[]) {
      const out = new Float32Array(src.length);
      for (let i = 0; i < src.length; i += CHUNK) {
        const end = Math.min(src.length, i + CHUNK);
        for (let k = i; k < end; k += 1) out[k] = src[k];
        if (end < src.length) yield;
      }
      return out;
    }
    const geo = function* (self: Mesher, p: number[], nn: number[], c: number[], a: number[], uv?: number[]) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(yield* f32(p), 3));
      yield;
      g.setAttribute("normal", new THREE.BufferAttribute(yield* f32(nn), 3));
      yield;
      g.setAttribute("color", new THREE.BufferAttribute(yield* f32(c), 3));
      yield;
      g.setAttribute("aSign", new THREE.BufferAttribute(yield* f32(a), 3));
      yield;
      if (uv) g.setAttribute("uv", new THREE.BufferAttribute(yield* f32(uv), 2));
      if (uv) g.setAttribute("aWave", new THREE.BufferAttribute(yield* f32(self.tw), 4));
      yield;
      g.computeBoundingSphere();
      yield;
      g.computeBoundingBox();
      return g;
    };
    const solid = yield* geo(this, this.sp, this.sn, this.sc, this.sa);
    yield;
    const print = yield* geo(this, this.tp, this.tn, this.tc, this.ta, this.tu);
    return { solid, print };
  }

  build() {
    const geo = (p: number[], nn: number[], c: number[], a: number[], uv?: number[]) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(nn, 3));
      g.setAttribute("color", new THREE.Float32BufferAttribute(c, 3));
      g.setAttribute("aSign", new THREE.Float32BufferAttribute(a, 3));
      if (uv) g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
      if (uv) g.setAttribute("aWave", new THREE.Float32BufferAttribute(this.tw, 4));
      g.computeBoundingSphere();
      g.computeBoundingBox();
      return g;
    };
    return { solid: geo(this.sp, this.sn, this.sc, this.sa), print: geo(this.tp, this.tn, this.tc, this.ta, this.tu) };
  }
}

/** Uniforms for per-sign distance culling (one set per material). */
export type CullUniforms = { uSignCam: { value: THREE.Vector3 }; uSignCull: { value: number } };

function cullPatch(material: THREE.Material, u: CullUniforms) {
  return addShaderPatch(material, {
    key: "signage-cull",
    apply(shader) {
      shader.uniforms.uSignCam = u.uSignCam;
      shader.uniforms.uSignCull = u.uSignCull;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nattribute vec3 aSign;\nuniform vec3 uSignCam;\nuniform float uSignCull;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nif (distance(aSign, uSignCam) > uSignCull) transformed = vec3(0.0);");
    },
  });
}

export function signMaterials(atlas: THREE.Texture, cam: THREE.Vector3, solidCull: number, printCull: number) {
  const solidU: CullUniforms = { uSignCam: { value: cam }, uSignCull: { value: solidCull } };
  const printU: CullUniforms = { uSignCam: { value: cam }, uSignCull: { value: printCull } };
  const solid = cullPatch(toonMaterial({ vertexColors: true }, { thickness: 0.003 }), solidU);
  const print = toonMaterial(
    { vertexColors: true, map: atlas, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 },
    { thickness: 0 }
  );
  setOutline(print, { thickness: 0 });
  cullPatch(print, printU);
  return { solid, print, solidU, printU };
}
