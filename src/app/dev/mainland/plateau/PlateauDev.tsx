"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { ToonPostPipeline } from "@/game/render/atmosphere/post";
import { ATMO_UNIFORMS } from "@/game/render/atmosphere/uniforms";
import { createCycleSample, sampleCycle, sunDirectionAt } from "@/game/render/atmosphere/cycle";
import { tickPropTime } from "@/game/render/props/kit";
import type { KitBuild, SiteContext } from "@/game/render/mainland/types";
import {
  buildAirfield,
  buildFieldDressing,
  buildLevelCrossing,
  buildStadium,
  buildStradeDressing,
  buildVillage,
  stradeRibbonGeometry,
  stradeRoadMaterial,
} from "@/game/render/mainland/plateau";
import { SITES, asphaltRibbon, heightAt, smoothPath, terrainMesh } from "./fakeWorld";

type View = { x: number; y: number; z: number; yaw: number; pitch: number };

/** Camera presets per site: eye (x, height above ground, z) → look-at (x, height above ground, z). */
const PRESETS: Record<string, [number, number, number, number, number, number]> = {
  strade: [-560, 40, -200, -760, 0, -300],
  village: [-180, 35, 200, -255, 0, 130],
  villages: [100, 220, 750, 150, 0, 330],
  provencal: [200, 30, 490, 140, 0, 420],
  flemish: [570, 30, 400, 500, 0, 330],
  airfield: [380, 40, -330, 470, 0, -440],
  "airfield-strip": [255, 3, -523, 520, 0, -483],
  "airfield-hangar": [400, 9, -525, 445, 2, -450],
  crossing: [-650, 25, 560, -702, 0, 500],
  stadium: [760, 140, 640, 1000, 0, 480],
  "stadium-in": [1000, 45, 420, 1000, 0, 520],
  "stadium-finish": [1030, 4, 462, 1000, 5, 444],
  "stadium-tunnel": [870, 6, 474, 925, 2, 480],
  lavender: [-600, 6, -230, -540, 0, -140],
  distillery: [-445, 7, -135, -470, 1, -110],
  sunflower: [20, 8, 130, 90, 0, 210],
  hay: [560, 15, -20, 650, 0, 60],
};

/** On-road presets along the strade (arc length eye → target). */
const ROAD_PRESETS: Record<string, ["strade" | "villageRoad" | "crossingRoad", number, number, number]> = {
  "strade-low": ["strade", 380, 2.2, 440],
  "strade-sector": ["strade", 20, 2.2, 75],
  "tuscan-road": ["villageRoad", 330, 2.4, 420],
  "provencal-road": ["villageRoad", 790, 2.4, 860],
  "flemish-road": ["villageRoad", 1180, 2.4, 1240],
  "crossing-road": ["crossingRoad", 280, 2.4, 380],
};
const ROADS = { strade: smoothPath(SITES.strade), villageRoad: smoothPath(SITES.villageRoad), crossingRoad: smoothPath(SITES.crossingRoad) };

function presetView(k: string): View {
  if (ROAD_PRESETS[k]) {
    const [road, s0, h, s1] = ROAD_PRESETS[k];
    const pts = ROADS[road];
    const a = pts[Math.min(pts.length - 1, Math.round(s0 / 4))];
    const b = pts[Math.min(pts.length - 1, Math.round(s1 / 4))];
    const y = heightAt(a.x, a.z) + h;
    const ty = heightAt(b.x, b.z) + 1;
    return { x: a.x, y, z: a.z, yaw: Math.atan2(-(b.x - a.x), -(b.z - a.z)), pitch: Math.atan2(ty - y, Math.hypot(b.x - a.x, b.z - a.z)) };
  }
  const [x, h, z, tx, th, tz] = PRESETS[k] ?? PRESETS.strade;
  const y = heightAt(x, z) + h;
  const ty = heightAt(tx, tz) + th;
  const dx = tx - x;
  const dy = ty - y;
  const dz = tz - z;
  return { x, y, z, yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) };
}

