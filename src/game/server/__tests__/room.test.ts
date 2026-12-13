import { PredictedRiderController } from "../../core/controllers";
import { createPhysicsParams, stepSpeed } from "../../core/physics";
import { createRiderState, routePos, type RiderProfile } from "../../core/types";
import { StateCodec } from "../../net/codec";
import { PROTOCOL_VERSION, type ClientMessage, type ServerMessage } from "../../net/protocol";
import { GameSession } from "../../net/session";
import type { Transport, TransportStatus } from "../../net/transport";
import { getWorld } from "../../world/island";
import { Room, type RoomOptions } from "../room";

const world = getWorld();
const WORLD_ID = "cycloop-island";
const codec = new StateCodec(world.routes.map((r) => r.id));

const profile = (id: string): RiderProfile => ({
  id,
  name: id,
  kind: "local",
  weight: 70,
  height: 178,
  appearance: { jersey: "#fff", accent: "#000", skin: "#000", bike: "#000" },
});

/** A fake connection that remembers what it was told (and who it knows, by handle). */
function client() {
  const inbox: ServerMessage[] = [];
  const frames: Uint8Array[] = [];
  const handles = new Map<number, string>();
  const track = (m: ServerMessage) => {
    if (m.t === "welcome") m.riders.forEach((r) => handles.set(r.h, r.profile.id));
    if (m.t === "join") handles.set(m.h, m.profile.id);
  };
  return {
    inbox,
    send: (m: ServerMessage) => {
      inbox.push(m);
      track(m);
    },
    sendFrame: (f: Uint8Array) => frames.push(f),
    of: <T extends ServerMessage["t"]>(t: T) => inbox.filter((m) => m.t === t) as Extract<ServerMessage, { t: T }>[],
    lastFrame: () => codec.decode(frames[frames.length - 1], (h) => handles.get(h) ?? null)!,
  };
}

const hello = (id: string, routeId = world.route.id, bots = 4, position = 100, resume?: string): Extract<ClientMessage, { t: "hello" }> => ({
  t: "hello",
  v: PROTOCOL_VERSION,
  worldId: WORLD_ID,
  routeId,
  position,
  bots,
  profile: profile(id),
  resume,
});

const room = (o: Partial<RoomOptions> = {}) => new Room(world, { worldId: WORLD_ID, ...o });

function run(r: Room, seconds: number, step = 1 / 30) {
  for (let t = 0; t < seconds; t += step) r.tick(step);
}

