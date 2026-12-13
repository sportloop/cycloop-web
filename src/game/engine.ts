import { placeAt } from "./audio/place";
import type { AudioSink, MusicCue } from "./audio/types";
import type { RiderController } from "./core/controllers";
import type { GameEvent } from "./core/events";
import { BotController } from "./core/controllers";
import { MAX_DRAFT } from "./core/drafting";
import { clamp, loopDelta, smoothstep, wrap } from "./core/math";
import { estimateCdA } from "./core/physics";
import { RideRecorder, type RideTotals } from "./core/recorder";
import { SegmentTracker, type SegmentEffort } from "./core/segments";
import { TrainerController, type TrainerCommand, type TrainerMode, type TrainerSettings } from "./core/trainerControl";
import { routePos, type RiderAppearance, type RiderId, type SensorInput } from "./core/types";
import type { Route } from "./core/route";
import { GameSession, type ConnectionState } from "./net/session";
import { OfflineTransport, WebSocketTransport, type Transport } from "./net/transport";
import type { CameraMode } from "./render/camera";
import { GameRenderer } from "./render/GameRenderer";
import { CALLOUT_TTL, formatDuration, ordinal } from "./hud/format";
import { getWorld, type World } from "./world/island";
import { shortName } from "./world/riders";
import { ACHIEVEMENTS, loadCoverage, saveCoverage, type RoadCoverage } from "./world/roadCoverage";
import { TOUR_ID, TOUR_REVERSE_ID } from "./world/routes/tour";

/** Everything the engine needs from the outside world (BLE, workouts). */
export type EngineIO = {
  readSensors(): SensorInput;
  canControlTrainer(): boolean;
  sendTrainerCommand(command: TrainerCommand): void;
  /** Active structured workout, if any. `targetPower` in watts. */
  readWorkout(): { active: boolean; erg: boolean; targetPower: number | null };
};

export type RiderSettings = {
  name: string;
  weight: number;
  height: number;
  ftp: number;
  appearance: RiderAppearance;
};

export type NearbyRider = {
  id: string;
  name: string;
  color: string;
  isLocal: boolean;
  /** metres, + = ahead of you */
  gap: number;
  /** seconds, + = ahead of you */
  timeGap: number;
  wkg: number;
  power: number;
  isPacer: boolean;
};

/** A short "moment" shown under the power panel (passes, attacks, PBs…). */
export type Callout = {
  id: number;
  tone: "pass" | "warn" | "attack" | "group" | "gold" | "info" | "trophy";
  title: string;
  detail?: string;
  /** Date.now() when raised */
  at: number;
};

/** Length of the segment-finish cinematic, seconds of real time. */
const CINEMATIC_SECONDS = 2.6;

type RiderTrack = {
  /** Last position along `routeId` (see `routePos`). */
  prevPos: number;
  routeId: string;
  /** Bots/remotes get their own segment timer (sim-time based). */
  segments: SegmentTracker | null;
  /** Which side of the local rider they were on (+1 ahead, −1 behind, 0 far) */
  side: number;
  lastPassAt: number;
};

const LOCAL_TEAR = 200; // m — jumps bigger than this are teleports, not riding

/** U-turn: speed bleeds to zero over BRAKE s, then you're on the opposite route; the turn animation runs TURN s. */
const UTURN_BRAKE = 1.0;
const UTURN_TURN = 1.35;

type UTurn = {
  t: number;
  /** +1 turns left (yaw +), −1 right. */
  side: 1 | -1;
  /** Lateral when the turn began (route coords); you end on the mirror spot. */
  lateral0: number;
  switched: boolean;
};

function crossedLapPoint(from: number, to: number, target: number, length: number) {
  if (to <= from) return false;
  const lapFrom = Math.floor(from / length);
  const lapTo = Math.floor(to / length);
  for (let lap = lapFrom; lap <= lapTo; lap += 1) {
    const abs = lap * length + target;
    if (abs > from && abs <= to) return true;
  }
  return false;
}

