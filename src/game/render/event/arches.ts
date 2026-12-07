import * as THREE from "three";
import type { Route } from "../../core/route";
import type { SegmentDefinition } from "../../core/segments";
import { ROAD_WIDTH } from "../../world/island";
import { createAdSurface } from "../ads";
import { createBannerTexture, createClockTexture, type BannerIcon } from "../textures";
import { setOutline, toonVertexColors } from "../toon";
import { addWavePatch, clean, paint, withWave } from "./shared";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/**
 * Inflatable race gantries: rounded striped toon tubes, a fluttering title
 * banner, a sponsor "crown" (two header ad slots) and — on the finishes — an
 * LED timing clock. Static scenery (built by `scenery.ts`); the clocks and
 * banner flutter are driven by the event systems through `archRuntime`.
 */

export const ARCH_HALF_SPAN = ROAD_WIDTH / 2 + 1.3;
const HEIGHT = 7.2;
const TUBE = 0.55;
const CORNER = 1.5;

export type ArchClock = {
  /** Route whose gantries these are (clocks only run for the followed rider's route). */
  routeId: string;
  segmentId: string;
  kind: "climb" | "sprint";
  draw(text: string): void;
  position: THREE.Vector3;
};

/** Live handles for the event systems (each `createArches` replaces its route's clocks). */
export const archRuntime: { clocks: ArchClock[] } = { clocks: [] };

type ArchStyle = {
  id: string;
  title: string;
  sub?: string;
  tube: [string, string];
  banner: { bg: string; fg: string; pattern?: "polka" | "stripes"; icon?: BannerIcon; accent?: string };
  area: string;
};

