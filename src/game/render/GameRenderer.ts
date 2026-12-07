import * as THREE from "three";
import type { RiderController } from "../core/controllers";
import type { GameEvent } from "../core/events";
import type { SegmentDefinition } from "../core/segments";
import { routePos, type RiderId, type RiderState } from "../core/types";
import type { World } from "../world/island";
import { CameraRig, type CameraMode } from "./camera";
import { PALETTE } from "./palette";
import { RiderView } from "./riderModel";
import { createRoadLine } from "./road";
import { createRoadNetwork } from "./roads";
import { createScenery, updateLods, type Animated, type LodChunk } from "./scenery";
import { createTerrain } from "./terrain";
import { createWater } from "./water";
import { createEnvironmentState, type EnvironmentState } from "./environment";
import { SYSTEM_FACTORIES } from "./systemRegistry";
import { ToonPostPipeline } from "./atmosphere/post";
import type { FrameContext, RiderSnapshot, WorldSystem } from "./systems";

export type RendererQuality = "high" | "low";

const SUN_DIRECTION = new THREE.Vector3(-0.45, 0.72, 0.52).normalize();

/** Owns the three.js scene. Knows nothing about sensors, workouts or React. */
export class GameRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly rig: CameraRig;
  private water: ReturnType<typeof createWater>;
  private animated: Animated[] = [];
  private lods: LodChunk[] = [];
  private riders = new Map<RiderId, RiderView>();
  private elapsed = 0;
  private resizeObserver: ResizeObserver;
  /** Screen-space ink, bloom, grading, mist, tilt-shift, FXAA. */
  readonly post: ToonPostPipeline;
  private sampleTmp = { x: 0, y: 0, z: 0, tx: 0, tz: 1, grade: 0 };
  readonly env: EnvironmentState = createEnvironmentState();
  private systems: WorldSystem[] = [];
  private snapshots = new Map<RiderId, RiderSnapshot>();
  private frameCtx: FrameContext;
  /** Cosmetic yaw on top of the road heading (U-turn animation), radians. */
  private headingOffsets = new Map<RiderId, number>();
  /** Per-rider turn lean (radians, + = banked left) and last U-turn yaw, for the yaw-rate term. */
  private leans = new Map<RiderId, { lean: number; yaw: number }>();

  constructor(
    private container: HTMLElement,
    private world: World,
    segments: SegmentDefinition[],
    quality: RendererQuality = "high",
    /** Route the followed rider starts on (route-specific dressing is built for it first). */
    routeId: string = world.route.id
  ) {
    // MSAA happens in the post pipeline's scene target, not on the canvas.
    const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, quality === "high" ? 1.5 : 1));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    // Neutral tone mapping keeps anime colours saturated (ACES washes them out).
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    container.appendChild(renderer.domElement);
    this.renderer = renderer;

    this.camera = new THREE.PerspectiveCamera(62, 1, 0.1, 12000);
    this.scene.fog = new THREE.Fog(PALETTE.fog, 350, 3800);
    this.scene.background = new THREE.Color(PALETTE.skyHorizon);

    // Sky, sun/moon, hemisphere light and clouds live in the atmosphere system.

    const terrainSegments = quality === "high" ? 360 : 240;
    const terrain = createTerrain(world, terrainSegments);
    this.scene.add(terrain.mesh);
    this.water = createWater(SUN_DIRECTION, terrain.heightMap);
    this.scene.add(this.water.mesh);
    // Handles the atmosphere system drives (time of day / weather).
    this.scene.userData.atmosphere = { water: this.water.material };
    const anisotropy = renderer.capabilities.getMaxAnisotropy();
    // Race route, carriageway, slip roads and every junction: one road graph (world/roadNetwork.ts).
    this.scene.add(createRoadNetwork(world, anisotropy, terrainSegments));
    this.scene.add(createRoadLine(world.route, 0));
    const scenery = createScenery(world, segments);
    this.scene.add(scenery.group);
    this.animated = scenery.animated;
    this.lods = scenery.lods;

    this.post = new ToonPostPipeline(renderer, { quality });

    for (const factory of SYSTEM_FACTORIES) {
      const system = factory({ world, segments, quality, env: this.env, renderer, scene: this.scene, routeId });
      if (!system) continue;
      this.systems.push(system);
      this.scene.add(system.object);
    }

    // Carved terrain (road cuttings, traffic corridor) — natural height would lift the camera out of cuttings.
    this.rig = new CameraRig(this.camera, (id) => world.routeById(id), (x, z) => world.heightAt(x, z));

    this.frameCtx = {
      time: 0,
      dt: 0,
      camera: this.camera,
      cameraPosition: this.camera.position,
      focus: null,
      riders: [],
      events: [],
      env: this.env,
      world,
    };

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
  }

  setCameraMode(mode: CameraMode) {
    this.rig.mode = mode;
  }

  /** Extra yaw for a rider (radians; 0 clears) — the U-turn swing. The chase camera follows it. */
  setHeadingOffset(id: RiderId, yaw: number) {
    if (yaw === 0) this.headingOffsets.delete(id);
    else this.headingOffsets.set(id, yaw);
  }

  addRider(controller: RiderController, isLocal: boolean) {
    if (this.riders.has(controller.profile.id)) return;
    const view = new RiderView(controller.profile, !isLocal);
    this.riders.set(controller.profile.id, view);
    this.scene.add(view.root);
  }

  removeRider(id: RiderId) {
    const view = this.riders.get(id);
    if (!view) return;
    this.scene.remove(view.root);
    view.dispose();
    this.riders.delete(id);
    this.snapshots.delete(id);
    this.leans.delete(id);
  }

  private placeRider(view: RiderView, state: RiderState, dt: number) {
    const route = this.world.routeById(state.routeId);
    const pos = routePos(state);
    const s = route.sample(pos, this.sampleTmp);
    const rx = -s.tz;
    const rz = s.tx;
    const x = s.x + rx * state.lateral;
    const y = s.y + 0.06;
    const z = s.z + rz * state.lateral;
    const grade = s.grade;
    const yaw = this.headingOffsets.get(state.id) ?? 0;
    const heading = Math.atan2(s.tx, s.tz) + yaw;

    // Turn lean: the bike banks so gravity and the cornering force sum
    // through the tyre contact patch — tan(lean) = v·ω / g, with the yaw rate
    // ω from the road curvature (heading change over a window, so polyline
    // kinks don't spike it) plus any U-turn swing.
    const W = 6;
    const a = route.sample(pos - W, this.sampleTmp);
    const h0 = Math.atan2(a.tx, a.tz);
    const b = route.sample(pos + W, this.sampleTmp);
    const h1 = Math.atan2(b.tx, b.tz);
    let dh = h1 - h0;
    dh -= Math.round(dh / (Math.PI * 2)) * Math.PI * 2;
    const v = Math.max(0, state.speed);
    let st = this.leans.get(state.id);
    if (!st) {
      st = { lean: 0, yaw };
      this.leans.set(state.id, st);
    }
    // A yaw jump (U-turn finishing onto the reverse route) is a relabel, not a swing.
    const dYaw = yaw - st.yaw;
    const yawRate = (dh / (2 * W)) * v + (dt > 0 && Math.abs(dYaw) < 0.5 ? dYaw / dt : 0);
    st.yaw = yaw;
    const target = Math.max(-0.55, Math.min(0.55, Math.atan((v * yawRate) / 9.81)));
    // Riders roll into a bend over a few tenths of a second.
    st.lean = dt > 0 ? target + (st.lean - target) * Math.exp(-dt * 5) : target;

    view.root.position.set(x, y, z);
    // Pitch follows the road under the wheels: flattens as the bike turns across it.
    const pitch = -Math.atan(grade) * Math.cos(yaw);
    // Heading increasing turns toward local +X (the rider's left): bank that way.
    view.root.rotation.set(pitch, heading, -st.lean, "YXZ");
    return heading;
  }

  render(
    dt: number,
    focus: RiderState,
    riders: Iterable<RiderController>,
    ftpOf: (c: RiderController) => number,
    events: readonly GameEvent[] = []
  ) {
    this.elapsed += dt;
    for (const e of events) {
      if (e.type === "segment-complete") this.riders.get(e.riderId)?.trigger("celebrate");
      // Occasional (deterministic) courtesy wave when passing; the caught rider glances back.
      else if (e.type === "overtake" && (e.riderId.length + e.passedId.length + Math.floor(this.elapsed / 7)) % 3 === 0)
        this.riders.get(e.riderId)?.trigger("wave");
      else if (e.type === "caught" && (e.riderId.length + Math.floor(this.elapsed / 5)) % 2 === 0) this.riders.get(e.riderId)?.trigger("look-back");
    }
    const list: RiderSnapshot[] = [];
    let focusSnap: RiderSnapshot | null = null;
    for (const c of riders) {
      const view = this.riders.get(c.profile.id);
      if (!view) continue;
      const heading = this.placeRider(view, c.state, dt);
      view.update(c.state, dt, c.state.power / Math.max(1, ftpOf(c)), this.world.routeById(c.state.routeId).gradeAt(routePos(c.state)));
      let snap = this.snapshots.get(c.profile.id);
      if (!snap) {
        snap = { id: c.profile.id, state: c.state, position: new THREE.Vector3(), heading, isLocal: !view.showsLabel, lights: view.lights };
        this.snapshots.set(c.profile.id, snap);
      }
      snap.state = c.state;
      snap.position.copy(view.root.position);
      snap.heading = heading;
      list.push(snap);
      if (c.state.id === focus.id) focusSnap = snap;
    }
    // Hide labels on distant riders to reduce clutter. Along the road for
    // riders on your route; riders on other routes (oncoming) by world distance.
    const focusPos = routePos(focus);
    const f = focusSnap?.position;
    for (const snap of list) {
      const view = this.riders.get(snap.id);
      if (!view) continue;
      const st = snap.state;
      let near: boolean;
      if (st.routeId === focus.routeId) near = Math.abs(routePos(st) - focusPos) < 120;
      else near = !!f && (snap.position.x - f.x) ** 2 + (snap.position.z - f.z) ** 2 < 120 * 120;
      view.setLabelVisible(near && st.id !== focus.id);
    }

    this.rig.update(focus, dt, this.headingOffsets.get(focus.id) ?? 0);

    const p = this.camera.position;

    this.water.material.uniforms.time.value = this.elapsed;
    updateLods(this.lods, p.x, p.z);
    for (const a of this.animated) {
      if (a.object) {
        const d = a.cullDistance ?? 300;
        const o = a.object.position;
        const visible = (o.x - p.x) ** 2 + (o.z - p.z) ** 2 < d * d;
        a.object.visible = visible;
        if (!visible) continue;
      }
      a.update(this.elapsed);
    }

    const ctx = this.frameCtx;
    ctx.time = this.elapsed;
    ctx.dt = dt;
    ctx.focus = focusSnap;
    ctx.riders = list;
    ctx.events = events;
    for (const system of this.systems) system.update(ctx);

    this.applyPost();
    this.post.render(this.scene, this.camera);
  }

  private tilt = 0;

  /** Copy the atmosphere's grade into the post pipeline; tilt-shift in aerial cam. */
  private applyPost() {
    const s = this.post.settings;
    const g = this.env.post;
    s.exposure = g.exposure;
    s.saturation = g.saturation;
    s.contrast = g.contrast;
    s.lift.copy(g.lift);
    s.gain.copy(g.gain);
    s.bloom = g.bloom;
    s.mistDensity = g.mistDensity;
    s.mistFalloff = g.mistFalloff;
    s.mistColor.copy(g.mistColor);
    s.mistBase = 0;
    const target = this.rig.mode === "aerial" ? 1 : 0;
    this.tilt += (target - this.tilt) * Math.min(1, this.frameCtx.dt * 3);
    s.tiltShift = this.tilt < 0.01 ? 0 : this.tilt;
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.container;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  dispose() {
    this.resizeObserver.disconnect();
    this.riders.forEach((v) => v.dispose());
    this.systems.forEach((s) => s.dispose?.());
    this.post.dispose();
    this.scene.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        mats.forEach((m) => {
          (m as THREE.MeshLambertMaterial).map?.dispose();
          m.dispose();
        });
      }
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
