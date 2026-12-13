import { LocalRiderController, PredictedRiderController, type RiderController } from "../core/controllers";
import type { GameEvent } from "../core/events";
import { createRng } from "../core/math";
import { Peloton } from "../core/peloton";
import { RideSimulation } from "../core/simulation";
import { routePos, type RiderId, type RiderProfile } from "../core/types";
import type { World } from "../world/island";
import { BOTS } from "../world/riders";
import { oncomingGapIn, spawnBunchBot } from "./bunch";
import { StateCodec } from "./codec";
import { PING_INTERVAL, PROTOCOL_VERSION, STATE_BROADCAST_INTERVAL, type NetRider, type ServerMessage } from "./protocol";
import type { Transport, TransportStatus } from "./transport";

export type SessionListener = {
  riderAdded?: (controller: RiderController) => void;
  riderRemoved?: (id: RiderId) => void;
  /** Name, kit or body changed (re-dress the rider). */
  riderChanged?: (controller: RiderController) => void;
};

export type SessionOptions = {
  world: World;
  worldId: string;
  profile: Omit<RiderProfile, "kind">;
  transport: Transport;
  /** Number of AI riders in your bunch (0..BOTS.length) */
  bots: number;
  /** Position along the start route (m). */
  startDistance?: number;
  /** Route the local rider (and the AI bunch) starts on; default: the world's default route. */
  routeId?: string;
};

/**
 * - `offline`: no server; bots simulated here.
 * - `connecting` / `online`: server-driven world.
 * - `reconnecting`: lost the server mid-ride; everyone keeps riding their last effort until it's back.
 */
export type ConnectionState = "offline" | "connecting" | "online" | "reconnecting";

/** Clock-offset samples kept (the lowest-latency one wins). */
const CLOCK_SAMPLES = 16;
/**
 * The clock we predict with slews towards the estimate at most this fast (ms
 * per second), so a new best sample doesn't jump everyone on screen by
 * speed × change (80 ms at 15 m/s is 1.2 m). Further off than CLOCK_SNAP it
 * jumps (first sync, reconnect).
 */
const CLOCK_SLEW = 20;
/** Samples (1 a second) that set the clock directly after (re)connecting. */
const CLOCK_SETTLE = 4;
const CLOCK_SNAP = 500;
const RECONNECT_MIN = 1000;
const RECONNECT_MAX = 10000;

const wallClock = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

/**
 * A ride session: the simulation plus everyone in it. Owns the transport,
 * publishes the local rider's state and folds everyone else into the same
 * simulation as the local rider.
 *
 * Offline (`OfflineTransport`), your bunch of AI riders is simulated here,
 * in the browser. Online (`transport.hostsNpcs`), the server simulates the
 * AI riders for everyone and streams in whoever is near you — bots and
 * players alike — as `PredictedRiderController`s. If the server can't be
 * reached at the start the session falls back to offline bots; if it drops
 * mid-ride the session keeps reconnecting while everyone rides on.
 */
export class GameSession {
  readonly sim: RideSimulation;
  readonly local: LocalRiderController;
  /** Group state: offline it drives the bots; online it mirrors the server's intents and still groups riders for the HUD. */
  readonly peloton: Peloton;
  private listeners = new Set<SessionListener>();
  private unsubscribe: (() => void)[] = [];
  private lastBroadcast = -Infinity;
  /** Bots wanted (online: asked of the server; offline: spawned here). */
  private botTarget = 0;
  private botCount = 0;
  /** Route the AI bunch rides (bots keep their direction when you U-turn). */
  private botRouteId: string;
  private conn: ConnectionState;
  /** Server clock − wall clock (ms), from the lowest-RTT ping. */
  private clockOffset = 0;
  /** Where `clockOffset` is heading (the best sample's estimate). */
  private clockTarget = 0;
  private clockSamples: { rtt: number; offset: number }[] = [];
  private lastPingAt = -Infinity;
  private serverEvents: GameEvent[] = [];
  private codec: StateCodec;
  private idOfHandle = new Map<number, RiderId>();
  private handleOf = new Map<RiderId, number>();
  private resumeToken: string | undefined;
  private reconnectDelay = RECONNECT_MIN;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(private options: SessionOptions) {
    const { world, profile } = options;
    const routeId = options.routeId && world.hasRoute(options.routeId) ? options.routeId : world.route.id;
    this.botRouteId = routeId;
    this.conn = options.transport.hostsNpcs ? "connecting" : "offline";
    this.codec = new StateCodec(world.routes.map((r) => r.id));
    this.sim = new RideSimulation(world.route, (id) => world.routeById(id), oncomingGapIn(world));
    this.peloton = new Peloton(world.route.length, world.segments, (id) => (world.hasRoute(id) ? world.routeById(id) : null));
    this.local = new LocalRiderController({ ...profile, kind: "local" }, routeId, 0, 1.2);
    this.local.state.routeOffset = options.startDistance ?? 0;
    this.sim.add(this.local);
    this.setBotCount(options.bots);
  }

