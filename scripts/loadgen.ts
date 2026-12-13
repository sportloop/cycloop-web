/**
 * Load generator: N fake players over real WebSockets, riding together
 * (own physics, 4 Hz reports, pings) — for watching the server's `[stats]`
 * and a browser client among a crowd.
 *
 *   npx tsx scripts/loadgen.ts 1000 [--url ws://localhost:8787] [--route island-loop] [--at 500] [--spread 300]
 *
 * Players start within `--spread` metres of `--at` on `--route`, ride at
 * 150–300 W and report like the browser does. Prints received traffic and
 * round-trip times every 5 s. Ctrl-C to stop.
 */
import WebSocket from "ws";
import { LocalRiderController } from "../src/game/core/controllers";
import { createRng } from "../src/game/core/math";
import { RideSimulation } from "../src/game/core/simulation";
import { PROTOCOL_VERSION, STATE_BROADCAST_INTERVAL, type ServerMessage } from "../src/game/net/protocol";
import { getWorld } from "../src/game/world/island";

const args = process.argv.slice(2);
const opt = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const N = Number(args.find((a, i) => /^\d+$/.test(a) && !args[i - 1]?.startsWith("--")) ?? 100);
const URL = opt("url", "ws://localhost:8787");
const world = getWorld();
const route = world.routeById(opt("route", world.route.id));
const AT = Number(opt("at", "500"));
const SPREAD = Number(opt("spread", "300"));

const rng = createRng(99);
const sim = new RideSimulation(world.route, (id) => world.routeById(id));
type Bot = { ws: WebSocket; rider: LocalRiderController; open: boolean; bytes: number; frames: number; rtts: number[] };
const bots: Bot[] = [];
const COLORS = ["#ef4444", "#22c55e", "#3b82f6", "#f59e0b", "#a855f7", "#ec4899", "#06b6d4", "#84cc16"];

for (let i = 0; i < N; i += 1) {
  const id = `load-${process.pid}-${i}`;
  const rider = new LocalRiderController(
    {
      id,
      name: `Load ${i}`,
      kind: "local",
      weight: Math.round(60 + rng() * 30),
      height: Math.round(165 + rng() * 25),
      appearance: { jersey: COLORS[i % COLORS.length], accent: "#111827", skin: "#e0b38f", bike: "#1f2937", raceNumber: (i % 999) + 1 },
    },
    route.id,
    0,
    (rng() - 0.5) * 4
  );
  rider.state.routeOffset = AT + rng() * SPREAD;
  rider.state.speed = 8;
  rider.setInput({ power: 150 + rng() * 150, cadence: 88, heartRate: 140 });
  sim.add(rider);
  const bot: Bot = { ws: new WebSocket(URL), rider, open: false, bytes: 0, frames: 0, rtts: [] };
  bots.push(bot);
  bot.ws.on("open", () => {
    bot.open = true;
    bot.ws.send(
      JSON.stringify({ t: "hello", v: PROTOCOL_VERSION, worldId: "cycloop-island", routeId: route.id, position: rider.state.routeOffset, bots: 0, profile: rider.profile })
    );
  });
  bot.ws.on("message", (data, binary) => {
    const len = binary ? (data as Buffer).length : String(data).length;
    bot.bytes += len;
    if (binary) {
      bot.frames += 1;
      return;
    }
    const m = JSON.parse(String(data)) as ServerMessage;
    if (m.t === "pong") {
      const now = performance.now();
      const rtt = now - m.c;
      bot.rtts.push(rtt);
      if (rtt < bestRtt) (bestRtt = rtt), (clockOffset = m.s + rtt / 2 - now);
    }
    if (m.t === "error") console.warn(`${id}: ${m.message}`);
  });
  bot.ws.on("error", () => {});
  bot.ws.on("close", () => (bot.open = false));
}

// Server clock (from the lowest-latency pong), so reports say when they were true.
let clockOffset: number | null = null;
let bestRtt = Infinity;
let last = performance.now();
let nextReport = 0;
let nextPing = 0;
setInterval(() => {
  const now = performance.now();
  sim.advance((now - last) / 1000);
  last = now;
  if (sim.time >= nextReport) {
    nextReport = sim.time + STATE_BROADCAST_INTERVAL;
    const at = clockOffset === null ? undefined : now + clockOffset;
    for (const b of bots) if (b.open) b.ws.send(JSON.stringify({ t: "state", s: b.rider.state, at }));
  }
  if (now >= nextPing) {
    nextPing = now + 1000;
    for (const b of bots) if (b.open) b.ws.send(JSON.stringify({ t: "ping", c: now }));
  }
}, 1000 / 60);

let windowStart = performance.now();
setInterval(() => {
  const secs = (performance.now() - windowStart) / 1000;
  windowStart = performance.now();
  const open = bots.filter((b) => b.open).length;
  const bytes = bots.reduce((a, b) => a + b.bytes, 0);
  const frames = bots.reduce((a, b) => a + b.frames, 0);
  const rtts = bots.flatMap((b) => b.rtts).sort((a, b) => a - b);
  const pct = (p: number) => (rtts.length ? rtts[Math.min(rtts.length - 1, Math.floor(rtts.length * p))].toFixed(0) : "-");
  console.log(
    `[load] ${open}/${N} open · in ${(bytes / secs / 1024).toFixed(0)} KiB/s (${(bytes / secs / 1024 / Math.max(1, open)).toFixed(1)} KiB/s each) · ` +
      `${(frames / secs / Math.max(1, open)).toFixed(1)} frames/s each · rtt p50 ${pct(0.5)} ms p99 ${pct(0.99)} ms`
  );
  for (const b of bots) {
    b.bytes = 0;
    b.frames = 0;
    b.rtts = [];
  }
}, 5000);

process.on("SIGINT", () => {
  for (const b of bots) if (b.open) b.ws.send(JSON.stringify({ t: "bye" }));
  setTimeout(() => process.exit(0), 200);
});
