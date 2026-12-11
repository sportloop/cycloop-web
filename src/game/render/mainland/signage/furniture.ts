import * as THREE from "three";
import { createRng } from "../../../core/math";
import type { Route } from "../../../core/route";
import type { SegmentDefinition } from "../../../core/segments";
import { Poly } from "../../../world/signage";
import { createArches } from "../../event/arches";
import { createFolk, type FolkSpec } from "../../event/folk";
import { CrowdAnim } from "../../event/people";
import { Bottom, Hat, Item, Top } from "../../event/person";
import { addWavePatch } from "../../event/shared";
import type { KitBuild, PathXZ, SiteContext } from "../types";
import { SignAtlas, type PanelSpec } from "./atlas";
import { Mesher, signMaterials } from "./mesher";
import { SIGN_COLORS } from "./signs";

/**
 * Race furniture along a route, driven by its KOM / sprint segments:
 *  - countdown boards (1 km / 500 m / 200 m to the KOM top or sprint line);
 *  - roadside fence banners and feather flags over the last ~80 m
 *    (KOM polka-dot, sprint green), cloth waving in the vertex shader;
 *  - feed zones: start / end boards, pop-up canopies, tables with bottles and
 *    musettes, soigneurs in team colours at the roadside.
 *
 * The inflatable gantries over the segment start / top already exist
 * (`createArches` in render/event/arches.ts, built per route by the event
 * scenery); pass `arches: route` to include them here instead of rebuilding.
 *
 * Cloth waves with the race-day clock (`EVENT_UNIFORMS.uEventTime`, advanced
 * by the event systems; dev pages drive it themselves).
 *
 * Draw calls: solid + print (one atlas) + soigneurs (one instanced mesh) — 3,
 * plus 2–4 per arch if `arches` is given.
 */

export type FeedZoneSpec = { s: number; length?: number; side?: 1 | -1; teams?: string[] };

export type SegmentFurnitureSpec = {
  /** Route centreline (y = road elevation; terrain is used if omitted). */
  path: PathXZ;
  /** Segments in path distance (see core/segments.ts). */
  segments: SegmentDefinition[];
  /** Feed zones (path distance of the zone start). */
  feedZones?: FeedZoneSpec[];
  /** Paved half width (m). Default 4. */
  half?: number;
  closed?: boolean;
  /** Also build the existing inflatable gantries for this route (render/event/arches.ts). */
  arches?: Route;
  /** Countdown distances (m before the segment end). Default [1000, 500, 200]. */
  countdown?: number[];
};

const KOM_RED = "#e2262e";
const SPRINT_GREEN = "#17a34a";
const TEAM_COLOURS = ["#1d4ed8", "#e63946", "#ffd60a", "#111827", "#2dc653", "#ff7b00"];

const label = (m: number) => (m >= 1000 ? `${m / 1000} km` : `${m} m`);

function polka(g: CanvasRenderingContext2D, w: number, h: number, r: number, gap: number) {
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, w, h);
  g.fillStyle = KOM_RED;
  for (let y = gap / 2, row = 0; y < h + r; y += gap * 0.85, row += 1) {
    for (let x = (row % 2) * (gap / 2) + gap / 4; x < w + r; x += gap) {
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    }
  }
}

function stripes(g: CanvasRenderingContext2D, w: number, h: number) {
  g.fillStyle = SPRINT_GREEN;
  g.fillRect(0, 0, w, h);
  g.fillStyle = "rgba(255,255,255,0.16)";
  for (let x = -h; x < w; x += 64) {
    g.beginPath();
    g.moveTo(x, h);
    g.lineTo(x + 26, h);
    g.lineTo(x + 26 + h, 0);
    g.lineTo(x + h, 0);
    g.fill();
  }
}

function fitText(g: CanvasRenderingContext2D, s: string, x: number, y: number, maxW: number, px: number, font: string, fill: string, outline?: string) {
  let size = px;
  g.font = `900 ${size}px ${font}`;
  while (g.measureText(s).width > maxW && size > 12) {
    size -= 4;
    g.font = `900 ${size}px ${font}`;
  }
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineJoin = "round";
  if (outline) {
    g.lineWidth = size * 0.16;
    g.strokeStyle = outline;
    g.strokeText(s, x, y);
  }
  g.fillStyle = fill;
  g.fillText(s, x, y);
}