describe("Room", () => {
  it("spawns one bunch per route around its first player and shares it", () => {
    const r = room();
    const a = client();
    const b = client();
    expect(r.join(a, hello("a", world.route.id, 4, 500))).toBe("a");
    expect(a.of("welcome")[0].riders.filter((x) => x.profile.npc)).toHaveLength(4);
    expect(r.join(b, hello("b", world.route.id, 6, 520))).toBe("b");
    const welcome = b.of("welcome")[0];
    expect(welcome.riders.map((x) => x.profile.id)).toContain("a");
    expect(r.botCount).toBe(6);
    for (const c of r.sim.controllers.values()) {
      if (c.profile.npc) expect(Math.abs(routePos(c.state) - 500)).toBeLessThan(400); // around A, the first one here
    }
  });

  it("streams binary frames of everyone in range but yourself, with intents", () => {
    const r = room();
    const a = client();
    const b = client();
    r.join(a, hello("a"));
    r.join(b, hello("b"));
    r.message("a", { t: "state", s: { ...createRiderState("a", world.route.id, 120), speed: 9, time: 1 } });
    run(r, 1);
    const toA = a.lastFrame();
    const toB = b.lastFrame();
    expect(toA.riders.some((x) => x.state.id === "a")).toBe(false);
    // B sees A carried forward at A's reported speed (server present), not A's stale report.
    const seenA = toB.riders.find((x) => x.state.id === "a")!;
    expect(seenA.state.distance).toBeGreaterThan(120);
    const bots = toA.riders.filter((x) => x.state.id.startsWith("bot-"));
    expect(bots).toHaveLength(4);
    for (const bot of bots) expect(bot.intent).not.toBeNull();
    expect(toA.time).toBeCloseTo(r.time, -2);
  });

  it("only streams riders near you, nearest first, capped", () => {
    const r = room({ ambientDensity: 0.5, maxVisible: 20 });
    expect(r.ambientCount).toBeGreaterThan(300);
    const a = client();
    r.join(a, hello("a", world.route.id, 0));
    run(r, 0.5);
    const seen = r.visibleTo("a");
    expect(seen.size).toBeGreaterThan(0);
    expect(seen.size).toBeLessThanOrEqual(20);
    expect(a.lastFrame().riders).toHaveLength(seen.size);
    const me = world.route.sample(100);
    for (const id of seen) {
      const s = r.sim.controllers.get(id)!.state;
      const p = world.routeById(s.routeId).sample(routePos(s));
      expect(Math.hypot(p.x - me.x, p.z - me.z)).toBeLessThan(800);
    }
  });

  it("streams exactly the nearest riders out of a crowd", () => {
    const r = room({ maxVisible: 20 });
    for (let i = 0; i < 80; i += 1) r.join(client(), hello(`p${i}`, world.route.id, 0, 400 + i * 4));
    run(r, 0.2);
    const where = (id: string) => {
      const s = r.sim.controllers.get(id)!.state;
      return world.routeById(s.routeId).sample(routePos(s));
    };
    const me = where("p40");
    const dist = (id: string) => {
      const p = where(id);
      return Math.hypot(p.x - me.x, p.z - me.z);
    };
    const seen = r.visibleTo("p40");
    expect(seen.size).toBe(20);
    const farthestSeen = Math.max(...[...seen].map(dist));
    const unseen = [...r.sim.controllers.keys()].filter((id) => id !== "p40" && !seen.has(id));
    expect(Math.min(...unseen.map(dist))).toBeGreaterThanOrEqual(farthestSeen - 1e-6);
  });

  it("sends far riders every few frames, the nearest every frame", () => {
    const r = room({ maxVisible: 20, fullRate: 5, farEvery: 3 });
    const me = client();
    for (let i = 0; i < 30; i += 1) r.join(i === 15 ? me : client(), hello(`p${i}`, world.route.id, 0, 400 + i * 4));
    run(r, 1);
    const seen = r.visibleTo("p15");
    expect(seen.size).toBe(20);
    const counts = new Map<string, number>();
    for (let k = 0; k < 6; k += 1) {
      run(r, 0.1);
      const frame = me.lastFrame();
      expect(frame.riders.length).toBeLessThan(20);
      for (const f of frame.riders) counts.set(f.state.id, (counts.get(f.state.id) ?? 0) + 1);
    }
    // Everyone in view shows up within each run of `farEvery` frames; the 4 nearest (p13, p14, p16, p17) every time.
    for (const id of seen) expect(counts.get(id) ?? 0).toBeGreaterThanOrEqual(2);
    for (const id of ["p13", "p14", "p16", "p17"]) expect(counts.get(id)).toBe(6);
  });

  it("refuses bad hellos and takes riders back only with their resume token", () => {
    const r = room({ reconnectGrace: 2000, token: () => "tok" });
    const a = client();
    expect(r.join(a, { ...hello("a"), v: 1 })).toBeNull();
    expect(r.join(a, { ...hello("a"), worldId: "nope" })).toBeNull();
    const first = client();
    r.join(first, hello("dup"));
    expect(first.of("welcome")[0].resume).toBe("tok");
    expect(r.join(a, hello("dup"))).toBeNull();
    expect(a.of("error")).toHaveLength(3);
    // Dropped: still riding, and back with the token.
    r.disconnect("dup");
    run(r, 1);
    expect(r.playerCount).toBe(1);
    const again = client();
    expect(r.join(again, hello("dup", world.route.id, 4, 100, "tok"))).toBe("dup");
    expect(again.of("welcome")[0].riders.length).toBeGreaterThan(0);
    // Dropped for longer than the grace period: gone.
    r.disconnect("dup");
    run(r, 2.5);
    expect(r.playerCount).toBe(0);
  });

  it("places late reports where they were true and eases corrections in (no backward steps)", () => {
    const r = room();
    r.join(client(), hello("fast", world.route.id, 0));
    const speed = 15;
    const latency = 80; // ms, sender → server
    let prev = -Infinity;
    let worst = 0;
    for (let k = 0; k < 40; k += 1) {
      run(r, 0.25);
      // Sent `latency` ago, saying where they were then (and when that was, on the server clock).
      const at = r.time - latency;
      r.message("fast", { t: "state", s: { ...createRiderState("fast", world.route.id, 100), distance: (speed * at) / 1000, speed, power: 400, time: at }, at });
      const d = r.sim.controllers.get("fast")!.state.distance;
      expect(d).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = d;
      if (k > 4) worst = Math.max(worst, Math.abs(d - (speed * r.time) / 1000));
    }
    expect(worst).toBeLessThan(0.05);
  });

  it("keeps a silent player riding their last effort", () => {
    const r = room();
    r.join(client(), hello("a", world.route.id, 0));
    r.message("a", { t: "state", s: { ...createRiderState("a", world.route.id, 100), speed: 9, power: 250, time: 1 } });
    run(r, 5);
    const s = r.sim.controllers.get("a")!.state;
    expect(routePos(s)).toBeGreaterThan(130);
    expect(s.speed).toBeGreaterThan(3);
  });

  it("tells whoever can see you when your profile changes", () => {
    const r = room();
    const a = client();
    const b = client();
    r.join(a, hello("a"));
    r.join(b, hello("b"));
    run(r, 0.2);
    r.message("a", { t: "profile", profile: { name: "Ada", weight: 61, height: 170, appearance: { jersey: "#f00", accent: "#000", skin: "#000", bike: "#000" } } });
    const msg = b.of("profile")[0];
    expect(msg.profile).toMatchObject({ id: "a", name: "Ada", weight: 61, kind: "remote" });
    expect(a.of("profile")).toHaveLength(0);
  });

  it("moves bunches with route picks and despawns empty ones after a grace period", () => {
    const r = room({ despawnAfter: 2000 });
    const a = client();
    r.join(a, hello("a"));
    const other = world.routes.find((x) => x.id !== world.route.id)!;
    r.message("a", { t: "route", routeId: other.id, position: 10 });
    expect(r.botCount).toBe(8); // old bunch lingers for the grace period
    run(r, 2.5);
    expect(r.botCount).toBe(4);
    for (const c of r.sim.controllers.values()) if (c.profile.npc) expect(c.state.routeId).toBe(other.id);
    r.message("a", { t: "bots", count: 2 });
    expect(r.botCount).toBe(2);
    r.leave("a");
    run(r, 2.5);
    expect(r.botCount).toBe(0);
  });
});

