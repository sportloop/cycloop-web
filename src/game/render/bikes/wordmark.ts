import * as THREE from "three";
import { brandById, wordmarkFont, wordmarkText } from "../../catalog/data";
import { setOutline } from "../toon";

/**
 * Brand wordmarks for bike frames (downtube / top tube decals).
 *
 * Text is canvas-rendered from the brand's `wordmark` spec in bikes.json, so a
 * brand rename is a data change. Stable API (bike designs depend on it):
 *
 *   wordmarkTexture(brandId, color, opts?) -> THREE.CanvasTexture (cached)
 *   wordmarkDecal(brandId, color, lengthMetres) -> THREE.Mesh (thin plane)
 *
 * The decal plane lies in the local XY plane facing +Z, text reading along +X,
 * width = `lengthMetres`, height from the text aspect. Rotate/position it onto
 * the tube yourself, e.g. for a downtube on the right side of the bike:
 *   const d = wordmarkDecal("canopy", "#fff", 0.32);
 *   d.position.copy(mid).setX(tubeRadius + 0.001);
 *   d.rotation.set(0, Math.PI / 2, 0); // face +X
 *   d.rotateZ(...);                     // tilt to the tube angle
 * The material is DoubleSide; for the left side rotate by -PI/2 instead (the
 * text would read mirrored from behind, so prefer a second decal).
 * SSR-safe: without `document`, a 1×1 transparent texture is returned.
 */

export type WordmarkTextureOptions = {
  /** Optional panel colour behind the text (default transparent) */
  background?: string;
};

type CacheEntry = { texture: THREE.CanvasTexture; aspect: number };
const cache = new Map<string, CacheEntry>();

const PX = 96; // font size in canvas pixels
const PAD_X = 0.35; // em
const PAD_Y = 0.22; // em

function fallback(): CacheEntry {
  // No DOM (SSR / tests): an image-less texture; never uploaded server-side.
  return { texture: new THREE.CanvasTexture(undefined as unknown as HTMLCanvasElement), aspect: 4 };
}

function render(brandId: string, color: string, background?: string): CacheEntry {
  if (typeof document === "undefined") return fallback();
  const brand = brandById(brandId);
  const name = brand ? brand.name : brandId;
  const spec = brand?.wordmark ?? { case: "upper" as const, weight: 800, italic: false, tracking: 0.05, feel: "" };
  const text = wordmarkText(name, spec);
  const font = `${spec.italic ? "italic " : ""}${spec.weight} ${PX}px ${wordmarkFont(spec)}`;

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return fallback();
  ctx.font = font;
  const track = spec.tracking * PX;
  const chars = Array.from(text);
  const widths = chars.map((c) => ctx.measureText(c).width);
  const textW = widths.reduce((a, b) => a + b, 0) + track * Math.max(0, chars.length - 1);
  const w = Math.ceil(textW + PAD_X * 2 * PX);
  const h = Math.ceil(PX * (1 + PAD_Y * 2));
  canvas.width = w;
  canvas.height = h;

  if (background) {
    ctx.fillStyle = background;
    const r = h * 0.18;
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") ctx.roundRect(0, 0, w, h, r);
    else ctx.rect(0, 0, w, h);
    ctx.fill();
  }
  ctx.font = font; // resizing the canvas resets context state
  ctx.fillStyle = color;
  ctx.textBaseline = "middle";
  let x = PAD_X * PX;
  const y = h / 2 + PX * 0.04;
  chars.forEach((c, i) => {
    ctx.fillText(c, x, y);
    x += widths[i] + track;
  });

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.needsUpdate = true;
  return { texture, aspect: w / h };
}

function entry(brandId: string, color: string, background?: string): CacheEntry {
  const key = `${brandId}|${color}|${background ?? ""}`;
  let e = cache.get(key);
  if (!e) {
    e = render(brandId, color, background);
    if (typeof document !== "undefined") cache.set(key, e);
  }
  return e;
}

/** Canvas texture of a brand's wordmark. Cached per (brand, colour, background) — don't dispose it. */
export function wordmarkTexture(brandId: string, color: string, opts: WordmarkTextureOptions = {}): THREE.CanvasTexture {
  return entry(brandId, color, opts.background).texture;
}

/** Width / height of the wordmark texture (useful for sizing your own geometry). */
export function wordmarkAspect(brandId: string, color: string, opts: WordmarkTextureOptions = {}): number {
  return entry(brandId, color, opts.background).aspect;
}

/**
 * A thin unlit plane carrying the wordmark, `lengthMetres` long (along local
 * +X), facing +Z. Excluded from the ink outline pass. The material is per-mesh
 * (safe to dispose with the bike); the texture is shared/cached.
 */
export function wordmarkDecal(brandId: string, color: string, lengthMetres: number): THREE.Mesh {
  const { texture, aspect } = entry(brandId, color);
  const geometry = new THREE.PlaneGeometry(lengthMetres, lengthMetres / aspect);
  // Opaque cut-out (alphaTest) rather than blended: the ink post pass reads
  // the scene alpha, and setOutline(thickness 0) masks opaque materials only.
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    alphaTest: 0.4,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  setOutline(material, { thickness: 0 });
  material.userData.sharedTexture = true;
  material.userData.perInstance = true; // disposeBikeBuild frees it
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = `wordmark:${brandId}`;
  mesh.userData.outlineParameters = { visible: false };
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = 1;
  return mesh;
}
