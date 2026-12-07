"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { ToonPostPipeline } from "@/game/render/atmosphere/post";
import { BIKES } from "@/game/render/bikes";
import { PROPS } from "@/game/render/props";
import { tickPropTime } from "@/game/render/props/kit";
import { createPropSystems } from "@/game/render/props";
import { getChimneys } from "@/game/render/structures";
import { getWorld } from "@/game/world/island";
import type { SystemInit } from "@/game/render/systems";
import { createRng } from "@/game/core/math";

type Mode = "bikes" | "props";

/**
 * Dev-only art review. Query params:
 *  - mode=props|bikes
 *  - filter=hay,cafe   (substring match on prop id, comma separated)
 *  - yaw=30&pitch=15   (camera angle in degrees)
 *  - variants=3        (build several instances of each prop)
 *  - ground=0          (hide the ground slabs)
 *  - smoke=1           (chimney smoke system, centred on the first chimney)
 */
function param(name: string): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get(name);
}

export default function Showcase() {
  const ref = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<Mode>("bikes");
  const [yaw, setYaw] = useState(0);
  const [pitch, setPitch] = useState(2);
  const [ready, setReady] = useState(false);
  const [labels, setLabels] = useState<{ x: number; y: number; text: string }[]>([]);

  useEffect(() => {
    // Read the URL after hydration (avoids SSR mismatches).
    const props = param("mode") === "props";
    setMode(props ? "props" : "bikes");
    setYaw(Number(param("yaw") ?? 0));
    setPitch(Number(param("pitch") ?? (props ? 14 : 2)));
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    const el = ref.current!;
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

    const filters = (param("filter") ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const variants = Math.max(1, Number(param("variants") ?? 1));
    const showGround = param("ground") !== "0";

    const items: { obj: THREE.Object3D; name: string; size: number; animate?: (o: THREE.Object3D, t: number) => void }[] = [];
    if (mode === "bikes") {
      for (const b of BIKES) {
        const build = b.build(b.defaultColors);
        const g = new THREE.Group();
        g.add(build.frame, build.rearWheel, build.frontWheel, ...build.cranks);
        build.cranks[1].rotation.x = Math.PI;
        g.rotation.y = Math.PI / 2 - 0.25;
        items.push({ obj: g, name: `${b.name} (${b.category})`, size: 2.2 });
      }
    } else {
      const rng = createRng(3);
      for (const p of PROPS) {
        if (filters.length && !filters.some((f) => p.id.includes(f))) continue;
        for (let v = 0; v < variants; v++) {
          const obj = p.build(rng);
          const box = new THREE.Box3().setFromObject(obj);
          const s = box.getSize(new THREE.Vector3());
          const holder = new THREE.Group();
          holder.add(obj);
          holder.rotation.y = -0.5 + (yaw * Math.PI) / 180;
          const ext = Math.max(s.x, s.z, p.radius * 2);
          if (showGround) {
            const ground = new THREE.Mesh(
              new THREE.BoxGeometry(ext * 1.05, ext * 0.02, ext * 1.05),
              new THREE.MeshLambertMaterial({ color: "#9fd46a" })
            );
            ground.position.y = -ext * 0.01;
            holder.add(ground);
          }
          items.push({ obj: holder, name: variants > 1 ? `${p.id} #${v + 1}` : p.id, size: Math.max(ext, s.y) * 1.15, animate: p.animate ? (o, t) => p.animate!(obj, t) : undefined });
        }
      }
    }
    const cols = Math.max(1, Math.ceil(Math.sqrt(items.length * 1.6)));
    const cell = 1;
    const rows = Math.ceil(items.length / cols);
    const pr = (pitch * Math.PI) / 180;
    items.forEach((it, i) => {
      const holder = new THREE.Group();
      const s = cell / it.size;
      holder.scale.setScalar(s);
      holder.add(it.obj);
      // Lay the grid out on the camera's view plane so pitch doesn't overlap rows.
      const gx = (i % cols) * cell - (cols * cell) / 2 + cell / 2;
      const gy = -Math.floor(i / cols) * cell + (rows * cell) / 2 - cell * 0.85;
      holder.position.set(gx, gy * Math.cos(pr), -gy * Math.sin(pr));
      scene.add(holder);
    });
    const aspect = el.clientWidth / el.clientHeight;
    const h = Math.max(rows * cell, (cols * cell) / aspect) / 2 + 0.1;
    const camera = new THREE.OrthographicCamera(-h * aspect, h * aspect, h, -h, -50, 50);
    camera.position.set(0, 10 * Math.sin(pr), 10 * Math.cos(pr));
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    setLabels(
      items.map((it, i) => {
        const gx = (i % cols) * cell - (cols * cell) / 2 + cell / 2;
        const gy = -Math.floor(i / cols) * cell + (rows * cell) / 2 - cell * 0.95;
        const p = new THREE.Vector3(gx, gy * Math.cos(pr), -gy * Math.sin(pr)).project(camera);
        return { x: ((p.x + 1) / 2) * el.clientWidth, y: ((1 - p.y) / 2) * el.clientHeight, text: it.name };
      })
    );
    // Optional: chimney smoke system preview.
    if (param("smoke") === "1") {
      const world = getWorld();
      const sys = createPropSystems()[1]({ world } as unknown as SystemInit);
      const c = getChimneys(world)[0];
      if (sys && c) {
        const holder = new THREE.Group();
        holder.scale.setScalar(0.08);
        sys.object.position.set(-c.x, -c.y, -c.z);
        holder.add(sys.object);
        scene.add(holder);
      }
    }
    let raf = 0;
    const start = performance.now();
    const loop = () => {
      const t = (performance.now() - start) / 1000;
      tickPropTime(t);
      for (const it of items) it.animate?.(it.obj, t);
      effect.render(scene, camera);
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => {
      cancelAnimationFrame(raf);
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [mode, yaw, pitch, ready]);

  return (
    <div className="fixed inset-0">
      <div ref={ref} className="absolute inset-0" />
      {labels.map((l, i) => (
        <div key={i} className="absolute -translate-x-1/2 text-[11px] font-bold text-slate-800 whitespace-nowrap" style={{ left: l.x, top: l.y }}>
          {l.text}
        </div>
      ))}
      <div className="absolute top-2 left-2 flex gap-2">
        {(["bikes", "props"] as Mode[]).map((m) => (
          <button key={m} onClick={() => setMode(m)} className="px-3 py-1 rounded bg-black/70 text-white text-xs font-bold">
            {m}
          </button>
        ))}
        {[0, 90, 180, 270].map((a) => (
          <button key={a} onClick={() => setYaw(a)} className={`px-2 py-1 rounded text-xs font-bold ${yaw === a ? "bg-sky-600 text-white" : "bg-black/50 text-white"}`}>
            {a}°
          </button>
        ))}
        {[2, 14, 35, 70].map((p) => (
          <button key={p} onClick={() => setPitch(p)} className={`px-2 py-1 rounded text-xs font-bold ${pitch === p ? "bg-emerald-600 text-white" : "bg-black/50 text-white"}`}>
            pitch {p}
          </button>
        ))}
      </div>
    </div>
  );
}
