import { BotController, EffortReplay, type RiderController, type SimulationContext } from "../core/controllers";
import type { GameEvent } from "../core/events";
import { clamp, createRng } from "../core/math";
import { Peloton } from "../core/peloton";
import { RideSimulation } from "../core/simulation";
import { createRiderState, routePos, type RiderId, type RiderProfile, type RiderState } from "../core/types";
import { oncomingGapIn, spawnBunchBot } from "../net/bunch";
import { StateCodec } from "../net/codec";
import { PROTOCOL_VERSION, SERVER_BROADCAST_INTERVAL, type ClientMessage, type NetRider, type ServerMessage } from "../net/protocol";
import type { World } from "../world/island";
import { ambientPopulation } from "../world/population";
import { BOTS } from "../world/riders";

/** Anything the room can talk to (a WebSocket in production, a fake in tests). */
export type RoomClient = {
  send(message: ServerMessage): void;
  /** Binary state frame (`net/codec.ts`). */
  sendFrame(frame: Uint8Array): void;
};

type Hello = Extract<ClientMessage, { t: "hello" }>;

/** Fine grid (m) for picking the nearest riders out of a crowd. */
const FINE_CELL = 50;

/** A freed rider handle isn't handed out again for this long (ms). */
const HANDLE_QUARANTINE = 10000;

/** Reports older than this (ms) and the server replays the player's last effort. */
const REPORT_HOLD = 1000;
/** Longest stall (s) the room clock catches up on; beyond it, clients resync. */
const MAX_CATCH_UP = 5;
/** A player's report corrects where the server shows them over this time constant (s), not in one step. */
const REPORT_EASE = 0.3;
/** Further off than this (m), a report snaps (teleport, rejoin). */
const REPORT_SNAP = 25;

/**
 * A player as the server sees them: their last report carried forward at
 * the reported speed (≤ 1 s), then on their last effort through the physics
 * until they report again — bots draft, chase and group with where the
 * player is *now*, and a stalled tab doesn't freeze them on the road.
 */
class PlayerProxy implements RiderController {
  readonly state: RiderState;
  private reported: RiderState | null = null;
  /** Server time the report was true. */
  private reportedAt = 0;
  /** Where we show them minus where the report says they are (m); eased away. */
  private error = 0;
  private replay: EffortReplay | null = null;

  constructor(readonly profile: RiderProfile, routeId: string) {
    this.state = createRiderState(profile.id, routeId);
  }

  /** `at`: server time the report was true; `now`: server time now. */
  report(s: RiderState, at: number, now: number) {
    const was = this.reported ? this.state : null;
    const truth = s.distance + s.speed * ((now - at) / 1000);
    let error = was && was.routeId === s.routeId && was.routeOffset === s.routeOffset ? was.distance - truth : 0;
    if (Math.abs(error) > REPORT_SNAP) error = 0;
    this.reported = s;
    this.reportedAt = at;
    this.error = error;
    const crank = this.state.crank;
    Object.assign(this.state, s);
    this.state.crank = crank;
    this.state.distance = truth + error;
  }

  /** Put the player somewhere before their first state arrives (or on a route change). */
  place(routeId: string, position: number) {
    this.state.routeId = routeId;
    this.state.routeOffset = position - this.state.distance;
  }

  bodyChanged() {
    this.replay = null;
  }

  update(dt: number, ctx: SimulationContext) {
    const s = this.reported;
    if (s) {
      const age = ctx.time - this.reportedAt;
      if (age <= REPORT_HOLD) {
        this.error *= Math.exp(-dt / REPORT_EASE);
        // Never backwards (a big lead eases out by slowing, not reversing).
        this.state.distance = Math.max(this.state.distance, s.distance + s.speed * (age / 1000) + this.error);
      }
      else (this.replay ??= new EffortReplay(this.profile)).step(this.state, s.power, dt, ctx);
    }
    this.state.time = ctx.time;
  }
}

type Player = {
  /** null while disconnected (grace period: still riding, waiting for a resume) */
  client: RoomClient | null;
  proxy: PlayerProxy;
  /** Home route: their bunch rides here */
  home: string;
  /** Bots they asked for */
  bots: number;
  token: string;
  /** Riders this client has been told about (joined, not yet left): handle → id */
  known: Map<number, RiderId>;
  /** Server time of their last state frame (clients are staggered across the broadcast interval) */
  lastFrameAt: number;
  /** Frames sent (phases the far-rider thinning). */
  frames: number;
  goneAt: number | null;
};