function mountain(g: CanvasRenderingContext2D, x: number, y: number, s: number, fill: string) {
  g.fillStyle = fill;
  g.beginPath();
  g.moveTo(x - s, y + s * 0.6);
  g.lineTo(x - s * 0.25, y - s * 0.6);
  g.lineTo(x + s * 0.1, y - s * 0.05);
  g.lineTo(x + s * 0.4, y - s * 0.35);
  g.lineTo(x + s, y + s * 0.6);
  g.closePath();
  g.fill();
}

function bolt(g: CanvasRenderingContext2D, x: number, y: number, s: number, fill: string) {
  g.fillStyle = fill;
  g.beginPath();
  g.moveTo(x + s * 0.15, y - s);
  g.lineTo(x - s * 0.5, y + s * 0.12);
  g.lineTo(x - s * 0.02, y + s * 0.12);
  g.lineTo(x - s * 0.2, y + s);
  g.lineTo(x + s * 0.5, y - s * 0.15);
  g.lineTo(x + s * 0.02, y - s * 0.15);
  g.closePath();
  g.fill();
}

function countdownPanel(kind: "climb" | "sprint", dist: number): PanelSpec {
  return {
    id: `cd:${kind}:${dist}`,
    w: 448,
    h: 320,
    draw(g, w, h, font) {
      if (kind === "climb") {
        polka(g, w, h, 17, 64);
        g.fillStyle = "#ffffff";
        g.beginPath();
        g.roundRect(34, 34, w - 68, h - 68, 26);
        g.fill();
        g.lineWidth = 8;
        g.strokeStyle = KOM_RED;
        g.stroke();
        mountain(g, w / 2, 88, 46, KOM_RED);
        fitText(g, label(dist), w / 2, 196, w - 110, 118, font, KOM_RED);
      } else {
        stripes(g, w, h);
        g.lineWidth = 12;
        g.strokeStyle = "#ffffff";
        g.strokeRect(14, 14, w - 28, h - 28);
        bolt(g, w / 2, 86, 44, "#ffd60a");
        fitText(g, label(dist), w / 2, 200, w - 90, 124, font, "#ffffff", "#0d5c2a");
      }
    },
  };
}

function bannerPanel(kind: "climb" | "sprint"): PanelSpec {
  return {
    id: `banner:${kind}`,
    w: 1024,
    h: 240,
    draw(g, w, h, font) {
      if (kind === "climb") {
        polka(g, w, h, 20, 74);
        g.fillStyle = "#ffffff";
        g.beginPath();
        g.roundRect(150, 30, w - 300, h - 60, 40);
        g.fill();
        fitText(g, "KING OF THE MOUNTAIN", w / 2, h / 2 + 4, w - 360, 84, font, KOM_RED);
      } else {
        stripes(g, w, h);
        g.fillStyle = "#ffd60a";
        g.fillRect(0, 0, w, 14);
        g.fillRect(0, h - 14, w, 14);
        bolt(g, 90, h / 2, 64, "#ffd60a");
        bolt(g, w - 90, h / 2, 64, "#ffd60a");
        fitText(g, "SPRINT", w / 2, h / 2 + 6, w - 260, 150, font, "#ffffff", "#0d5c2a");
      }
    },
  };
}

function flagPanel(kind: "climb" | "sprint"): PanelSpec {
  return {
    id: `flag:${kind}`,
    w: 160,
    h: 480,
    draw(g, w, h) {
      // Feather flag: rounded top on the fly side (u = 1).
      g.save();
      g.beginPath();
      g.moveTo(0, h);
      g.lineTo(0, 0);
      g.quadraticCurveTo(w, 0, w, h * 0.3);
      g.lineTo(w * 0.8, h);
      g.closePath();
      g.clip();
      if (kind === "climb") polka(g, w, h, 16, 56);
      else stripes(g, w, h);
      if (kind === "climb") mountain(g, w * 0.48, h * 0.62, 44, KOM_RED);
      else bolt(g, w * 0.45, h * 0.6, 48, "#ffd60a");
      g.restore();
    },
  };
}