describe("StateCodec", () => {
  it("round-trips states at wire precision", () => {
    const s = { ...createRiderState("x", world.routes[3].id, 123456.789), routeOffset: -4321.5, lateral: -1.234, speed: 12.345, power: 287, cadence: 91, heartRate: 152, draft: 0.31 };
    const f = codec.decode(codec.encode(5000.5, [{ handle: 7, state: s, intent: "pull" }]), () => "x")!;
    expect(f.time).toBe(5000.5);
    const [r] = f.riders;
    expect(r.handle).toBe(7);
    expect(r.intent).toBe("pull");
    expect(r.state).toMatchObject({ routeId: s.routeId, distance: s.distance, routeOffset: s.routeOffset, power: 287, cadence: 91, heartRate: 152 });
    expect(r.state.lateral).toBeCloseTo(-1.234, 3);
    expect(r.state.speed).toBeCloseTo(12.35, 2);
    expect(r.state.draft).toBeCloseTo(0.31, 2);
  });
});

/** In-process transport to a `Room`, with one-way latency (ms) and a plug you can pull. */
class LoopbackTransport implements Transport {
  status: TransportStatus = "idle";
  readonly hostsNpcs = true;
  /** Pulled: connections fail and nothing gets through. */
  down = false;
  private listeners = new Set<(m: ServerMessage) => void>();
  private frameListeners = new Set<(f: Uint8Array) => void>();
  private statusListeners = new Set<(s: TransportStatus) => void>();
  private id: string | null = null;
  private outbox: { at: number; m: ClientMessage }[] = [];
  private inbox: { at: number; m: ServerMessage | Uint8Array }[] = [];

  constructor(private room: Room, private latency: number, private now: () => number) {}

  async connect() {
    if (this.down) throw new Error("down");
    this.setStatus("open");
  }

  /** The connection dies (server crash / network): the room sees a drop. */
  drop() {
    this.down = true;
    if (this.id) this.room.disconnect(this.id);
    this.id = null;
    this.outbox = [];
    this.inbox = [];
    this.setStatus("closed");
  }