type Bunch = {
  bots: BotController[];
  /** Server time the last player left this route (null while anyone's here) */
  emptySince: number | null;
};

export type RoomOptions = {
  worldId: string;
  /** Bunch lingers this long (ms) after its last player leaves (lobby route flipping). */
  despawnAfter?: number;
  /** Ambient AI riders per km of every route (each direction). 0 = none. */
  ambientDensity?: number;
  ambientSeed?: number;
  /** A dropped player keeps riding (last effort) this long (ms), waiting to resume. */
  reconnectGrace?: number;
  /** Riders come into view within this distance (m, straight line)… */
  viewRadius?: number;
  /** …and stay until they're this far. */
  leaveRadius?: number;
  /** At most this many riders streamed to one client (nearest first). */
  maxVisible?: number;
  /** The nearest this many get every frame; the rest every `farEvery`th (clients extrapolate between). */
  fullRate?: number;
  farEvery?: number;
  /** Resume tokens (tests: deterministic). */
  token?: () => string;
};

export type RoomStats = {
  players: number;
  connected: number;
  bots: number;
  /** Mean ms per `tick` (simulation + streaming) over the last window */
  tickMs: number;
  /** Worst tick in the window (ms) */
  tickMaxMs: number;
  /** Mean ms spent on interest management + encoding per broadcast */
  broadcastMs: number;
  /** Bytes sent to clients per second (all clients) */
  bytesOut: number;
  /** Mean riders streamed per client per frame */
  visible: number;
};

const randomToken = () => Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);

/**
 * One shared world: every player's reported rider plus all AI riders, in a
 * single `RideSimulation` — the same code the offline game runs, so bots
 * behave identically; they just see real people now. Streams each client
 * the riders near them.
 */
export class Room {
  readonly sim: RideSimulation;
  readonly peloton: Peloton;
  readonly codec: StateCodec;
  private players = new Map<RiderId, Player>();
  private bunches = new Map<string, Bunch>();
  private bots = new Map<RiderId, BotController>();
  private ambient = 0;
  private handles = new Map<RiderId, number>();
  /** Handles of riders gone, with when — reused only after `HANDLE_QUARANTINE` so no client can mix two riders up. */
  private freeHandles: { h: number; at: number }[] = [];
  private joinCount = 0;
  private nextHandle = 1;
  private lastBroadcast = -Infinity;
  private o: Required<Omit<RoomOptions, "ambientSeed">> & { ambientSeed: number };
  private sample = { x: 0, y: 0, z: 0, tx: 0, tz: 1, grade: 0 };
  /** Scratch: grid indices picked for the client being streamed, and squared distances by grid index. */
  private picked: number[] = [];
  private dist2 = new Float64Array(0);
  // Stats window
  private win = { ticks: 0, tickMs: 0, tickMax: 0, broadcasts: 0, broadcastMs: 0, bytes: 0, visible: 0, frames: 0, since: 0 };
  private lastStats: RoomStats | null = null;

  constructor(private world: World, options: RoomOptions) {
    this.o = {
      despawnAfter: 5000,
      ambientDensity: 0,
      ambientSeed: 1,
      reconnectGrace: 30000,
      viewRadius: 600,
      leaveRadius: 750,
      maxVisible: 250,
      fullRate: 100,
      farEvery: 3,
      token: randomToken,
      ...options,
    };
    this.sim = new RideSimulation(world.route, (id) => world.routeById(id), oncomingGapIn(world));
    this.peloton = new Peloton(world.route.length, world.segments, (id) => (world.hasRoute(id) ? world.routeById(id) : null));
    this.codec = new StateCodec(world.routes.map((r) => r.id));
    if (this.o.ambientDensity > 0) this.populate();
  }

  /** Server clock (ms) — the sim clock state frames are stamped with. */
  get time() {
    return this.sim.time;
  }

  get playerCount() {
    return this.players.size;
  }

  get botCount() {
    return this.bots.size;
  }

  get ambientCount() {
    return this.ambient;
  }

  /** Riders a player's client currently knows about (tests, stats). */
  visibleTo(id: RiderId): ReadonlySet<RiderId> {
    return new Set(this.players.get(id)?.known.values() ?? []);
  }