  /** Route the local rider is on right now. */
  get routeId() {
    return this.local.state.routeId;
  }

  get connection(): ConnectionState {
    return this.conn;
  }

  /** Are the AI riders server-driven? */
  get serverNpcs() {
    return this.conn !== "offline";
  }

  /** Best estimate of the server clock (ms) now. */
  serverNow = () => wallClock() + this.clockOffset;

  /** Position of the local rider projected onto `routeId` (same spot of road), or its own position. */
  private localPosOn(routeId: string) {
    const s = this.local.state;
    if (s.routeId === routeId) return routePos(s);
    return this.options.world.project(s.routeId, routePos(s), routeId) ?? routePos(s);
  }

  /**
   * Before the start: put the local rider on the start line of `routeId` and
   * the AI bunch around them (they ride that route from then on).
   */
  selectRoute(routeId: string, startDistance = this.options.startDistance ?? 0) {
    const { world } = this.options;
    if (!world.hasRoute(routeId)) return;
    this.local.moveToRoute(routeId, startDistance, 1.2);
    this.local.state.speed = 0;
    this.botRouteId = routeId;
    if (this.serverNpcs) {
      this.options.transport.send({ t: "route", routeId, position: startDistance });
      return;
    }
    const bots = this.botCount;
    this.setBotCount(0);
    this.setBotCount(bots);
  }

  /**
   * Online: ask the server to (re)place your bunch around where you are now
   * (dev teleports). Offline bots are moved by the caller.
   */
  bringBunch() {
    if (this.conn !== "online") return;
    this.botRouteId = this.local.state.routeId;
    this.options.transport.send({ t: "route", routeId: this.botRouteId, position: routePos(this.local.state) });
  }

  /** Your name, kit or body changed: tell everyone who can see you. */
  updateProfile() {
    if (this.conn !== "online") return;
    const { name, weight, height, appearance } = this.local.profile;
    this.options.transport.send({ t: "profile", profile: { name, weight, height, appearance } });
  }

  async connect() {
    const { transport } = this.options;
    this.unsubscribe.push(
      transport.onMessage((m) => this.handle(m)),
      transport.onFrame((f) => this.frame(f)),
      transport.onStatus((s) => this.status(s))
    );
    try {
      await transport.connect();
    } catch (e) {
      if (!transport.hostsNpcs) throw e;
      console.warn("[cycloop] server unreachable, riding with local AI riders:", e instanceof Error ? e.message : e);
      this.goOffline();
      return;
    }
    this.hello();
  }

  private hello() {
    const { transport, worldId } = this.options;
    transport.send({
      t: "hello",
      v: PROTOCOL_VERSION,
      worldId,
      routeId: this.botRouteId,
      position: this.localPosOn(this.botRouteId),
      bots: this.botTarget,
      profile: this.local.profile,
      resume: this.resumeToken,
    });
  }