  send(m: ClientMessage) {
    if (this.status === "open") this.outbox.push({ at: this.now() + this.latency, m });
  }

  onMessage(l: (m: ServerMessage) => void) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  onFrame(l: (f: Uint8Array) => void) {
    this.frameListeners.add(l);
    return () => this.frameListeners.delete(l);
  }

  onStatus(l: (s: TransportStatus) => void) {
    this.statusListeners.add(l);
    return () => this.statusListeners.delete(l);
  }

  close() {
    this.setStatus("closed");
  }

  private setStatus(s: TransportStatus) {
    this.status = s;
    this.statusListeners.forEach((l) => l(s));
  }

  /** Deliver whatever has arrived by now, both ways. */
  pump() {
    const now = this.now();
    const later = (m: ServerMessage | Uint8Array) => this.inbox.push({ at: this.now() + this.latency, m });
    while (this.outbox.length && this.outbox[0].at <= now) {
      const { m } = this.outbox.shift()!;
      if (this.id === null) {
        if (m.t === "hello") this.id = this.room.join({ send: later, sendFrame: later }, m);
      } else this.room.message(this.id, m);
    }
    while (this.inbox.length && this.inbox[0].at <= now) {
      const { m } = this.inbox.shift()!;
      if (m instanceof Uint8Array) this.frameListeners.forEach((l) => l(m));
      else this.listeners.forEach((l) => l(m));
    }
  }
}

describe("server-driven riders end to end", () => {
  const realNow = performance.now;
  let wall = 0;
  beforeEach(() => {
    wall = 0;
    performance.now = () => wall;
    jest.useFakeTimers();
  });
  afterEach(() => {
    performance.now = realNow;
    jest.useRealTimers();
  });

  function setup(bots = 6) {
    const r = room({ token: () => "tok" });
    const transport = new LoopbackTransport(r, 60, () => wall);
    const session = new GameSession({
      world,
      worldId: WORLD_ID,
      profile: { id: "me", name: "Me", weight: 70, height: 178, appearance: profile("me").appearance },
      transport,
      bots,
      startDistance: 300,
    });
    const step = 1 / 60;
    const ride = async (seconds: number) => {
      for (let i = 0; i < seconds * 60; i += 1) {
        await Promise.resolve(); // let reconnects (promises) settle
        wall += step * 1000;
        jest.advanceTimersByTime(step * 1000);
        r.tick(step);
        session.tick(step);
        transport.pump();
      }
    };
    return { r, transport, session, ride };
  }

  const predicted = (session: GameSession) => [...session.controllers].filter((c): c is PredictedRiderController => c instanceof PredictedRiderController);

  it("client bots ride where the server's are, despite latency", async () => {
    const { r, session, ride } = setup();
    await session.connect();
    session.local.setInput({ power: 220, cadence: 90, heartRate: 140 });
    await ride(40);
    const bots = predicted(session);
    expect(bots).toHaveLength(6);
    expect(session.connection).toBe("online");
    for (const c of bots) {
      const server = r.sim.controllers.get(c.profile.id)!;
      expect(c.state.routeId).toBe(server.state.routeId);
      expect(server.state.distance).toBeGreaterThan(150); // 40 s of riding
      // 60 ms each way, 100 ms snapshots: extrapolated to the present, within a metre.
      expect(Math.abs(c.state.distance - server.state.distance)).toBeLessThan(1);
      expect(c.profile.npc).toBeDefined();
    }
    const me = r.sim.controllers.get("me")!;
    expect(Math.abs(routePos(me.state) - routePos(session.local.state))).toBeLessThan(1.5);
  });

  it("rides on through a dropped connection and resumes the same rider", async () => {
    const { r, transport, session, ride } = setup();
    await session.connect();
    session.local.setInput({ power: 220, cadence: 90, heartRate: 140 });
    await ride(10);
    const before = new Map(predicted(session).map((c) => [c.profile.id, routePos(c.state)]));
    transport.drop();
    expect(session.connection).toBe("reconnecting");
    await ride(5);
    // Everyone kept riding (last effort), nobody vanished.
    for (const c of predicted(session)) {
      expect(c.replaying).toBe(true);
      expect(routePos(c.state)).toBeGreaterThan(before.get(c.profile.id)! + 15);
    }
    expect(predicted(session)).toHaveLength(6);
    transport.down = false;
    await ride(12); // backoff retries
    expect(session.connection).toBe("online");
    expect(r.playerCount).toBe(1); // resumed, not a second "me"
    for (const c of predicted(session)) {
      expect(c.replaying).toBe(false);
      expect(Math.abs(c.state.distance - r.sim.controllers.get(c.profile.id)!.state.distance)).toBeLessThan(1);
    }
  });

  it("falls back to local bots when the server is unreachable", async () => {
    const transport: Transport = {
      status: "idle",
      hostsNpcs: true,
      connect: () => Promise.reject(new Error("down")),
      send: () => {},
      onMessage: () => () => {},
      onFrame: () => () => {},
      onStatus: () => () => {},
      close: () => {},
    };
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const session = new GameSession({ world, worldId: WORLD_ID, profile: { id: "me", name: "Me", weight: 70, height: 178, appearance: profile("me").appearance }, transport, bots: 3 });
    expect([...session.controllers]).toHaveLength(1);
    await session.connect();
    expect(session.connection).toBe("offline");
    expect([...session.controllers]).toHaveLength(4);
    warn.mockRestore();
  });
});

