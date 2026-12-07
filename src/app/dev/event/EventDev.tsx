"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { GameEvent } from "@/game/core/events";
import { wrap } from "@/game/core/math";
import { createRiderState, type RiderProfile } from "@/game/core/types";
import { getWorld } from "@/game/world/island";
import { ToonPostPipeline } from "@/game/render/atmosphere/post";
import { AD_BRANDS, getAdStats, type AdFormat } from "@/game/render/ads";
import { drawCreative } from "@/game/render/ads/placeholder";
import { createEnvironmentState } from "@/game/render/environment";
import { createEventSystems } from "@/game/render/event";
import { eventLayout } from "@/game/render/event/layout";
import { PALETTE } from "@/game/render/palette";
import { RiderView } from "@/game/render/riderModel";
import { createRoad } from "@/game/render/road";
import type { FrameContext, RiderSnapshot, WorldSystem } from "@/game/render/systems";
import { createTerrain } from "@/game/render/terrain";

type Spot = "steep" | "summit" | "sprint" | "cafe" | "hairpin";
const SPOTS: Spot[] = ["steep", "summit", "sprint", "cafe", "hairpin"];

function spotDistance(spot: Spot) {
  const world = getWorld();
  const layout = eventLayout(world, world.route);
  const E = layout.kom?.end ?? 0;
  switch (spot) {
    case "steep":
      return E - 560;
    case "summit":
      return E - 40;
    case "sprint":
      return (layout.sprint?.end ?? 0) - 40;
    case "cafe":
      return 150;
    case "hairpin":
      return layout.hairpin?.d ?? E + 900;
  }
}

function AdGallery() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.innerHTML = "";
    const formats: [AdFormat, number, number][] = [
      ["barrier", 512, 128],
      ["header", 768, 128],
      ["billboard", 512, 256],
      ["vertical", 128, 256],
    ];
    for (const brand of AD_BRANDS) {
      const row = document.createElement("div");
      row.style.cssText = "display:flex;gap:12px;align-items:flex-end;margin-bottom:14px";
      for (const [f, w, h] of formats) {
        const c = document.createElement("canvas");
        c.width = w * 2;
        c.height = h * 2;
        c.style.width = `${w * 0.55}px`;
        c.style.height = `${h * 0.55}px`;
        drawCreative(c.getContext("2d")!, brand, f, w * 2, h * 2);
        row.appendChild(c);
      }
      el.appendChild(row);
    }
  }, []);
  return <div ref={ref} className="absolute inset-0 overflow-auto p-4 pt-12 bg-slate-200" />;
}