export default function PlateauDev() {
  const ref = useRef<HTMLDivElement>(null);
  const api = useRef<{ setView: (v: View) => void; setHour: (h: number) => void } | null>(null);
  const [info, setInfo] = useState("");
  const [hour, setHour] = useState(13);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const el = ref.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    renderer.setSize(el.clientWidth, el.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    el.appendChild(renderer.domElement);
    const post = new ToonPostPipeline(renderer, { quality: "high" });
    const scene = new THREE.Scene();
    scene.background = new THREE.Color();
    scene.fog = new THREE.Fog("#c9ecff", 900, 3200);
    const hemi = new THREE.HemisphereLight();
    scene.add(hemi);
    const sun = new THREE.DirectionalLight();
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    Object.assign(sun.shadow.camera, { left: -220, right: 220, top: 220, bottom: -220, near: 1, far: 1400 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.05;
    scene.add(sun, sun.target);

    scene.add(terrainMesh());
    const ctx = (seed: number): SiteContext => ({ heightAt, seed });
    const kits: { name: string; build: KitBuild }[] = [];
    const add = (name: string, make: () => KitBuild) => {
      try {
        const b = make();
        scene.add(b.object);
        kits.push({ name, build: b });
      } catch (e) {
        console.error(`kit ${name} failed`, e);
      }
    };

    // Strade sector: white gravel ribbon + dressing.
    const strade = smoothPath(SITES.strade);
    const stradeMesh = new THREE.Mesh(stradeRibbonGeometry(strade, { roadWidth: 4.6, heightAt }), stradeRoadMaterial({ roadWidth: 4.6, anisotropy: renderer.capabilities.getMaxAnisotropy() }));
    stradeMesh.receiveShadow = true;
    scene.add(stradeMesh);
    add("strade", () =>
      buildStradeDressing(ctx(11), {
        path: strade,
        roadWidth: 4.6,
        sectors: [
          { name: "Monte Sante Marie", stars: 5, start: 60, end: 520, number: 8 },
          { name: "Colle Pinzuto", stars: 3, start: 640, end: 900, number: 9 },
        ],
      })
    );

    // Village chain on an asphalt road.
    const villageRoad = smoothPath(SITES.villageRoad);
    scene.add(asphaltRibbon(villageRoad, 6.5));
    SITES.villages.forEach((v, i) => add(`village:${v.style}`, () => buildVillage(ctx(100 + i), { centre: v, roadPath: villageRoad, style: v.style, roadWidth: 6.5 })));

    // Airfield beside its road.
    scene.add(asphaltRibbon(smoothPath(SITES.airfieldRoad), 6));
    add("airfield", () => buildAirfield(ctx(7), { strip: SITES.airfield, roadSide: 1, roadOffset: 95 }));

    // Level crossing.
    const crossingRoad = smoothPath(SITES.crossingRoad);
    scene.add(asphaltRibbon(crossingRoad, 6));
    add("crossing", () => buildLevelCrossing(ctx(21), { position: SITES.crossing, roadHeading: Math.atan2(4, 220), railHeading: SITES.railHeading, roadWidth: 6 }));

    // Stadium + city road.
    scene.add(asphaltRibbon(smoothPath(SITES.cityRoad), 8));
    add("stadium", () => buildStadium(ctx(31), { centre: SITES.stadium, heading: SITES.stadiumHeading, entranceFrom: SITES.cityRoad[SITES.cityRoad.length - 1] }));

    // Field dressing: lavender + sunflowers, bales, hives, distillery.
    add("fields", () =>
      buildFieldDressing(ctx(41), {
        fields: [
          { kind: "lavender", centre: { x: -560, z: -150 }, size: [150, 110], heading: 0.3 },
          { kind: "sunflower", centre: { x: 80, z: 200 }, size: [140, 120], heading: -0.4 },
          { kind: "hay", centre: { x: 650, z: 60 }, size: [180, 160], heading: 0.2 },
        ],
        hives: [{ x: -470, z: -60 }],
        distillery: { x: -470, z: -110, heading: 0.4 },
      })
    );

    const camera = new THREE.PerspectiveCamera(55, el.clientWidth / el.clientHeight, 0.5, 5000);
    const view: View = presetView(q.get("site") ?? "strade");
    const vq = q.get("view");
    if (vq) {
      const [x, y, z, yaw, pitch] = vq.split(",").map(Number);
      Object.assign(view, { x, y, z, yaw, pitch });
    }
    const applyView = () => {
      camera.position.set(view.x, view.y, view.z);
      camera.rotation.set(view.pitch, view.yaw, 0, "YXZ");
    };
    applyView();

    // Day / night.
    const look = createCycleSample();
    const sunDir = new THREE.Vector3();
    let currentHour = Number(q.get("t") ?? (q.get("night") === "1" ? 22.5 : 13));
    const applyHour = (h: number) => {
      currentHour = h;
      sampleCycle(h, look);
      (scene.background as THREE.Color).copy(look.horizon);
      (scene.fog as THREE.Fog).color.copy(look.fog);
      hemi.color.copy(look.hemiSky);
      hemi.groundColor.copy(look.hemiGround);
      hemi.intensity = look.hemiI;
      sunDirectionAt(h, sunDir);
      const night = sunDir.y < 0.05;
      if (night) sunDir.set(0.35, 0.8, 0.45).normalize();
      sun.color.copy(look.key);
      sun.intensity = look.keyI;
      const nightK = THREE.MathUtils.clamp((0.12 - sunDirectionAt(h, new THREE.Vector3()).y) / 0.25, 0, 1);
      ATMO_UNIFORMS.atmoGlow.value = 1 + 2.2 * THREE.MathUtils.smoothstep(nightK, 0.15, 0.8);
      ATMO_UNIFORMS.atmoKeyDir.value.copy(sunDir);
      const p = post.settings;
      p.exposure = look.exposure;
      p.saturation = look.saturation;
      p.contrast = look.contrast;
      p.lift.copy(look.lift);
      p.gain.copy(look.gain);
      p.bloom = 0.45 + 0.4 * nightK;
    };
    applyHour(currentHour);
    setHour(currentHour);

    // Fly controls: drag to look, WASD / arrows to move, Q/E down/up, Shift = fast.
    const keys = new Set<string>();
    const onKey = (e: KeyboardEvent) => {
      if (e.type === "keydown") keys.add(e.key.toLowerCase());
      else keys.delete(e.key.toLowerCase());
    };
    let drag: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => (drag = { x: e.clientX, y: e.clientY });
    const onUp = () => (drag = null);
    const onMove = (e: PointerEvent) => {
      if (!drag) return;
      view.yaw -= (e.clientX - drag.x) * 0.004;
      view.pitch = THREE.MathUtils.clamp(view.pitch - (e.clientY - drag.y) * 0.004, -1.5, 1.5);
      drag = { x: e.clientX, y: e.clientY };
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    renderer.domElement.addEventListener("pointerdown", onDown);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointermove", onMove);
    const onResize = () => {
      renderer.setSize(el.clientWidth, el.clientHeight);
      camera.aspect = el.clientWidth / el.clientHeight;
      camera.updateProjectionMatrix();
    };
    window.addEventListener("resize", onResize);

    api.current = {
      setView: (v) => {
        Object.assign(view, v);
        applyView();
      },
      setHour: (h) => applyHour(h),
    };
    let frozen: number | null = q.get("time") ? Number(q.get("time")) : null;
    (window as unknown as { __plateauDev?: unknown }).__plateauDev = {
      setView: api.current.setView,
      setHour: applyHour,
      setTime: (t: number | null) => (frozen = t),
      kits: () => kits.map((k) => ({ name: k.name, ...k.build.stats })),
      camera,
      renderer,
      scene,
    };

    const fwd = new THREE.Vector3();
    const right = new THREE.Vector3();
    let raf = 0;
    let last = performance.now();
    let time = 0;
    let tick = 0;
    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      time = frozen ?? time + dt;
      const speed = (keys.has("shift") ? 160 : 40) * dt;
      fwd.set(-Math.sin(view.yaw) * Math.cos(view.pitch), Math.sin(view.pitch), -Math.cos(view.yaw) * Math.cos(view.pitch));
      right.set(Math.cos(view.yaw), 0, -Math.sin(view.yaw));
      const mv = (k: string[], v: THREE.Vector3, s: number) => {
        if (k.some((kk) => keys.has(kk))) {
          view.x += v.x * s;
          view.y += v.y * s;
          view.z += v.z * s;
        }
      };
      mv(["w", "arrowup"], fwd, speed);
      mv(["s", "arrowdown"], fwd, -speed);
      mv(["d", "arrowright"], right, speed);
      mv(["a", "arrowleft"], right, -speed);
      if (keys.has("e")) view.y += speed;
      if (keys.has("q")) view.y -= speed;
      view.y = Math.max(view.y, heightAt(view.x, view.z) + 1.5);
      applyView();
      // Shadow frustum follows the point ~120 m in front of the camera.
      const focus = camera.position.clone().addScaledVector(fwd.setY(0).normalize(), 120);
      sun.target.position.copy(focus);
      sun.position.copy(focus).addScaledVector(sunDir, 600);
      tickPropTime(time);
      ATMO_UNIFORMS.atmoTime.value = time;
      for (const k of kits) k.build.update?.(time, camera.position);
      post.render(scene, camera);
      tick -= dt;
      if (tick <= 0) {
        tick = 0.5;
        const i = renderer.info.render;
        setInfo(
          `${i.calls} calls · ${(i.triangles / 1000).toFixed(0)}k tris · ${currentHour.toFixed(1)}h  |  ` +
            kits.map((k) => `${k.name} ${k.build.stats?.drawCalls ?? "?"}dc/${((k.build.stats?.triangles ?? 0) / 1000).toFixed(1)}k`).join(" · ")
        );
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("resize", onResize);
      for (const k of kits) k.build.dispose();
      post.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  const btn = "px-2 py-1 rounded text-xs font-bold bg-black/60 text-white hover:bg-black/80";
  return (
    <div className="fixed inset-0 bg-black">
      <div ref={ref} className="absolute inset-0" />
      <div className="absolute top-2 left-2 flex flex-wrap gap-1 max-w-[70vw]">
        {[...Object.keys(PRESETS), ...Object.keys(ROAD_PRESETS)].map((k) => (
          <button key={k} className={btn} onClick={() => api.current?.setView(presetView(k))}>
            {k}
          </button>
        ))}
        <button
          className={`${btn} !bg-indigo-700`}
          onClick={() => {
            const h = hour > 6 && hour < 20 ? 22.5 : 13;
            setHour(h);
            api.current?.setHour(h);
          }}
        >
          {hour > 6 && hour < 20 ? "night" : "day"}
        </button>
        <input
          type="range"
          min={0}
          max={24}
          step={0.1}
          value={hour}
          onChange={(e) => {
            const h = Number(e.target.value);
            setHour(h);
            api.current?.setHour(h);
          }}
        />
      </div>
      <div className="absolute bottom-2 left-2 right-2 text-[11px] font-mono bg-black/60 text-white px-2 py-1 rounded">
        {info} <span className="text-white/50">· drag = look · WASD/QE = fly · shift = fast</span>
      </div>
    </div>
  );
}
