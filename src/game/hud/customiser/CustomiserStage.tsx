"use client";

import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { RiderAppearance, RiderState } from "../../core/types";
import { ToonPostPipeline } from "../../render/atmosphere/post";
import { RiderView } from "../../render/riderModel";
import { toonColor } from "../../render/toon";

/**
 * Full-screen turntable for the customiser. One renderer/scene lives for the
 * whole time the customiser is open; when the look changes only the rider is
 * swapped (old one disposed) so rotation, zoom and camera are preserved.
 *
 * Drag to rotate, wheel / pinch to zoom. The subject is framed in the area not
 * covered by `panel` (side panel on wide screens, bottom sheet on narrow).
 */
export function CustomiserStage({
  appearance,
  height,
  panel,
  className = "",
}: {
  appearance: RiderAppearance;
  height: number;
  panel: React.RefObject<HTMLElement | null>;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const api = useRef<{ setRider(a: RiderAppearance, height: number): void } | null>(null);
  const lookKey = JSON.stringify([appearance, height]);
  const look = useMemo(() => JSON.parse(lookKey) as [RiderAppearance, number], [lookKey]);
  const latest = useRef(look);
  latest.current = look;

  // --- One-time stage setup ------------------------------------------------
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.domElement.style.touchAction = "none";
    renderer.domElement.style.display = "block";
    el.appendChild(renderer.domElement);
    const post = new ToonPostPipeline(renderer, { transparent: true, atmosphere: false });

    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight("#e6f4ff", "#8a90a8", 1.9));
    const sun = new THREE.DirectionalLight("#fff4d8", 2.3);
    sun.position.set(2, 4, 3);
    scene.add(sun);
    const rim = new THREE.DirectionalLight("#9cc8ff", 0.9);
    rim.position.set(-3, 2, -2);
    scene.add(rim);

    // Turntable plinth (rotates with the rider so the spin reads clearly).
    const turntable = new THREE.Group();
    const plinthGeo = new THREE.CylinderGeometry(1.0, 1.04, 0.06, 48);
    const plinth = new THREE.Mesh(plinthGeo, toonColor("#2a3142", { thickness: 0.003 }));
    plinth.position.y = -0.03;
    const ringGeo = new THREE.TorusGeometry(1.01, 0.012, 6, 64);
    const ring = new THREE.Mesh(ringGeo, toonColor("#f59e0b", { thickness: 0 }));
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.001;
    turntable.add(plinth, ring);
    scene.add(turntable);

    const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 60);
    const target = new THREE.Vector3(0, 0.72, 0);

    let view: RiderView | null = null;
    const setRider = (a: RiderAppearance, h: number) => {
      const next = new RiderView({ id: "garage", name: "", kind: "local", weight: 70, height: h || 178, appearance: { ...a } }, false);
      // Normalise height so every rider fills the frame the same way.
      next.root.scale.setScalar(178 / (h || 178));
      if (view) {
        turntable.remove(view.root);
        view.dispose();
      }
      view = next;
      turntable.add(view.root);
    };
    api.current = { setRider };
    setRider(...latest.current);

    // --- Interaction -------------------------------------------------------
    let yaw = 0.9;
    let zoom = 1;
    let lastInput = -1e9;
    const pointers = new Map<number, { x: number; y: number }>();
    let pinchDist = 0;
    const canvas = renderer.domElement;
    const onDown = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      lastInput = performance.now();
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
      }
    };
    const onMove = (e: PointerEvent) => {
      const p = pointers.get(e.pointerId);
      if (!p) return;
      lastInput = performance.now();
      if (pointers.size === 1) {
        yaw += (e.clientX - p.x) * 0.01;
      } else if (pointers.size === 2) {
        p.x = e.clientX;
        p.y = e.clientY;
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinchDist > 0) zoom = THREE.MathUtils.clamp(zoom * (d / pinchDist), 0.6, 2.2);
        pinchDist = d;
        return;
      }
      p.x = e.clientX;
      p.y = e.clientY;
    };
    const onUp = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      pinchDist = 0;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      lastInput = performance.now();
      zoom = THREE.MathUtils.clamp(zoom * Math.exp(-e.deltaY * 0.0015), 0.6, 2.2);
    };
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });

    // --- Framing: centre the subject in the area the panel doesn't cover ----
    let w = 1;
    let h = 1;
    let freeW = 1;
    let freeH = 1;
    let offX = 0;
    let offY = 0;
    const layout = () => {
      w = Math.max(1, el.clientWidth);
      h = Math.max(1, el.clientHeight);
      renderer.setSize(w, h);
      freeW = w;
      freeH = h;
      offX = 0;
      offY = 0;
      const p = panel.current?.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      if (p && p.width > 0 && p.height > 0) {
        const left = p.left - box.left;
        const top = p.top - box.top;
        if (p.width < w * 0.75 && left > w * 0.3) {
          freeW = left; // side panel on the right
          offX = (w - freeW) / 2;
        } else if (top > h * 0.2) {
          freeH = top; // bottom sheet
          offY = (h - freeH) / 2;
        }
      }
      camera.aspect = w / h;
      camera.setViewOffset(w, h, offX, offY, w, h);
      camera.updateProjectionMatrix();
    };
    layout();
    const ro = new ResizeObserver(layout);
    ro.observe(el);
    if (panel.current) ro.observe(panel.current);

    const state: RiderState = { id: "garage", routeId: "", distance: 0, routeOffset: 0, lateral: 0, speed: 7, power: 180, cadence: 80, heartRate: 0, draft: 0, crank: 0, time: 0 };
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const elev = 0.16;
    let raf = 0;
    let last = performance.now();
    let wave = 1.4;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const now = performance.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      state.crank = (state.crank + (state.cadence / 60) * Math.PI * 2 * dt) % (Math.PI * 2);
      wave -= dt;
      if (wave <= 0 && view) {
        view.trigger("wave");
        wave = 12;
      }
      // Idle auto-spin resumes a few seconds after the last drag.
      if (now - lastInput > 3500 && pointers.size === 0) yaw += dt * 0.35;
      turntable.rotation.y = yaw;
      view?.update(state, dt, 0.8, 0);

      // Fit ~2.3 m tall (rider + plinth seen from above) / ~2.3 m wide into the free area.
      const ppm = Math.min((freeH * 0.8) / 2.3, (freeW * 0.82) / 2.3);
      const dist = h / (2 * tanHalf * ppm) / zoom;
      camera.position.set(Math.cos(elev) * dist, target.y + Math.sin(elev) * dist, 0);
      camera.lookAt(target);
      post.render(scene, camera);
    };
    loop();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("wheel", onWheel);
      view?.dispose();
      plinthGeo.dispose();
      ringGeo.dispose();
      api.current = null;
      post.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    };
    // Stage lives for the component's lifetime; `panel` is a stable ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- Swap the rider in place when the look changes -------------------------
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    api.current?.setRider(look[0], look[1]);
  }, [look]);

  return <div ref={ref} className={`absolute inset-0 cursor-grab active:cursor-grabbing ${className}`} data-testid="customiser-stage" />;
}
