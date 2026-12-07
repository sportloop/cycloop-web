"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { ToonPostPipeline } from "@/game/render/atmosphere/post";
import type { HairStyle, KitPattern, RiderState } from "@/game/core/types";
import { RiderView, type RiderAction } from "@/game/render/riderModel";
import { HAIR_STYLES, KIT_PATTERNS } from "@/game/render/rider/look";

type Pose = { name: string; speed: number; power: number; cadence: number; effort: number; grade: number; action?: RiderAction };

const POSES: Pose[] = [
  { name: "seated", speed: 9, power: 220, cadence: 88, effort: 0.95, grade: 0 },
  { name: "standing", speed: 4, power: 420, cadence: 72, effort: 1.6, grade: 0.11 },
  { name: "tuck", speed: 19, power: 0, cadence: 0, effort: 0, grade: -0.07 },
  { name: "soft-pedal", speed: 7, power: 80, cadence: 80, effort: 0.3, grade: 0 },
  { name: "coasting", speed: 9, power: 0, cadence: 0, effort: 0, grade: -0.01 },
  { name: "celebrate", speed: 9, power: 200, cadence: 85, effort: 0.9, grade: 0, action: "celebrate" },
  { name: "wave", speed: 9, power: 200, cadence: 85, effort: 0.9, grade: 0, action: "wave" },
  { name: "drink", speed: 9, power: 150, cadence: 85, effort: 0.6, grade: 0, action: "drink" },
  { name: "look-back", speed: 9, power: 200, cadence: 85, effort: 0.9, grade: 0, action: "look-back" },
];
const ROWS = [
  { name: "side", yaw: Math.PI / 2 },
  { name: "3/4 rear", yaw: Math.PI - 0.65 },
  { name: "3/4 front", yaw: 0.6 },
];
const JERSEYS = ["#3b82f6", "#ef4444", "#22c55e", "#f59e0b", "#a855f7", "#ec4899", "#06b6d4", "#f8fafc", "#111827"];
const ACCENTS = ["#f8fafc", "#111827", "#facc15", "#1e3a8a", "#f8fafc", "#111827", "#f472b6", "#ef4444", "#f97316"];

export default function RiderLab() {
  const ref = useRef<HTMLDivElement>(null);
  const [labels, setLabels] = useState<{ x: number; y: number; text: string }[]>([]);

  useEffect(() => {
    const el = ref.current!;
    const q = new URLSearchParams(window.location.search);
    const cols = (q.get("poses") ?? "").split(",").filter(Boolean).map(Number);
    const poses = cols.length ? cols.map((i) => POSES[i]) : POSES;
    const rowSel = (q.get("rows") ?? "").split(",").filter(Boolean).map(Number);
    const rows = rowSel.length ? rowSel.map((i) => ROWS[i]) : ROWS;
    const bike = q.get("bike") ?? "road-endurance";
    const phase = Number(q.get("t") ?? "1.0");

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(el.clientWidth, el.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    el.appendChild(renderer.domElement);
    const effect = new ToonPostPipeline(renderer, { atmosphere: false });
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#bfe6ff");
    scene.add(new THREE.HemisphereLight("#e6f4ff", "#8aa860", 1.8));
    const sun = new THREE.DirectionalLight("#fff4d8", 2.2);
    sun.position.set(3, 6, 4);
    scene.add(sun);

    const cell = 2.3;
    const views: { view: RiderView; pose: Pose; state: RiderState; next: number }[] = [];
    rows.forEach((row, r) => {
      poses.forEach((pose, c) => {
        const i = r * poses.length + c;
        const view = new RiderView(
          {
            id: `lab-${c}-${r}`,
            name: pose.name,
            kind: "bot",
            weight: 70,
            height: 178,
            appearance: {
              jersey: JERSEYS[c % JERSEYS.length],
              accent: ACCENTS[c % ACCENTS.length],
              skin: ["#f1c7a5", "#c68e67", "#e0b38f", "#7a4b2a"][i % 4],
              bike: "#1f2937",
              bikeModel: bike === "mixed" ? undefined : bike,
              kitPattern: KIT_PATTERNS[c % KIT_PATTERNS.length] as KitPattern,
              hairStyle: HAIR_STYLES[(c + r) % HAIR_STYLES.length] as HairStyle,
              raceNumber: 7 + c * 13 + r,
            },
          },
          false
        );
        view.root.rotation.y = row.yaw;
        view.root.position.set((c - (poses.length - 1) / 2) * cell, -r * cell, 0);
        scene.add(view.root);
        const state: RiderState = { id: "x", routeId: "", distance: 0, routeOffset: 0, lateral: 0, speed: pose.speed, power: pose.power, cadence: pose.cadence, heartRate: 0, draft: 0, crank: 0, time: 0 };
        views.push({ view, pose, state, next: Infinity });
      });
    });
    const w = poses.length * cell;
    const h = rows.length * cell;
    const aspect = el.clientWidth / el.clientHeight;
    const zoom = Number(q.get("zoom") ?? "1");
    const half = (Math.max(h / 2, w / 2 / aspect) + 0.05) / zoom;
    const camera = new THREE.OrthographicCamera(-half * aspect, half * aspect, half, -half, -50, 50);
    const fy = -(rows.length - 1) * cell * 0.5 + Number(q.get("fy") ?? "0.9");
    camera.position.set(0, fy + 1.2, 10);
    camera.lookAt(0, fy, 0);

    const step = (dt: number) => {
      for (const v of views) {
        v.state.crank = (v.state.crank + (v.pose.cadence / 60) * Math.PI * 2 * dt) % (Math.PI * 2);
        if (v.pose.action) {
          v.next -= dt;
          if (v.next <= 0) {
            v.view.trigger(v.pose.action);
            v.next = 4;
          }
        }
        v.view.update(v.state, dt, v.pose.effort, v.pose.grade);
      }
    };
    // Warm up blends, then advance to the requested gesture phase.
    for (let i = 0; i < 180; i += 1) step(1 / 60);
    for (const v of views) v.next = 0;
    step(1 / 60);
    for (let i = 0; i < Math.round(phase * 60); i += 1) step(1 / 60);

    setLabels(
      views.map((v, i) => {
        const p = v.view.root.position.clone().add(new THREE.Vector3(0, -0.15, 0)).project(camera);
        return { x: ((p.x + 1) / 2) * el.clientWidth, y: ((1 - p.y) / 2) * el.clientHeight, text: i < poses.length ? `${v.pose.name}` : "" };
      })
    );
    const animate = q.get("animate") !== "0";
    let raf = 0;
    let last = performance.now();
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const now = performance.now();
      if (animate) step(Math.min(0.05, (now - last) / 1000));
      last = now;
      effect.render(scene, camera);
    };
    loop();
    (window as unknown as { __riderLab: unknown }).__riderLab = { views, scene, camera, renderer };
    return () => {
      cancelAnimationFrame(raf);
      for (const v of views) v.view.dispose();
      effect.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  return (
    <div className="fixed inset-0">
      <div ref={ref} className="absolute inset-0" />
      {labels.map((l, i) =>
        l.text ? (
          <div key={i} className="absolute -translate-x-1/2 text-[11px] font-bold text-slate-800 whitespace-nowrap" style={{ left: l.x, top: l.y }}>
            {l.text}
          </div>
        ) : null
      )}
    </div>
  );
}
