import {
  BotController,
  LocalRiderController,
  RemoteRiderController,
  type RiderController,
} from "../core/controllers";
import { createRng, loopDelta } from "../core/math";
import { Peloton } from "../core/peloton";
import { RideSimulation } from "../core/simulation";
import { routePos, type RiderId, type RiderProfile, type RiderState } from "../core/types";
import type { World } from "../world/island";
import { BOTS } from "../world/riders";
import { PROTOCOL_VERSION, STATE_BROADCAST_INTERVAL, type ServerMessage } from "./protocol";
import type { Transport } from "./transport";

export type SessionListener = {
  riderAdded?: (controller: RiderController) => void;
  riderRemoved?: (id: RiderId) => void;
};

export type SessionOptions = {
  world: World;
  worldId: string;
  profile: Omit<RiderProfile, "kind">;
  transport: Transport;
  /** Number of AI riders to spawn (0..BOTS.length) */
  bots: number;
  /** Position along the start route (m). */
  startDistance?: number;
  /** Route the local rider (and the AI bunch) starts on; default: the world's default route. */
  routeId?: string;
  /** AI riders riding the opposite direction (testing two-way traffic). */
  oncomingBots?: number;
};

const ONCOMING_SUFFIX = "-oncoming";

/**
 * A ride session: the simulation plus everyone in it. Owns the transport,
 * publishes the local rider's state and folds remote riders into the same
 * simulation as local and AI riders.
 */
export class GameSession {
  readonly sim: RideSimulation;
  readonly local: LocalRiderController;
  /** Shared group/tactics state for AI riders (also emits race events). */
  readonly peloton: Peloton;
  private listeners = new Set<SessionListener>();
  private unsubscribe: (() => void) | null = null;
  private lastBroadcast = -Infinity;
  private botCount = 0;
  private oncomingCount = 0;
  /** Route the AI bunch rides (bots keep their direction when you U-turn). */
  private botRouteId: string;

  constructor(private options: SessionOptions) {
    const { world, profile } = options;
    const routeId = options.routeId && world.hasRoute(options.routeId) ? options.routeId : world.route.id;
    this.botRouteId = routeId;
    this.sim = new RideSimulation(world.route, (id) => world.routeById(id), (a, b) => this.oncomingGap(a, b));
    this.peloton = new Peloton(world.route.length, world.segments, (id) => (world.hasRoute(id) ? world.routeById(id) : null));
    this.local = new LocalRiderController({ ...profile, kind: "local" }, routeId, 0, 1.2);
    this.local.state.routeOffset = options.startDistance ?? 0;
    this.sim.add(this.local);
    this.setBotCount(options.bots);
    this.setOncomingBotCount(options.oncomingBots ?? 0);
  }

  /** Route the local rider is on right now. */
  get routeId() {
    return this.local.state.routeId;
  }

