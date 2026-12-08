"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { ToonPostPipeline } from "@/game/render/atmosphere/post";
import { PALETTE } from "@/game/render/palette";
import { toonColor } from "@/game/render/toon";
import { CROWD_UNIFORMS } from "@/game/render/event/people";
import { EVENT_UNIFORMS } from "@/game/render/event/shared";
import { buildSegmentFurniture, buildSignage } from "@/game/render/mainland/signage";
import type { KitBuild, PathXZ } from "@/game/render/mainland/types";
import { planSignage, type SignEdge, type SignGraph, type SignPlace } from "@/game/world/signage";

/**
 * Signage review: a fake road network (crossroads, T-junction, a village, a
 * steep hairpin climb, cattle grid, level crossing, a cobbled ridge) with the
 * planned signs, km stones and two routes' segment furniture (KOM + feed zone,
 * sprint). Fly camera: drag to look, WASD / arrows to move, Q/E down/up,
 * Shift = fast. `?v=junction|junction2|junction3|village|exit|climb|bend|chevrons|cattle|level|cobbles|stone|kom|komtop|feed|feednear|sprint|sprinttop|overview`
 * or `?view=x,y,z,yawDeg,pitchDeg`. `window.__signDev.setView(...)` / `.look(idSubstring, backMetres)`.
 */

// --- Fake world ---------------------------------------------------------------

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** A hill to the north (the climb), gentle swells elsewhere. */
function heightAt(x: number, z: number) {
  return 46 * smooth(-160, -520, z) + 2.5 * Math.sin(x * 0.006) * Math.cos(z * 0.005) + 1.5 * Math.sin((x + z) * 0.011);
}

type Step = ["line", number] | ["arc", number, number];
/** Turtle path: start + heading (deg, 0 = north/−z, 90 = east/+x), then straights and arcs (+deg = right). */
function turtle(x: number, z: number, headingDeg: number, steps: Step[], ds = 5) {
  const pts: [number, number][] = [[x, z]];
  let h = (headingDeg * Math.PI) / 180;
  for (const st of steps) {
    if (st[0] === "line") {
      const n = Math.max(1, Math.round(st[1] / ds));
      for (let i = 0; i < n; i += 1) {
        x += Math.sin(h) * (st[1] / n);
        z -= Math.cos(h) * (st[1] / n);
        pts.push([x, z]);
      }
    } else {
      const [, r, deg] = st;
      const total = (Math.abs(deg) * Math.PI) / 180;
      const n = Math.max(2, Math.round((r * total) / ds));
      for (let i = 0; i < n; i += 1) {
        h += (Math.sign(deg) * total) / n;
        x += Math.sin(h) * ((r * total) / n);
        z -= Math.cos(h) * ((r * total) / n);
        pts.push([x, z]);
      }
    }
  }
  return pts;
}

function edge(id: string, from: string, to: string, pts: [number, number][], extra: Partial<SignEdge> = {}): SignEdge {
  // Road elevations: terrain, lightly smoothed.
  const raw = pts.map(([x, z]) => heightAt(x, z));
  const ys = raw.map((_, i) => {
    let s = 0;
    let n = 0;
    for (let k = -3; k <= 3; k += 1) {
      const j = Math.min(raw.length - 1, Math.max(0, i + k));
      s += raw[j];
      n += 1;
    }
    return s / n;
  });
  return { id, from, to, xs: pts.map((p) => p[0]), zs: pts.map((p) => p[1]), ys, ...extra };
}

