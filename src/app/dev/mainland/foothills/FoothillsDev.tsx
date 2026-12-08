"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { ToonPostPipeline } from "@/game/render/atmosphere/post";
import { ATMO_UNIFORMS } from "@/game/render/atmosphere/uniforms";
import { createCycleSample, sampleCycle, sunDirectionAt, moonDirectionAt } from "@/game/render/atmosphere/cycle";
import { floraWindUniform } from "@/game/render/flora/wind";
import type { KitBuild } from "@/game/render/mainland/types";
import { createSites, createTerrain, fakeHeight, roadRibbon, ROAD, WINERY_LOOP } from "./scene";

/**
 * Foothills kit showcase on a fabricated hillside. Fly camera: drag to look,
 * WASD / arrows to move, Q/E down/up, Shift = fast. Query params:
 *  - view=vineyard|winery|viaduct|portal|track|windfarm|lava|springs
 *  - hour=22 (time of day), night=1
 *  - only=vineyard,winery (build a subset)
 *  - cam=x,y,z,tx,ty,tz (explicit camera)
 *  - t=12 (freeze animation time)
 */
export default function FoothillsDev() {
  const ref = useRef<HTMLDivElement>(null);
  const [hour, setHour] = useState<number | null>(null);
  const [stats, setStats] = useState<string[]>([]);
  const [info, setInfo] = useState("");
  const api = useRef<{ goto(id: string): void; hour(h: number): void } | null>(null);
  const [siteIds, setSiteIds] = useState<{ id: string; label: string }[]>([]);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const el = ref.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    renderer.setSize(el.clientWidth, el.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    el.appendChild(renderer.domElement);
    const post = new ToonPostPipeline(renderer, { quality: "high" });

    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog("#c9ecff", 350, 3800);
    scene.background = new THREE.Color("#bfeaff");
    const hemi = new THREE.HemisphereLight("#d6efff", "#7fae4a", 1.6);
    scene.add(hemi);
    const key = new THREE.DirectionalLight("#fff4d8", 2.2);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -160, right: 160, top: 160, bottom: -160, near: 1, far: 900 });
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.4;
    scene.add(key, key.target);

    scene.add(createTerrain());
    scene.add(roadRibbon(ROAD, 6));
    scene.add(roadRibbon(WINERY_LOOP, 6));

    const only = q.get("only")?.split(",");
    const sites = createSites().filter((s) => !only || only.includes(s.id));
    setSiteIds(sites.map((s) => ({ id: s.id, label: s.label })));
    const builds: { id: string; b: KitBuild }[] = [];
    const lines: string[] = [];
    for (const s of sites) {
      try {
        const t0 = performance.now();
        const b = s.build();
        scene.add(b.object);
        builds.push({ id: s.id, b });
        lines.push(`${s.label}: ${b.stats?.drawCalls ?? "?"} draws · ${((b.stats?.triangles ?? 0) / 1000).toFixed(1)}k tris · ${(performance.now() - t0).toFixed(0)} ms`);
      } catch (e) {
        console.error(s.id, e);
        lines.push(`${s.label}: ERROR ${(e as Error).message}`);
      }
    }
    setStats(lines);

    const camera = new THREE.PerspectiveCamera(62, el.clientWidth / el.clientHeight, 0.1, 12000);
    let yaw = 0;
    let pitch = 0;
    const lookAt = (x: number, y: number, z: number, tx: number, ty: number, tz: number) => {
      camera.position.set(x, y, z);
      const d = new THREE.Vector3(tx - x, ty - y, tz - z).normalize();
      yaw = Math.atan2(-d.x, -d.z);
      pitch = Math.asin(d.y);
    };
    const goto = (id: string) => {
      const s = sites.find((v) => v.id === id) ?? createSites().find((v) => v.id === id);
      if (s) lookAt(...s.view);
    };
    const camQ = q.get("cam")?.split(",").map(Number);
    if (camQ && camQ.length === 6) lookAt(camQ[0], camQ[1], camQ[2], camQ[3], camQ[4], camQ[5]);
    else goto(q.get("view") ?? "vineyard");

    // Day / night.
    const look = createCycleSample();
    const sunDir = new THREE.Vector3();
    const moonDir = new THREE.Vector3();
    let currentHour = Number(q.get("hour") ?? (q.get("night") === "1" ? 22.5 : 12.5));
    const applyHour = (h: number) => {
      currentHour = h;
      sampleCycle(h, look);
      sunDirectionAt(h, sunDir);
      const night = 1 - THREE.MathUtils.smoothstep(sunDir.y, -0.12, 0.08);
      const keyDir = night > 0.5 ? moonDirectionAt(sunDir, moonDir) : sunDir;
      key.color.copy(look.key);
      key.intensity = look.keyI;
      key.userData.dir = keyDir.clone();
      hemi.color.copy(look.hemiSky);
      hemi.groundColor.copy(look.hemiGround);
      hemi.intensity = look.hemiI;
      (scene.fog as THREE.Fog).color.copy(look.fog);
      (scene.background as THREE.Color).copy(look.horizon);
      const U = ATMO_UNIFORMS;
      U.atmoKeyDir.value.copy(keyDir);
      U.atmoKeyColor.value.copy(look.key).multiplyScalar(look.keyI * 0.9);
      U.atmoSky.value.copy(look.horizon);
      U.atmoGlow.value = 1 + 2.2 * THREE.MathUtils.smoothstep(night, 0.15, 0.8);
      U.atmoCloud.value.set(0, 0, 0.25, 0.25 * (1 - night));
      const p = post.settings;
      p.exposure = look.exposure;
      p.saturation = look.saturation;
      p.contrast = look.contrast;
      p.lift.copy(look.lift);
      p.gain.copy(look.gain);
      p.bloom = 0.45 + 0.4 * night;
      p.mistColor.copy(look.fog);
      p.mistDensity = 0.0012;
      p.mistBase = -60;
      setHour(h);
    };
    applyHour(currentHour);
    api.current = { goto, hour: applyHour };

    // Fly controls.
    const keys = new Set<string>();
    const kd = (e: KeyboardEvent) => keys.add(e.code);
    const ku = (e: KeyboardEvent) => keys.delete(e.code);
    let drag: { x: number; y: number } | null = null;
    const pd = (e: PointerEvent) => (drag = { x: e.clientX, y: e.clientY });
    const pm = (e: PointerEvent) => {
      if (!drag) return;
      yaw -= (e.clientX - drag.x) * 0.004;
      pitch = Math.max(-1.5, Math.min(1.5, pitch - (e.clientY - drag.y) * 0.004));
      drag = { x: e.clientX, y: e.clientY };
    };
    const pu = () => (drag = null);
    window.addEventListener("keydown", kd);
    window.addEventListener("keyup", ku);
    renderer.domElement.addEventListener("pointerdown", pd);
    window.addEventListener("pointermove", pm);
    window.addEventListener("pointerup", pu);
    const onResize = () => {
      renderer.setSize(el.clientWidth, el.clientHeight);
      camera.aspect = el.clientWidth / el.clientHeight;
      camera.updateProjectionMatrix();
    };
    window.addEventListener("resize", onResize);

    const frozen = q.get("t");
    let raf = 0;
    const start = performance.now();
    let lastT = 0;
    let infoAcc = 0;
    const fwd = new THREE.Vector3();
    const right = new THREE.Vector3();
    const loop = () => {
      const t = frozen ? Number(frozen) : (performance.now() - start) / 1000;
      const dt = Math.min(0.1, Math.max(0, t - lastT));
      lastT = t;
      const speed = (keys.has("ShiftLeft") || keys.has("ShiftRight") ? 160 : 35) * dt;
      camera.rotation.set(pitch, yaw, 0, "YXZ");
      camera.getWorldDirection(fwd);
      right.crossVectors(fwd, camera.up).normalize();
      if (keys.has("KeyW") || keys.has("ArrowUp")) camera.position.addScaledVector(fwd, speed);
      if (keys.has("KeyS") || keys.has("ArrowDown")) camera.position.addScaledVector(fwd, -speed);
      if (keys.has("KeyD") || keys.has("ArrowRight")) camera.position.addScaledVector(right, speed);
      if (keys.has("KeyA") || keys.has("ArrowLeft")) camera.position.addScaledVector(right, -speed);
      if (keys.has("KeyE")) camera.position.y += speed;
      if (keys.has("KeyQ")) camera.position.y -= speed;
      camera.position.y = Math.max(camera.position.y, fakeHeight(camera.position.x, camera.position.z) + 1.5);
      camera.updateMatrixWorld();

      // Shadow frustum follows the view.
      const target = camera.position.clone().addScaledVector(fwd, 90);
      key.target.position.copy(target);
      key.position.copy(target).addScaledVector(key.userData.dir as THREE.Vector3, 400);
      key.target.updateMatrixWorld();

      floraWindUniform.value.set(0.8, 0.45, 0.6, t);
      ATMO_UNIFORMS.atmoTime.value = t;
      for (const { b } of builds) b.update?.(t, camera.position);
      post.render(scene, camera);
      infoAcc += dt;
      if (infoAcc > 0.5) {
        infoAcc = 0;
        const i = renderer.info.render;
        const p = camera.position;
        setInfo(`${i.calls} calls · ${(i.triangles / 1000).toFixed(0)}k tris · cam ${p.x.toFixed(0)},${p.y.toFixed(0)},${p.z.toFixed(0)}`);
      }
      raf = requestAnimationFrame(loop);
    };
    loop();
    (window as unknown as { __foothills: unknown }).__foothills = { camera, scene, builds, goto, applyHour, lookAt, post, renderer };
    post.settings.debug = Number(q.get("debug") ?? 0);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", kd);
      window.removeEventListener("keyup", ku);
      window.removeEventListener("pointermove", pm);
      window.removeEventListener("pointerup", pu);
      window.removeEventListener("resize", onResize);
      for (const { b } of builds) b.dispose();
      ATMO_UNIFORMS.atmoGlow.value = 1;
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  const btn = "px-2 py-1 rounded text-xs font-bold bg-white/10 hover:bg-white/25";
  return (
    <div className="fixed inset-0 bg-black select-none">
      <div ref={ref} className="absolute inset-0" />
      <div className="absolute top-2 left-2 p-3 rounded-xl bg-black/65 text-white space-y-2 w-96 text-xs">
        <div className="font-bold">Foothills kit · Mount Ashcrown</div>
        <div className="flex flex-wrap gap-1">
          {siteIds.map((s) => (
            <button key={s.id} className={btn} onClick={() => api.current?.goto(s.id)}>
              {s.label}
            </button>
          ))}
        </div>
        <div className="flex gap-1 items-center">
          <button className={btn} onClick={() => api.current?.hour(12.5)}>
            Day
          </button>
          <button className={btn} onClick={() => api.current?.hour(19.2)}>
            Dusk
          </button>
          <button className={btn} onClick={() => api.current?.hour(22.5)}>
            Night
          </button>
          <span className="text-white/60">{hour?.toFixed(1)}h</span>
        </div>
        <div className="text-white/70 space-y-0.5">
          {stats.map((s) => (
            <div key={s}>{s}</div>
          ))}
        </div>
        <div className="text-white/50 tabular-nums">{info}</div>
        <div className="text-white/40">drag = look · WASD = fly · Q/E = down/up · Shift = fast</div>
      </div>
    </div>
  );
}