  /**
   * Signed distance (+ = ahead of `rider`) to `other` if `other` rides the
   * same road the opposite way, else null. Never compares distances across
   * routes: `other` is projected onto `rider`'s route through the road graph.
   */
  private oncomingGap(rider: RiderState, other: RiderState): number | null {
    const { world } = this.options;
    const route = world.routeById(rider.routeId);
    if (route.oppositeId !== other.routeId) return null;
    const q = world.project(other.routeId, routePos(other), rider.routeId);
    return q === null ? null : loopDelta(routePos(rider), q, route.length);
  }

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
    const bots = this.botCount;
    const oncoming = this.oncomingCount;
    this.setBotCount(0);
    this.setOncomingBotCount(0);
    this.setBotCount(bots);
    this.setOncomingBotCount(oncoming);
  }

  async connect() {
    const { transport, worldId, world } = this.options;
    this.unsubscribe = transport.onMessage((m) => this.handle(m));
    await transport.connect();
    transport.send({
      t: "hello",
      v: PROTOCOL_VERSION,
      worldId,
      routeId: this.local.state.routeId,
      profile: this.local.profile,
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
    this.sim.advance(seconds);
    if (this.sim.time - this.lastBroadcast >= STATE_BROADCAST_INTERVAL) {
      this.lastBroadcast = this.sim.time;
      this.options.transport.send({ t: "state", s: this.local.state });
    }
  }

  setBotCount(count: number) {
    const target = Math.max(0, Math.min(BOTS.length, count));
    const routeId = this.botRouteId;
    const base = this.localPosOn(routeId);
    const rng = createRng(4242 + target);
    while (this.botCount < target) {
      const def = BOTS[this.botCount];
      // Pacers lead out; everyone else starts in a few loose bunches around
      // you so groups form (and break up) naturally within the first minute.
      const bunch = [35, -45, 140, 260][this.botCount % 4];
      const offset = def.personality.steady ? 25 + this.botCount * 12 : bunch + (rng() - 0.5) * 30;
      const bot = new BotController(
        { ...def.profile, kind: "bot" },
        routeId,
        0,
        (rng() - 0.5) * 3.6,
        def.personality,
        1000 + this.botCount,
        this.peloton
      );
      bot.state.routeOffset = base + offset;
      this.add(bot);
      this.botCount += 1;
    }
    while (this.botCount > target) {
      this.botCount -= 1;
      this.remove(BOTS[this.botCount].profile.id);
    }
  }

  /**
   * AI riders on the opposite-direction route (dev/testing): they start a
   * few hundred metres up the road and come towards you on their own side.
   */
  setOncomingBotCount(count: number) {
    const { world } = this.options;
    const opp = world.routeById(this.botRouteId).oppositeId;
    const target = opp ? Math.max(0, Math.min(BOTS.length, count)) : 0;
    while (this.oncomingCount < target && opp) {
      const i = this.oncomingCount;
      const def = BOTS[BOTS.length - 1 - (i % BOTS.length)];
      // Ahead of you on your road = behind them on theirs, so they ride towards you.
      const ahead = 180 + i * 70 + (i % 2) * 25;
      const at = world.project(this.botRouteId, this.localPosOn(this.botRouteId) + ahead, opp) ?? 0;
      const bot = new BotController(
        { ...def.profile, id: def.profile.id + ONCOMING_SUFFIX, kind: "bot" },
        opp,
        0,
        1.2 + (i % 3) * 0.4,
        def.personality,
        2000 + i,
        this.peloton
      );
      bot.state.routeOffset = at;
      this.add(bot);
      this.oncomingCount += 1;
    }
    while (this.oncomingCount > target) {
      this.oncomingCount -= 1;
      this.remove(BOTS[BOTS.length - 1 - (this.oncomingCount % BOTS.length)].profile.id + ONCOMING_SUFFIX);
    }
  }

  dispose() {
    this.unsubscribe?.();
    this.options.transport.close();
    this.listeners.clear();
  }

  private add(controller: RiderController) {
    this.sim.add(controller);
    this.listeners.forEach((l) => l.riderAdded?.(controller));
  }

  private remove(id: RiderId) {
    this.sim.remove(id);
    this.peloton.intents.delete(id);
    this.listeners.forEach((l) => l.riderRemoved?.(id));
  }

  private handle(message: ServerMessage) {
    // Remote riders report their own route in every state snapshot.
    const routeId = this.options.world.route.id;
    switch (message.t) {
      case "welcome":
        message.riders.forEach((p) => {
          if (p.id !== this.local.profile.id) {
            this.add(new RemoteRiderController({ ...p, kind: "remote" }, routeId));
          }
        });
        break;
      case "join":
        if (message.profile.id !== this.local.profile.id) {
          this.add(new RemoteRiderController({ ...message.profile, kind: "remote" }, routeId));
        }
        break;
      case "leave":
        this.remove(message.id);
        break;
      case "states":
        for (const s of message.states) {
          const c = this.sim.controllers.get(s.id);
          if (c instanceof RemoteRiderController) c.push(s, this.sim.time);
        }
        break;
      default:
        break;
    }
  }
}
