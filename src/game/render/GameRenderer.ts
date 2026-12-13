import * as THREE from "three";
import type { RiderController } from "../core/controllers";
import type { GameEvent } from "../core/events";
import type { SegmentDefinition } from "../core/segments";
import { routePos, type RiderId, type RiderProfile, type RiderState } from "../core/types";
import type { World } from "../world/island";
import { WORLD_SIZE } from "../world/island";
import { smoothstep } from "../core/math";
import { CameraRig, type CameraMode } from "./camera";
import { PALETTE } from "./palette";
import { RiderView, crowdColors } from "./riderModel";
import { CrowdRiders } from "./crowd";
import { hashString } from "./rider/look";
import { createRoadLine } from "./road";
import { createRoadNetwork, updateRoadChunks } from "./roads";
import { createScenery, updateLods, type Animated, type LodChunk } from "./scenery";
import { createTerrain, createTerrainMesh, type IslandTerrainData } from "./terrain";
import { StreamedTerrain, installHaze } from "./terrainStream";
import { createWater } from "./water";
import { createEnvironmentState, type EnvironmentState } from "./environment";
import { SYSTEM_FACTORIES } from "./systemRegistry";
import { ToonPostPipeline } from "./atmosphere/post";
import type { BikeLightMounts, FrameContext, RiderSnapshot, WorldSystem } from "./systems";
import { WorkQueue, installShaderWarmer, installUploader, installWorkQueue, warmShaders } from "./workQueue";
import { startStreamWorkers, streamWorkers } from "./workers/pool";

export type RendererQuality = "high" | "low";

const SUN_DIRECTION = new THREE.Vector3(-0.45, 0.72, 0.52).normalize();
/** Island village / wind turbines are hidden beyond these distances (m, from their bounds). */
const FAR_VILLAGE = 4000;
const FAR_TURBINES = 9000;
/** GPU uploads (vertex / instance buffers) per frame while riding / while warming up (bytes). */
const UPLOAD_BUDGET = 6 << 20;
const UPLOAD_BUDGET_WARM = 32 << 20;
/** Route lookahead for streaming: this many seconds of riding ahead (m: clamped). */
const LOOKAHEAD_S = 90;
const LOOKAHEAD_MIN = 600;
const LOOKAHEAD_MAX = 2600;
const LOOKAHEAD_STEP = 50;
/** Hold the first frame (≤ FIRST_FRAME_WAIT ms) until there's no missing terrain this close. */
const FIRST_FRAME_TERRAIN = 2500;
const FIRST_FRAME_WAIT = 9000;
/** How long the first frame waits on a worker for the island terrain before building it inline. */
const ISLAND_HEDGE_MS = 600;

/** Owns the three.js scene. Knows nothing about sensors, workouts or React. */
/** Name labels: riders within this many metres of you… */
const LABEL_RANGE = 120;
/** …at most this many at once… */
const MAX_LABELS = 8;
/** …this tall on screen (px)… */
const LABEL_SCREEN_PX = 24;
/** …and none on riders right under the camera. */
const LABEL_MIN_CAMERA = 2;
const LABEL_ASPECT = 2.4 / 0.45;
/** The labelled set holds this long (s) before it's re-chosen, so labels don't flicker. */
const LABEL_HOLD = 5;
/**
 * Rider detail tiers. The nearest FULL_DETAIL riders (by camera distance) get a
 * full RiderView (skinned, animated, decals, label); everyone else is a crowd
 * proxy (`crowd.ts`). A full rider keeps its view until it drops past
 * KEEP_DETAIL, so riders at the boundary don't flip every frame.
 */
const FULL_DETAIL = 24;
const KEEP_DETAIL = 32;
/** New RiderViews built per frame (each builds a bike; spread the cost). */
const VIEWS_PER_FRAME = 2;
/** Views kept (hidden) after demotion, so a rider drifting back doesn't rebuild. */
const VIEW_CACHE = 24;

type RiderEntry = {
  profile: RiderProfile;
  isLocal: boolean;
  colors: Float32Array;
  lights: BikeLightMounts;
  matrix: THREE.Matrix4;
  heading: number;
  d2: number;
  controller: RiderController | null;
};
type Box = { x0: number; x1: number; y0: number; y1: number };
const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

