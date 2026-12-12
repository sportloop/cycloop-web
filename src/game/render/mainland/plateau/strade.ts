import * as THREE from "three";
import { createRng } from "../../../core/math";
import { at, mergeParts, paint, textGeometry, textWidth } from "../../props/countryside-geo";
import { bakedMaterial, withSway } from "../../props/kit";
import { cypressGeometry } from "../../props/vegetation";
import { addShaderPatch, setOutline, toonGradient, toonMaterial } from "../../toon";
import type { KitBuild, PathXZ, SiteContext } from "../types";
import { addKitTrees } from "../../flora";
import { postBehind } from "../signage/post";
import { PathSampler, Sink, canvasTexture, finishBuild, fitFont, rightOf, tickPlateau, trs, type Vec2 } from "./common";

/**
 * "Strade bianche" white gravel roads for the plateau.
 *
 * - `stradeRoadMaterial()` — pale limestone gravel: two darker wheel tracks,
 *   a lighter crown with loose stones, ragged loose edges (alpha-tested
 *   fringe that spills onto the verge). Toon-lit, no ink, wet sheen + night
 *   light pools like the asphalt. Calms to a flat average colour at distance.
 *   UVs: u = metres ACROSS from the centreline (negative = left of travel),
 *   v = metres ALONG. Build ribbons `roadWidth + 2 × STRADE_FRINGE` wide so the
 *   loose edge has room (see `stradeRibbonGeometry`).
 * - `buildStradeDressing()` — cypresses lining ridge sections, low dry-stone
 *   walls, sector start/end boards (name + difficulty stars).
 */

/** Loose-gravel fringe either side of the running surface (metres). */
export const STRADE_FRINGE = 0.9;
/** Texture length along the road (metres per repeat). */
const TILE = 16;

export type StradeMaterialOptions = {
  /** Running-surface width (m). Default 5. */
  roadWidth?: number;
  anisotropy?: number;
};

const matCache = new Map<string, THREE.MeshToonMaterial>();

/** Average colour the surface fades to at distance (also the no-DOM fallback). */
const STRADE_AVG = "#e6dabd";

/**
 * Shared strade material for a given running width. Ribbons must use
 * u = metres across from the centreline and v = metres along; build them
 * `roadWidth + 2 × STRADE_FRINGE` wide (`stradeRibbonGeometry` does).
 */
