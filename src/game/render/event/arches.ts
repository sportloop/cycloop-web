import * as THREE from "three";
import { walkableOf } from "../walkable";
import type { Route } from "../../core/route";
import type { SegmentDefinition } from "../../core/segments";
import { createAdSurface } from "../ads";
import { createBannerTexture, createClockTexture, type BannerIcon } from "../textures";
import { setOutline, toonVertexColors } from "../toon";
import type { World } from "../../world/island";
import { deckLegFooting } from "../../world/bridgeDeck";
import { ARCH_HALF_SPAN, archSpot } from "./archFrame";
import type { Gate, GateFace } from "./plan";
import { addWavePatch, clean, paint, withWave } from "./shared";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/**
 * Inflatable race gantries: rounded striped toon tubes, a fluttering title
 * banner each way, a sponsor "crown" (two header ad slots) and — on the
 * finishes — an LED timing clock. World props laid out by event/plan.ts and
 * streamed in by the event systems (event/index.ts), which also drive the
 * clocks and banner flutter (`archRuntime`).
 */

export { ARCH_HALF_SPAN };
const HEIGHT = 7.2;
const TUBE = 0.55;
const CORNER = 1.5;

export type ArchClock = {
  segmentId: string;
  /** Where that segment ends (a route's segment with this id ending here is the one timed). */
  end: { x: number; z: number };
  kind: "climb" | "sprint";
  draw(text: string): void;
  position: THREE.Vector3;
};

/** Live handles for the event systems (gantries add their clocks when built, drop them when unloaded). */
export const archRuntime: { clocks: ArchClock[] } = { clocks: [] };

type ArchStyle = {
  id: string;
  title: string;
  sub?: string;
  tube: [string, string];
  banner: { bg: string; fg: string; pattern?: "polka" | "stripes"; icon?: BannerIcon; accent?: string };
  area: string;
};