describe("PredictedRiderController", () => {
  const route = world.route;
  const ctx = { time: 0, routeOf: () => route } as never;
  /** The "server": the same physics, ridden at a steady effort. */
  const truth = (p: ReturnType<typeof profile>, power: number) => {
    const params = createPhysicsParams(p);
    const crr = params.crr;
    const st = { ...createRiderState(p.id, route.id, 100), speed: 8, power };
    return {
      st,
      step(dt: number) {
        const pos = routePos(st);
        params.crr = crr * route.rollingAt(pos);
        st.speed = stepSpeed(st.speed, power, route.gradeAt(pos), dt, params, 0);
        st.distance += st.speed * dt;
      },
    };
  };

  it("absorbs network delay without correcting, and never rides backwards", () => {
    const p = profile("b");
    const server = truth(p, 320);
    let now = 0;
    const c = new PredictedRiderController(p, route.id, () => now);
    const sent: { at: number; s: typeof server.st }[] = [];
    let prev = -Infinity;
    let worst = 0;
    const dt = 1 / 60;
    for (let f = 0; f < 60 * 12; f += 1) {
      now += dt * 1000;
      server.step(dt);
      // A snapshot every 100 ms, arriving 150 ms later.
      if (f % 6 === 0) sent.push({ at: now + 150, s: { ...server.st, time: now } });
      while (sent.length && sent[0].at <= now) c.push(sent.shift()!.s);
      c.update(dt, ctx);
      expect(c.state.distance).toBeGreaterThanOrEqual(prev);
      prev = c.state.distance;
      if (f > 60) worst = Math.max(worst, Math.abs(c.state.distance - server.st.distance));
    }
    expect(worst).toBeLessThan(0.3);
  });

  it("pays off a mismatch through speed, not a jump", () => {
    const p = profile("b");
    let now = 1000;
    const c = new PredictedRiderController(p, route.id, () => now);
    c.push({ ...createRiderState("b", route.id, 100), speed: 10, power: 250, time: now });
    const dt = 1 / 60;
    for (let i = 0; i < 30; i += 1) (now += dt * 1000), c.update(dt, ctx);
    // The server says they're 5 m further on than we thought.
    const ahead = c.state.distance + 5;
    c.push({ ...c.state, distance: ahead, speed: c.state.speed, power: 250, time: now });
    let prev = c.state.distance;
    for (let i = 0; i < 60 * 8; i += 1) {
      now += dt * 1000;
      c.update(dt, ctx);
      const step = c.state.distance - prev;
      // Never faster than physics + the correction cap allows; never backwards.
      expect(step).toBeGreaterThanOrEqual(0);
      expect(step).toBeLessThan((c.state.speed + 0.01) * dt + 1e-9);
      prev = c.state.distance;
    }
    expect(Math.abs(c.pendingError)).toBeLessThan(0.1);
    // Told they are behind (and stopped): given back by slowing, never by riding backwards.
    const before = c.state.distance;
    c.push({ ...c.state, distance: before - 3, speed: 0, power: 0, time: now + 1 });
    c.update(dt, ctx);
    expect(c.state.distance).toBeGreaterThanOrEqual(before);
  });
});