  /** Stats over the last ~second of ticks. */
  stats(): RoomStats {
    const w = this.win;
    const span = (this.time - w.since) / 1000;
    if (w.ticks && span >= 1) {
      let connected = 0;
      for (const p of this.players.values()) if (p.client) connected += 1;
      this.lastStats = {
        players: this.players.size,
        connected,
        bots: this.bots.size,
        tickMs: w.tickMs / w.ticks,
        tickMaxMs: w.tickMax,
        broadcastMs: w.broadcasts ? w.broadcastMs / w.broadcasts : 0,
        bytesOut: w.bytes / span,
        visible: w.frames ? w.visible / w.frames : 0,
      };
      this.win = { ticks: 0, tickMs: 0, tickMax: 0, broadcasts: 0, broadcastMs: 0, bytes: 0, visible: 0, frames: 0, since: this.time };
    }
    return (
      this.lastStats ?? { players: this.players.size, connected: 0, bots: this.bots.size, tickMs: 0, tickMaxMs: 0, broadcastMs: 0, bytesOut: 0, visible: 0 }
    );
  }

  /** A new connection said hello. Returns the player's id, or null if refused. */
  join(client: RoomClient, hello: Hello): RiderId | null {
    if (hello.v !== PROTOCOL_VERSION) return this.refuse(client, `Protocol ${hello.v} not supported (server speaks ${PROTOCOL_VERSION})`);
    if (hello.worldId !== this.o.worldId) return this.refuse(client, `Unknown world ${hello.worldId}`);
    const id = hello.profile?.id;
    if (typeof id !== "string" || !id || id.length > 64) return this.refuse(client, "Bad rider id");
    const home = this.world.hasRoute(hello.routeId) ? hello.routeId : this.world.route.id;
    const position = Number(hello.position) || 0;

    const existing = this.players.get(id);
    if (existing) {
      // Same rider reconnecting (or a second tab): only with the resume token.
      if (!hello.resume || hello.resume !== existing.token) return this.refuse(client, "Rider id taken");
      existing.client = client;
      existing.goneAt = null;
      existing.known = new Map();
      existing.bots = this.clampBots(hello.bots);
      if (existing.home !== home) this.message(id, { t: "route", routeId: home, position });
      else this.resize(home);
      this.welcome(existing, id);
      return id;
    }
    if (this.sim.controllers.has(id)) return this.refuse(client, "Rider id taken");

    const profile: RiderProfile = { ...sanitizeProfile(hello.profile), id, kind: "remote" };
    const proxy = new PlayerProxy(profile, home);
    proxy.place(home, position);
    const player: Player = { client, proxy, home, bots: this.clampBots(hello.bots), token: this.o.token(), known: new Map(), goneAt: null, lastFrameAt: this.staggered(), frames: 0 };
    this.players.set(id, player);
    this.addRider(proxy);
    this.arrive(id, home, position);
    this.welcome(player, id);
    return id;
  }

  message(id: RiderId, m: ClientMessage) {
    const player = this.players.get(id);
    if (!player) return;
    switch (m.t) {
      case "state":
        if (!m.s || !this.world.hasRoute(m.s.routeId)) return;
        {
          // When the report was true: the sender's clock estimate, within reason.
          const at = typeof m.at === "number" && Number.isFinite(m.at) ? Math.min(this.time, Math.max(this.time - REPORT_HOLD, m.at)) : this.time;
          player.proxy.report({ ...m.s, id }, at, this.time);
        }
        break;
      case "route": {
        if (!this.world.hasRoute(m.routeId)) return;
        const position = Number(m.position) || 0;
        player.proxy.place(m.routeId, position);
        const from = player.home;
        player.home = m.routeId;
        this.arrive(id, m.routeId, position);
        if (from !== m.routeId) this.departed(from);
        break;
      }
      case "bots":
        player.bots = this.clampBots(m.count);
        this.resize(player.home);
        break;
      case "profile": {
        Object.assign(player.proxy.profile, sanitizeProfile({ ...player.proxy.profile, ...m.profile }));
        player.proxy.bodyChanged();
        const profile = player.proxy.profile;
        const h = this.handles.get(id)!;
        for (const p of this.players.values()) if (p.known.has(h)) p.client?.send({ t: "profile", profile });
        break;
      }
      case "ping":
        player.client?.send({ t: "pong", c: m.c, s: this.time });
        break;
      case "bye":
        this.leave(id);
        break;
      default:
        break;
    }
  }