export function stradeRoadMaterial(opts: StradeMaterialOptions = {}): THREE.MeshToonMaterial {
  const roadWidth = opts.roadWidth ?? 5;
  const anisotropy = opts.anisotropy ?? 8;
  const key = `${roadWidth.toFixed(2)}|${anisotropy}`;
  const hit = matCache.get(key);
  if (hit) return hit;
  const total = roadWidth + STRADE_FRINGE * 2;
  const tex = buildStradeTexture(roadWidth);
  const mat = new THREE.MeshToonMaterial({
    gradientMap: toonGradient(),
    color: tex ? "#ffffff" : STRADE_AVG,
    map: tex ?? null,
    alphaTest: tex ? 0.5 : 0,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  if (tex) {
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = anisotropy;
    tex.repeat.set(1 / total, 1 / TILE);
    tex.offset.set(0.5, 0);
    tex.updateMatrix();
  }
  setOutline(mat, { thickness: 0 });
  mat.userData.wetSurface = true; // atmosphere: wet sheen
  mat.userData.nightLit = true; // night: lamp / headlight pools
  // Calm at distance: fade the gravel detail into its average colour.
  const avg = new THREE.Color(STRADE_AVG);
  addShaderPatch(mat, {
    key: "strade-calm",
    apply(shader) {
      shader.uniforms.uStradeAvg = { value: avg };
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying float vStradeDist;")
        .replace("#include <project_vertex>", "#include <project_vertex>\nvStradeDist = -mvPosition.z;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform vec3 uStradeAvg;\nvarying float vStradeDist;")
        .replace(
          "#include <map_fragment>",
          `#include <map_fragment>
          diffuseColor.rgb = mix(diffuseColor.rgb, uStradeAvg, smoothstep(45.0, 220.0, vStradeDist) * 0.85);`
        );
    },
  });
  matCache.set(key, mat);
  return mat;
}

function buildStradeTexture(roadWidth: number): THREE.CanvasTexture | null {
  return canvasTexture(256, 1024, stradePainter(roadWidth, 256, 1024));
}

/**
 * Canvas painter, 256 px across (running width + fringes) × 1024 px along
 * (TILE m): base limestone with soft patches, two compacted wheel tracks,
 * loose stones on crown / shoulders, ragged transparent edges with scattered
 * pebbles (alpha-tested), faint washboard ridges.
 */
function stradePainter(roadWidth: number, W: number, H: number) {
  return (g: CanvasRenderingContext2D) => {
    const total = roadWidth + STRADE_FRINGE * 2;
    const pxU = W / total;
    const pxV = H / TILE;
    const rng = createRng(4242 + Math.round(roadWidth * 10));
    const cx = W / 2;
    const half = (roadWidth / 2) * pxU;
    g.clearRect(0, 0, W, H);
    g.fillStyle = "#ebe0c6";
    g.fillRect(cx - half, 0, half * 2, H);
    for (let i = 0; i < 26; i++) {
      const x = cx + (rng() - 0.5) * half * 1.8;
      const y = rng() * H;
      const r = (1.2 + rng() * 2.2) * pxU;
      const warm = rng() < 0.5;
      const k = 1.6 + rng();
      g.fillStyle = warm ? "rgba(214,192,150,0.22)" : "rgba(250,246,234,0.35)";
      for (const dy of [-H, 0, H]) {
        g.beginPath();
        g.ellipse(x, y + dy, Math.min(r, half), r * k, 0, 0, Math.PI * 2);
        g.fill();
      }
    }
    // Re-clip the patches to the running surface.
    g.clearRect(0, 0, cx - half, H);
    g.clearRect(cx + half, 0, W - (cx + half), H);
    const track = roadWidth * 0.24 * pxU;
    for (const s of [-1, 1]) {
      const tx = cx + s * track;
      const grad = g.createLinearGradient(tx - 0.55 * pxU, 0, tx + 0.55 * pxU, 0);
      grad.addColorStop(0, "rgba(190,168,128,0)");
      grad.addColorStop(0.3, "rgba(190,168,128,0.38)");
      grad.addColorStop(0.7, "rgba(190,168,128,0.38)");
      grad.addColorStop(1, "rgba(190,168,128,0)");
      g.fillStyle = grad;
      g.fillRect(tx - 0.55 * pxU, 0, 1.1 * pxU, H);
      for (let y = 0; y < H; y += 8) {
        const w = Math.sin((y / H) * Math.PI * 4 + s) * 0.08 * pxU;
        g.fillStyle = "rgba(176,154,116,0.16)";
        g.fillRect(tx - 0.2 * pxU + w, y, 0.4 * pxU, 8);
      }
    }
    const pebble = (x: number, y: number, r: number, col: string) => {
      g.fillStyle = col;
      const ry = r * (0.7 + rng() * 0.5);
      const rot = rng() * Math.PI;
      for (const dy of [-H, 0, H]) {
        g.beginPath();
        g.ellipse(x, y + dy, r, ry, rot, 0, Math.PI * 2);
        g.fill();
      }
    };
    for (let i = 0; i < 2200; i++) {
      const u = (rng() - 0.5) * 2;
      const inTrack = Math.abs(Math.abs(u * half) - track) < 0.35 * pxU;
      const skip = rng() < 0.8;
      if (inTrack && skip) continue;
      const x = cx + u * half;
      const y = rng() * H;
      const r = 0.6 + rng() * 1.5;
      const t = rng();
      pebble(x, y, r, t < 0.55 ? "rgba(255,252,242,0.7)" : t < 0.85 ? "rgba(205,188,152,0.5)" : "rgba(150,136,110,0.4)");
    }
    for (const s of [-1, 1]) {
      const edge = cx + s * half;
      for (let y = 0; y < H; y += 3) {
        const n = Math.sin(y * 0.031 + s * 2) * 0.5 + Math.sin(y * 0.11 + s) * 0.3 + (rng() - 0.5) * 0.4;
        const reach = Math.max(0, (0.18 + 0.28 * (n + 1)) * pxU);
        g.fillStyle = "#e7dbbd";
        if (s < 0) g.fillRect(edge - reach, y, reach + 1, 3);
        else g.fillRect(edge - 1, y, reach + 1, 3);
      }
      for (let i = 0; i < 520; i++) {
        const d = Math.pow(rng(), 1.6) * STRADE_FRINGE * pxU * 0.95;
        const x = edge + s * d;
        const y = rng() * H;
        pebble(x, y, 0.9 + rng() * 1.5, rng() < 0.6 ? "#efe6cf" : "#d4c4a0");
      }
      g.fillStyle = "rgba(170,150,112,0.16)";
      g.fillRect(edge - (s > 0 ? 0 : 0.25 * pxU), 0, 0.25 * pxU, H);
    }
    g.strokeStyle = "rgba(190,170,130,0.1)";
    g.lineWidth = 2;
    for (let y = 0; y < H; y += 0.55 * pxV) {
      g.beginPath();
      g.moveTo(cx - half * 0.9, y);
      g.lineTo(cx + half * 0.9, y + 0.15 * pxV);
      g.stroke();
    }
  };
}

// ---------------------------------------------------------------- ribbon

export type StradeRibbonOptions = {
  roadWidth: number;
  /** Terrain sampler for paths without y. */
  heightAt?: (x: number, z: number) => number;
  /** Lift above the ground (m). Default 0.05. */
  lift?: number;
  /** Resample step (m). Default 2. */
  step?: number;
};

/**
 * A strade ribbon (running width + loose fringe) with the material's UV
 * convention: u = metres across from the centreline, v = metres along.
 * Fringe vertices follow the terrain so loose gravel hugs the verge.
 */
export function stradeRibbonGeometry(path: PathXZ, o: StradeRibbonOptions): THREE.BufferGeometry {
  const sampler = new PathSampler(path, o.heightAt);
  const step = o.step ?? 2;
  const lift = o.lift ?? 0.05;
  const half = o.roadWidth / 2;
  const across = [-half - STRADE_FRINGE, -half, -half * 0.5, 0, half * 0.5, half, half + STRADE_FRINGE];
  const n = Math.max(2, Math.ceil(sampler.length / step) + 1);
  const pos: number[] = [];
  const uv: number[] = [];
  const f = { x: 0, y: 0, z: 0, tx: 0, tz: 1, s: 0 };
  for (let i = 0; i < n; i++) {
    const s = (i / (n - 1)) * sampler.length;
    sampler.at(s, f);
    const r = rightOf(f.tx, f.tz);
    for (const u of across) {
      const x = f.x + r.x * u;
      const z = f.z + r.z * u;
      let y = f.y + lift;
      if (Math.abs(u) > half + 0.01 && o.heightAt) y = Math.min(f.y, o.heightAt(x, z)) + lift * 0.6;
      pos.push(x, y, z);
      uv.push(u, s);
    }
  }
  const k = across.length;
  const idx: number[] = [];
  for (let i = 0; i + 1 < n; i++) {
    for (let j = 0; j + 1 < k; j++) {
      const a = i * k + j;
      const b = a + 1;
      const c = a + k;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Make sure the faces point up whatever the winding of the path.
  const nrm = g.attributes.normal;
  let up = 0;
  for (let i = 0; i < nrm.count; i++) up += nrm.getY(i);
  if (up < 0) {
    const arr = g.index!.array as Uint32Array | Uint16Array;
    for (let i = 0; i < arr.length; i += 3) [arr[i + 1], arr[i + 2]] = [arr[i + 2], arr[i + 1]];
    g.computeVertexNormals();
  }
  g.computeBoundingSphere();
  return g;
}

// ---------------------------------------------------------------- dressing

export type StradeSectorSpec = {
  /** e.g. "Monte Sante Marie". */
  name: string;
  /** Difficulty 1..5. */
  stars: number;
  /** Sector start / end: arc length along `path` (m) or a world XZ point (snapped to the path). */
  start: number | Vec2;
  end: number | Vec2;
  /** Sector number shown on the board ("SETTORE 3"). Defaults to the list index + 1. */
  number?: number;
};

export type StradeDressingSpec = {
  /** Road centreline (direction of travel = path order; boards face riders coming this way). */
  path: PathXZ;
  /** Running width (m). */
  roadWidth: number;
  sectors?: StradeSectorSpec[];
  /**
   * Ridge sections to line with cypresses, as [from, to] arc lengths (m).
   * Omitted: detected from the terrain (ground falling away on both sides).
   */
  ridges?: [number, number][];
  /** Dry-stone walls as [from, to, side] (side −1 left, +1 right, 0 both). Omitted: auto along non-ridge stretches. */
  walls?: [number, number, -1 | 0 | 1][];
  /** Cypress spacing along ridges (m). Default 11. */
  cypressSpacing?: number;
};

export type StradeDressingBuild = KitBuild & {
  /** Resolved ridge ranges (arc length, m). */
  ridges: [number, number][];
  /** Sector boards, world positions (start/end) for signage / timing hooks. */
  sectors: { name: string; stars: number; start: { x: number; y: number; z: number; s: number }; end: { x: number; y: number; z: number; s: number } }[];
  /** Cypress trunk positions (for keeping flora / props clear). */
  trees: { x: number; z: number }[];
};

function resolveS(sampler: PathSampler, v: number | Vec2) {
  return typeof v === "number" ? THREE.MathUtils.clamp(v, 0, sampler.length) : sampler.project(v.x, v.z).s;
}

/** Ridges: stretches where the ground falls away on both sides of the road. */
function detectRidges(sampler: PathSampler, heightAt: (x: number, z: number) => number, roadWidth: number): [number, number][] {
  const out: [number, number][] = [];
  const f = { x: 0, y: 0, z: 0, tx: 0, tz: 1, s: 0 };
  let start = -1;
  const step = 10;
  const off = roadWidth / 2 + 26;
  for (let s = 0; s <= sampler.length; s += step) {
    sampler.at(s, f);
    const r = rightOf(f.tx, f.tz);
    const h0 = heightAt(f.x, f.z);
    const hl = heightAt(f.x - r.x * off, f.z - r.z * off);
    const hr = heightAt(f.x + r.x * off, f.z + r.z * off);
    // Ground falls away on both sides, or the road tops a crest.
    const lateral = h0 - (hl + hr) / 2 > 0.5 && Math.min(h0 - hl, h0 - hr) > -0.4;
    const fa = sampler.at(Math.max(0, s - 60), { x: 0, y: 0, z: 0, tx: 0, tz: 1, s: 0 });
    const fb = sampler.at(Math.min(sampler.length, s + 60), { x: 0, y: 0, z: 0, tx: 0, tz: 1, s: 0 });
    const crest = h0 >= heightAt(fa.x, fa.z) + 0.3 && h0 >= heightAt(fb.x, fb.z) + 0.3;
    const ridge = lateral || crest;
    if (ridge && start < 0) start = s;
    if ((!ridge || s + step > sampler.length) && start >= 0) {
      if (s - start >= 40) out.push([Math.max(0, start - 20), Math.min(sampler.length, s + 20)]);
      start = -1;
    }
  }
  return out;
}

/** Dry-stone wall from a ribbon of offset points (VC geometry, world space). */
function dryStoneWall(pts: { x: number; y: number; z: number }[], rng: () => number): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  const cols = ["#cbbd9f", "#b9aa8b", "#d8ccb0", "#a89a7c", "#c4b391"];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (len < 0.2) continue;
    const yaw = Math.atan2(b.x - a.x, b.z - a.z);
    // Two courses of rough blocks + a capstone row.
    const n = Math.max(1, Math.round(len / 0.7));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      const x = a.x + (b.x - a.x) * t;
      const z = a.z + (b.z - a.z) * t;
      const y = a.y + (b.y - a.y) * t;
      for (let c = 0; c < 2; c++) {
        const w = len / n + 0.04;
        const h = 0.3 + rng() * 0.08;
        const geo = new THREE.BoxGeometry(0.62 - c * 0.08, h, w * (0.8 + rng() * 0.25));
        geo.applyMatrix4(trs(x + (rng() - 0.5) * 0.06, y - 0.25 + c * 0.3 + h / 2, z, yaw, (rng() - 0.5) * 0.08, (rng() - 0.5) * 0.08));
        parts.push(paint(geo, cols[Math.floor(rng() * cols.length)]));
      }
      if (k % 2 === 0) {
        const cap = new THREE.BoxGeometry(0.5, 0.16, (len / n) * 1.9);
        cap.applyMatrix4(trs(x, y + 0.42, z, yaw, 0, (rng() - 0.5) * 0.25));
        parts.push(paint(cap, "#d9cfb6"));
      }
    }
  }
  return parts;
}

/** Sector board: two posts, a panel facing −tangent (towards oncoming riders). */
function boardParts(sink: Sink, m: THREE.Matrix4, w: number, h: number) {
  const parts: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) parts.push(paint(at(new THREE.BoxGeometry(0.14, 2.4 + h, 0.14), s * (w / 2 - 0.25), (2.4 + h) / 2 - 0.2, postBehind(-0.09, 0.07)), "#5c3b22"));
  parts.push(paint(at(new THREE.BoxGeometry(w + 0.2, h + 0.2, 0.08), 0, 1.6 + h / 2, -0.05), "#26232a"));
  for (const p of parts) sink.vc(p, m);
}