function fakeWorld() {
  const west = turtle(-1100, 40, 90, [["line", 300], ["arc", 400, -6], ["line", 795]]);
  const A: [number, number] = west[west.length - 1];
  const east = turtle(A[0], A[1], 90, [["line", 650]]);
  const B = east[east.length - 1];
  const climb = turtle(A[0], A[1], 0, [["line", 470], ["arc", 26, 95], ["line", 160], ["arc", 60, -95], ["line", 120]]);
  const N = climb[climb.length - 1];
  const ridge = turtle(N[0], N[1], 90, [["line", 120], ["arc", 300, 40], ["line", 140]]);
  const C = ridge[ridge.length - 1];
  const valleyEnd: [number, number] = B;
  // Valley road from C back down to B (straight-ish).
  const valley: [number, number][] = [];
  for (let i = 0; i <= 60; i += 1) {
    const t = i / 60;
    valley.push([C[0] + (valleyEnd[0] - C[0]) * t + Math.sin(t * Math.PI) * 60, C[1] + (valleyEnd[1] - C[1]) * t]);
  }
  const south = turtle(A[0], A[1] + 900, 0, [["line", 900]]);
  const eastOut = turtle(B[0], B[1], 90, [["line", 200], ["arc", 500, 10], ["line", 900]]);
  const graph: SignGraph = {
    nodes: [],
    edges: [
      edge("west", "W", "A", west, { roadClass: "major" }),
      edge("east", "A", "B", east, { features: [{ kind: "level-crossing", s: 330 }] }),
      edge("climb", "A", "N", climb, { roadClass: "minor" }),
      edge("ridge", "N", "C", ridge, { surface: "cobbles", roadClass: "minor", half: 3.5 }),
      edge("valley", "C", "B", valley, { roadClass: "track", half: 3 }),
      edge("south", "S", "A", south, { features: [{ kind: "cattle-grid", s: 640 }] }),
      edge("east-out", "B", "E", eastOut),
    ],
  };
  const places: SignPlace[] = [
    { name: "Pommeray", x: -560, z: 10, kind: "village", radius: 120 },
    { name: "Saltwind Strand", x: -1150, z: 60, kind: "landmark" },
    { name: "Port Cadence", x: B[0] + 1400, z: B[1] + 160, kind: "city" },
    { name: "Castelbrac", x: C[0] + 40, z: C[1] - 20, kind: "town", radius: 90 },
    { name: "Ashcrown", x: N[0] - 60, z: N[1] - 240, kind: "landmark" },
    { name: "Les Granges", x: A[0] + 20, z: A[1] + 820, kind: "village", radius: 80 },
  ];
  return { graph, places, A, B, N, west, east, climb, south, ridge, eastOut };
}

const pathOf = (...parts: [number, number][][]): PathXZ => {
  const out: { x: number; z: number; y: number }[] = [];
  for (const p of parts) for (const [x, z] of p) if (!out.length || Math.hypot(out[out.length - 1].x - x, out[out.length - 1].z - z) > 0.5) out.push({ x, z, y: heightAt(x, z) });
  return out;
};
const lengthOf = (p: PathXZ) => p.reduce((s, q, i) => (i ? s + Math.hypot(q.x - p[i - 1].x, q.z - p[i - 1].z) : 0), 0);

function roadMesh(e: SignEdge) {
  const half = e.half ?? 4;
  const pos: number[] = [];
  const n = e.xs.length;
  for (let i = 0; i < n; i += 1) {
    const a = Math.max(0, i - 1);
    const b = Math.min(n - 1, i + 1);
    const tx = e.xs[b] - e.xs[a];
    const tz = e.zs[b] - e.zs[a];
    const l = Math.hypot(tx, tz) || 1;
    const rx = -tz / l;
    const rz = tx / l;
    const y = (e.ys?.[i] ?? 0) + 0.12;
    pos.push(e.xs[i] - rx * half, y, e.zs[i] - rz * half, e.xs[i] + rx * half, y, e.zs[i] + rz * half);
  }
  const idx: number[] = [];
  for (let i = 0; i + 1 < n; i += 1) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const colour = e.surface === "cobbles" ? "#9a8f84" : e.roadClass === "track" ? "#d8c9a0" : "#5d6475";
  const m = new THREE.Mesh(g, toonColor(colour, { thickness: 0 }));
  m.receiveShadow = true;
  return m;
}