export type HudState = {
  started: boolean;
  /** Multiplayer connection (`offline`: single player). */
  connection: ConnectionState;
  /** The route you're riding now (changes on a U-turn). */
  routeId: string;
  routeName: string;
  /** A U-turn is available here / is in progress. */
  canUTurn: boolean;
  turning: boolean;
  power: number;
  power3s: number;
  cadence: number;
  heartRate: number;
  speed: number;
  wkg: number;
  distance: number;
  elapsed: number;
  ascent: number;
  elevation: number;
  grade: number;
  trainerGrade: number;
  trainerMode: TrainerMode;
  draft: number;
  lap: number;
  lapDistance: number;
  /** Mean gradient of the next 400 m */
  upcomingGrade: number;
  segment: { name: string; kind: "climb" | "sprint"; remaining: number; elapsed: number; best: number | null } | null;
  lastEffort: (SegmentEffort & { at: number }) | null;
  nearby: NearbyRider[];
  /** Riders placed on your route's distance axis (oncoming riders projected onto it). */
  positions: { id: string; distance: number; color: string; isLocal: boolean; oncoming?: boolean }[];
  /** Riders in your group (including you); 1 when riding alone */
  groupSize: number;
  /** Recent race moments, oldest first */
  callouts: Callout[];
};

const PB_KEY = "cycloop:segment-pbs";

/** Segment PBs and ranks are per route + segment. */
const pbKey = (routeId: string, segmentId: string) => `${routeId}:${segmentId}`;

function loadPbs(): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(PB_KEY) || "{}") as Record<string, number>;
    // Older saves keyed PBs by segment id alone (the forward island loop's).
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw)) out[k.includes(":") ? k : pbKey("island-loop", k)] = v;
    return out;
  } catch {
    return {};
  }
}

export class GameEngine {
  readonly world: World;
  readonly session: GameSession;
  readonly renderer: GameRenderer;
  readonly trainer: TrainerController;
  readonly recorder = new RideRecorder();
  private segments: SegmentTracker;
  private pbs = loadPbs();
  private raf = 0;
  private last = 0;
  private started = false;
  private paused = false;
  private elapsed = 0;
  private startDistance = 0;
  private ascent = 0;
  private lastElevation: number | null = null;
  private powerWindow: { t: number; p: number }[] = [];
  private lastHudAt = 0;
  private lastEffort: HudState["lastEffort"] = null;
  private listeners = new Set<(hud: HudState) => void>();
  private hud: HudState | null = null;
  private unsubscribeSession: () => void;
  private settings: RiderSettings;
  /** Events produced this frame; handed to the renderer and cleared. */
  private events: GameEvent[] = [];
  private tracks = new Map<RiderId, RiderTrack>();
  /** `${segmentId}:${lap}` → riders who've finished it, for ranks */
  private finishers = new Map<string, number>();
  private callouts: Callout[] = [];
  private calloutSeq = 0;
  private gapLevel = Infinity;
  private nextGapCheckAt = 0;
  private cinematicT = -1;
  private turn: UTurn | null = null;
  /** Ride-every-road progress (world/roadCoverage.ts), saved every few seconds while it changes. */
  private coverage: RoadCoverage;
  private coverageSavedAt = 0;
  /** Metres of the Tour of Cycloopia ridden (not teleported) this session: a lap only counts as finishing it with most of it ridden. */
  private tourRidden = 0;
  /** Dev only: force the local rider's power (watts) without a trainer. */
  devPower: number | null = null;
  /** The soundtrack (audio/GameAudio.ts), once the player has unlocked audio. */
  private audio: AudioSink | null = null;
  /** Workout target last frame, to hear interval changes. */
  private lastTarget: number | null = null;

  constructor(
    container: HTMLElement,
    private io: EngineIO,
    settings: RiderSettings,
    trainerSettings: Partial<TrainerSettings>,
    options: {
      bots: number;
      transport?: Transport;
      /** Game server (ws:// URL): AI riders are simulated there, shared with everyone on it. */
      server?: string;
      quality?: "high" | "low";
      /** Start route id (default: the world's default route). */
      routeId?: string;
    }
  ) {
    this.settings = settings;
    this.world = getWorld();
    this.trainer = new TrainerController(trainerSettings);
    this.session = new GameSession({
      world: this.world,
      worldId: "cycloop-island",
      profile: {
        id: `local-${Math.random().toString(36).slice(2, 10)}`,
        name: settings.name,
        weight: settings.weight,
        height: settings.height,
        appearance: settings.appearance,
      },
      transport: options.transport ?? (options.server ? new WebSocketTransport(options.server) : new OfflineTransport()),
      bots: options.bots,
      startDistance: 8,
      routeId: options.routeId,
    });
    this.renderer = new GameRenderer(container, this.world, this.world.segments, options.quality, this.session.routeId);
    for (const c of this.session.controllers) this.renderer.addRider(c, c === this.session.local);
    this.unsubscribeSession = this.session.subscribe({
      riderAdded: (c) => this.renderer.addRider(c, false),
      riderRemoved: (id) => this.renderer.removeRider(id),
      riderChanged: (c) => {
        this.renderer.removeRider(c.profile.id);
        this.renderer.addRider(c, false);
      },
    });
    this.segments = this.trackerFor(this.localRoute());
    this.coverage = loadCoverage(this.world.roads);
    this.session.connect();
    this.renderer.setCameraMode("aerial");
  }