/** Canvas atlas of sector boards (one row per board: start face). */
function boardAtlas(boards: { title: string; name: string; stars: number; end: boolean }[]) {
  const cw = 512;
  const ch = 256;
  return canvasTexture(cw, ch * boards.length, (g) => {
    boards.forEach((b, i) => {
      const y = i * ch;
      g.fillStyle = b.end ? "#f4efe2" : "#fbf8ef";
      g.fillRect(0, y, cw, ch);
      g.fillStyle = b.end ? "#8a8a8a" : "#1d1b20";
      g.fillRect(0, y, cw, 54);
      g.fillStyle = "#ffffff";
      g.textAlign = "center";
      g.textBaseline = "middle";
      fitFont(g, b.title, cw - 40, 34, 800);
      g.fillText(b.title, cw / 2, y + 28);
      g.fillStyle = "#1d1b20";
      fitFont(g, b.name.toUpperCase(), cw - 40, 58, 900);
      g.fillText(b.name.toUpperCase(), cw / 2, y + 110);
      // Difficulty stars.
      const n = 5;
      const R = 22;
      for (let k = 0; k < n; k++) {
        const sx = cw / 2 + (k - (n - 1) / 2) * 58;
        const sy = y + 190;
        g.beginPath();
        for (let p = 0; p < 10; p++) {
          const a = -Math.PI / 2 + (p * Math.PI) / 5;
          const r = p % 2 ? R * 0.45 : R;
          g.lineTo(sx + Math.cos(a) * r, sy + Math.sin(a) * r);
        }
        g.closePath();
        g.fillStyle = k < b.stars ? (b.end ? "#9a9a9a" : "#f2b632") : "#ddd6c4";
        g.fill();
        g.lineWidth = 3;
        g.strokeStyle = "#1d1b20";
        g.stroke();
      }
      if (b.end) {
        g.strokeStyle = "#c0392b";
        g.lineWidth = 14;
        g.beginPath();
        g.moveTo(30, y + 240);
        g.lineTo(cw - 30, y + 70);
        g.stroke();
      }
    });
  });
}