  /** Connection dropped without a goodbye: keep them riding a while, waiting for a resume. */
  disconnect(id: RiderId) {
    const player = this.players.get(id);
    if (!player) return;
    player.client = null;
    player.goneAt = this.time;
  }

  /** Gone for good. */
  leave(id: RiderId) {
    const player = this.players.get(id);
    if (!player) return;
    this.players.delete(id);
    this.removeRider(id);
    this.departed(player.home);
  }

  /** Advance by real elapsed seconds; streams states/events to everyone. */
  tick(seconds: number) {
    const t0 = performance.now();
    if (!this.win.since) this.win.since = this.time;
    // Catch up after a stall: the room clock is everyone's clock (clients sync to it).
    this.sim.advance(seconds, MAX_CATCH_UP);
    const now = this.time;

    for (const [routeId, bunch] of this.bunches) {
      if (bunch.emptySince !== null && now - bunch.emptySince >= this.o.despawnAfter) this.despawn(routeId);
    }
    for (const [id, p] of this.players) {
      if (p.goneAt !== null && now - p.goneAt >= this.o.reconnectGrace) this.leave(id);
    }

    const events = this.peloton.drain();
    if (events.length) this.sendEvents(events);

    const b0 = performance.now();
    this.broadcast();
    this.win.broadcastMs += performance.now() - b0;
    if (now - this.lastBroadcast >= SERVER_BROADCAST_INTERVAL) {
      this.lastBroadcast = now;
      this.win.broadcasts += 1;
    }
    const ms = performance.now() - t0;
    this.win.ticks += 1;
    this.win.tickMs += ms;
    this.win.tickMax = Math.max(this.win.tickMax, ms);
  }

  // ----------------------------------------------------------- streaming

  private welcome(player: Player, id: RiderId) {
    const riders = this.interest(id, player);
    player.client!.send({ t: "welcome", selfId: id, riders, time: this.time, resume: player.token });
  }

  /**
   * Who should this client see: riders within `viewRadius` (kept until
   * `leaveRadius`), nearest `maxVisible`. Sends leaves, updates `known`,
   * leaves the grid indices of everyone visible in `this.picked` and returns
   * the newcomers (sent as joins by the caller, or in `welcome`).
   */
  private interest(id: RiderId, player: Player, grid: Grid = this.grid()): NetRider[] {
    const picked = this.picked;
    picked.length = 0;
    const me = grid.at.get(id);
    if (me !== undefined) {
      const { viewRadius, leaveRadius } = this.o;
      const view2 = viewRadius * viewRadius;
      const leave2 = leaveRadius * leaveRadius;
      const mx = grid.xs[me];
      const mz = grid.zs[me];
      const d2 = this.dist2;
      const consider = (cell: number[] | undefined) => {
        if (!cell) return;
        for (const i of cell) {
          if (i === me) continue;
          const ex = grid.xs[i] - mx;
          const ez = grid.zs[i] - mz;
          const d = ex * ex + ez * ez;
          if (d <= view2 || (d <= leave2 && player.known.has(grid.handles[i]))) {
            d2[i] = d;
            picked.push(i);
          }
        }
      };
      const cx = Math.floor(mx / grid.cell);
      const cz = Math.floor(mz / grid.cell);
      let crowd = 0;
      for (let dx = -1; dx <= 1; dx += 1) for (let dz = -1; dz <= 1; dz += 1) crowd += grid.cells.get(key(cx + dx, cz + dz))?.length ?? 0;
      if (crowd <= this.o.maxVisible * 6) {
        // Quiet area: look at everyone in range.
        for (let dx = -1; dx <= 1; dx += 1) for (let dz = -1; dz <= 1; dz += 1) consider(grid.cells.get(key(cx + dx, cz + dz)));
      } else {
        // Crowd: fine cells, ring by ring outwards, until the nearest `maxVisible` are certainly in.
        const f = FINE_CELL;
        const fx = Math.floor(mx / f);
        const fz = Math.floor(mz / f);
        const rings = Math.ceil(leaveRadius / f) + 1;
        for (let r = 0; r <= rings; r += 1) {
          if (r === 0) consider(grid.fine.get(key(fx, fz)));
          else {
            for (let k = -r; k <= r; k += 1) {
              consider(grid.fine.get(key(fx + k, fz - r)));
              consider(grid.fine.get(key(fx + k, fz + r)));
            }
            for (let k = -r + 1; k <= r - 1; k += 1) {
              consider(grid.fine.get(key(fx - r, fz + k)));
              consider(grid.fine.get(key(fx + r, fz + k)));
            }
          }
          // Everyone within r cells' distance has been seen: enough of them inside it?
          const sure = (r * f) ** 2;
          let inside = 0;
          for (const i of picked) if (d2[i] <= sure) inside += 1;
          if (inside >= this.o.maxVisible) break;
        }
      }
      if (picked.length > this.o.maxVisible) {
        selectNearest(picked, d2, this.o.maxVisible);
        picked.length = this.o.maxVisible;
      }
    }
    const next = new Map<number, RiderId>();
    for (const i of picked) next.set(grid.handles[i], grid.ids[i]);
    for (const [h, k] of player.known) if (!next.has(h)) player.client?.send({ t: "leave", id: k });
    const joins: NetRider[] = [];
    for (const i of picked) {
      if (!player.known.has(grid.handles[i])) joins.push({ profile: this.sim.controllers.get(grid.ids[i])!.profile, h: grid.handles[i] });
    }
    player.known = next;
    return joins;
  }

