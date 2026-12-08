"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { ToonPostPipeline } from "@/game/render/atmosphere/post";
import { createCycleSample, moonDirectionAt, sampleCycle, sunDirectionAt } from "@/game/render/atmosphere/cycle";
import { ATMO_UNIFORMS } from "@/game/render/atmosphere/uniforms";
import { floraMaterial } from "@/game/render/flora";
import { buildSpecies, type SpeciesId } from "@/game/render/flora/species";
import { floraWindUniform } from "@/game/render/flora/wind";
import { createSky } from "@/game/render/sky";
import { setOutline, toonGradient } from "@/game/render/toon";
import { buildBridge, buildFootbridge, buildRiver, buildTowpath, buildWatermill, buildWeir, type BridgeBuild, type BridgeKind } from "@/game/render/mainland/river";
import type { KitBuild } from "@/game/render/mainland/types";
import { WEIR_X, X0, X1, buildTerrainMesh, createValley, riverOffset, riverPath, riverWidth, waterLevelX, zc } from "./valley";

/**
 * River-valley kit showcase. Fly: drag to look, WASD / arrows to move, Q/E
 * down/up, Shift = fast, wheel = speed. Query: `?view=<preset>` or
 * `?cam=x,y,z,yaw,pitch`, `?night=1`, `?t=<seconds>` (freeze the clock).
 * `window.__riverDev.view(name)` / `.night(bool)` for scripted screenshots.
 */

type View = { pos: [number, number, number]; yaw: number; pitch: number };

const BRIDGE_X: Record<BridgeKind, number> = { "stone-arch": 640, "covered-wood": 1560, "iron-truss": -2080 };

function riverNormal(x: number) {
  const d = (zc(x + 0.5) - zc(x - 0.5)) / 1;
  const l = Math.hypot(d, 1);
  // Unit normal pointing to +z-ish (south bank), and the flow tangent.
  return { nx: -d / l, nz: 1 / l, tx: 1 / l, tz: d / l };
}