function feedPanel(end: boolean): PanelSpec {
  return {
    id: `feed:${end ? "end" : "start"}`,
    w: 512,
    h: 320,
    draw(g, w, h, font) {
      g.fillStyle = "#ffffff";
      g.fillRect(0, 0, w, h);
      g.fillStyle = "#1d4ed8";
      g.fillRect(0, 0, w, 104);
      fitText(g, end ? "END OF ZONE" : "FEED ZONE", w / 2, 56, w - 50, 76, font, "#ffffff");
      // Musette (cotton bag) pictogram + bidon.
      const bx = w / 2 - 120;
      g.strokeStyle = "#1d1b20";
      g.lineWidth = 9;
      g.beginPath();
      g.arc(bx, 170, 40, Math.PI, 0);
      g.stroke();
      g.fillStyle = "#f2e6c9";
      g.fillRect(bx - 52, 168, 104, 110);
      g.strokeRect(bx - 52, 168, 104, 110);
      g.fillStyle = "#e63946";
      g.fillRect(bx - 52, 206, 104, 22);
      const cx = w / 2 + 40;
      g.fillStyle = "#1d4ed8";
      g.beginPath();
      g.roundRect(cx - 30, 160, 60, 118, 14);
      g.fill();
      g.fillRect(cx - 12, 136, 24, 28);
      g.fillStyle = "#ffffff";
      g.fillRect(cx - 30, 205, 60, 14);
      fitText(g, end ? "FIN" : "RAVITO", w / 2 + 160, 220, 150, 46, font, "#1d1b20");
      if (end) {
        g.strokeStyle = "#d8262e";
        g.lineWidth = 24;
        g.beginPath();
        g.moveTo(26, h - 22);
        g.lineTo(w - 26, 122);
        g.stroke();
      }
      g.lineWidth = 10;
      g.strokeStyle = "#1d1b20";
      g.strokeRect(5, 5, w - 10, h - 10);
    },
  };
}

const M = new THREE.Matrix4();
const T = new THREE.Matrix4();
const at = (base: THREE.Matrix4, x: number, y: number, z: number, ry = 0) => M.multiplyMatrices(base, T.makeRotationY(ry).setPosition(x, y, z));
const geoCache = new Map<string, THREE.BufferGeometry>();
const g = (key: string, make: () => THREE.BufferGeometry) => {
  let v = geoCache.get(key);
  if (!v) geoCache.set(key, (v = make()));
  return v;
};
const box = (w: number, h: number, d: number) => g(`b${w}|${h}|${d}`, () => new THREE.BoxGeometry(w, h, d));
const cyl = (r: number, h: number, seg = 8) => g(`c${r}|${h}|${seg}`, () => new THREE.CylinderGeometry(r, r, h, seg).translate(0, h / 2, 0));