  /** Everyone's position on the map, bucketed (one pass a broadcast). */
  private grid(): Grid {
    const cell = this.o.leaveRadius;
    const n = this.sim.controllers.size;
    const ids: RiderId[] = new Array(n);
    const handles = new Uint16Array(n);
    const xs = new Float64Array(n);
    const zs = new Float64Array(n);
    const at = new Map<RiderId, number>();
    const cells = new Map<number, number[]>();
    const fine = new Map<number, number[]>();
    if (this.dist2.length < n) this.dist2 = new Float64Array(n * 2);
    let i = 0;
    for (const c of this.sim.controllers.values()) {
      const s = c.state;
      const p = this.world.routeById(s.routeId).sample(routePos(s), this.sample);
      ids[i] = s.id;
      handles[i] = this.handles.get(s.id)!;
      xs[i] = p.x;
      zs[i] = p.z;
      at.set(s.id, i);
      const k = key(Math.floor(p.x / cell), Math.floor(p.z / cell));
      let list = cells.get(k);
      if (!list) cells.set(k, (list = []));
      list.push(i);
      const fk = key(Math.floor(p.x / FINE_CELL), Math.floor(p.z / FINE_CELL));
      let fl = fine.get(fk);
      if (!fl) fine.set(fk, (fl = []));
      fl.push(i);
      i += 1;
    }
    return { cell, ids, handles, xs, zs, at, cells, fine };
  }

  /**
   * Stream every client whose frame is due. Clients are spread across the
   * broadcast interval (`lastFrameAt` staggered at join), so the work is too.
   */
  private broadcast() {
    const now = this.time;
    let due = false;
    for (const p of this.players.values()) if (p.client && now - p.lastFrameAt >= SERVER_BROADCAST_INTERVAL) due = true;
    if (!due) return;
    const grid = this.grid();
    // Every rider packed once; each client's frame is cut from these records.
    const all = [];
    for (let i = 0; i < grid.ids.length; i += 1) {
      const id = grid.ids[i];
      all.push({ handle: grid.handles[i], state: this.sim.controllers.get(id)!.state, intent: this.bots.get(id)?.intent ?? null });
    }
    const records = this.codec.pack(all);
    for (const [id, player] of this.players) {
      if (!player.client || now - player.lastFrameAt < SERVER_BROADCAST_INTERVAL) continue;
      // Keep each client's phase (stay staggered); resync only if we fell well behind.
      player.lastFrameAt = now - player.lastFrameAt > 2 * SERVER_BROADCAST_INTERVAL ? now : player.lastFrameAt + SERVER_BROADCAST_INTERVAL;
      const joins = this.interest(id, player, grid);
      for (const join of joins) player.client.send({ t: "join", ...join });
      if (!this.picked.length) continue;
      this.thinFar(player, grid, joins);
      const frame = this.codec.frame(now, records, this.picked);
      player.client.sendFrame(frame);
      this.win.bytes += frame.byteLength;
      this.win.visible += this.picked.length;
      this.win.frames += 1;
    }
  }