function tubeGeometry(halfSpan: number, colors: [string, string]) {
  const x = halfSpan;
  const top = HEIGHT;
  const path = new THREE.CurvePath<THREE.Vector3>();
  const v = (a: number, b: number) => new THREE.Vector3(a, b, 0);
  path.add(new THREE.LineCurve3(v(-x, -0.6), v(-x, top - CORNER)));
  path.add(new THREE.QuadraticBezierCurve3(v(-x, top - CORNER), v(-x, top), v(-x + CORNER, top)));
  path.add(new THREE.LineCurve3(v(-x + CORNER, top), v(x - CORNER, top)));
  path.add(new THREE.QuadraticBezierCurve3(v(x - CORNER, top), v(x, top), v(x, top - CORNER)));
  path.add(new THREE.LineCurve3(v(x, top - CORNER), v(x, -0.6)));
  const segments = 96;
  const radial = 12;
  const g = new THREE.TubeGeometry(path, segments, TUBE, radial, false);
  // Inflatable bands: main colour with a contrasting ring every ~1.9 m.
  const length = path.getLength();
  const a = new THREE.Color(colors[0]);
  const b = new THREE.Color(colors[1]);
  const col = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i <= segments; i += 1) {
    const s = (i / segments) * length;
    const band = s % 1.9 < 0.45 ? b : a;
    for (let j = 0; j <= radial; j += 1) col.set([band.r, band.g, band.b], (i * (radial + 1) + j) * 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return g;
}

function bannerGeometry(w: number, h: number, flip: boolean) {
  const g = new THREE.PlaneGeometry(w, h, 12, 3);
  if (flip) g.rotateY(Math.PI);
  return withWave(g, (px, py) => {
    // Top edge is laced to the tube; the bottom edge flutters.
    const k = (h / 2 - py) / h;
    return [0, 0, 0.07 * k * (flip ? -1 : 1), px * 0.9];
  });
}

function part(g: THREE.BufferGeometry, color: string, x: number, y: number, z: number) {
  g.translate(x, y, z);
  return clean(paint(g, color), ["position", "normal", "color"]);
}

function arch(route: Route, distance: number, style: ArchStyle, clockSeg: SegmentDefinition | null, idPrefix: string) {
  const s = route.sample(distance);
  const group = new THREE.Group();
  group.name = `arch:${style.id}`;
  const ink = "#1b1530";
  const bw = ARCH_HALF_SPAN * 2 - TUBE * 2 - 0.5;
  const bh = bw * (192 / 1024);
  const adW = 6;
  const adH = adW / 6;
  const crownY = HEIGHT + TUBE + 0.05;

  // Everything solid is merged into one vertex-coloured mesh (1 draw + ink).
  const parts = [clean(tubeGeometry(ARCH_HALF_SPAN, style.tube), ["position", "normal", "color"])];
  for (const side of [-1, 1]) {
    parts.push(part(new THREE.BoxGeometry(1.5, 0.55, 1.5), "#3b3f4c", side * ARCH_HALF_SPAN, -0.1, 0));
    parts.push(part(new THREE.CylinderGeometry(0.7, 0.75, 0.3, 12), style.tube[1], side * ARCH_HALF_SPAN, 0.3, 0));
    parts.push(part(new THREE.CylinderGeometry(0.05, 0.05, 0.4, 5), ink, side * (adW / 2 - 0.4), HEIGHT + TUBE - 0.1, 0));
  }
  // Lacing bar the banner hangs from + sponsor crown backing.
  parts.push(part(new THREE.BoxGeometry(bw + 0.2, 0.1, 0.22), ink, 0, HEIGHT - TUBE - 0.02, 0));
  parts.push(part(new THREE.BoxGeometry(adW + 0.3, adH + 0.25, 0.16), ink, 0, crownY + adH / 2, 0));

  // LED timing clock on the finish gantries, hung off the left leg.
  const clockX = -ARCH_HALF_SPAN + 1.25;
  const clockY = 3.4;
  const hasClock = !!clockSeg && typeof document !== "undefined";
  if (hasClock) {
    parts.push(part(new THREE.BoxGeometry(2.1, 0.75, 0.3), ink, clockX, clockY, -0.75));
    parts.push(part(new THREE.BoxGeometry(0.9, 0.12, 0.12), "#c9d1dc", -ARCH_HALF_SPAN + 0.45, clockY, -0.6));
  }
  const solid = new THREE.Mesh(mergeGeometries(parts, false)!, toonVertexColors({ thickness: 0.004 }));
  solid.castShadow = true;
  group.add(solid);

  // Title banner, both faces in one fluttering mesh (front faces approaching riders = local -Z).
  const tex = createBannerTexture(style.title, style.banner.bg, style.banner.fg, style.banner.pattern, {
    icon: style.banner.icon,
    accent: style.banner.accent,
    sub: style.sub,
  });
  const bannerMat = setOutline(new THREE.MeshBasicMaterial({ map: tex, side: THREE.FrontSide }), { thickness: 0 });
  addWavePatch(bannerMat, 3.2);
  const faces = [true, false].map((flip) => bannerGeometry(bw, bh, flip).translate(0, 0, flip ? -0.08 : 0.08));
  const banner = new THREE.Mesh(mergeGeometries(faces, false)!, bannerMat);
  banner.position.set(0, HEIGHT - TUBE - bh / 2 - 0.05, 0);
  group.add(banner);

  // Sponsor crown on top: a header ad slot each way.
  for (const [face, rot, z] of [["front", Math.PI, -0.085], ["back", 0, 0.085]] as const) {
    const ad = createAdSurface({ id: `${idPrefix}arch-${style.id}-header-${face}`, format: "header", width: adW, area: style.area });
    ad.position.set(0, crownY, z);
    ad.rotation.y = rot;
    group.add(ad);
  }

  if (hasClock && clockSeg) {
    const clock = createClockTexture(clockSeg.kind === "climb" ? "KOM TIME" : "SPRINT TIME");
    const faceMat = setOutline(new THREE.MeshBasicMaterial({ map: clock.texture, toneMapped: false }), { thickness: 0 });
    const face = new THREE.Mesh(new THREE.PlaneGeometry(1.95, 0.61), faceMat);
    face.rotation.y = Math.PI;
    face.position.set(clockX, clockY, -0.91);
    group.add(face);
    const pos = new THREE.Vector3(s.x, s.y + clockY, s.z);
    archRuntime.clocks.push({ routeId: route.id, segmentId: clockSeg.id, kind: clockSeg.kind, draw: clock.draw, position: pos });
  }

  group.position.set(s.x, s.y, s.z);
  // Local X spans the road; local Z is along the direction of travel.
  group.rotation.y = Math.atan2(s.tx, s.tz);
  return group;
}

const KOM_TUBE: [string, string] = ["#ffffff", "#e63946"];
const SPRINT_TUBE: [string, string] = ["#2dc653", "#ffffff"];

/**
 * Gantries for one route: start/finish plus each segment's start and finish,
 * all facing that route's direction of travel (banners read for riders on it).
 */
export function createArches(route: Route, segments: SegmentDefinition[] = route.segments, idPrefix = "") {
  archRuntime.clocks = archRuntime.clocks.filter((c) => c.routeId !== route.id);
  const group = new THREE.Group();
  group.name = `event-arches:${route.id}`;
  group.add(
    arch(
      route,
      0,
      {
        id: "start",
        title: "CYCLOOP",
        sub: `${route.name.toUpperCase()} · START / FINISH`,
        tube: ["#1d3557", "#ffd60a"],
        banner: { bg: "#1d3557", fg: "#ffffff", pattern: "stripes", icon: "wheel", accent: "#ffd60a" },
        area: "harbour",
      },
      null,
      idPrefix
    )
  );
  for (const seg of segments) {
    if (seg.kind === "climb") {
      const banner = { bg: "#ffffff", fg: "#e63946", pattern: "polka" as const, icon: "mountain" as const, accent: "#e63946" };
      group.add(arch(route, seg.start, { id: `${seg.id}-start`, title: "KOM START", sub: seg.name.toUpperCase(), tube: KOM_TUBE, banner, area: "kom" }, null, idPrefix));
      group.add(arch(route, seg.end, { id: `${seg.id}-summit`, title: "KOM", sub: "KING OF THE MOUNTAIN", tube: KOM_TUBE, banner, area: "kom" }, seg, idPrefix));
    } else {
      const banner = { bg: "#16a34a", fg: "#ffffff", pattern: "stripes" as const, icon: "bolt" as const, accent: "#ffd60a" };
      group.add(arch(route, seg.start, { id: `${seg.id}-start`, title: "SPRINT", sub: `${Math.round(seg.end - seg.start)} M TO GO`, tube: SPRINT_TUBE, banner, area: "sprint" }, null, idPrefix));
      group.add(arch(route, seg.end, { id: `${seg.id}-finish`, title: "SPRINT", sub: "FINISH", tube: SPRINT_TUBE, banner: { ...banner, icon: "flag" }, area: "sprint" }, seg, idPrefix));
    }
  }
  return group;
}