/** Rider's-eye view `back` m before (x, z) travelling along (tx, tz), `lat` m to the right of it. */
function riderView(x: number, z: number, tx: number, tz: number, back: number, lat = 0, height = 2.2, pitchDeg = -2): [number, number, number, number, number] {
  const cx = x - tx * back - tz * lat;
  const cz = z - tz * back + tx * lat;
  return [cx, height, cz, (Math.atan2(tx, -tz) * 180) / Math.PI, pitchDeg];
}

function pathFrame(p: PathXZ, s: number) {
  let acc = 0;
  for (let i = 1; i < p.length; i += 1) {
    const d = Math.hypot(p[i].x - p[i - 1].x, p[i].z - p[i - 1].z);
    if (acc + d >= s || i === p.length - 1) {
      const t = d ? Math.min(1, (s - acc) / d) : 0;
      return { x: p[i - 1].x + (p[i].x - p[i - 1].x) * t, z: p[i - 1].z + (p[i].z - p[i - 1].z) * t, tx: (p[i].x - p[i - 1].x) / (d || 1), tz: (p[i].z - p[i - 1].z) / (d || 1) };
    }
    acc += d;
  }
  return { x: 0, z: 0, tx: 0, tz: 1 };
}

export default function SignageDev() {
  const ref = useRef<HTMLDivElement>(null);
  const [info, setInfo] = useState("");
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const el = ref.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    renderer.setSize(el.clientWidth, el.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    el.appendChild(renderer.domElement);
    const post = new ToonPostPipeline(renderer, { quality: "high" });
    post.setSize(el.clientWidth, el.clientHeight);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(PALETTE.skyHorizon);
    scene.fog = new THREE.Fog(PALETTE.skyHorizon, 600, 2600);
    scene.add(new THREE.HemisphereLight(PALETTE.hemiSky, PALETTE.hemiGround, 1.6));
    const sun = new THREE.DirectionalLight(PALETTE.sun, 2.2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -60, right: 60, top: 60, bottom: -60, near: 1, far: 300 });
    scene.add(sun, sun.target);

    // Terrain.
    const ground = new THREE.PlaneGeometry(4000, 4000, 200, 200).rotateX(-Math.PI / 2);
    const gp = ground.attributes.position;
    for (let i = 0; i < gp.count; i += 1) gp.setY(i, heightAt(gp.getX(i), gp.getZ(i)) - 0.05);
    ground.computeVertexNormals();
    const groundMesh = new THREE.Mesh(ground, toonColor(PALETTE.grassLow, { thickness: 0 }));
    groundMesh.receiveShadow = true;
    scene.add(groundMesh);

    const w = fakeWorld();
    for (const e of w.graph.edges) scene.add(roadMesh(e));
    const ctx = { heightAt, seed: 7 };
    const t0 = performance.now();
    const plan = planSignage(w.graph, w.places, { roads: { west: { ref: "D7" }, south: { ref: "D12" }, "east-out": { ref: "N4" }, climb: { ref: "C3" } } });
    const tPlan = performance.now() - t0;
    const builds: KitBuild[] = [buildSignage(ctx, plan)];
    // Route 1: south road → crossroads → the climb (KOM at the hairpin top) with a feed zone on the flat.
    const r1 = pathOf(w.south, w.climb);
    const southLen = lengthOf(pathOf(w.south));
    builds.push(
      buildSegmentFurniture(ctx, {
        path: r1,
        segments: [{ id: "kom", name: "Col de Pommeray", kind: "climb", start: southLen + 120, end: southLen + 560 }],
        feedZones: [{ s: 260, length: 160 }],
      })
    );
    // Route 2: west road → east → out to Port Cadence with a sprint.
    const r2 = pathOf(w.west, w.east, w.eastOut);
    const westLen = lengthOf(pathOf(w.west));
    builds.push(buildSegmentFurniture(ctx, { path: r2, segments: [{ id: "sprint", name: "Pommeray sprint", kind: "sprint", start: westLen + 200, end: westLen + 450 }] }));
    for (const b of builds) scene.add(b.object);
    const t1 = performance.now() - t0;

    // Fly camera.
    const camera = new THREE.PerspectiveCamera(62, el.clientWidth / el.clientHeight, 0.1, 6000);
    let yaw = 0;
    let pitch = 0;
    const setView = (x: number, y: number, z: number, yawDeg: number, pitchDeg: number) => {
      camera.position.set(x, y + heightAt(x, z), z);
      yaw = (yawDeg * Math.PI) / 180;
      pitch = (pitchDeg * Math.PI) / 180;
    };
    // Presets derived from the plan / routes, so they follow the layout.
    const item = (pred: (i: (typeof plan.items)[number]) => boolean) => plan.items.find(pred);
    const toward = (it: { x: number; z: number; heading: number; side: number; offset: number } | undefined, back: number, pitch = -2): [number, number, number, number, number] => {
      if (!it) return [0, 300, 300, 0, -40];
      const tx = -Math.sin(it.heading);
      const tz = -Math.cos(it.heading);
      // Back onto the right-hand lane: the sign stands `offset` to the right of the centreline.
      return riderView(it.x, it.z, tx, tz, back, -it.side * (it.offset - 2), 2.2, pitch);
    };
    const along = (p: PathXZ, s: number, back: number, height = 2.2, pitch = -2) => {
      const f = pathFrame(p, s);
      return riderView(f.x, f.z, f.tx, f.tz, back, 2, height, pitch);
    };
    const views: Record<string, [number, number, number, number, number]> = {
      junction: toward(item((i) => i.kind === "direction" && i.edge === "west"), 30),
      junction2: toward(item((i) => i.kind === "direction" && i.edge === "climb"), 30),
      junction3: toward(item((i) => i.kind === "direction" && i.edge === "south"), 30),
      village: toward(item((i) => i.kind === "place-entry" && i.edge === "west"), 30),
      exit: toward(item((i) => i.kind === "place-exit" && i.edge === "west"), 30),
      climb: toward(item((i) => i.kind === "warning" && i.hazard === "grade" && (i.grade ?? 0) > 0), 30),
      bend: toward(item((i) => i.kind === "warning" && i.hazard === "bend"), 25),
      chevrons: along(r1, southLen + 430, 0),
      cattle: toward(item((i) => i.kind === "warning" && i.hazard === "cattle-grid"), 25),
      level: toward(item((i) => i.kind === "warning" && i.hazard === "level-crossing"), 25),
      cobbles: toward(item((i) => i.kind === "warning" && i.hazard === "cobbles"), 25),
      stone: toward(item((i) => i.kind === "km"), 14, -6),
      kom: along(r1, southLen + 560 - 1010, 25),
      komtop: along(r1, southLen + 560 - 90, 0),
      feed: along(r1, 260, 45),
      sprint: along(r2, westLen + 450 - 120, 0),
      sprinttop: along(r2, westLen + 450 - 45, 0, 2.2, -1),
      feednear: along(r1, 290, 0, 2.2, -4),
      overview: [-300, 500, 700, 30, -40],
    };
    const view = q.get("view")?.split(",").map(Number);
    if (view && view.length === 5) setView(view[0], view[1], view[2], view[3], view[4]);
    else setView(...(views[q.get("v") ?? "junction"] ?? views.junction));
    const keys = new Set<string>();
    const kd = (e: KeyboardEvent) => keys.add(e.code);
    const ku = (e: KeyboardEvent) => keys.delete(e.code);
    let drag: [number, number] | null = null;
    const pd = (e: PointerEvent) => (drag = [e.clientX, e.clientY]);
    const pu = () => (drag = null);
    const pm = (e: PointerEvent) => {
      if (!drag) return;
      yaw += (e.clientX - drag[0]) * 0.004;
      pitch = Math.max(-1.5, Math.min(1.5, pitch - (e.clientY - drag[1]) * 0.004));
      drag = [e.clientX, e.clientY];
    };
    window.addEventListener("keydown", kd);
    window.addEventListener("keyup", ku);
    renderer.domElement.addEventListener("pointerdown", pd);
    window.addEventListener("pointerup", pu);
    window.addEventListener("pointermove", pm);
    const onResize = () => {
      renderer.setSize(el.clientWidth, el.clientHeight);
      post.setSize(el.clientWidth, el.clientHeight);
      camera.aspect = el.clientWidth / el.clientHeight;
      camera.updateProjectionMatrix();
    };
    window.addEventListener("resize", onResize);

    const fwd = new THREE.Vector3();
    const right = new THREE.Vector3();
    let raf = 0;
    let last = performance.now();
    let time = 0;
    let tick = 0;
    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      time += dt;
      // Heading convention: yaw 0 looks north (−z), 90 east (+x).
      fwd.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
      right.set(Math.cos(yaw), 0, Math.sin(yaw));
      const sp = (keys.has("ShiftLeft") || keys.has("ShiftRight") ? 120 : 18) * dt;
      if (keys.has("KeyW") || keys.has("ArrowUp")) camera.position.addScaledVector(fwd, sp);
      if (keys.has("KeyS") || keys.has("ArrowDown")) camera.position.addScaledVector(fwd, -sp);
      if (keys.has("KeyD") || keys.has("ArrowRight")) camera.position.addScaledVector(right, sp);
      if (keys.has("KeyA") || keys.has("ArrowLeft")) camera.position.addScaledVector(right, -sp);
      if (keys.has("KeyE")) camera.position.y += sp;
      if (keys.has("KeyQ")) camera.position.y -= sp;
      camera.lookAt(camera.position.clone().add(fwd));
      sun.position.set(camera.position.x - 40, camera.position.y + 80, camera.position.z + 50);
      sun.target.position.set(camera.position.x + fwd.x * 30, camera.position.y - 10, camera.position.z + fwd.z * 30);
      EVENT_UNIFORMS.uEventTime.value = time;
      CROWD_UNIFORMS.uCrowdTime.value = time;
      CROWD_UNIFORMS.uCrowdCam.value.copy(camera.position);
      for (const b of builds) b.update?.(time, camera.position);
      post.render(scene, camera);
      tick -= dt;
      if (tick <= 0) {
        tick = 0.5;
        const counts: Record<string, number> = {};
        for (const it of plan.items) counts[it.kind] = (counts[it.kind] ?? 0) + 1;
        const st = builds.map((b) => b.stats!);
        setInfo(
          `${Object.entries(counts)
            .map(([k, v]) => `${k} ${v}`)
            .join(" · ")} | signage ${st[0].drawCalls} draws ${st[0].triangles} tris · furniture ${st[1].drawCalls}+${st[2].drawCalls} draws ${st[1].triangles + st[2].triangles} tris | plan ${tPlan.toFixed(1)} ms, build ${t1.toFixed(0)} ms | renderer ${renderer.info.render.calls} calls | cam ${camera.position.x.toFixed(0)},${camera.position.z.toFixed(0)}`
        );
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    (window as unknown as { __signDev?: unknown }).__signDev = {
      setView,
      views,
      camera,
      plan,
      builds,
      scene,
      /** Rider's view `back` m before the first item whose id contains `id`. */
      look: (id: string, back = 12, pitch = -2) => setView(...toward(plan.items.find((i) => i.id.includes(id)), back, pitch)),
    };
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", kd);
      window.removeEventListener("keyup", ku);
      window.removeEventListener("pointerup", pu);
      window.removeEventListener("pointermove", pm);
      window.removeEventListener("resize", onResize);
      for (const b of builds) b.dispose();
      post.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);
  return (
    <div className="fixed inset-0">
      <div ref={ref} className="absolute inset-0" />
      <div className="absolute bottom-2 left-2 right-2 text-[11px] font-mono bg-black/60 text-white px-2 py-1 rounded">{info}</div>
    </div>
  );
}