  /**
   * Beyond the nearest `fullRate`, a rider goes in every `farEvery`th frame
   * (staggered by handle) — far riders are small on screen and extrapolate
   * well. Riders just joined always go in, so they appear at once.
   */
  private thinFar(player: Player, grid: Grid, joins: NetRider[]) {
    const { fullRate, farEvery } = this.o;
    const picked = this.picked;
    if (picked.length <= fullRate || farEvery <= 1) return;
    selectNearest(picked, this.dist2, fullRate);
    const phase = (player.frames += 1) % farEvery;
    const fresh = joins.length ? new Set(joins.map((j) => j.h)) : null;
    let n = fullRate;
    for (let k = fullRate; k < picked.length; k += 1) {
      const h = grid.handles[picked[k]];
      if (h % farEvery === phase || fresh?.has(h)) picked[n++] = picked[k];
    }
    picked.length = n;
  }

  private sendEvents(events: GameEvent[]) {
    // Who's in each event, as handles (a group can be a thousand riders: check the smaller side).
    const who = events.map((e) => {
      const set = new Set<number>();
      for (const r of involved(e)) {
        const h = this.handles.get(r);
        if (h !== undefined) set.add(h);
      }
      return set;
    });
    for (const [id, p] of this.players) {
      if (!p.client) continue;
      const self = this.handles.get(id) ?? -1;
      const mine = events.filter((_, k) => {
        const set = who[k];
        if (set.has(self)) return true;
        if (set.size <= p.known.size) {
          for (const h of set) if (p.known.has(h)) return true;
        } else {
          for (const h of p.known.keys()) if (set.has(h)) return true;
        }
        return false;
      });
      if (!mine.length) continue;
      // Big groups: only name the riders this client can see (and themselves).
      const trimmed = mine.map((e) => {
        if (e.type !== "group-formed" || e.riderIds.length <= 8) return e;
        const set = who[events.indexOf(e)];
        const riderIds = set.has(self) ? [id] : [];
        for (const [h, r] of p.known) if (set.has(h)) riderIds.push(r);
        return { ...e, riderIds };
      });
      p.client.send({ t: "events", events: trimmed });
    }
  }

  // ------------------------------------------------------------ riders

  private addRider(c: RiderController) {
    this.sim.add(c);
    const reuse = this.freeHandles.length && this.time - this.freeHandles[0].at >= HANDLE_QUARANTINE ? this.freeHandles.shift()!.h : this.nextHandle++;
    if (reuse > 0xffff) throw new Error("Room: out of rider handles");
    this.handles.set(c.profile.id, reuse);
  }

  private removeRider(id: RiderId) {
    this.sim.remove(id);
    this.peloton.intents.delete(id);
    this.bots.delete(id);
    const h = this.handles.get(id);
    if (h !== undefined) this.freeHandles.push({ h, at: this.time });
    this.handles.delete(id);
  }

  private addBot(bot: BotController) {
    this.addRider(bot);
    this.bots.set(bot.profile.id, bot);
  }

  /** The island's background riders, out on every route both ways. */
  private populate() {
    // The archipelago tour strings the other routes together: thin it out.
    const weight = (id: string) => (id.startsWith("tour-of-cycloopia") ? 0.25 : 1);
    for (const slot of ambientPopulation(this.world.routes, this.o.ambientDensity, this.o.ambientSeed, weight)) {
      const bot = new BotController({ ...slot.def.profile, kind: "bot", npc: { pacer: false, ftp: slot.def.personality.wkg * slot.def.profile.weight * 1.15 } }, slot.routeId, 0, slot.lateral, slot.def.personality, slot.seed, this.peloton);
      bot.state.routeOffset = slot.position;
      this.addBot(bot);
      this.ambient += 1;
    }
  }

  // ------------------------------------------------------------ bunches

  private clampBots(n: unknown) {
    return clamp(Math.floor(Number(n) || 0), 0, BOTS.length);
  }

  private homedOn(routeId: string, except?: RiderId) {
    let n = 0;
    for (const [id, p] of this.players) if (p.home === routeId && id !== except) n += 1;
    return n;
  }

  /** Bots a route's bunch should have: the most any player there asked for. */
  private wanted(routeId: string) {
    let n = 0;
    for (const p of this.players.values()) if (p.home === routeId) n = Math.max(n, p.bots);
    return n;
  }