export function buildSegmentFurniture(ctx: SiteContext, spec: SegmentFurnitureSpec): KitBuild {
  const xs = spec.path.map((p) => p.x);
  const zs = spec.path.map((p) => p.z);
  const hasY = spec.path.every((p) => p.y !== undefined);
  const poly = new Poly(xs, zs, hasY ? spec.path.map((p) => p.y!) : undefined, !!spec.closed);
  const L = poly.length;
  const half = spec.half ?? 4;
  const countdown = spec.countdown ?? [1000, 500, 200];
  const kinds = new Set(spec.segments.map((s) => s.kind));
  const panels: PanelSpec[] = [];
  for (const k of kinds) {
    for (const d of countdown) panels.push(countdownPanel(k, d));
    panels.push(bannerPanel(k), flagPanel(k));
  }
  if (spec.feedZones?.length) panels.push(feedPanel(false), feedPanel(true));
  const atlas = new SignAtlas([], [], panels);
  const mesher = new Mesher();
  const rng = createRng(ctx.seed);
  const folk: FolkSpec[] = [];
  const bounds = new THREE.Box3();

  /** Frame at path distance s, `lat` m to the right of travel, facing `face` ("rider" = toward approaching riders, "road" = toward the centreline). */
  const frame = (s: number, lat: number, face: "rider" | "road" | "angled") => {
    const f = poly.at(s);
    const rx = -f.tz;
    const rz = f.tx;
    const x = f.x + rx * lat;
    const z = f.z + rz * lat;
    const y = ctx.heightAt(x, z);
    const nx = -rx * Math.sign(lat);
    const nz = -rz * Math.sign(lat);
    // "angled": half way between facing the road and facing oncoming riders.
    const heading = face === "rider" ? Math.atan2(-f.tx, -f.tz) : face === "road" ? Math.atan2(nx, nz) : Math.atan2(nx - f.tx, nz - f.tz);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading), new THREE.Vector3(1, 1, 1));
    mesher.anchor.set(x, y, z);
    bounds.expandByPoint(mesher.anchor);
    return { m, x, y, z, heading, f };
  };

  /** Would something `r` m wide here stand on a road (a junction's other arm, a parallel leg)? */
  const blocked = (s: number, lat: number, r: number) => {
    if (!ctx.roadDistance) return false;
    const f = poly.at(s);
    return ctx.roadDistance(f.x - f.tz * lat, f.z + f.tx * lat) < r + 0.1;
  };

  const board = (s: number, panel: string, w: number, h: number, y0: number) => {
    if (s < 0 || s > L || blocked(s, half + 1.6 + w / 2, w / 2)) return;
    const { m } = frame(s, half + 1.6 + w / 2, "rider");
    for (const sx of [-1, 1]) mesher.solid(cyl(0.05, y0 + h + 0.05), SIGN_COLORS.post, at(m, sx * (w / 2 - 0.18), 0, -0.06));
    mesher.solid(box(w + 0.06, h + 0.06, 0.05), SIGN_COLORS.back, at(m, 0, y0 + h / 2, -0.02));
    mesher.quad(m, 0, y0 + h / 2, 0.012, w, h, atlas.panel(panel), "#ffffff");
  };

  for (const seg of spec.segments) {
    const kind = seg.kind;
    // Countdown boards to the top / line.
    for (const d of countdown) {
      const s = seg.end - d;
      if (spec.closed || s >= 0) board(((s % L) + L) % L, `cd:${kind}:${d}`, 2.2, 1.57, 1.0);
    }
    // Fence banners on both sides over the last stretch, facing the road.
    const bw = 3.2;
    const bh = bw * (240 / 1024);
    for (let k = 0; k < 4; k += 1) {
      const s = seg.end - 18 - k * (bw + 0.6);
      if (s < seg.start || s < 0) break;
      for (const side of [1, -1]) {
        if (blocked(s, side * (half + 1.0), 0.5) || blocked(s - bw / 2, side * (half + 1.0), 0.5) || blocked(s + bw / 2, side * (half + 1.0), 0.5)) continue;
        const { m } = frame(s, side * (half + 1.0), "road");
        for (const sx of [-1, 1]) mesher.solid(cyl(0.035, 1.2), SIGN_COLORS.post, at(m, sx * (bw / 2 + 0.02), 0, -0.04));
        mesher.solid(box(bw, 0.03, 0.03), SIGN_COLORS.post, at(m, 0, 1.18, -0.04));
        mesher.quad(m, 0, 0.35 + bh / 2, 0, bw, bh, atlas.panel(`banner:${kind}`), "#ffffff");
        mesher.quad(m, 0, 0.35 + bh / 2, -0.01, bw, bh, atlas.panel(`banner:${kind}`), "#ffffff", { back: true, flipU: true });
      }
    }
    // Feather flags leading to the top / line, both sides.
    for (let k = 0; k < 6; k += 1) {
      const s = seg.end - 6 - k * 14;
      if (s < seg.start || s < 0) break;
      for (const side of [1, -1]) {
        if (blocked(s, side * (half + 2.2), 1)) continue;
        const { m } = frame(s, side * (half + 2.2), "angled");
        const fh = 2.3;
        const fw = fh * (160 / 480);
        mesher.solid(cyl(0.03, 3.1, 6), SIGN_COLORS.post, m);
        mesher.solid(box(0.5, 0.05, 0.5), "#3b3f4c", m);
        // Flag hangs off the pole toward the riders' direction of travel (local -X/+X alternates).
        const dir = k % 2 ? 1 : -1;
        const cx = (dir * fw) / 2;
        const ph = rng() * 6;
        for (const back of [false, true]) {
          mesher.quad(m, cx, 3.05 - fh / 2, back ? -0.005 : 0.005, fw, fh, atlas.panel(`flag:${kind}`), "#ffffff", { back, flipU: dir < 0, cols: 5, wave: { amp: 0.16, phase: ph } });
        }
      }
    }
  }

  // Feed zones.
  for (const fz of spec.feedZones ?? []) {
    const len = fz.length ?? 150;
    const side = fz.side ?? 1;
    const teams = fz.teams ?? TEAM_COLOURS;
    board(fz.s - 40, "feed:start", 2.2, 1.375, 1.0);
    board(fz.s + len + 10, "feed:end", 2.2, 1.375, 1.0);
    let ti = 0;
    for (let s = fz.s + 10; s < fz.s + len - 5; s += 26, ti += 1) {
      const team = teams[ti % teams.length];
      const { m, x, z, heading } = frame(s, side * (half + 5.2), "road");
      // Pop-up canopy.
      for (const [lx, lz] of [[-1.4, -1.4], [1.4, -1.4], [-1.4, 1.4], [1.4, 1.4]]) mesher.solid(cyl(0.035, 2.3, 6), "#d7dbe2", at(m, lx, 0, lz));
      mesher.solid(g("canopy", () => new THREE.ConeGeometry(2.2, 0.7, 4).rotateY(Math.PI / 4)), team, at(m, 0, 2.62, 0));
      mesher.solid(box(3.0, 0.24, 3.0), team, at(m, 0, 2.2, 0));
      // Table with cloth, bottles and musettes.
      mesher.solid(box(1.9, 0.06, 0.75), "#fbfaf6", at(m, 0, 0.76, 0.5));
      mesher.solid(box(1.92, 0.3, 0.02), "#fbfaf6", at(m, 0, 0.6, 0.88));
      for (const lx of [-0.85, 0.85]) mesher.solid(cyl(0.025, 0.74, 5), "#9aa3ad", at(m, lx, 0, 0.5));
      for (let b = 0; b < 6; b += 1) {
        mesher.solid(cyl(0.04, 0.22, 7), b % 2 ? team : "#ffffff", at(m, -0.75 + b * 0.18, 0.79, 0.35 + (b % 2) * 0.12));
      }
      for (let b = 0; b < 3; b += 1) {
        const bm = at(m, 0.25 + b * 0.24, 0.96, 0.6, 0.1 * b).clone();
        mesher.solid(box(0.24, 0.32, 0.05), "#f2e6c9", bm);
        mesher.solid(box(0.245, 0.06, 0.055), team, at(bm, 0, 0.04, 0));
        mesher.solid(g("strap", () => new THREE.TorusGeometry(0.11, 0.012, 4, 10, Math.PI)), "#f2e6c9", at(bm, 0, 0.16, 0));
      }
      // Cool box.
      mesher.solid(box(0.6, 0.4, 0.4), "#2a9df4", at(m, -1.0, 0.2, -0.7));
      mesher.solid(box(0.62, 0.06, 0.42), "#ffffff", at(m, -1.0, 0.42, -0.7));
      // Two soigneurs at the kerb, facing the road, one holding out an arm.
      const fx = Math.sin(heading);
      const fzv = Math.cos(heading);
      const rx = fzv;
      const rz = -fx;
      for (let p = 0; p < 2; p += 1) {
        const off = 2.3;
        const lat = (p ? 0.7 : -0.7) + (rng() - 0.5) * 0.3;
        const px = x + fx * off + rx * lat;
        const pz = z + fzv * off + rz * lat;
        folk.push({
          x: px,
          y: ctx.heightAt(px, pz),
          z: pz,
          yaw: heading + (rng() - 0.5) * 0.4,
          anim: p ? CrowdAnim.Marshal : CrowdAnim.Wave,
          item: Item.None,
          dress: { adult: true, shirt: team, accent: "#ffffff", hat: p ? Hat.Cap : Hat.None, top: Top.Tee, bottom: Bottom.Trousers },
        });
      }
    }
  }

  const camera = new THREE.Vector3(0, 1e6, 0);
  const mats = signMaterials(atlas.texture, camera, 700, 450);
  addWavePatch(mats.print, 4);
  const geos = mesher.build();
  const group = new THREE.Group();
  group.name = "segment-furniture";
  const solid = new THREE.Mesh(geos.solid, mats.solid);
  solid.castShadow = true;
  solid.receiveShadow = true;
  const print = new THREE.Mesh(geos.print, mats.print);
  print.renderOrder = 1;
  group.add(solid, print);
  let drawCalls = 2;
  if (folk.length) {
    const crowd = createFolk(folk, rng, TEAM_COLOURS);
    group.add(crowd);
    drawCalls += 1;
  }
  if (spec.arches) {
    group.add(createArches(spec.arches, spec.segments));
    drawCalls += spec.segments.length * 2 * 4 + 4;
  }
  bounds.expandByScalar(700);
  return {
    object: group,
    update(_time, cam) {
      camera.copy(cam);
      group.visible = bounds.containsPoint(cam);
    },
    dispose() {
      geos.solid.dispose();
      geos.print.dispose();
      mats.solid.dispose();
      mats.print.dispose();
      atlas.dispose();
    },
    stats: { drawCalls, triangles: Math.round(mesher.triangles) },
  };
}
