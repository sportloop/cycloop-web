import * as THREE from "three";
import { setOutline, toonGradient } from "../../toon";
import type { SiteContext } from "../types";

/**
 * Cobbled road surface: toon-styled granite setts laid in rows across the
 * road (running bond), soft mortar joints and a lit "cap" on each sett so
 * they read as rounded stones at riding speed. Contrast is kept low and the
 * texture is mip-mapped + anisotropic so it settles into a calm warm grey in
 * the distance instead of shimmering.
 *
 * UV convention (metres): `u` = across the road (any origin, e.g. offset
 * from the left edge or from the centre line), `v` = distance along the road.
 * One texture tile covers COBBLE_TILE × COBBLE_TILE metres (the material sets
 * `map.repeat` to 1 / COBBLE_TILE). This differs from `render/road.ts`
 * (u 0..1 across, v = d / 9) on purpose: setts must keep a fixed physical
 * size whatever the road width. World-planar UVs (u = x, v = z in metres)
 * also work — rows then align to the world axes, fine for plazas/junctions.
 */

export const COBBLE_TILE = 2.4;

const texCache = new Map<string, THREE.CanvasTexture>();

function rand(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The sett texture (cached). Browser only (canvas). */
export function createCobbleTexture(anisotropy = 8, style: "road" | "plaza" = "road"): THREE.CanvasTexture {
  const key = `${style}|${anisotropy}`;
  const hit = texCache.get(key);
  if (hit) return hit;
  const S = 1024;
  const c = document.createElement("canvas");
  c.width = S;
  c.height = S;
  const g = c.getContext("2d")!;
  const px = S / COBBLE_TILE; // pixels per metre
  const rng = rand(style === "road" ? 1931 : 2741);
  const mortar = style === "road" ? "#6d665e" : "#8c8376";
  g.fillStyle = mortar;
  g.fillRect(0, 0, S, S);

  const rows = style === "road" ? 12 : 16; // 0.2 m / 0.15 m rows
  const rowH = S / rows;
  const gap = Math.max(5, Math.round(0.024 * px));
  const tones =
    style === "road"
      ? ["#a39a8f", "#9b948c", "#aaa197", "#958e87", "#a8a49c", "#b0a597", "#9c9285"]
      : ["#d9ccb5", "#cfc2ab", "#e0d4bd", "#c9bda6", "#d6c6a8", "#ddd2c0"];
  const col = new THREE.Color();
  const rr = (x: number, y: number, w: number, h: number, r: number) => {
    g.beginPath();
    g.moveTo(x + r, y);
    g.lineTo(x + w - r, y);
    g.quadraticCurveTo(x + w, y, x + w, y + r);
    g.lineTo(x + w, y + h - r);
    g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    g.lineTo(x + r, y + h);
    g.quadraticCurveTo(x, y + h, x, y + h - r);
    g.lineTo(x, y + r);
    g.quadraticCurveTo(x, y, x + r, y);
    g.closePath();
  };
  for (let r = 0; r < rows; r++) {
    // Sett widths across this row, scaled to exactly fill the tile (seamless).
    const ws: number[] = [];
    let total = 0;
    while (total < S) {
      const w = (style === "road" ? 0.24 + rng() * 0.12 : 0.16 + rng() * 0.12) * px;
      ws.push(w);
      total += w;
    }
    const k = S / total;
    let x = (r % 2) * ws[0] * k * 0.5 - (r % 2 ? ws[0] * k : 0);
    const y0 = r * rowH;
    for (const w0 of ws) {
      const w = w0 * k;
      const tone = tones[Math.floor(rng() * tones.length)];
      col.set(tone).multiplyScalar(0.94 + rng() * 0.1);
      const jitterY = (rng() - 0.5) * gap * 0.4;
      for (const ox of [0, S, -S]) {
        const sx = x + ox + gap / 2;
        const sy = y0 + gap / 2 + jitterY;
        const sw = w - gap;
        const sh = rowH - gap;
        if (sx > S || sx + sw < 0) continue;
        // Body.
        g.fillStyle = `#${col.getHexString()}`;
        rr(sx, sy, sw, sh, Math.min(sw, sh) * 0.32);
        g.fill();
        // Shadowed lower lip (toon: one flat darker band).
        g.fillStyle = "rgba(60,52,46,0.16)";
        rr(sx + sw * 0.08, sy + sh * 0.66, sw * 0.84, sh * 0.3, sh * 0.12);
        g.fill();
        // Lit cap (one flat lighter band, upper part of the stone).
        g.fillStyle = "rgba(255,248,232,0.16)";
        rr(sx + sw * 0.14, sy + sh * 0.12, sw * 0.62, sh * 0.34, sh * 0.15);
        g.fill();
      }
      x += w;
    }
  }
  // A few worn darker stones + moss specks in the joints (very sparse).
  for (let i = 0; i < 140; i++) {
    g.fillStyle = rng() < 0.5 ? "rgba(70,90,50,0.25)" : "rgba(50,44,40,0.25)";
    g.fillRect(rng() * S, rng() * S, gap * 0.8, gap * 0.8);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.repeat.set(1 / COBBLE_TILE, 1 / COBBLE_TILE);
  texCache.set(key, tex);
  return tex;
}

const matCache = new Map<string, THREE.MeshToonMaterial>();

export type CobbleOptions = {
  /** Texture anisotropy (pass `renderer.capabilities.getMaxAnisotropy()`); default 8. */
  anisotropy?: number;
  /** "road" = grey granite setts 0.2 m rows; "plaza" = pale limestone, smaller setts. */
  style?: "road" | "plaza";
  /** Colour multiplier (e.g. "#ffffff" default). */
  tint?: string;
};

/**
 * Toon cobblestone material for road ribbons (and plazas). Expects UVs in
 * metres (see the module note). Shares the road conventions: no ink, wet
 * sheen in rain (`userData.wetSurface`), lamp pools at night
 * (`userData.nightLit`), polygon offset so it sits on top of the terrain.
 */
export function cobbleRoadMaterial(opts: CobbleOptions = {}): THREE.MeshToonMaterial {
  const anisotropy = opts.anisotropy ?? 8;
  const style = opts.style ?? "road";
  const tint = opts.tint ?? "#ffffff";
  const key = `${anisotropy}|${style}|${tint}`;
  const hit = matCache.get(key);
  if (hit) return hit;
  // Node / SSR (tests): no canvas — fall back to a flat stone colour.
  const hasDom = typeof document !== "undefined";
  const m = new THREE.MeshToonMaterial({
    gradientMap: toonGradient(),
    map: hasDom ? createCobbleTexture(anisotropy, style) : null,
    color: hasDom ? tint : style === "road" ? "#9b948c" : "#d9ccb5",
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  setOutline(m, { thickness: 0 });
  m.userData.wetSurface = true;
  m.userData.nightLit = true;
  matCache.set(key, m);
  return m;
}

/**
 * Build a cobbled ribbon UV array for a strip of `rings` cross-sections with
 * `across` vertices each: u = lateral offset (m), v = along distance (m).
 * Helper for roads renderers that build their own vertex buffers.
 */
export function cobbleUv(lateral: ArrayLike<number>, along: ArrayLike<number>): Float32Array {
  const n = along.length;
  const m = lateral.length;
  const out = new Float32Array(n * m * 2);
  for (let r = 0; r < n; r++) for (let i = 0; i < m; i++) out.set([lateral[i], along[r]], (r * m + i) * 2);
  return out;
}

/**
 * Terrain-draped paved patch over a rectangle (centre, yaw, w × d) with
 * uv in local metres (rows aligned to the rectangle). `lift` above terrain.
 */
export function pavedRect(
  ctx: SiteContext,
  cx: number,
  cz: number,
  yaw: number,
  w: number,
  d: number,
  material: THREE.Material,
  lift = 0.05,
  cell = 2
): THREE.Mesh {
  const nu = Math.max(1, Math.ceil(w / cell));
  const nv = Math.max(1, Math.ceil(d / cell));
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const pos: number[] = [];
  const uv: number[] = [];
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) {
      const u = -w / 2 + (w * i) / nu;
      const v = -d / 2 + (d * j) / nv;
      const x = cx + u * c + v * s;
      const z = cz - u * s + v * c;
      pos.push(x, ctx.heightAt(x, z) + lift, z);
      uv.push(u, v);
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i;
      idx.push(a, a + nu + 1, a + 1, a + 1, a + nu + 1, a + nu + 2);
    }
  }
  return paved(pos, uv, idx, material);
}

/** Terrain-draped paved disc / ring (uv = world metres). */
export function pavedDisc(ctx: SiteContext, cx: number, cz: number, r0: number, r1: number, material: THREE.Material, lift = 0.05, heightFn?: (x: number, z: number) => number): THREE.Mesh {
  const seg = Math.max(24, Math.round((r1 * Math.PI * 2) / 3));
  const rings = Math.max(1, Math.ceil((r1 - r0) / 3));
  const pos: number[] = [];
  const uv: number[] = [];
  const h = heightFn ?? ctx.heightAt;
  for (let j = 0; j <= rings; j++) {
    const r = r0 + ((r1 - r0) * j) / rings;
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      pos.push(x, h(x, z) + lift, z);
      uv.push(x, z);
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < seg; i++) {
      const a = j * (seg + 1) + i;
      idx.push(a, a + 1, a + seg + 1, a + 1, a + seg + 2, a + seg + 1);
    }
  }
  return paved(pos, uv, idx, material);
}

function paved(pos: number[], uv: number[], idx: number[], material: THREE.Material) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Make sure normals point up whatever the winding.
  const n = g.attributes.normal;
  for (let i = 0; i < n.count; i++) if (n.getY(i) < 0) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
  g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, material);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return mesh;
}