export default function EventDev() {
  const ref = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<"scene" | "ads">("scene");
  const [spot, setSpot] = useState<Spot>("summit");
  const [follow, setFollow] = useState(false);
  const [info, setInfo] = useState("");
  const eventsRef = useRef<GameEvent[]>([]);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("mode") === "ads") setMode("ads");
    const s = q.get("spot") as Spot | null;
    if (s && SPOTS.includes(s)) setSpot(s);
    if (q.get("follow") === "1") setFollow(true);
  }, []);

  useEffect(() => {
    if (mode !== "scene") return;
    const el = ref.current!;
    const world = getWorld();
    const route = world.route;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    renderer.setSize(el.clientWidth, el.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.info.autoReset = false;
    el.appendChild(renderer.domElement);
    const outline = new ToonPostPipeline(renderer, { quality: "high" });
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(PALETTE.skyHorizon);
    scene.fog = new THREE.Fog(PALETTE.fog, 350, 3800);
    scene.add(new THREE.HemisphereLight(PALETTE.hemiSky, PALETTE.hemiGround, 1.6));
    const sun = new THREE.DirectionalLight(PALETTE.sun, 2.2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -70, right: 70, top: 70, bottom: -70, near: 1, far: 600 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.6;
    scene.add(sun, sun.target);
    const sunDir = new THREE.Vector3(-0.45, 0.72, 0.52).normalize();

    scene.add(createTerrain(world, 240).mesh);
    scene.add(createRoad(route, renderer.capabilities.getMaxAnisotropy()));
    // Gantries come with the event systems (per route) below.
    const env = createEnvironmentState();
    const systems: WorldSystem[] = [];
    for (const f of createEventSystems()) {
      const sys = f({ world, segments: world.segments, quality: "high", env, renderer, scene });
      if (sys) {
        systems.push(sys);
        scene.add(sys.object);
      }
    }

    const camera = new THREE.PerspectiveCamera(55, el.clientWidth / el.clientHeight, 0.1, 5000);
    const d0 = spotDistance(spot);
    const s0 = route.sample(d0);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(s0.x, s0.y + 1.5, s0.z);
    camera.position.set(s0.x - s0.tx * 22 + s0.tz * 9, s0.y + 7, s0.z - s0.tz * 22 - s0.tx * 9);
    controls.update();

    // Fake riders looping through the spot.
    const colors = ["#3b82f6", "#ef4444", "#a855f7", "#facc15"];
    const riders = colors.map((c, i) => {
      const profile: RiderProfile = {
        id: `dev-${i}`,
        name: ["You", "Ana M.", "Yui S.", "Kofi A."][i],
        kind: i === 0 ? "local" : "bot",
        weight: 68,
        height: 176,
        appearance: { jersey: c, accent: "#111827", skin: "#e0b38f", bike: "#1f2937" },
      };
      const view = new RiderView(profile, i !== 0);
      scene.add(view.root);
      const state = createRiderState(profile.id, route.id, d0 - 90 - i * 6, (i % 2 ? 1 : -1) * 0.8 * i);
      const snap: RiderSnapshot = { id: profile.id, state, position: new THREE.Vector3(), heading: 0, isLocal: i === 0 };
      return { view, state, snap };
    });
    const snaps = riders.map((r) => r.snap);
    const ctx: FrameContext = {
      time: 0,
      dt: 0,
      camera,
      cameraPosition: camera.position,
      focus: snaps[0],
      riders: snaps,
      events: [],
      env,
      world,
    };
    const tmp = { x: 0, y: 0, z: 0, tx: 0, tz: 1, grade: 0 };
    let raf = 0;
    let last = performance.now();
    let infoTick = 0;
    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      ctx.time += dt;
      ctx.dt = dt;
      for (const r of riders) {
        r.state.speed = 8;
        r.state.power = 280;
        r.state.cadence = 85;
        r.state.distance += r.state.speed * dt;
        r.state.crank += dt * 9;
        if (r.state.distance > d0 + 140) r.state.distance -= 240;
        const s = route.sample(wrap(r.state.distance, route.length), tmp);
        r.view.root.position.set(s.x - s.tz * r.state.lateral, s.y + 0.06, s.z + s.tx * r.state.lateral);
        const heading = Math.atan2(s.tx, s.tz);
        r.view.root.rotation.set(-Math.atan(s.grade), heading, 0, "YXZ");
        r.view.update(r.state, dt, 1, s.grade);
        r.snap.position.copy(r.view.root.position);
        r.snap.heading = heading;
      }
      if (follow) {
        const f = riders[0].snap;
        const s = route.sample(wrap(riders[0].state.distance, route.length), tmp);
        controls.target.copy(f.position).add(new THREE.Vector3(0, 1.2, 0));
        camera.position.set(f.position.x + s.tz * 7 - s.tx * 5, f.position.y + 2.5, f.position.z - s.tx * 7 - s.tz * 5);
      }
      controls.update();
      sun.target.position.copy(controls.target);
      sun.position.copy(controls.target).addScaledVector(sunDir, 300);
      ctx.events = eventsRef.current;
      eventsRef.current = [];
      for (const sys of systems) sys.update(ctx);
      renderer.info.reset();
      outline.render(scene, camera);
      infoTick -= dt;
      if (infoTick <= 0) {
        infoTick = 1;
        const r = renderer.info.render;
        const top = getAdStats().slice(0, 3).map((a) => `${a.id} ${a.visibleSeconds.toFixed(1)}s`).join(" · ");
        setInfo(`calls ${r.calls} · tris ${(r.triangles / 1000).toFixed(0)}k · ${top}`);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    (window as unknown as { __eventDev?: unknown }).__eventDev = {
      renderer,
      camera,
      controls,
      scene,
      cheer: () => eventsRef.current.push({ type: "segment-complete", riderId: "dev-0", segmentId: "kom", elapsed: 0, isPersonalBest: true }),
    };
    const onResize = () => {
      renderer.setSize(el.clientWidth, el.clientHeight);
      camera.aspect = el.clientWidth / el.clientHeight;
      camera.updateProjectionMatrix();
    };
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      systems.forEach((s) => s.dispose?.());
      riders.forEach((r) => r.view.dispose());
      controls.dispose();
      outline.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [mode, spot, follow]);

  return (
    <div className="fixed inset-0">
      {mode === "scene" ? <div ref={ref} className="absolute inset-0" /> : <AdGallery />}
      <div className="absolute top-2 left-2 flex gap-2 flex-wrap">
        {(["scene", "ads"] as const).map((m) => (
          <button key={m} onClick={() => setMode(m)} className={`px-3 py-1 rounded text-white text-xs font-bold ${mode === m ? "bg-rose-600" : "bg-black/70"}`}>
            {m}
          </button>
        ))}
        {mode === "scene" &&
          SPOTS.map((s) => (
            <button key={s} onClick={() => setSpot(s)} className={`px-3 py-1 rounded text-white text-xs font-bold ${spot === s ? "bg-sky-600" : "bg-black/60"}`}>
              {s}
            </button>
          ))}
        {mode === "scene" && (
          <>
            <button onClick={() => setFollow((f) => !f)} className="px-3 py-1 rounded bg-black/60 text-white text-xs font-bold">
              follow: {follow ? "on" : "off"}
            </button>
            <button
              onClick={() => eventsRef.current.push({ type: "segment-complete", riderId: "dev-0", segmentId: "kom", elapsed: 0, isPersonalBest: true })}
              className="px-3 py-1 rounded bg-amber-500 text-black text-xs font-bold"
            >
              segment complete!
            </button>
          </>
        )}
      </div>
      {mode === "scene" && <div className="absolute bottom-2 left-2 text-[11px] font-mono bg-black/60 text-white px-2 py-1 rounded">{info}</div>}
    </div>
  );
}
