"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OutlineEffect } from "three/examples/jsm/effects/OutlineEffect.js";
import { floraMaterials } from "@/game/render/flora";
import { SPECIES_IDS, buildSpecies } from "@/game/render/flora/species";
import { floraWindUniform, floraOutlines, windDepthMaterial } from "@/game/render/flora/wind";
import { toonColor } from "@/game/render/toon";

/**
 * Species line-up. Query params: `?lod=lo` shows impostors, `?wind=0.8` sets
 * wind strength, `?t=12` freezes time (for screenshots), `?only=cherry,olive`.
 */
export default function FloraShowcase() {
  const ref = useRef<HTMLDivElement>(null);
  const [labels, setLabels] = useState<{ x: number; y: number; text: string }[]>([]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const lod = params.get("lod") === "lo" ? "lo" : params.get("lod") === "mid" ? "mid" : "hi";
    const wind = Number(params.get("wind") ?? 0.6);
    const frozen = params.get("t");
    const only = params.get("only")?.split(",");
    const el = ref.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(el.clientWidth, el.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    el.appendChild(renderer.domElement);
    const effect = new OutlineEffect(renderer, { defaultThickness: 0.003, defaultColor: [0.08, 0.06, 0.1] });
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#bfe6ff");
    scene.add(new THREE.HemisphereLight("#d6efff", "#7fae4a", 1.6));
    const sun = new THREE.DirectionalLight("#fff4d8", 2.2);
    sun.position.set(-18, 30, 22);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 30, bottom: -30 });
    scene.add(sun);

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 120), toonColor("#8fdc55", { thickness: 0 }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);

    const mats = floraMaterials();
    const ids = SPECIES_IDS.filter((id) => !only || only.includes(id));
    const trees = ids.filter((id) => buildSpecies(id).material === "tree");
    const small = ids.filter((id) => !trees.includes(id));
    const out: { x: number; y: number; z: number; text: string }[] = [];
    const place = (id: (typeof ids)[number], x: number, z: number, scale: number) => {
      const sp = buildSpecies(id);
      const geo = lod === "lo" && sp.lo ? sp.lo : lod === "mid" ? (sp.mid ?? sp.lo ?? sp.hi) : sp.hi;
      // A 3-instance InstancedMesh so the instancing + per-instance phase paths are exercised.
      const mesh = new THREE.InstancedMesh(geo, sp.material === "tree" ? mats.tree : mats.ground, 1);
      mesh.setMatrixAt(0, new THREE.Matrix4().compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion(), new THREE.Vector3(scale, scale, scale)));
      mesh.setColorAt(0, new THREE.Color(1, 1, 1));
      mesh.castShadow = sp.shadow;
      mesh.customDepthMaterial = windDepthMaterial();
      floraOutlines(mesh);
      scene.add(mesh);
      out.push({ x, y: 0, z: z + 1.5 * scale + 1, text: sp.name });
    };
    const perRow = Math.min(7, trees.length);
    trees.forEach((id, i) => {
      const row = Math.floor(i / perRow);
      const col = i % perRow;
      place(id, (col - (perRow - 1) / 2) * 8 + (row % 2) * 4, -4 - row * 11, 1);
    });
    small.forEach((id, i) => {
      if (id === "lily") {
        const water = new THREE.Mesh(new THREE.CircleGeometry(1.8, 16), toonColor("#3fb8d8", { thickness: 0 }));
        water.rotation.x = -Math.PI / 2;
        water.position.set((i - (small.length - 1) / 2) * 3.2, 0.01, 7);
        scene.add(water);
      }
      place(id, (i - (small.length - 1) / 2) * 3.2, 7, id === "lavender" || id === "sunflower" ? 0.7 : 1.4);
    });

    const camera = new THREE.PerspectiveCamera(40, el.clientWidth / el.clientHeight, 0.5, 500);
    const span = Math.max(perRow * 8, small.length * 3.2);
    const dist = Math.max(14, (span / 2 / Math.tan((20 * Math.PI) / 180) / camera.aspect) * 1.05);
    camera.position.set(0, dist * 0.42, dist * 0.95);
    camera.lookAt(0, 2, -4);

    let raf = 0;
    const start = performance.now();
    const frame = () => {
      const t = frozen ? Number(frozen) : (performance.now() - start) / 1000;
      floraWindUniform.value.set(0.8, wind, 0.6, t);
      effect.render(scene, camera);
      raf = requestAnimationFrame(frame);
    };
    frame();
    setLabels(
      out.map((o) => {
        const p = new THREE.Vector3(o.x, o.y, o.z).project(camera);
        return { x: ((p.x + 1) / 2) * el.clientWidth, y: ((1 - p.y) / 2) * el.clientHeight, text: o.text };
      })
    );
    return () => {
      cancelAnimationFrame(raf);
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  return (
    <div className="fixed inset-0">
      <div ref={ref} className="absolute inset-0" />
      {labels.map((l) => (
        <div key={l.text} className="absolute -translate-x-1/2 text-[11px] font-bold text-slate-800 whitespace-nowrap" style={{ left: l.x, top: l.y }}>
          {l.text}
        </div>
      ))}
    </div>
  );
}