  subscribe(listener: SessionListener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get controllers(): Iterable<RiderController> {
    return this.sim.controllers.values();
  }

  /** Called every animation frame with real elapsed seconds. */
  tick(seconds: number) {
    const slew = CLOCK_SLEW * seconds;
    this.clockOffset += Math.max(-slew, Math.min(slew, this.clockTarget - this.clockOffset));
    this.sim.advance(seconds);
    if (this.sim.time - this.lastBroadcast >= STATE_BROADCAST_INTERVAL) {
      this.lastBroadcast = this.sim.time;
      this.options.transport.send({ t: "state", s: this.local.state, ...(this.conn === "online" ? { at: this.serverNow() } : {}) });
    }
    const wall = wallClock();
    if (this.conn === "online" && wall - this.lastPingAt >= PING_INTERVAL) {
      this.lastPingAt = wall;
      this.options.transport.send({ t: "ping", c: wall });
    }
  }

  /** Race events since the last call: the server's group events online, the local peloton's offline. */
  drainEvents(): GameEvent[] {
    const local = this.peloton.drain();
    if (!this.serverNpcs) return local;
    const out = this.serverEvents;
    this.serverEvents = [];
    return out;
  }

  setBotCount(count: number) {
    const target = Math.max(0, Math.min(BOTS.length, count));
    this.botTarget = target;
    if (this.serverNpcs) {
      if (this.conn === "online") this.options.transport.send({ t: "bots", count: target });
      return;
    }
    const routeId = this.botRouteId;
    const base = this.localPosOn(routeId);
    const rng = createRng(4242 + target);
    while (this.botCount < target) {
      this.add(spawnBunchBot(this.botCount, routeId, base, rng, this.peloton));
      this.botCount += 1;
    }
    while (this.botCount > target) {
      this.botCount -= 1;
      this.remove(BOTS[this.botCount].profile.id);
    }
  }

  dispose() {
    this.disposed = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.unsubscribe.forEach((u) => u());
    this.options.transport.close();
    this.listeners.clear();
  }

  /** Couldn't reach the server: drop its riders and simulate bots here instead. */
  private goOffline() {
    this.conn = "offline";
    for (const c of [...this.sim.controllers.values()]) if (c !== this.local) this.remove(c.profile.id);
    this.idOfHandle.clear();
    this.handleOf.clear();
    this.serverEvents = [];
    this.setBotCount(this.botTarget);
  }

  private status(status: TransportStatus) {
    if (this.disposed || this.conn === "offline") return;
    if (status === "closed" && this.conn === "online") {
      // Lost the server mid-ride: everyone rides on (last effort) while we retry.
      this.conn = "reconnecting";
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect() {
    if (this.disposed || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      if (this.disposed) return;
      try {
        await this.options.transport.connect();
        this.reconnectDelay = RECONNECT_MIN;
        this.clockSamples = [];
        this.hello();
      } catch {
        this.reconnectDelay = Math.min(RECONNECT_MAX, this.reconnectDelay * 2);
        this.scheduleReconnect();
      }
    }, this.reconnectDelay);
  }

  private add(controller: RiderController) {
    this.sim.add(controller);
    this.listeners.forEach((l) => l.riderAdded?.(controller));
  }

  private remove(id: RiderId) {
    const h = this.handleOf.get(id);
    if (h !== undefined) {
      this.handleOf.delete(id);
      if (this.idOfHandle.get(h) === id) this.idOfHandle.delete(h);
    }
    if (!this.sim.controllers.has(id)) return;
    this.sim.remove(id);
    this.peloton.intents.delete(id);
    this.listeners.forEach((l) => l.riderRemoved?.(id));
  }

  private addRemote({ profile, h }: NetRider) {
    if (profile.id === this.local.profile.id) return;
    const old = this.handleOf.get(profile.id);
    if (old !== undefined && this.idOfHandle.get(old) === profile.id) this.idOfHandle.delete(old);
    this.idOfHandle.set(h, profile.id);
    this.handleOf.set(profile.id, h);
    const existing = this.sim.controllers.get(profile.id);
    if (existing instanceof PredictedRiderController) {
      existing.updateProfile(profile);
      return;
    }
    const kind = profile.kind === "bot" || profile.npc ? "bot" : "remote";
    this.add(new PredictedRiderController({ ...profile, kind }, this.options.world.route.id, this.serverNow));
  }

  private clockSample(sentAt: number, serverTime: number) {
    const now = wallClock();
    const rtt = now - sentAt;
    this.clockSamples.push({ rtt, offset: serverTime + rtt / 2 - now });
    if (this.clockSamples.length > CLOCK_SAMPLES) this.clockSamples.shift();
    let best = this.clockSamples[0];
    for (const s of this.clockSamples) if (s.rtt < best.rtt) best = s;
    this.clockTarget = best.offset;
    // The first few samples settle the clock (nothing's moving smoothly yet to disturb); then it slews.
    if (this.clockSamples.length <= CLOCK_SETTLE || Math.abs(this.clockTarget - this.clockOffset) > CLOCK_SNAP) this.clockOffset = this.clockTarget;
  }

  private frame(data: Uint8Array) {
    const frame = this.codec.decode(data, (h) => this.idOfHandle.get(h) ?? null);
    if (!frame) return;
    for (const { state, intent } of frame.riders) {
      const c = this.sim.controllers.get(state.id);
      if (!(c instanceof PredictedRiderController)) continue;
      c.push(state, intent);
      if (intent) this.peloton.intents.set(state.id, intent);
    }
  }

  private handle(message: ServerMessage) {
    switch (message.t) {
      case "welcome": {
        if (!this.options.transport.hostsNpcs) break; // offline transport's echo
        this.conn = "online";
        this.resumeToken = message.resume;
        // Rough clock until the first pong (ignores latency).
        if (!this.clockSamples.length) this.clockOffset = this.clockTarget = message.time - wallClock();
        // A fresh view of the world (first connect, or back after a drop): forget anyone not in it.
        const here = new Set(message.riders.map((r) => r.profile.id));
        for (const c of [...this.sim.controllers.values()]) if (c !== this.local && !here.has(c.profile.id)) this.remove(c.profile.id);
        this.idOfHandle.clear();
        this.handleOf.clear();
        message.riders.forEach((r) => this.addRemote(r));
        break;
      }
      case "join":
        this.addRemote(message);
        break;
      case "leave":
        this.remove(message.id);
        break;
      case "profile": {
        const c = this.sim.controllers.get(message.profile.id);
        if (c instanceof PredictedRiderController) {
          c.updateProfile(message.profile);
          this.listeners.forEach((l) => l.riderChanged?.(c));
        }
        break;
      }
      case "events":
        if (this.serverNpcs) this.serverEvents.push(...message.events);
        if (this.serverEvents.length > 64) this.serverEvents.splice(0, this.serverEvents.length - 64);
        break;
      case "pong":
        this.clockSample(message.c, message.s);
        break;
      case "error":
        console.warn("[cycloop] server:", message.message);
        if (this.conn === "connecting") this.goOffline();
        break;
      default:
        break;
    }
  }
}