/**
 * Cypresses on ridge sections, dry-stone walls along the rest, and sector
 * start / end boards. ~4 draw calls: cypress instances, VC static, board
 * faces (canvas atlas), pennants (cloth).
 */
export function buildStradeDressing(ctx: SiteContext, spec: StradeDressingSpec): StradeDressingBuild {
  const { heightAt } = ctx;
  const rng = createRng(ctx.seed);
  const sampler = new PathSampler(spec.path, heightAt);
  const half = spec.roadWidth / 2;
  const root = new THREE.Group();
  root.name = "strade-dressing";
  const sink = new Sink();
  const f = { x: 0, y: 0, z: 0, tx: 0, tz: 1, s: 0 };

  // --- Ridges + cypresses.
  const ridges = spec.ridges ?? detectRidges(sampler, heightAt, spec.roadWidth);
  const spacing = spec.cypressSpacing ?? 11;
  const trees: { x: number; y: number; z: number; s: number; yaw: number }[] = [];
  for (const [a, b] of ridges) {
    for (const side of [-1, 1]) {
      for (let s = a + rng() * 4; s <= b; s += spacing * (0.85 + rng() * 0.3)) {
        if (rng() < 0.08) continue; // the odd gap
        sampler.at(s, f);
        const r = rightOf(f.tx, f.tz);
        const off = half + STRADE_FRINGE + 2.6 + rng() * 0.8;
        const x = f.x + r.x * off * side;
        const z = f.z + r.z * off * side;
        trees.push({ x, y: heightAt(x, z) - 0.15, z, s: 0.8 + rng() * 0.45, yaw: rng() * Math.PI * 2 });
      }
    }
  }
  if (trees.length) {
    addKitTrees("strade", trees.map((t) => ({ x: t.x, z: t.z, r: 1.25 * t.s })));
    const geo = cypressGeometry();
    const inst = new THREE.InstancedMesh(geo, bakedMaterial(), trees.length);
    const m = new THREE.Matrix4();
    trees.forEach((t, i) => {
      m.compose(new THREE.Vector3(t.x, t.y, t.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), t.yaw), new THREE.Vector3(t.s * 0.95, t.s * (1 + (i % 3) * 0.06), t.s * 0.95));
      inst.setMatrixAt(i, m);
    });
    inst.computeBoundingSphere();
    inst.castShadow = true;
    inst.receiveShadow = true;
    inst.name = "strade-cypresses";
    root.add(inst);
  }

  // --- Dry-stone walls.
  const inRidge = (s: number) => ridges.some(([a, b]) => s >= a - 15 && s <= b + 15);
  let walls = spec.walls;
  if (!walls) {
    walls = [];
    // Auto: alternating sides, 60–160 m runs with gaps, never on ridges.
    let s = 20 + rng() * 40;
    while (s < sampler.length - 30) {
      const len = 60 + rng() * 100;
      const side = (rng() < 0.5 ? -1 : 1) as -1 | 1;
      const end = Math.min(sampler.length - 10, s + len);
      if (!inRidge(s) && !inRidge(end)) walls.push([s, end, rng() < 0.25 ? 0 : side]);
      s = end + 40 + rng() * 120;
    }
  }
  for (const [a, b, side] of walls) {
    for (const sd of side === 0 ? [-1, 1] : [side]) {
      const pts: { x: number; y: number; z: number }[] = [];
      const off = half + STRADE_FRINGE + 1.0;
      for (let s = a; s <= b; s += 2.5) {
        if (inRidge(s)) {
          if (pts.length > 1) for (const p of dryStoneWall(pts, rng)) sink.vc(p);
          pts.length = 0;
          continue;
        }
        sampler.at(s, f);
        const r = rightOf(f.tx, f.tz);
        const x = f.x + r.x * off * sd;
        const z = f.z + r.z * off * sd;
        pts.push({ x, y: heightAt(x, z), z });
      }
      if (pts.length > 1) for (const p of dryStoneWall(pts, rng)) sink.vc(p);
    }
  }

  // --- Sector boards.
  const sectorsOut: StradeDressingBuild["sectors"] = [];
  const boards: { title: string; name: string; stars: number; end: boolean; m: THREE.Matrix4; w: number; h: number }[] = [];
  const cloth: THREE.BufferGeometry[] = [];
  (spec.sectors ?? []).forEach((sec, i) => {
    const s0 = resolveS(sampler, sec.start);
    const s1 = resolveS(sampler, sec.end);
    const num = sec.number ?? i + 1;
    const stars = THREE.MathUtils.clamp(Math.round(sec.stars), 1, 5);
    const place = (s: number, end: boolean) => {
      sampler.at(s, f);
      const r = rightOf(f.tx, f.tz);
      const off = half + STRADE_FRINGE + 1.4;
      const x = f.x + r.x * off;
      const z = f.z + r.z * off;
      const y = heightAt(x, z);
      // Face oncoming riders (−tangent), angled 20° towards the road.
      const yaw = Math.atan2(-f.tx, -f.tz) - 0.35;
      const w = end ? 2.2 : 3.0;
      const h = w / 2;
      const m = trs(x, y, z, yaw);
      boardParts(sink, m, w, h);
      boards.push({ title: end ? `FINE SETTORE ${num}` : `SETTORE ${num}`, name: sec.name, stars, end, m, w, h });
      // Pennant flags either side of the road at the sector start.
      if (!end) {
        for (const sd of [-1, 1]) {
          const px = f.x + r.x * (half + STRADE_FRINGE + 0.6) * sd;
          const pz = f.z + r.z * (half + STRADE_FRINGE + 0.6) * sd;
          const py = heightAt(px, pz);
          const pm = trs(px, py, pz, Math.atan2(f.tx, f.tz) + (sd > 0 ? Math.PI : 0));
          sink.vc(paint(at(new THREE.CylinderGeometry(0.04, 0.05, 3.4, 6), 0, 1.7, 0), "#f6f0e1"), pm);
          for (let k = 0; k < 3; k++) {
            const tri = new THREE.BufferGeometry();
            const y0 = 3.3 - k * 0.0;
            tri.setAttribute("position", new THREE.Float32BufferAttribute([0, y0, 0, 0, y0 - 0.55, 0, 1.1, y0 - 0.28, 0], 3));
            tri.computeVertexNormals();
            const flag = withSway(paint(tri, ["#e2483d", "#f6c945", "#26406e"][(i + k) % 3]), (p) => p.x * 0.8, sd + k);
            flag.applyMatrix4(trs(0, -k * 0.62, 0));
            cloth.push(flag.applyMatrix4(pm));
          }
        }
      }
      return { x, y, z, s };
    };
    sectorsOut.push({ name: sec.name, stars, start: place(s0, false), end: place(s1, true) });
  });
  if (cloth.length) for (const c of cloth) sink.cloth(c);

  // Board faces: one textured mesh (canvas atlas), or stroke-font fallback without a DOM.
  let faceMat: THREE.MeshToonMaterial | null = null;
  let atlas: THREE.CanvasTexture | null = null;
  if (boards.length) {
    atlas = boardAtlas(boards);
    if (atlas) {
      faceMat = toonMaterial({ map: atlas }, { thickness: 0 });
      const faces: THREE.BufferGeometry[] = [];
      boards.forEach((b, i) => {
        const g = new THREE.PlaneGeometry(b.w, b.h);
        const uv = g.attributes.uv as THREE.BufferAttribute;
        for (let k = 0; k < uv.count; k++) uv.setY(k, 1 - (i + 1 - uv.getY(k)) / boards.length);
        g.translate(0, 1.6 + b.h / 2, 0.0);
        g.applyMatrix4(b.m);
        faces.push(g);
      });
      const merged = mergeTextured(faces);
      const mesh = new THREE.Mesh(merged, faceMat);
      mesh.receiveShadow = true;
      mesh.name = "strade-boards";
      root.add(mesh);
    } else {
      for (const b of boards) {
        const t = `${b.end ? "FINE " : ""}${b.name}`.toUpperCase().replace(/[^A-Z0-9 .-]/g, "");
        const size = Math.min(0.32, (b.w - 0.3) / Math.max(1, textWidth(t, 1)));
        sink.vc(mergeParts([paint(at(new THREE.BoxGeometry(b.w, b.h, 0.04), 0, 1.6 + b.h / 2, 0), "#fbf8ef"), at(textGeometry(t, size, "#1d1b20"), 0, 1.6 + b.h * 0.55, 0.03)]), b.m);
      }
    }
  }

  sink.build(root);
  const sectorsWorld = sectorsOut;
  const build = finishBuild(root, (time) => tickPlateau(time), faceMat ? [faceMat] : [], [atlas]);
  return { ...build, ridges, sectors: sectorsWorld, trees: trees.map((t) => ({ x: t.x, z: t.z })) };
}

function mergeTextured(geos: THREE.BufferGeometry[]) {
  const pos: number[] = [];
  const nrm: number[] = [];
  const uv: number[] = [];
  for (const g0 of geos) {
    const g = g0.index ? g0.toNonIndexed() : g0;
    pos.push(...(g.attributes.position.array as Float32Array));
    nrm.push(...(g.attributes.normal.array as Float32Array));
    uv.push(...(g.attributes.uv.array as Float32Array));
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
  out.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  out.computeBoundingSphere();
  return out;
}