  /** `id` made `routeId` home at `position`: bring a bunch (around them if they're the only one here). */
  private arrive(id: RiderId, routeId: string, position: number) {
    const bunch = this.bunches.get(routeId);
    if (bunch && this.homedOn(routeId, id) > 0) {
      bunch.emptySince = null;
      this.resize(routeId);
      return;
    }
    if (bunch) this.despawn(routeId);
    this.bunches.set(routeId, { bots: [], emptySince: null });
    this.resize(routeId, position);
  }

  private departed(routeId: string) {
    const bunch = this.bunches.get(routeId);
    if (!bunch) return;
    if (this.homedOn(routeId) === 0) bunch.emptySince = this.time;
    else this.resize(routeId);
  }

  /**
   * Grow/shrink a bunch to what its players want. New bots spawn around
   * `base`, or the first player homed there.
   */
  private resize(routeId: string, base?: number) {
    const bunch = this.bunches.get(routeId);
    if (!bunch) return;
    const target = this.wanted(routeId);
    if (bunch.bots.length < target) {
      let at = base;
      if (at === undefined) {
        for (const p of this.players.values()) if (p.home === routeId) at ??= routePos(p.proxy.state);
      }
      const rng = createRng(4242 + target);
      while (bunch.bots.length < target) {
        const bot = spawnBunchBot(bunch.bots.length, routeId, at ?? 0, rng, this.peloton, `@${routeId}`);
        bunch.bots.push(bot);
        this.addBot(bot);
      }
    }
    while (bunch.bots.length > target) this.removeRider(bunch.bots.pop()!.profile.id);
  }

  private despawn(routeId: string) {
    const bunch = this.bunches.get(routeId);
    if (!bunch) return;
    for (const bot of bunch.bots) this.removeRider(bot.profile.id);
    this.bunches.delete(routeId);
  }

  /** A new client's first frame time: spread clients across the broadcast interval. */
  private staggered() {
    const slots = 6;
    return this.time - ((this.joinCount++ % slots) / slots) * SERVER_BROADCAST_INTERVAL;
  }

  private refuse(client: RoomClient, message: string) {
    client.send({ t: "error", message });
    return null;
  }
}

type Grid = {
  cell: number;
  ids: RiderId[];
  handles: Uint16Array;
  xs: Float64Array;
  zs: Float64Array;
  at: Map<RiderId, number>;
  cells: Map<number, number[]>;
  /** `FINE_CELL` buckets, for crowds */
  fine: Map<number, number[]>;
};

/**
 * Partially order `idx` so its first `k` entries are those with the smallest
 * `d[idx[i]]` (quickselect, O(n) on average — no full sort per client).
 */
function selectNearest(idx: number[], d: Float64Array, k: number) {
  let lo = 0;
  let hi = idx.length - 1;
  while (lo < hi) {
    const pivot = d[idx[(lo + hi) >>> 1]];
    let i = lo;
    let j = hi;
    while (i <= j) {
      while (d[idx[i]] < pivot) i += 1;
      while (d[idx[j]] > pivot) j -= 1;
      if (i <= j) {
        const t = idx[i];
        idx[i] = idx[j];
        idx[j] = t;
        i += 1;
        j -= 1;
      }
    }
    if (k - 1 <= j) hi = j;
    else if (k - 1 >= i) lo = i;
    else return;
  }
}

const key = (x: number, z: number) => (x + 32768) * 65536 + (z + 32768);

function involved(e: GameEvent): RiderId[] {
  switch (e.type) {
    case "group-formed":
      return e.riderIds;
    case "dropped":
      return [e.riderId, e.fromGroupOf];
    case "overtake":
      return [e.riderId, e.passedId];
    case "caught":
      return [e.riderId, e.byId];
    default:
      return [e.riderId];
  }
}

/** Keep client-supplied profile fields sane (names, bodies the physics can handle). */
function sanitizeProfile<T extends Pick<RiderProfile, "name" | "weight" | "height" | "appearance">>(p: T): T {
  return {
    ...p,
    name: String(p.name ?? "Rider").slice(0, 32) || "Rider",
    weight: clamp(Number(p.weight) || 75, 35, 150),
    height: clamp(Number(p.height) || 178, 130, 215),
    appearance: p.appearance && typeof p.appearance === "object" ? p.appearance : { jersey: "#3b82f6", accent: "#fff", skin: "#e0b38f", bike: "#1f2937" },
  };
}