function tubeGeometry(halfSpan: number, colors: [string, string], foot = -0.6) {
  const x = halfSpan;
  const top = HEIGHT;
  const path = new THREE.CurvePath<THREE.Vector3>();
  const v = (a: number, b: number) => new THREE.Vector3(a, b, 0);
  path.add(new THREE.LineCurve3(v(-x, foot), v(-x, top - CORNER)));
  path.add(new THREE.QuadraticBezierCurve3(v(-x, top - CORNER), v(-x, top), v(-x + CORNER, top)));
  path.add(new THREE.LineCurve3(v(-x + CORNER, top), v(x - CORNER, top)));
  path.add(new THREE.QuadraticBezierCurve3(v(x - CORNER, top), v(x, top), v(x, top - CORNER)));
  path.add(new THREE.LineCurve3(v(x, top - CORNER), v(x, foot)));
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

const KOM_TUBE: [string, string] = ["#ffffff", "#e63946"];
const SPRINT_TUBE: [string, string] = ["#2dc653", "#ffffff"];

/** The banner / tube / ad area for one face of a gantry. */
function styleOf(f: GateFace): ArchStyle {
  const seg = f.seg;
  if (f.style === "start" || !seg)
    return {
      id: "start",
      title: "CYCLOOP",
      sub: `${f.route.name.toUpperCase()} · START / FINISH`,
      tube: ["#1d3557", "#ffd60a"],
      banner: { bg: "#1d3557", fg: "#ffffff", pattern: "stripes", icon: "wheel", accent: "#ffd60a" },
      area: "harbour",
    };
  if (seg.kind === "climb") {
    const banner = { bg: "#ffffff", fg: "#e63946", pattern: "polka" as const, icon: "mountain" as const, accent: "#e63946" };
    return f.style === "climb-start"
      ? { id: `${seg.id}-start`, title: "KOM START", sub: seg.name.toUpperCase(), tube: KOM_TUBE, banner, area: "kom" }
      : { id: `${seg.id}-summit`, title: "KOM", sub: "KING OF THE MOUNTAIN", tube: KOM_TUBE, banner, area: "kom" };
  }
  const banner = { bg: "#16a34a", fg: "#ffffff", pattern: "stripes" as const, icon: "bolt" as const, accent: "#ffd60a" };
  return f.style === "sprint-start"
    ? { id: `${seg.id}-start`, title: "SPRINT", sub: `${Math.round(seg.end - seg.start)} M TO GO`, tube: SPRINT_TUBE, banner, area: "sprint" }
    : { id: `${seg.id}-finish`, title: "SPRINT", sub: "FINISH", tube: SPRINT_TUBE, banner: { ...banner, icon: "flag" }, area: "sprint" };
}

const isFinish = (f: GateFace | null) => !!f?.seg && (f.style === "climb-end" || f.style === "sprint-end");

/**
 * One gantry (see event/plan.ts `Gate`): its front face reads for riders on
 * the front route (approaching from local -Z), the back face for the other
 * direction's line merged into it, or repeats the front. Finish faces get a
 * timing clock on their side. Clocks register in `archRuntime` (the group's
 * `userData.clocks`; drop them when unloading).
 */
export function gateArch(gate: Gate, world?: World, idPrefix = "") {
  const s = gate.spot;
  const route = gate.front.route;
  const front = styleOf(gate.front);
  const back = gate.back ? styleOf(gate.back) : front;
  const group = new THREE.Group();
  group.name = `arch:${gate.id || front.id}`;
  const ink = "#1b1530";
  // On a bridge deck the legs stand on its footway / parapet coping (world/bridgeDeck.ts), not in its kerb or over the water.
  const deck = world ? deckLegFooting(world, route.id, s.d) : null;
  const span = deck?.lat ?? ARCH_HALF_SPAN;
  const bw = span * 2 - TUBE * 2 - 0.5;
  const bh = bw * (192 / 1024);
  const adW = 6;
  const adH = adW / 6;
  const crownY = HEIGHT + TUBE + 0.05;

  // Everything solid is merged into one vertex-coloured mesh (1 draw + ink).
  const parts = [clean(tubeGeometry(span, front.tube, deck ? deck.y : -0.6), ["position", "normal", "color"])];
  for (const side of [-1, 1]) {
    // Ballast block reaching 2 m under the road, so the leg meets the ground on embankments too
    // (world/__tests__/routeInspection.test.ts checks the ground beside every gantry). On a deck: just the foot.
    // The foot stands on the walkable surface under the leg (a raised pavement, the verge; render/walkable.ts).
    const leg = s.legs[side < 0 ? 0 : 1];
    const foot = deck ? deck.y : world ? Math.max(-0.6, Math.min(0.6, walkableOf(world).floorAt(leg[0], leg[1], 0.5) - s.y)) : 0.15;
    if (!deck) parts.push(part(new THREE.BoxGeometry(1.5, 2.17, 1.5), "#3b3f4c", side * span, foot - 2.17 / 2 - 0.02, 0));
    parts.push(part(new THREE.CylinderGeometry(0.7, 0.75, 0.3, 12), front.tube[1], side * span, foot + 0.15, 0));
    parts.push(part(new THREE.CylinderGeometry(0.05, 0.05, 0.4, 5), ink, side * (adW / 2 - 0.4), HEIGHT + TUBE - 0.1, 0));
  }
  // Lacing bar the banner hangs from + sponsor crown backing.
  parts.push(part(new THREE.BoxGeometry(bw + 0.2, 0.1, 0.22), ink, 0, HEIGHT - TUBE - 0.02, 0));
  parts.push(part(new THREE.BoxGeometry(adW + 0.3, adH + 0.25, 0.16), ink, 0, crownY + adH / 2, 0));

  // LED timing clocks on finish faces, hung off the leg on that face's side.
  const clockY = 3.4;
  const dom = typeof document !== "undefined";
  const clocks: { face: GateFace; dir: 1 | -1 }[] = [];
  if (dom && isFinish(gate.front)) clocks.push({ face: gate.front, dir: -1 });
  if (dom && isFinish(gate.back)) clocks.push({ face: gate.back!, dir: 1 });
  for (const c of clocks) {
    const x = c.dir < 0 ? -span + 1.25 : span - 1.25;
    parts.push(part(new THREE.BoxGeometry(2.1, 0.75, 0.3), ink, x, clockY, c.dir * 0.75));
    parts.push(part(new THREE.BoxGeometry(0.9, 0.12, 0.12), "#c9d1dc", c.dir < 0 ? -span + 0.45 : span - 0.45, clockY, c.dir * 0.6));
  }
  const solid = new THREE.Mesh(mergeGeometries(parts, false)!, toonVertexColors({ thickness: 0.004 }));
  solid.castShadow = true;
  group.add(solid);

  // Title banners, one face each way (front faces approaching riders = local -Z), fluttering.
  // (One texture for both faces when they read the same.)
  const bannerMesh = (st: ArchStyle, flips: boolean[]) => {
    const tex = createBannerTexture(st.title, st.banner.bg, st.banner.fg, st.banner.pattern, { icon: st.banner.icon, accent: st.banner.accent, sub: st.sub });
    const mat = setOutline(new THREE.MeshBasicMaterial({ map: tex, side: THREE.FrontSide }), { thickness: 0 });
    addWavePatch(mat, 3.2);
    const faces = flips.map((flip) => bannerGeometry(bw, bh, flip).translate(0, 0, flip ? -0.08 : 0.08));
    const m = new THREE.Mesh(faces.length > 1 ? mergeGeometries(faces, false)! : faces[0], mat);
    m.position.set(0, HEIGHT - TUBE - bh / 2 - 0.05, 0);
    return m;
  };
  if (back === front) group.add(bannerMesh(front, [true, false]));
  else group.add(bannerMesh(front, [true]), bannerMesh(back, [false]));

  // Sponsor crown on top: a header ad slot each way.
  const pre = idPrefix || (gate.id ? `${gate.id}:` : "");
  for (const [face, rot, z, st] of [["front", Math.PI, -0.085, front], ["back", 0, 0.085, back]] as const) {
    const ad = createAdSurface({ id: `${pre}arch-${st.id}-header-${face}`, format: "header", width: adW, area: st.area });
    ad.position.set(0, crownY, z);
    ad.rotation.y = rot;
    group.add(ad);
  }

  const registered: ArchClock[] = [];
  for (const c of clocks) {
    const seg = c.face.seg!;
    const clock = createClockTexture(seg.kind === "climb" ? "KOM TIME" : "SPRINT TIME");
    const faceMat = setOutline(new THREE.MeshBasicMaterial({ map: clock.texture, toneMapped: false }), { thickness: 0 });
    const face = new THREE.Mesh(new THREE.PlaneGeometry(1.95, 0.61), faceMat);
    face.rotation.y = c.dir < 0 ? Math.PI : 0;
    face.position.set(c.dir < 0 ? -span + 1.25 : span - 1.25, clockY, c.dir * 0.91);
    group.add(face);
    const r = c.face.route;
    const e = r.sample(((seg.end % r.length) + r.length) % r.length);
    const ac: ArchClock = { segmentId: seg.id, end: { x: e.x, z: e.z }, kind: seg.kind, draw: clock.draw, position: new THREE.Vector3(s.x, s.y + clockY, s.z) };
    archRuntime.clocks.push(ac);
    registered.push(ac);
  }
  group.userData.clocks = registered;

  group.position.set(s.x, s.y, s.z);
  // Local X spans the road; local Z is along the front route's direction of travel.
  group.rotation.y = s.heading;
  return group;
}

/** Drop a gantry group's clocks from `archRuntime` (when it's unloaded). */
export function releaseArchClocks(group: THREE.Object3D) {
  const mine = new Set<ArchClock>();
  group.traverse((o) => (o.userData.clocks as ArchClock[] | undefined)?.forEach((c) => mine.add(c)));
  if (mine.size) archRuntime.clocks = archRuntime.clocks.filter((c) => !mine.has(c));
}

/**
 * Gantries for one route on its own (dev pages / segment furniture): start /
 * finish plus each segment's start and finish, all facing that route's
 * direction of travel. The game builds them world-wide (event/plan.ts).
 */
/** `roadDistance` (m to the nearest paved edge) lets a gantry move off a junction or a bend (see event/archFrame.ts). */
export function createArches(route: Route, segments: SegmentDefinition[] = route.segments, idPrefix = "", roadDistance?: (x: number, z: number) => number, world?: World) {
  const group = new THREE.Group();
  group.name = `event-arches:${route.id}`;
  const faces: GateFace[] = [{ route, d: 0, style: "start", seg: null }];
  for (const seg of segments) {
    const climb = seg.kind === "climb";
    faces.push({ route, d: seg.start, style: climb ? "climb-start" : "sprint-start", seg });
    faces.push({ route, d: seg.end, style: climb ? "climb-end" : "sprint-end", seg });
  }
  faces.forEach((f, i) => group.add(gateArch({ id: `${route.id}-${i}`, spot: archSpot(route, f.d, roadDistance), front: f, back: null }, world, `${idPrefix}${route.id}-${i}:`)));
  return group;
}