export default function RiverDev() {
  const ref = useRef<HTMLDivElement>(null);
  const [info, setInfo] = useState("");
  const [night, setNight] = useState(false);
  const api = useRef<{ setNight: (n: boolean) => void; view: (n: string) => void; views: string[]; look: (...a: number[]) => void } | null>(null);
  const [views, setViews] = useState<string[]>([]);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const el = ref.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: false });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    renderer.setSize(el.clientWidth, el.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    el.appendChild(renderer.domElement);
    const post = new ToonPostPipeline(renderer, { quality: "high" });
    post.setSize(el.clientWidth, el.clientHeight);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#bfeaff");
    scene.fog = new THREE.Fog("#c9ecff", 350, 3800);
    const sunDir = new THREE.Vector3(-0.45, 0.72, 0.52).normalize();
    const sky = createSky(sunDir);
    scene.add(sky.mesh);
    const hemi = new THREE.HemisphereLight("#d6efff", "#7fae4a", 1.6);
    const sun = new THREE.DirectionalLight("#fff4d8", 2.2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -90, right: 90, top: 90, bottom: -90, near: 1, far: 700 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.6;
    scene.add(hemi, sun, sun.target);

    // ------------------------------------------------------------- valley
    const t0 = performance.now();
    const valley = createValley(7);
    const { ctx } = valley;
    const terrainMat = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient() });
    setOutline(terrainMat, { thickness: 0 });
    scene.add(buildTerrainMesh(ctx.heightAt, terrainMat));

    const kits: KitBuild[] = [];
    const rp = riverPath();
    const sWeir = rp.sAtX(WEIR_X);
    const clear: { x: number; z: number; r: number }[] = [];
    const bridgeSites = (Object.keys(BRIDGE_X) as BridgeKind[]).map((kind) => {
      const x = BRIDGE_X[kind];
      const n = riverNormal(x);
      const c = { x, z: zc(x) };
      const hs = riverWidth(x) / 2 + (kind === "iron-truss" ? 9 : 7);
      clear.push({ x: c.x, z: c.z, r: hs + 6 });
      return { kind, start: { x: c.x - n.nx * hs, z: c.z - n.nz * hs }, end: { x: c.x + n.nx * hs, z: c.z + n.nz * hs }, n };
    });
    const footX = -1000;
    const fn = riverNormal(footX);
    const fhs = riverWidth(footX) / 2 + 4;
    clear.push({ x: footX, z: zc(footX), r: fhs + 4 });
    const millX = WEIR_X - 30;
    const mn = riverNormal(millX);
    const millOff = -(riverWidth(millX) / 2 + 4.6);
    const millPos = { x: millX + mn.nx * millOff, z: zc(millX) + mn.nz * millOff };
    clear.push({ x: millPos.x, z: millPos.z, r: 14 }, { x: WEIR_X, z: zc(WEIR_X), r: 16 });

    const river = buildRiver(ctx, {
      path: rp.path,
      width: (s) => riverWidth(rp.xAtS(s)),
      level: (s) => waterLevelX(rp.xAtS(s)),
      weirs: [{ s: sWeir, drop: 1.3, length: 3.5 }],
      rapids: [{ s: rp.sAtX(1050), length: 60, strength: 0.65 }],
      clear,
      speed: 0.9,
    });
    kits.push(river);
    for (const w of river.river.weirPlacements()) kits.push(buildWeir(ctx, w));
    kits.push(buildWatermill(ctx, { position: millPos, heading: Math.atan2(mn.tx, mn.tz), wheelSide: "right", waterLevel: waterLevelX(millX) }));

    const bridges: BridgeBuild[] = bridgeSites.map((b) =>
      buildBridge(ctx, {
        kind: b.kind,
        start: b.start,
        end: b.end,
        roadWidth: 6.5,
        riverWidth: riverWidth(BRIDGE_X[b.kind]),
        waterLevel: waterLevelX(BRIDGE_X[b.kind]),
        // Bridges sit on short embankments: the dev approach roads ramp up to them.
        deckY: [ctx.heightAt(b.start.x, b.start.z) + 1.6, ctx.heightAt(b.end.x, b.end.z) + 1.6],
      })
    );
    kits.push(...bridges);
    kits.push(
      buildFootbridge(ctx, {
        start: { x: footX - fn.nx * fhs, z: zc(footX) - fn.nz * fhs },
        end: { x: footX + fn.nx * fhs, z: zc(footX) + fn.nz * fhs },
        waterLevel: waterLevelX(footX),
      })
    );
    const tow = buildTowpath(ctx, valley.towSpec, valley.plan);
    kits.push(tow);
    for (const k of kits) scene.add(k.object);

    // Approach roads that ride each bridge deck (dev-only ribbons).
    scene.add(approachRoads(ctx.heightAt, bridges));
    // Trees around the valley.
    scene.add(trees(ctx.heightAt, bridgeSites.map((b) => b.start)));
    const buildMs = performance.now() - t0;

    // ------------------------------------------------------------- views
    /** Orbit-style preset: look at `tgt` from `dist` m, azimuth relative to the local flow direction, elevation (rad). */
    const orbit = (tx: number, ty: number, tz: number, dist: number, az: number, el: number, flowX = tx): View => {
      const n = riverNormal(flowX);
      const base = Math.atan2(n.tx, n.tz) + az;
      const p: [number, number, number] = [tx - Math.sin(base) * Math.cos(el) * dist, ty + Math.sin(el) * dist, tz - Math.cos(base) * Math.cos(el) * dist];
      p[1] = Math.max(p[1], ctx.heightAt(p[0], p[2]) + 1.6);
      const dx = tx - p[0];
      const dy = ty - p[1];
      const dz = tz - p[2];
      return { pos: p, yaw: Math.atan2(dx, dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) };
    };
    const onRiver = (x: number, lat = 0, dy = 0): [number, number, number] => {
      const n = riverNormal(x);
      const px = x + n.nx * lat;
      const pz = zc(x) + n.nz * lat;
      return [px, waterLevelX(x) + dy, pz];
    };
    const lk = tow.plan.canal!.locks[0];
    const lkP = tow.plan.sample(lk.s);
    const lkC = [lkP.x + lkP.rx * tow.plan.canal!.offset, lk.upper, lkP.z + lkP.rz * tow.plan.canal!.offset] as const;
    const tp = tow.plan.sample(200);
    const deckView = (b: BridgeBuild, t: number, back: number): View => {
      const d = b.deck;
      const sx = Math.sin(d.heading);
      const sz = Math.cos(d.heading);
      const x = d.start.x + sx * (t - back);
      const z = d.start.z + sz * (t - back);
      const y = (d.heightAtXZ(x, z) ?? ctx.heightAt(x, z) + 0.1) + 1.7;
      const ty = d.heightAt(t + 10) + 1.4;
      return { pos: [x, y, z], yaw: d.heading, pitch: Math.atan2(ty - y, back + 10) };
    };
    const boat = tow.boats[Math.min(1, tow.boats.length - 1)];
    const VIEWS: Record<string, View> = {
      overview: orbit(...onRiver(-300), 900, 0.9, 0.42),
      stone: orbit(...onRiver(BRIDGE_X["stone-arch"], 0, 2.5), 36, 1.05, 0.06),
      "stone-deck": deckView(bridges[0], 0, 14),
      covered: orbit(...onRiver(BRIDGE_X["covered-wood"], 0, 3), 50, -1.0, 0.14),
      "covered-in": deckView(bridges[1], 0, 9),
      "truss-deck": deckView(bridges[2], 0, 12),
      truss: orbit(...onRiver(BRIDGE_X["iron-truss"], 0, 4), 62, 1.0, 0.16),
      mill: orbit(millPos.x, waterLevelX(millX) + 3, millPos.z, 34, -0.7, 0.22, millX),
      weir: orbit(...onRiver(WEIR_X, 0, 0), 32, Math.PI + 0.5, 0.3),
      lock: orbit(lkC[0], lkC[1] + 1, lkC[2], 34, 0.8, 0.3, -1000),
      towpath: { pos: [tp.x, ctx.heightAt(tp.x, tp.z) + 1.7, tp.z], yaw: Math.atan2(tp.tx, tp.tz) - 0.15, pitch: -0.06 },
      river: orbit(...onRiver(240, 0, 0), 26, 0.4, 0.12),
      rapids: orbit(...onRiver(1080, 0, 0), 40, Math.PI - 0.4, 0.25),
      footbridge: orbit(...onRiver(footX, 0, 1), 30, 1.3, 0.15),
      ...(boat ? { boat: orbit(boat.x, boat.y + 1, boat.z, 22, 0.9, 0.25, boat.x) } : {}),
    };

    const camera = new THREE.PerspectiveCamera(55, el.clientWidth / el.clientHeight, 0.3, 9000);
    let yaw = 0;
    let pitch = 0;
    const setView = (v: View) => {
      camera.position.set(...v.pos);
      yaw = v.yaw;
      pitch = v.pitch;
    };
    const camQ = q.get("cam");
    if (camQ) {
      const [x, y, z, yw, pt] = camQ.split(",").map(Number);
      setView({ pos: [x, y, z], yaw: yw, pitch: pt });
    } else setView(VIEWS[q.get("view") ?? "stone"] ?? VIEWS.stone);

    // ------------------------------------------------------------- day / night
    const look = createCycleSample();
    const moon = new THREE.Vector3();
    let hour = q.get("night") === "1" ? 22.5 : 12.5;
    const applyHour = () => {
      sampleCycle(hour, look);
      sunDirectionAt(hour, sunDir);
      moonDirectionAt(sunDir, moon);
      const sunIsKey = sunDir.y > -0.04;
      const keyDir = sunIsKey ? sunDir : moon;
      const daylight = THREE.MathUtils.smoothstep(sunDir.y, -0.1, 0.2);
      const nightK = 1 - daylight;
      hemi.color.copy(look.hemiSky);
      hemi.groundColor.copy(look.hemiGround);
      hemi.intensity = look.hemiI;
      sun.color.copy(look.key);
      sun.intensity = look.keyI;
      (scene.background as THREE.Color).copy(look.horizon);
      (scene.fog as THREE.Fog).color.copy(look.fog);
      const su = sky.material.uniforms;
      su.top.value.copy(look.skyTop);
      su.mid.value.copy(look.skyMid);
      su.horizon.value.copy(look.horizon);
      su.sunDir.value.copy(sunDir);
      su.moonDir.value.copy(moon);
      su.night.value = THREE.MathUtils.smoothstep(nightK, 0.3, 0.9);
      ATMO_UNIFORMS.atmoSky.value.copy(look.horizon);
      ATMO_UNIFORMS.atmoKeyDir.value.copy(keyDir);
      ATMO_UNIFORMS.atmoKeyColor.value.copy(look.key).multiplyScalar(sun.intensity * 0.9);
      ATMO_UNIFORMS.atmoGlow.value = 1 + 2.2 * THREE.MathUtils.smoothstep(nightK, 0.15, 0.8);
      const p = post.settings;
      p.exposure = look.exposure;
      p.saturation = look.saturation;
      p.contrast = look.contrast;
      p.lift.copy(look.lift);
      p.gain.copy(look.gain);
      p.bloom = THREE.MathUtils.lerp(0.45, 0.85, nightK);
      p.mistColor.copy(look.fog);
      p.mistDensity = 0.0012;
      p.mistFalloff = 60;
      sun.userData.dir = keyDir.clone();
    };
    applyHour();

    // ------------------------------------------------------------- input
    const keys = new Set<string>();
    let speed = 30;
    let dragging = false;
    let lx = 0;
    let ly = 0;
    const onDown = (e: PointerEvent) => {
      dragging = true;
      lx = e.clientX;
      ly = e.clientY;
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      yaw -= (e.clientX - lx) * 0.004;
      pitch = THREE.MathUtils.clamp(pitch - (e.clientY - ly) * 0.004, -1.5, 1.5);
      lx = e.clientX;
      ly = e.clientY;
    };
    const onUp = () => (dragging = false);
    const onKey = (e: KeyboardEvent) => {
      if (e.type === "keydown") keys.add(e.code);
      else keys.delete(e.code);
    };
    const onWheel = (e: WheelEvent) => {
      speed = THREE.MathUtils.clamp(speed * (e.deltaY > 0 ? 0.85 : 1.18), 2, 600);
    };
    renderer.domElement.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    renderer.domElement.addEventListener("wheel", onWheel, { passive: true });
    const onResize = () => {
      renderer.setSize(el.clientWidth, el.clientHeight);
      post.setSize(el.clientWidth, el.clientHeight);
      camera.aspect = el.clientWidth / el.clientHeight;
      camera.updateProjectionMatrix();
    };
    window.addEventListener("resize", onResize);

    api.current = {
      setNight: (n: boolean) => {
        hour = n ? 22.5 : 12.5;
        applyHour();
      },
      view: (n: string) => VIEWS[n] && setView(VIEWS[n]),
      look: (x: number, y: number, z: number, tx: number, ty: number, tz: number) => {
        const dx = tx - x;
        const dy = ty - y;
        const dz = tz - z;
        setView({ pos: [x, y, z], yaw: Math.atan2(dx, dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) });
      },
      views: Object.keys(VIEWS),
    };
    setViews(Object.keys(VIEWS));
    setNight(q.get("night") === "1");
    (window as unknown as { __riverDev: unknown }).__riverDev = {
      ...api.current,
      night: api.current.setNight,
      camera,
      kits,
      stats: () => kits.map((k) => k.stats),
      info: () => renderer.info.render,
    };

    // ------------------------------------------------------------- loop
    const frozen = q.get("t");
    let time = frozen ? Number(frozen) : 0;
    let last = performance.now();
    let raf = 0;
    let tick = 0;
    const fwd = new THREE.Vector3();
    const right = new THREE.Vector3();
    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (!frozen) time += dt;
      // Fly.
      const fast = keys.has("ShiftLeft") || keys.has("ShiftRight") ? 5 : 1;
      fwd.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
      right.set(-Math.cos(yaw), 0, Math.sin(yaw));
      const v = speed * fast * dt;
      if (keys.has("KeyW") || keys.has("ArrowUp")) camera.position.addScaledVector(fwd, v);
      if (keys.has("KeyS") || keys.has("ArrowDown")) camera.position.addScaledVector(fwd, -v);
      if (keys.has("KeyD") || keys.has("ArrowRight")) camera.position.addScaledVector(right, v);
      if (keys.has("KeyA") || keys.has("ArrowLeft")) camera.position.addScaledVector(right, -v);
      if (keys.has("KeyE")) camera.position.y += v;
      if (keys.has("KeyQ")) camera.position.y -= v;
      camera.lookAt(camera.position.clone().add(fwd));
      // Shadow camera follows the view.
      const kd = (sun.userData.dir as THREE.Vector3) ?? sunDir;
      sun.target.position.copy(camera.position).addScaledVector(fwd.setY(0).normalize(), 40);
      sun.position.copy(sun.target.position).addScaledVector(kd, 300);
      sun.target.updateMatrixWorld();
      sky.mesh.position.copy(camera.position);
      sky.material.uniforms.time.value = time;
      floraWindUniform.value.set(0.8, 0.45, 0.6, time);
      ATMO_UNIFORMS.atmoTime.value = time;
      for (const k of kits) k.update?.(time, camera.position);
      post.render(scene, camera);
      tick -= dt;
      if (tick <= 0) {
        tick = 0.5;
        const r = renderer.info.render;
        const p = camera.position;
        setInfo(
          `${r.calls} calls · ${(r.triangles / 1000).toFixed(0)}k tris · build ${buildMs.toFixed(0)} ms · cam ${p.x.toFixed(0)},${p.y.toFixed(0)},${p.z.toFixed(0)},${yaw.toFixed(2)},${pitch.toFixed(2)}`
        );
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      renderer.domElement.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      window.removeEventListener("resize", onResize);
      for (const k of kits) k.dispose();
      post.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  useEffect(() => {
    api.current?.setNight(night);
  }, [night]);

  const btn = "px-2 py-1 rounded text-xs font-bold";
  return (
    <div className="fixed inset-0 bg-black">
      <div ref={ref} className="absolute inset-0" />
      <div className="absolute top-2 left-2 p-3 rounded-xl bg-black/65 text-white space-y-2 w-[22rem] text-xs">
        <div className="font-bold">Mainland · river valley kit</div>
        <div className="flex flex-wrap gap-1">
          {views.map((v) => (
            <button key={v} className={`${btn} bg-white/10 hover:bg-white/25`} onClick={() => api.current?.view(v)}>
              {v}
            </button>
          ))}
        </div>
        <button className={`${btn} ${night ? "bg-indigo-400 text-black" : "bg-amber-300 text-black"}`} onClick={() => setNight(!night)}>
          {night ? "night" : "day"}
        </button>
        <div className="text-white/60">drag = look · WASD/arrows = fly · Q/E = down/up · Shift = fast · wheel = speed</div>
        <div className="text-white/70 tabular-nums">{info}</div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function approachRoads(heightAt: (x: number, z: number) => number, bridges: BridgeBuild[]) {
  const pos: number[] = [];
  const col: number[] = [];
  const asphalt = new THREE.Color("#646a78");
  const line = new THREE.Color("#f4f1e8");
  const push = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, k: THREE.Color) => {
    for (const p of [a, b, c, a, c, d]) {
      pos.push(p.x, p.y, p.z);
      col.push(k.r, k.g, k.b);
    }
  };
  for (const br of bridges) {
    const d = br.deck;
    const tx = Math.sin(d.heading);
    const tz = Math.cos(d.heading);
    for (const [origin, dir, y0] of [
      [d.start, -1, d.start.y],
      [d.end, 1, d.end.y],
    ] as const) {
      const pts: THREE.Vector3[] = [];
      for (let t = 0; t <= 260; t += 2) {
        const x = origin.x + tx * dir * t;
        const z = origin.z + tz * dir * t;
        const h = heightAt(x, z) + 0.12;
        const k = Math.min(1, t / 70);
        pts.push(new THREE.Vector3(x, y0 + (h - y0) * k * k * (3 - 2 * k), z));
      }
      const W = d.width / 2;
      const rx = -tz * dir;
      const rz = tx * dir;
      for (let i = 0; i < pts.length - 1; i += 1) {
        const a = pts[i];
        const b = pts[i + 1];
        const off = (p: THREE.Vector3, w: number, lift = 0) => new THREE.Vector3(p.x + rx * w, p.y + lift, p.z + rz * w);
        push(off(a, -W), off(b, -W), off(b, W), off(a, W), asphalt);
        for (const e of [-W + 0.3, W - 0.45]) push(off(a, e, 0.01), off(b, e, 0.01), off(b, e + 0.15, 0.01), off(a, e + 0.15, 0.01), line);
        // Gravel shoulders.
        push(off(a, W), off(b, W), off(b, W + 1.2, -0.4), off(a, W + 1.2, -0.4), new THREE.Color("#d9c9a3"));
        push(off(a, -W - 1.2, -0.4), off(b, -W - 1.2, -0.4), off(b, -W), off(a, -W), new THREE.Color("#d9c9a3"));
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  const m = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient(), side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  setOutline(m, { thickness: 0 });
  const mesh = new THREE.Mesh(g, m);
  mesh.receiveShadow = true;
  return mesh;
}

function trees(heightAt: (x: number, z: number) => number, avoid: { x: number; z: number }[]) {
  const group = new THREE.Group();
  let seed = 1234;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const kinds: SpeciesId[] = ["broadleaf", "broadleaf", "birch", "pine", "apple", "bush"];
  const lists = new Map<SpeciesId, THREE.Matrix4[]>();
  for (let i = 0; i < 2600; i += 1) {
    const x = X0 + rnd() * (X1 - X0);
    const off = (rnd() - 0.5) * 2200;
    const z = zc(x) + off;
    const d = Math.abs(riverOffset(x, z));
    if (d < 32) continue;
    if (off < -20 && off > -70 && x > -1700 && x < -380) continue; // towpath / canal
    if (avoid.some((a) => Math.abs((x - a.x) * 1) < 14 && Math.abs(z - a.z) < 280)) continue;
    // Clumps: keep where a low-frequency field is high.
    const field = Math.sin(x / 140 + 1.1) * Math.sin(z / 120 - 0.4) + Math.sin(x / 61 - z / 77) * 0.5;
    if (field < 0.25 && rnd() > 0.15) continue;
    const kind = d > 400 && rnd() < 0.5 ? "pine" : kinds[Math.floor(rnd() * kinds.length)];
    const s = 0.8 + rnd() * 0.5;
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, heightAt(x, z) - 0.1, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6.28), new THREE.Vector3(s, s, s));
    (lists.get(kind) ?? lists.set(kind, []).get(kind)!).push(m);
  }
  for (const [kind, ms] of lists) {
    const sp = buildSpecies(kind);
    const mesh = new THREE.InstancedMesh(sp.hi, floraMaterial(sp.material), ms.length);
    ms.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.castShadow = sp.shadow;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return group;
}