export class GameRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private labelTmp = new THREE.Vector3();
  /** Riders whose name label is shown (see `placeLabels`), and when the set is next re-chosen. */
  private labelled = new Set<RiderId>();
  private labelRepickAt = 0;
  readonly rig: CameraRig;
  private water: ReturnType<typeof createWater>;
  /** Terrain beyond the island's square (mainland): quadtree LOD, built lazily. */
  readonly terrainStream: StreamedTerrain;
  private roadNetwork: THREE.Group;
  /** Construction time per part (ms) — dev stats. */
  readonly buildMs = { terrain: 0, stream: 0, roads: 0, scenery: 0, systems: 0, total: 0 };
  /** Deferred scene work (road tiles, mainland kits, …): nearest first, a few ms per frame. */
  readonly work = new WorkQueue();
  /** Per-frame budget for `work` + terrain streaming once warmed up (ms). */
  workBudgetMs = 4;
  /** Shaders for the initial scene compile in the background; frames are skipped until then. */
  private warm: { ready: boolean; since: number } = { ready: false, since: 0 };
  /** performance.now() of the first frame actually drawn (dev stats). */
  firstFrameAt = 0;
  /** The island tile's terrain (generated in a stream worker at load; null until it arrives). */
  private islandTerrain: THREE.Mesh | null = null;
  private islandHeightMap: THREE.DataTexture;
  private islandWarm = false;
  /** The island terrain's worker task until it lands (hedged on the main thread, see render). */
  private islandTask: { cancel: () => void } | null = null;
  private islandSegments = 0;
  /** Budgeted GPU pre-upload queue (see `installUploader`). */
  private uploads: { meshes: THREE.Object3D[]; resolve: () => void }[] = [];
  private uploadScene = new THREE.Scene();
  private uploadTarget = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  private uploaded = new WeakSet<object>();
  readonly uploadStats = { objects: 0, meshes: 0, bytes: 0, maxFrameBytes: 0 };
  private aheadBuf = new Float64Array((LOOKAHEAD_MAX / LOOKAHEAD_STEP + 2) * 3);
  private frames = 0;
  /** Island dressing hidden by camera distance once far out over the archipelago. */
  private farCull: { object: THREE.Object3D; x: number; z: number; r: number; far: number }[] = [];
  private animated: Animated[] = [];
  private lods: LodChunk[] = [];
  /** Every rider the renderer knows (full or crowd). */
  private entries = new Map<RiderId, RiderEntry>();
  /** Full-detail views: shown (in the scene, `shown`) or cached hidden. */
  private riders = new Map<RiderId, RiderView>();
  private shown = new Set<RiderId>();
  private crowd: CrowdRiders | null = null;
  private placeTmp = new THREE.Object3D();
  private ranked: RiderEntry[] = [];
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
    // Reversed depth (EXT_clip_control) into the post pipeline's float depth target: depth
    // precision that holds out to the 45 km far plane. With a standard 24-bit buffer and
    // near 0.25 m the error was ~1 m at 2 km, so the sea and the sand z-fought on every
    // distant beach as the camera moved. Falls back to standard depth without the extension.
    const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance", reversedDepthBuffer: true });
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

    // Far enough for the archipelago (Mount Ashcrown is ~14 km from the island).
    // Near 0.25: the closest rig (side / close) sits ≥ 1.5 m off the rider; a
    // deeper near plane buys depth precision for the 45 km view (shore shimmer).
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.25, 45000);
    installHaze();
    this.scene.fog = new THREE.Fog(PALETTE.fog, 350, 3800);
    this.scene.background = new THREE.Color(PALETTE.skyHorizon);

    // Sky, sun/moon, hemisphere light and clouds live in the atmosphere system.
    installWorkQueue(this.scene, this.work);
    // Compile an object's shaders off the main thread (KHR_parallel_shader_compile) before it's shown.
    installShaderWarmer(this.scene, (object) => {
      const was = object.visible;
      object.visible = true;
      let p: Promise<unknown>;
      try {
        p = renderer.compileAsync(object, this.camera, this.scene);
      } catch {
        p = Promise.resolve();
      } finally {
        object.visible = was;
      }
      return p.then(
        () => undefined,
        () => undefined
      );
    });
    // Vertex / instance buffers go up a few MB per frame, before things are shown.
    installUploader(this.scene, (object) => this.queueUpload(object));

    const tBuild = performance.now();
    let tMark = tBuild;
    const lap = (k: keyof GameRenderer["buildMs"]) => {
      const now = performance.now();
      this.buildMs[k] = now - tMark;
      tMark = now;
    };
    const terrainSegments = quality === "high" ? 360 : 240;
    // The island's terrain is generated in a stream worker while the main
    // thread builds roads / scenery / systems (the first frame waits for it);
    // inline without workers.
    const n = terrainSegments + 1;
    this.islandHeightMap = new THREE.DataTexture(new Float32Array(n * n).fill(-40), n, n, THREE.RedFormat, THREE.FloatType);
    this.islandHeightMap.magFilter = THREE.LinearFilter;
    this.islandHeightMap.minFilter = THREE.LinearFilter;
    this.islandHeightMap.needsUpdate = true;
    const pool = streamWorkers();
    this.islandSegments = terrainSegments;
    if (pool) {
      const task = pool.run<IslandTerrainData>({ kind: "island-terrain", segments: terrainSegments }, () => -Infinity);
      this.islandTask = task;
      task.promise.then(
        (d) => {
          this.islandTask = null;
          if (!this.islandTerrain) this.setIslandTerrain(d);
        },
        () => {
          this.islandTask = null;
          if (!this.islandTerrain) this.setIslandTerrain(null, world, terrainSegments);
        }
      );
    } else this.setIslandTerrain(null, world, terrainSegments);
    lap("terrain");
    this.terrainStream = new StreamedTerrain(world, quality);
    this.terrainStream.focus = this.work.focus;
    this.terrainStream.upload = (o) => this.queueUpload(o);
    this.scene.add(this.terrainStream.group);
    lap("stream");
    this.water = createWater(SUN_DIRECTION, this.islandHeightMap, {
      texture: this.terrainStream.depthTexture,
      rect: this.terrainStream.depthArea,
    });
    this.scene.add(this.water.mesh);
    // Handles the atmosphere system drives (time of day / weather).
    this.scene.userData.atmosphere = { water: this.water.material };
    const anisotropy = renderer.capabilities.getMaxAnisotropy();
    // Race route, carriageway, slip roads and every junction: one road graph (world/roadNetwork.ts).
    // Off-island road tiles stream in through the work queue as the camera nears them.
    this.roadNetwork = createRoadNetwork(world, anisotropy, terrainSegments, this.work);
    this.scene.add(this.roadNetwork);
    this.scene.add(createRoadLine(world.route, 0));
    lap("roads");
    const scenery = createScenery(world, segments);
    this.scene.add(scenery.group);
    this.animated = scenery.animated;
    this.lods = scenery.lods;
    // Seen from the mainland the island's village (and wind turbines) shrink to
    // a few pixels: hide them (and skip their matrix walk) when far out.
    for (const o of scenery.group.children) {
      const far = o.name === "village" ? FAR_VILLAGE : o.name === "turbines" ? FAR_TURBINES : 0;
      if (!far) continue;
      const box = new THREE.Box3().setFromObject(o);
      if (box.isEmpty()) continue;
      const c = box.getCenter(new THREE.Vector3());
      this.farCull.push({ object: o, x: c.x, z: c.z, r: Math.hypot(box.max.x - box.min.x, box.max.z - box.min.z) / 2, far });
    }
    lap("scenery");

    this.post = new ToonPostPipeline(renderer, { quality });

    for (const factory of SYSTEM_FACTORIES) {
      const system = factory({ world, segments, quality, env: this.env, renderer, scene: this.scene, routeId });
      if (!system) continue;
      this.systems.push(system);
      this.scene.add(system.object);
    }
    lap("systems");
    this.buildMs.total = performance.now() - tBuild;
    // Compile the start scene's shaders in parallel instead of stalling the first frame on them.
    this.warm.since = performance.now();
    try {
      renderer.compileAsync(this.scene, this.camera).then(
        () => (this.warm.ready = true),
        () => (this.warm.ready = true)
      );
    } catch {
      this.warm.ready = true;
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

  /**
   * Name labels, decluttered for big groups: only riders within 120 m (along
   * the road on your route, straight-line otherwise), nearest to you first,
   * at most `MAX_LABELS`, a constant size on screen, and none drawn over
   * another — a bunch of a hundred shows a handful of readable names, not a
   * wall of overlapping pills. The set is re-chosen every `LABEL_HOLD`
   * seconds (keeping who it can); in between, labels only go when their
   * rider leaves range or the screen.
   */
  private placeLabels(focus: RiderState, focusSnap: RiderSnapshot | null, list: RiderSnapshot[]) {
    const cam = this.camera;
    cam.updateMatrixWorld();
    const focusPos = routePos(focus);
    const f = focusSnap?.position;
    const viewH = Math.max(1, this.container.clientHeight || 720);
    const viewW = Math.max(1, this.container.clientWidth || 1280);
    const unitsPerMetre = 2 * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    const at = this.labelTmp;
    const repick = this.elapsed >= this.labelRepickAt;
    if (repick) this.labelRepickAt = this.elapsed + LABEL_HOLD;

    // Size every eligible label and find where it lands on screen.
    const candidates: { id: RiderId; view: RiderView; d: number; box: Box }[] = [];
    for (const snap of list) {
      const view = this.shown.has(snap.id) ? this.riders.get(snap.id) : undefined;
      if (!view || !view.showsLabel) continue;
      const st = snap.state;
      let d = Infinity;
      if (st.id !== focus.id) {
        if (st.routeId === focus.routeId) d = Math.abs(routePos(st) - focusPos);
        else if (f) d = Math.hypot(snap.position.x - f.x, snap.position.z - f.z);
      }
      const camDist = cam.position.distanceTo(view.root.position);
      let box: Box | null = null;
      if (d < LABEL_RANGE && camDist >= LABEL_MIN_CAMERA) {
        // Constant on-screen height: world height grows with camera distance.
        view.setLabelSize((LABEL_SCREEN_PX / viewH) * camDist * unitsPerMetre);
        view.root.updateMatrixWorld();
        view.labelAnchor(at).project(cam);
        if (at.z <= 1 && at.x >= -1.1 && at.x <= 1.1 && at.y >= -1.1 && at.y <= 1.1) {
          const cx = ((at.x + 1) / 2) * viewW;
          const cy = ((1 - at.y) / 2) * viewH;
          const hw = (LABEL_SCREEN_PX * LABEL_ASPECT) / 2 + 3;
          const hh = LABEL_SCREEN_PX / 2 + 2;
          box = { x0: cx - hw, x1: cx + hw, y0: cy - hh, y1: cy + hh };
        }
      }
      if (box) candidates.push({ id: snap.id, view, d, box });
      else {
        // Out of range, under the camera or off screen: its label goes now.
        view.setLabelVisible(false);
        this.labelled.delete(snap.id);
      }
    }
    for (const id of this.labelled) if (!this.shown.has(id)) this.labelled.delete(id);

    if (repick) {
      // A new set every LABEL_HOLD seconds, nearest first — but riders already
      // labelled go first, so a repick only changes what it has to.
      candidates.sort((a, b) => Number(this.labelled.has(b.id)) - Number(this.labelled.has(a.id)) || a.d - b.d);
      const placed: Box[] = [];
      const next = new Set<RiderId>();
      for (const c of candidates) {
        if (placed.length >= MAX_LABELS) break;
        if (placed.some((p) => overlaps(p, c.box))) continue;
        placed.push(c.box);
        next.add(c.id);
      }
      this.labelled = next;
    } else if (this.labelled.size < MAX_LABELS) {
      // Between repicks nobody loses a label, but free slots fill right away
      // (a rider coming up to you shouldn't wait for the next repick).
      const placed = candidates.filter((c) => this.labelled.has(c.id)).map((c) => c.box);
      candidates.sort((a, b) => a.d - b.d);
      for (const c of candidates) {
        if (this.labelled.size >= MAX_LABELS) break;
        if (this.labelled.has(c.id) || placed.some((p) => overlaps(p, c.box))) continue;
        placed.push(c.box);
        this.labelled.add(c.id);
      }
    }
    // Between repicks the set holds (riders drift a little; a brief overlap beats labels flickering).
    for (const c of candidates) c.view.setLabelVisible(this.labelled.has(c.id));
  }

  addRider(controller: RiderController, isLocal: boolean) {
    const profile = controller.profile;
    if (this.entries.has(profile.id)) return;
    const seed = hashString(profile.id);
    this.entries.set(profile.id, {
      profile,
      isLocal,
      colors: crowdColors(profile),
      lights: { front: new THREE.Matrix4(), rear: new THREE.Matrix4(), size: 1, pulse: !isLocal && seed % 4 === 1, seed: (seed % 997) / 997 },
      matrix: new THREE.Matrix4(),
      heading: 0,
      d2: 0,
      controller: null,
    });
    // The local rider is always full detail; build it now (no pop-in at start).
    if (isLocal) this.showView(profile.id);
  }

  removeRider(id: RiderId) {
    this.dropView(id);
    this.entries.delete(id);
    this.snapshots.delete(id);
    this.leans.delete(id);
  }

  /** Riders drawn at full detail / as crowd proxies last frame. */
  get detailCounts() {
    return { full: this.shown.size, crowd: this.crowd?.size ?? 0, cached: this.riders.size - this.shown.size };
  }

  private createCrowd() {
    const crowd = new CrowdRiders(400);
    this.scene.add(crowd.group);
    return crowd;
  }

  private showView(id: RiderId) {
    let view = this.riders.get(id);
    if (!view) {
      const e = this.entries.get(id)!;
      view = new RiderView(e.profile, !e.isLocal);
      this.riders.set(id, view);
    }
    if (!this.shown.has(id)) {
      this.shown.add(id);
      this.scene.add(view.root);
    }
    return view;
  }

  private hideView(id: RiderId) {
    const view = this.riders.get(id);
    if (!view || !this.shown.delete(id)) return;
    this.scene.remove(view.root);
    view.setLabelVisible(false);
    this.labelled.delete(id);
  }

  private dropView(id: RiderId) {
    const view = this.riders.get(id);
    if (!view) return;
    this.hideView(id);
    view.dispose();
    this.riders.delete(id);
  }

  /**
   * Decide each rider's tier: the focus and local riders, then the nearest
   * FULL_DETAIL, are full; full riders stay full until past KEEP_DETAIL.
   */
  private assignTiers(focusId: RiderId) {
    const ranked = this.ranked;
    ranked.sort((a, b) => a.d2 - b.d2);
    let built = 0;
    for (let rank = 0; rank < ranked.length; rank += 1) {
      const e = ranked[rank];
      const id = e.profile.id;
      const pinned = e.isLocal || id === focusId;
      if (this.shown.has(id)) {
        if (!pinned && rank >= KEEP_DETAIL) this.hideView(id);
      } else if (pinned || rank < FULL_DETAIL) {
        if (this.riders.has(id) || pinned || built < VIEWS_PER_FRAME) {
          if (!this.riders.has(id)) built += 1;
          this.showView(id);
        }
      }
    }
    // Trim the hidden-view cache, farthest first.
    let hidden = this.riders.size - this.shown.size;
    for (let rank = ranked.length - 1; rank >= 0 && hidden > VIEW_CACHE; rank -= 1) {
      const id = ranked[rank].profile.id;
      if (this.riders.has(id) && !this.shown.has(id)) {
        this.dropView(id);
        hidden -= 1;
      }
    }
    // Views of riders no longer rendered (left the frame's list) count too.
    if (hidden > VIEW_CACHE)
      for (const id of this.riders.keys()) if (!this.shown.has(id) && !this.entries.get(id)?.controller && hidden-- > VIEW_CACHE) this.dropView(id);
  }

  private placeRider(into: THREE.Object3D, state: RiderState, dt: number) {
    const route = this.world.routeById(state.routeId);
    const pos = routePos(state);
    const s = route.sample(pos, this.sampleTmp);
    const rx = -s.tz;
    const rz = s.tx;
    const x = s.x + rx * state.lateral;
    // Banked track (velodrome): the surface rises across the road.
    const y = s.y + 0.06 + state.lateral * route.bankAt(pos);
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

    into.position.set(x, y, z);
    // Pitch follows the road under the wheels: flattens as the bike turns across it.
    const pitch = -Math.atan(grade) * Math.cos(yaw);
    // Heading increasing turns toward local +X (the rider's left): bank that way.
    into.rotation.set(pitch, heading, -st.lean, "YXZ");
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
    // Place everyone on the road, then rank by camera distance for the detail tiers.
    const cam = this.camera.position;
    const place = this.placeTmp;
    const ranked = this.ranked;
    ranked.length = 0;
    for (const e of this.entries.values()) e.controller = null;
    for (const c of riders) {
      const e = this.entries.get(c.profile.id);
      if (!e) continue;
      e.controller = c;
      e.heading = this.placeRider(place, c.state, dt);
      place.updateMatrix();
      e.matrix.copy(place.matrix);
      e.d2 = place.position.distanceToSquared(cam);
      ranked.push(e);
    }
    this.assignTiers(focus.id);
    const crowd = (this.crowd ??= this.createCrowd());
    crowd.begin();
    for (const e of ranked) {
      const c = e.controller!;
      const id = c.profile.id;
      const scale = c.profile.height / 178;
      let lights: BikeLightMounts = e.lights;
      const view = this.shown.has(id) ? this.riders.get(id) : undefined;
      if (view) {
        e.matrix.decompose(view.root.position, view.root.quaternion, view.root.scale);
        view.update(c.state, dt, c.state.power / Math.max(1, ftpOf(c)), this.world.routeById(c.state.routeId).gradeAt(routePos(c.state)));
        lights = view.lights;
      } else {
        const st = c.state;
        crowd.add(e.matrix, scale, st.crank, st.cadence < 1 || st.power < 5, e.colors);
        e.lights.size = crowd.lights(e.matrix, scale, e.lights.front, e.lights.rear);
      }
      let snap = this.snapshots.get(id);
      if (!snap) {
        snap = { id, state: c.state, position: new THREE.Vector3(), heading: e.heading, isLocal: e.isLocal, lights };
        this.snapshots.set(id, snap);
      }
      snap.state = c.state;
      snap.position.setFromMatrixPosition(e.matrix);
      snap.heading = e.heading;
      snap.lights = lights;
      list.push(snap);
      if (c.state.id === focus.id) focusSnap = snap;
    }
    crowd.end();
    this.rig.update(focus, dt, this.headingOffsets.get(focus.id) ?? 0);
    this.placeLabels(focus, focusSnap, list);

    const p = this.camera.position;

    this.water.material.uniforms.time.value = this.elapsed;
    this.water.follow(p.x, p.z);
    // Before the first frame nothing is on screen to stall: work in big slices;
    // while the first frames warm up, a larger slice than when riding.
    const budget = !this.frames ? 24 : this.frames < 20 ? Math.max(this.workBudgetMs, 10) : this.workBudgetMs;
    this.updateFocus(focus);
    this.terrainStream.setView(this.container.clientHeight || 720, this.camera.fov);
    // Until the first frame, the main thread also builds urgent nodes still waiting on a worker.
    this.terrainStream.hedge = !this.frames;
    this.terrainStream.update(p, dt, budget);
    updateRoadChunks(this.roadNetwork, p.x, p.z);
    updateLods(this.lods, p.x, p.z);
    for (const f of this.farCull) {
      const on = Math.hypot(f.x - p.x, f.z - p.z) - f.r < f.far;
      if (on === f.object.visible) continue;
      f.object.visible = on;
      f.object.matrixWorldAutoUpdate = on;
    }
    for (const a of this.animated) {
      if (a.object) {
        const d = a.cullDistance ?? 300;
        const o = a.object.position;
        const visible = (o.x - p.x) ** 2 + (o.z - p.z) ** 2 < d * d;
        a.object.visible = visible;
        a.object.matrixWorldAutoUpdate = visible;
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
    this.work.run(budget);

    this.pumpUploads(this.frames < 20 ? UPLOAD_BUDGET_WARM : UPLOAD_BUDGET);
    // Hold the first frame until the start scene's shaders are compiled and
    // the terrain around the camera is there (bounded).
    if (!this.frames) {
      const waited = performance.now() - this.warm.since;
      // Workers still building their world (or starved of CPU) must not hold
      // up the start: past a short grace, build the island here instead.
      const pool = streamWorkers();
      if (this.islandTask && !this.islandTerrain && (!pool || pool.stats.ready === 0 || waited > ISLAND_HEDGE_MS)) {
        this.islandTask.cancel();
        this.islandTask = null;
        this.setIslandTerrain(null, this.world, this.islandSegments);
      }
      const ready = this.warm.ready && this.islandWarm && !this.terrainStream.holesNear(p, FIRST_FRAME_TERRAIN);
      if (!ready && waited < FIRST_FRAME_WAIT) return;
    }
    this.applyPost();
    this.post.render(this.scene, this.camera);
    if (!this.frames) {
      this.firstFrameAt = performance.now();
      // Streaming generation moves to workers from here on (see startStreamWorkers).
      startStreamWorkers();
    }
    this.frames += 1;
  }

  private tilt = 0;

  /** The island tile's terrain mesh from worker data (or built inline). */
  private setIslandTerrain(data: IslandTerrainData | null, world?: World, segments?: number) {
    const t = data ? createTerrainMesh(data, this.islandHeightMap) : createTerrain(world!, segments!, this.islandHeightMap);
    this.islandTerrain = t.mesh;
    this.scene.add(t.mesh);
    warmShaders(this.scene, t.mesh).then(() => (this.islandWarm = true));
  }

  /**
   * Streaming focus: the camera plus the local rider's road ahead — about
   * LOOKAHEAD_S seconds at the current speed — so work is ranked by when the
   * rider will get there (a U-turn / route switch re-ranks the next frame).
   */
  private updateFocus(focus: RiderState) {
    const f = this.work.focus;
    const p = this.camera.position;
    f.setCamera(p.x, p.y, p.z);
    const route = this.world.routeById(focus.routeId);
    const speed = Math.max(0, focus.speed);
    const window = Math.min(LOOKAHEAD_MAX, Math.max(LOOKAHEAD_MIN, speed * LOOKAHEAD_S));
    const pos = routePos(focus);
    const a = this.aheadBuf;
    let n = 0;
    for (let s = 0; s <= window; s += LOOKAHEAD_STEP) {
      route.sample(pos + s, this.sampleTmp);
      a[n * 3] = this.sampleTmp.x;
      a[n * 3 + 1] = this.sampleTmp.z;
      a[n * 3 + 2] = s;
      n += 1;
    }
    f.setAhead(a, n, speed, window);
  }

  /** Queue an object's meshes for a budgeted GPU pre-upload; resolves when all are up. */
  private queueUpload(object: THREE.Object3D): Promise<void> {
    const meshes: THREE.Object3D[] = [];
    // Everything drawn by default once `object` itself is shown (its own visibility is ignored).
    const walk = (o: THREE.Object3D) => {
      const m = o as THREE.Mesh;
      if ((m.isMesh || (o as THREE.Points).isPoints || (o as THREE.Line).isLine) && !(this.uploaded.has(m.geometry) && !(m as THREE.InstancedMesh).isInstancedMesh)) meshes.push(m);
      for (const c of o.children) if (c.visible) walk(c);
    };
    walk(object);
    if (!meshes.length) return Promise.resolve();
    this.uploadStats.objects += 1;
    return new Promise((resolve) => this.uploads.push({ meshes, resolve }));
  }

  private static bytesOf(m: THREE.Mesh) {
    let b = 0;
    const g = m.geometry;
    for (const k in g.attributes) b += (g.attributes[k].array as ArrayLike<number> & { byteLength: number }).byteLength;
    if (g.index) b += (g.index.array as unknown as { byteLength: number }).byteLength;
    const im = m as THREE.InstancedMesh;
    if (im.isInstancedMesh) b += im.instanceMatrix.array.byteLength + (im.instanceColor?.array.byteLength ?? 0);
    return b;
  }

  /**
   * Upload queued meshes' buffers, up to `budget` bytes this frame: draw them
   * into a 1×1 target with one cheap shared material (buffers upload on first
   * draw; the real materials were compiled by the shader warmer).
   */
  private pumpUploads(budget: number) {
    if (!this.uploads.length) return;
    const scene = this.uploadScene;
    scene.matrixWorldAutoUpdate = false;
    scene.overrideMaterial ??= new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false });
    const restore: [THREE.Object3D, boolean, boolean][] = [];
    const finished: (() => void)[] = [];
    let bytes = 0;
    while (this.uploads.length && bytes < budget) {
      const job = this.uploads[0];
      while (job.meshes.length && bytes < budget) {
        const m = job.meshes.pop() as THREE.Mesh;
        if (this.uploaded.has(m.geometry) && !(m as THREE.InstancedMesh).isInstancedMesh) continue;
        this.uploaded.add(m.geometry);
        bytes += GameRenderer.bytesOf(m);
        m.updateMatrixWorld();
        restore.push([m, m.visible, m.frustumCulled]);
        m.visible = true;
        m.frustumCulled = false;
        // Drawn from the upload scene without re-parenting (only `children` is read).
        scene.children.push(m);
        this.uploadStats.meshes += 1;
      }
      if (!job.meshes.length) {
        this.uploads.shift();
        finished.push(job.resolve);
      }
    }
    if (scene.children.length) {
      const r = this.renderer;
      const target = r.getRenderTarget();
      const shadows = r.shadowMap.autoUpdate;
      r.shadowMap.autoUpdate = false;
      r.setRenderTarget(this.uploadTarget);
      try {
        r.render(scene, this.camera);
      } finally {
        r.setRenderTarget(target);
        r.shadowMap.autoUpdate = shadows;
        scene.children.length = 0;
        for (const [m, v, fc] of restore) {
          m.visible = v;
          m.frustumCulled = fc;
        }
      }
    }
    this.uploadStats.bytes += bytes;
    if (bytes > this.uploadStats.maxFrameBytes) this.uploadStats.maxFrameBytes = bytes;
    for (const f of finished) f();
  }

  /** Dev stats: streaming + upload state (used by the perf scripts). */
  streamStats() {
    const pool = streamWorkers();
    return {
      terrain: { ...this.terrainStream.stats, buildMs: Math.round(this.terrainStream.stats.buildMs), worstMs: +this.terrainStream.stats.worstMs.toFixed(1) },
      work: { ...this.work.stats, ms: Math.round(this.work.stats.ms), worstMs: +this.work.stats.worstMs.toFixed(1) },
      workers: pool ? pool.stats : null,
      uploads: { ...this.uploadStats, pending: this.uploads.length },
      focus: { speed: +this.work.focus.speed.toFixed(1), window: Math.round(this.work.focus.window) },
      kits: (this.systems.find((s) => s.name === "mainland-scene") as { stats?: unknown } | undefined)?.stats ?? null,
      flora: (this.systems.find((s) => s.name === "flora-mainland") as { stats?: { worst: unknown; cells: number; inWorker: number } } | undefined)?.stats ?? null,
    };
  }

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
    // Height mist is tuned for the island's short views; over the mainland's
    // long low views it would white everything out, so it thins away from the island.
    const cp = this.camera.position;
    const off = Math.max(Math.abs(cp.x), Math.abs(cp.z)) - WORLD_SIZE / 2;
    s.mistDensity = g.mistDensity * (1 - 0.6 * smoothstep(0, 1500, off));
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
    this.crowd?.dispose();
    this.systems.forEach((s) => s.dispose?.());
    this.terrainStream.dispose();
    this.uploadTarget.dispose();
    for (const u of this.uploads) u.resolve();
    this.uploads = [];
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