  // ---------------------------------------------------------------- control

  run() {
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 0;
      this.last = now;
      this.frame(dt);
    };
    this.raf = requestAnimationFrame(loop);
  }

  start() {
    this.started = true;
    this.paused = false;
    this.startDistance = this.session.local.state.distance;
    this.elapsed = 0;
    this.ascent = 0;
    this.lastElevation = null;
    this.renderer.setCameraMode("chase");
    this.renderer.rig.snap();
    this.trainer.invalidate();
  }

  setPaused(paused: boolean) {
    this.paused = paused;
  }

  /** Attach (or detach) the soundtrack. The engine only reports; the sink decides what to play. */
  setAudio(sink: AudioSink | null) {
    this.audio = sink;
  }

  get isStarted() {
    return this.started;
  }

  setCameraMode(mode: CameraMode) {
    this.renderer.setCameraMode(mode);
  }

  steer(delta: number) {
    const local = this.session.local;
    local.steer(local.targetLateral + delta);
  }

  updateSettings(settings: RiderSettings) {
    const prev = this.settings;
    this.settings = settings;
    const local = this.session.local;
    local.setBody(settings.weight, settings.height);
    const looksChanged =
      JSON.stringify(prev.appearance) !== JSON.stringify(settings.appearance) || prev.height !== settings.height;
    if (looksChanged) {
      Object.assign(local.profile.appearance, settings.appearance);
      (local.profile as { name: string }).name = settings.name;
      this.renderer.removeRider(local.profile.id);
      this.renderer.addRider(local, true);
    }
    if (looksChanged || prev.weight !== settings.weight || prev.name !== settings.name) this.session.updateProfile();
  }

  updateTrainerSettings(s: Partial<TrainerSettings>) {
    this.trainer.settings = { ...this.trainer.settings, ...s };
    this.trainer.invalidate();
  }

  setBotCount(n: number) {
    this.session.setBotCount(n);
  }

  /** The route the local rider is on now. */
  localRoute(): Route {
    return this.world.routeById(this.session.local.state.routeId);
  }

  /** Before the start: choose the route (and so the direction) to ride. */
  selectRoute(routeId: string) {
    if (this.started || !this.world.hasRoute(routeId) || routeId === this.session.routeId) return;
    this.session.selectRoute(routeId, 8);
    this.segments = this.trackerFor(this.localRoute());
    this.tracks.clear();
    this.renderer.rig.snap();
  }

  /** Can you U-turn here (is there an opposite-direction route on this road)? */
  get canUTurn() {
    const s = this.session.local.state;
    return this.started && !this.turn && this.world.uTurn(s.routeId, routePos(s)) !== null;
  }

  get isTurning() {
    return this.turn !== null;
  }

  /**
   * Zwift-style U-turn: bleed speed to zero over ~1 s while the bike swings
   * round across the road, then carry on along the opposite-direction route
   * from the same spot, on your own side of the road. Recording, elapsed
   * time, total distance and the trainer carry on; any segment attempt is
   * cancelled.
   */
  uTurn(): boolean {
    if (!this.canUTurn) return false;
    const local = this.session.local;
    const lat = local.state.lateral;
    this.turn = { t: 0, side: lat < -0.05 ? -1 : 1, lateral0: lat, switched: false };
    local.brakeToStop(UTURN_BRAKE);
    this.segments = this.trackerFor(this.localRoute()); // drops the attempt in progress
    return true;
  }

  private trackerFor(route: Route) {
    return new SegmentTracker(route.segments, route.length, (id) => this.pbs[pbKey(route.id, id)] ?? null);
  }

  /** Drive an in-progress U-turn (real time): lateral sweep, the route switch, and the yaw. */
  private updateTurn(dt: number) {
    const turn = this.turn;
    if (!turn) return;
    turn.t += dt;
    const local = this.session.local;
    const s = local.state;
    if (!turn.switched) {
      // Swing across to the mirror spot while braking (old route's coords).
      const k = smoothstep(0, UTURN_BRAKE, turn.t);
      s.lateral = turn.lateral0 * (1 - 2 * k);
      local.targetLateral = s.lateral;
      if (turn.t >= UTURN_BRAKE) {
        const from = this.localRoute();
        const pos = routePos(s);
        const target = this.world.uTurn(s.routeId, pos);
        if (target) {
          const to = this.world.routeById(target.routeId);
          // Same lap count on the new route's axis; same world spot; your side of the road.
          const lap = Math.floor(pos / from.length);
          local.moveToRoute(to.id, lap * to.length + target.pos, turn.lateral0, turn.lateral0);
          this.segments = this.trackerFor(to);
        }
        turn.switched = true;
      }
    }
    const p = clamp(turn.t / UTURN_TURN, 0, 1);
    const yaw = turn.side * Math.PI * smoothstep(0, 1, p) - (turn.switched ? turn.side * Math.PI : 0);
    this.renderer.setHeadingOffset(local.profile.id, p >= 1 ? 0 : yaw);
    if (p >= 1) this.turn = null;
  }

  subscribe(listener: (hud: HudState) => void) {
    this.listeners.add(listener);
    if (this.hud) listener(this.hud);
    return () => {
      this.listeners.delete(listener);
    };
  }

  totals(): RideTotals {
    return this.recorder.totals();
  }

  /**
   * Dev only: jump the local rider to a route distance (metres). AI riders
   * come along, keeping their positions relative to you, so groups survive.
   */
  devTeleport(distance: number, withBots = true) {
    const local = this.session.local;
    const delta = distance - routePos(local.state);
    local.state.routeOffset += delta;
    const routeId = local.state.routeId;
    const opposite = this.world.routeById(routeId).oppositeId;
    if (withBots) {
      this.session.bringBunch();
      for (const c of this.session.controllers) {
        if (!(c instanceof BotController)) continue;
        // Same road the other way: its distance axis runs backwards.
        if (c.state.routeId === routeId) c.state.routeOffset += delta;
        else if (c.state.routeId === opposite) c.state.routeOffset -= delta;
      }
    }
    this.tracks.clear();
    this.segments = this.trackerFor(this.localRoute());
    this.renderer.rig.snap();
  }

  /** Dev only: play the segment-finish cinematic + confetti now. */
  devCelebrate() {
    const local = this.session.local;
    this.cinematicT = 0;
    this.events.push({ type: "segment-complete", riderId: local.profile.id, segmentId: "dev", elapsed: 0, isPersonalBest: true, rank: 1 });
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    if (this.coverage.dirty) saveCoverage(this.coverage);
    this.unsubscribeSession();
    this.session.dispose();
    this.renderer.dispose();
    this.listeners.clear();
  }

  // ---------------------------------------------------------------- frame

  private frame(dt: number) {
    const now = Date.now();
    const local = this.session.local;

    const raw = this.io.readSensors();
    const sensors = this.devPower === null ? raw : { power: this.devPower, cadence: this.devPower > 0 ? 88 : 0, heartRate: raw.heartRate };
    const riding = this.started && !this.paused;
    local.setInput(riding ? sensors : { power: 0, cadence: 0, heartRate: sensors.heartRate });
    this.session.tick(dt);
    this.updateTurn(dt);
    const route = this.localRoute();

    // --- Trainer control ------------------------------------------------
    // In ERG the workout machine drives the trainer directly (it owns
    // pauses and ramps); otherwise resistance follows the road.
    const workout = this.io.readWorkout();
    let mode: TrainerMode = "off";
    if (this.io.canControlTrainer() && this.started) {
      mode = workout.active && workout.erg ? "erg" : "sim";
    }
    const state = local.state;
    const pos = routePos(state);
    const command = this.trainer.update(now, {
      mode: mode === "sim" ? "sim" : "off",
      grade: route.gradeAt(pos),
      draft: state.draft,
      cda: estimateCdA(this.settings),
      targetPower: workout.targetPower,
      rolling: route.rollingAt(pos),
    });
    if (command) this.io.sendTrainerCommand(command);

    // --- Ride stats -----------------------------------------------------
    const elevation = route.elevationAt(pos);
    if (riding) {
      if (state.speed > 0.3 || state.power > 0) this.elapsed += dt * 1000;
      // A frame can't honestly climb metres: bigger jumps are teleports (dev `at=`, route switches).
      const rise = this.lastElevation === null ? 0 : elevation - this.lastElevation;
      if (rise > 0 && rise < 2) this.ascent += rise;
      this.recorder.record({
        timestamp: now,
        distance: state.distance - this.startDistance,
        elevation,
        speed: state.speed,
        power: state.power,
        cadence: state.cadence,
        heartRate: state.heartRate,
      });
      this.trackRoads(route, pos, now);
      // Mid-U-turn nothing is timed (the attempt was cancelled; a new one starts on the new route).
      const efforts = this.turn ? [] : this.segments.update(pos, this.elapsed);
      for (const effort of efforts) {
        if (effort.isPersonalBest) {
          this.pbs[pbKey(route.id, effort.segmentId)] = effort.elapsed;
          try {
            localStorage.setItem(PB_KEY, JSON.stringify(this.pbs));
          } catch {
            // storage unavailable
          }
        }
        this.lastEffort = { ...effort, at: now };
        const rank = this.rankFor(route, effort.segmentId, pos);
        this.events.push({
          type: "segment-complete",
          riderId: local.profile.id,
          segmentId: effort.segmentId,
          elapsed: effort.elapsed,
          isPersonalBest: effort.isPersonalBest,
          rank,
        });
        this.cinematicT = 0;
        this.callout("gold", `${ordinal(rank)} on ${effort.name}`, formatDuration(effort.elapsed));
        if (effort.isPersonalBest) {
          this.callout(
            "gold",
            effort.previousBest === null ? `PB set on ${effort.name}` : `New PB on ${effort.name}`,
            effort.previousBest === null ? "First effort logged" : `${formatDuration(effort.previousBest - effort.elapsed)} faster`
          );
        }
      }
    }
    this.lastElevation = elevation;
    this.trackRace(riding);
    if (this.audio && riding) this.cueAudio(route, workout);

    this.powerWindow.push({ t: now, p: state.power });
    while (this.powerWindow.length && now - this.powerWindow[0].t > 3000) this.powerWindow.shift();

    // Segment-finish cinematic: the camera swings round you in gentle slow
    // motion. Only render time slows — physics, the trainer and the recorder
    // above all ran on real time.
    let renderDt = dt;
    const rig = this.renderer.rig;
    if (this.cinematicT >= 0) {
      this.cinematicT += dt;
      const p = this.cinematicT / CINEMATIC_SECONDS;
      if (p >= 1) {
        this.cinematicT = -1;
        rig.cinematic = null;
      } else {
        rig.cinematic = p;
        renderDt = dt * (1 - 0.5 * smoothstep(0, 0.12, p) * (1 - smoothstep(0.6, 1, p)));
      }
    }

    this.renderer.render(renderDt, state, this.session.controllers, (c) => this.ftpOf(c), this.events);
    this.events.length = 0;

    if (now - this.lastHudAt >= 100) {
      this.lastHudAt = now;
      this.publishHud(now, elevation, mode);
    }
  }

  // ---------------------------------------------------------------- race

  private rankFor(route: Route, segmentId: string, pos: number) {
    const key = `${pbKey(route.id, segmentId)}:${Math.floor(pos / route.length)}`;
    const rank = (this.finishers.get(key) ?? 0) + 1;
    this.finishers.set(key, rank);
    return rank;
  }

  private nameOf(id: RiderId) {
    const c = this.session.sim.controllers.get(id);
    return c ? shortName(c.profile.name) : "Someone";
  }

  private isPacer(id: RiderId) {
    return this.session.sim.controllers.get(id)?.profile.npc?.pacer ?? false;
  }

  /** Roads ridden (any route, either way) and the ride-every-road achievement. */
  private trackRoads(route: Route, pos: number, now: number) {
    if (this.turn) {
      this.coverage.lift();
      return;
    }
    const at = this.world.toEdge(route.id, pos);
    if (!at) {
      this.coverage.lift();
      return;
    }
    const road = this.coverage.visit(at.edge, at.s);
    if (road) {
      const p = this.coverage.progress();
      this.callout("info", `New road: ${road.name}`, `${p.ridden} / ${p.total} roads ridden`);
      this.audio?.cue("new-road");
      if (this.coverage.complete) this.unlock(ACHIEVEMENTS.tour);
    }
    if (this.coverage.dirty && now - this.coverageSavedAt > 5000) {
      this.coverageSavedAt = now;
      saveCoverage(this.coverage);
    }
  }

  private unlock(a: { id: string; name: string; detail: string }) {
    if (!this.coverage.award(a.id)) return;
    saveCoverage(this.coverage);
    this.callout("trophy", `Achievement: ${a.name}`, a.detail);
    this.audio?.cue("achievement");
  }

  private callout(tone: Callout["tone"], title: string, detail?: string) {
    const now = Date.now();
    this.callouts = this.callouts.filter((c) => now - c.at < CALLOUT_TTL);
    if (this.callouts.some((c) => c.title === title && now - c.at < 8000)) return;
    this.callouts.push({ id: (this.calloutSeq += 1), tone, title, detail, at: now });
    if (this.callouts.length > 4) this.callouts.shift();
  }

  /**
   * Turns rider movement into race events: segment starts/finishes for
   * everyone (with ranks), laps, passes involving you, plus the peloton's
   * group events. Pushes them to the renderer and raises HUD callouts.
   */
  private trackRace(riding: boolean) {
    const local = this.session.local;
    const me = local.state;
    const myRoute = this.world.routeById(me.routeId);
    const myPos = routePos(me);
    const L = myRoute.length;
    const simNow = this.session.sim.time;
    const peloton = this.session.peloton;
    peloton.sync(simNow, this.session.sim.riders);
    /** Riders you can be compared with along the road: same route, same direction. */
    const withMe = (s: { routeId: string }) => s.routeId === me.routeId;

    for (const c of this.session.controllers) {
      const id = c.profile.id;
      const s = c.state;
      const isLocal = c === local;
      const route = this.world.routeById(s.routeId);
      const RL = route.length;
      const pos = routePos(s);
      const freshTracker = () => (isLocal ? null : new SegmentTracker(route.segments, RL, () => null));
      let track = this.tracks.get(id);
      if (!track) {
        track = { prevPos: pos, routeId: s.routeId, segments: freshTracker(), side: 0, lastPassAt: -Infinity };
        track.segments?.update(pos, simNow);
        this.tracks.set(id, track);
        continue;
      }
      const prev = track.prevPos;
      track.prevPos = pos;
      // Teleports and route switches (U-turns) aren't riding: start over.
      if (track.routeId !== s.routeId || Math.abs(pos - prev) > LOCAL_TEAR) {
        track.routeId = s.routeId;
        track.segments = freshTracker();
        track.segments?.update(pos, simNow);
        track.side = 0;
        continue;
      }
      if (isLocal && (!riding || this.turn)) continue;

      for (const seg of route.segments) {
        if (crossedLapPoint(prev, pos, seg.start, RL)) {
          this.events.push({ type: "segment-start", riderId: id, segmentId: seg.id });
        }
      }
      if (track.segments) {
        for (const effort of track.segments.update(pos, simNow)) {
          this.events.push({
            type: "segment-complete",
            riderId: id,
            segmentId: effort.segmentId,
            elapsed: effort.elapsed,
            isPersonalBest: false,
            rank: this.rankFor(route, effort.segmentId, pos),
          });
        }
      }
      const lap = Math.floor(pos / RL);
      const onTour = s.routeId === TOUR_ID || s.routeId === TOUR_REVERSE_ID;
      if (isLocal && onTour && pos > prev) this.tourRidden += pos - prev;
      if (pos > prev && lap > Math.floor(prev / RL)) {
        this.events.push({ type: "lap", riderId: id, lap: lap + 1 });
        // Finishing the Tour of Cycloopia (most of it actually ridden) is riding every road.
        if (isLocal && onTour && this.tourRidden >= 0.9 * RL) this.unlock(ACHIEVEMENTS.tour);
        if (isLocal) this.callout("info", `Lap ${lap + 1}`, `${Math.round(RL / 100) / 10} km loop`);
      }

      // Passes involving you, with hysteresis so wheel-to-wheel shuffling and
      // paceline rotations don't spam. Oncoming riders never "pass" you.
      if (!isLocal && riding) {
        if (!withMe(s)) {
          track.side = 0;
          continue;
        }
        const gap = loopDelta(myPos, pos, L);
        if (Math.abs(gap) >= 15) {
          track.side = 0;
        } else {
          const side = gap > 1.5 ? 1 : gap < -1.5 ? -1 : track.side;
          const intent = peloton.intents.get(id);
          const rotating = intent === "drift" || intent === "pull-through";
          const rel = me.speed - s.speed;
          if (track.side === 1 && side === -1 && rel > 1 && !rotating && simNow - track.lastPassAt > 30000) {
            track.lastPassAt = simNow;
            this.events.push({ type: "overtake", riderId: local.profile.id, passedId: id });
            this.callout("pass", `Passed ${shortName(c.profile.name)}`);
          } else if (track.side === -1 && side === 1 && rel < -1 && !rotating && simNow - track.lastPassAt > 30000) {
            track.lastPassAt = simNow;
            this.events.push({ type: "caught", riderId: local.profile.id, byId: id });
            this.callout("warn", `Caught by ${shortName(c.profile.name)}`);
          }
          track.side = side;
        }
      }
    }
    for (const id of this.tracks.keys()) if (!this.session.sim.controllers.has(id)) this.tracks.delete(id);

    // Group events from the peloton (bots' tactics + group detection).
    for (const e of this.session.drainEvents()) {
      this.events.push(e);
      if (!riding) continue;
      if (e.type === "attack") {
        const attacker = this.session.sim.riders.get(e.riderId);
        if (attacker && withMe(attacker) && Math.abs(loopDelta(myPos, routePos(attacker), L)) < 250) {
          this.callout("attack", "Attack!", `${this.nameOf(e.riderId)} goes clear`);
        }
      } else if (e.type === "dropped") {
        const rider = this.session.sim.riders.get(e.riderId);
        if (e.riderId === local.profile.id) this.callout("warn", "Gap opening", "Dig in — get back on the wheel");
        else if (rider && withMe(rider) && !this.isPacer(e.riderId) && Math.abs(loopDelta(myPos, routePos(rider), L)) < 120) {
          this.callout("info", `${this.nameOf(e.riderId)} is dropped`);
        }
      } else if (e.type === "group-formed" && e.riderIds.includes(local.profile.id)) {
        this.callout("group", `Group of ${e.riderIds.length}`, `Sit in to save ${Math.round(MAX_DRAFT * 90)}%`);
      }
    }

    // Breakaway gap: announce as it grows once you've ridden clear.
    if (riding && simNow >= this.nextGapCheckAt) {
      this.nextGapCheckAt = simNow + 1000;
      let ahead = Infinity;
      let behind = Infinity;
      let behindId: RiderId | null = null;
      for (const s of this.session.sim.riders.values()) {
        if (s.id === me.id || !withMe(s)) continue;
        const gap = loopDelta(myPos, routePos(s), L);
        if (gap > 0) ahead = Math.min(ahead, gap);
        else if (-gap < behind) {
          behind = -gap;
          behindId = s.id;
        }
      }
      const seconds = behind / Math.max(3, me.speed);
      if (seconds < 3) this.gapLevel = 0;
      else if (ahead > 15 && behind < 800 && behindId) {
        const level = [60, 30, 20, 10, 5].find((t) => seconds >= t) ?? 0;
        if (level > this.gapLevel) {
          this.gapLevel = level;
          this.callout("pass", `+${level}s gap`, `on ${this.nameOf(behindId)}`);
        }
      }
    }
  }

  /** This frame's moments that matter to the music (local rider only), plus workout interval changes. */
  private cueAudio(route: Route, workout: { active: boolean; targetPower: number | null }) {
    const audio = this.audio!;
    const me = this.session.local.profile.id;
    const cue = (c: MusicCue) => audio.cue(c);
    for (const e of this.events) {
      if (e.type === "segment-complete" && e.riderId === me) {
        const kind = route.segments.find((s) => s.id === e.segmentId)?.kind;
        if (kind === "climb") cue("kom");
        else if (kind === "sprint") cue("sprint");
        if (e.isPersonalBest) cue("pb");
      } else if (e.type === "lap" && e.riderId === me) cue("lap");
      else if (e.type === "dropped" && e.riderId === me) cue("dropped");
      else if (e.type === "group-formed" && e.riderIds.includes(me)) cue("regrouped");
    }
    // A step in the workout's target (not a ramp's creep) is a new interval.
    const target = workout.active ? workout.targetPower : null;
    if (target !== null && this.lastTarget !== null && Math.abs(target - this.lastTarget) >= 0.08 * this.settings.ftp) {
      cue(target > this.lastTarget ? "interval-up" : "interval-down");
    }
    this.lastTarget = target;
  }

  private ftpOf(c: RiderController) {
    if (c === this.session.local) return this.settings.ftp;
    if (c.profile.npc) return c.profile.npc.ftp;
    return 3 * c.profile.weight;
  }

  private publishHud(now: number, elevation: number, mode: TrainerMode) {
    const local = this.session.local;
    const s = local.state;
    const route = this.world.routeById(s.routeId);
    const pos = routePos(s);
    const power3s = this.powerWindow.length
      ? this.powerWindow.reduce((a, b) => a + b.p, 0) / this.powerWindow.length
      : 0;

    const nearby: NearbyRider[] = [];
    const positions: HudState["positions"] = [];
    for (const c of this.session.controllers) {
      const isLocal = c === local;
      const theirPos = routePos(c.state);
      if (!isLocal && c.state.routeId !== s.routeId) {
        // Another route: show it on the map/profile where it is on our road
        // (if it shares it), but never compare gaps across routes.
        const at = this.world.project(c.state.routeId, theirPos, s.routeId);
        if (at !== null) positions.push({ id: c.profile.id, distance: at, color: c.profile.appearance.jersey, isLocal, oncoming: true });
        continue;
      }
      const gap = isLocal ? 0 : loopDelta(pos, theirPos, route.length);
      positions.push({ id: c.profile.id, distance: wrap(theirPos, route.length), color: c.profile.appearance.jersey, isLocal });
      if (Math.abs(gap) > 800) continue;
      const refSpeed = Math.max(3, (s.speed + c.state.speed) / 2);
      nearby.push({
        id: c.profile.id,
        name: isLocal ? "You" : c.profile.name,
        color: c.profile.appearance.jersey,
        isLocal,
        gap,
        timeGap: gap / refSpeed,
        wkg: c.state.power / c.profile.weight,
        power: c.state.power,
        isPacer: c.profile.npc?.pacer ?? false,
      });
    }
    nearby.sort((a, b) => b.gap - a.gap);

    const active = this.turn ? null : this.segments.current(pos, this.elapsed);
    const hud: HudState = {
      started: this.started,
      connection: this.session.connection,
      routeId: route.id,
      routeName: route.name,
      canUTurn: this.canUTurn,
      turning: this.turn !== null,
      power: s.power,
      power3s,
      cadence: s.cadence,
      heartRate: s.heartRate,
      speed: s.speed * 3.6,
      wkg: power3s / this.settings.weight,
      distance: this.started ? s.distance - this.startDistance : 0,
      elapsed: this.elapsed,
      ascent: this.ascent,
      elevation,
      grade: route.gradeAt(pos) * 100,
      trainerGrade: this.trainer.appliedGrade,
      trainerMode: mode,
      draft: s.draft,
      lap: Math.floor(pos / route.length) + 1,
      lapDistance: wrap(pos, route.length),
      upcomingGrade: route.averageGrade(pos, 400) * 100,
      segment: active
        ? {
            name: active.segment.name,
            kind: active.segment.kind,
            remaining: active.remaining,
            elapsed: active.elapsed,
            best: this.pbs[pbKey(route.id, active.segment.id)] ?? null,
          }
        : null,
      lastEffort: this.lastEffort && now - this.lastEffort.at < 9000 ? this.lastEffort : null,
      nearby,
      positions,
      groupSize: this.session.peloton.groupSize(local.profile.id),
      callouts: this.callouts.filter((c) => now - c.at < CALLOUT_TTL),
    };
    this.hud = hud;
    this.listeners.forEach((l) => l(hud));

    if (this.audio) {
      const at = route.sample(pos);
      const place = placeAt(this.world, route.id, at.x, at.y, at.z);
      this.audio.frame({
        riding: this.started && !this.paused,
        paused: this.paused,
        cadence: s.cadence,
        power3s,
        ftp: this.settings.ftp,
        speed: hud.speed,
        grade: hud.grade,
        groupSize: hud.groupSize,
        segment: hud.segment ? { kind: hud.segment.kind, remaining: hud.segment.remaining } : null,
        breakaway: Number.isFinite(this.gapLevel) && this.gapLevel >= 5,
        routeId: route.id,
        surface: route.surfaceAt(pos),
        ...place,
      });
    }
  }
}
