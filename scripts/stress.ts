/**
 * Server stress benchmark (no sockets): the real `Room`, N simulated players
 * riding (own physics, reporting at 4 Hz like the browser), measured over a
 * stretch of simulated time.
 *
 *   npx tsx scripts/stress.ts [players…] [--zone|--spread] [--ambient 0.15] [--seconds 20] [--visible 100]
 *
 * --zone: everyone within ~300 m on one road (the worst case: a group ride);
 * --spread: everyone on a random route at a random spot.
 */
import { LocalRiderController } from "../src/game/core/controllers";
import { createRng } from "../src/game/core/math";
import { RideSimulation } from "../src/game/core/simulation";
import { PROTOCOL_VERSION, STATE_BROADCAST_INTERVAL } from "../src/game/net/protocol";
import { Room } from "../src/game/server/room";
import { getWorld } from "../src/game/world/island";

const args = process.argv.slice(2);
const flag = (name: string, fallback: number) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : fallback;
};
const counts = args.filter((a, i) => /^\d+$/.test(a) && !args[i - 1]?.startsWith("--")).map(Number);
const zone = !args.includes("--spread");
const ambient = flag("ambient", 0.15);
const seconds = flag("seconds", 20);
const maxVisible = flag("visible", 250);

const world = getWorld();
const STEP = 1 / 60;

function bench(n: number) {
  const room = new Room(world, { worldId: "cycloop-island", ambientDensity: ambient, maxVisible });
  const rng = createRng(n);
  // Players' own browsers, simulated: each runs its rider's physics and reports.
  const sims: { sim: RideSimulation; rider: LocalRiderController; nextReport: number; bytesIn: number }[] = [];
  const routes = world.routes.filter((r) => !r.id.startsWith("tour-of"));
  for (let i = 0; i < n; i += 1) {
    const route = zone ? world.route : routes[Math.floor(rng() * routes.length)];
    const at = zone ? 500 + rng() * 300 : rng() * route.length;
    const id = `p${i}`;
    const rider = new LocalRiderController({ id, name: id, kind: "local", weight: 60 + rng() * 30, height: 170 + rng() * 20, appearance: { jersey: "#fff", accent: "#000", skin: "#000", bike: "#000" } }, route.id, 0, (rng() - 0.5) * 4);
    rider.state.routeOffset = at;
    rider.state.speed = 8;
    rider.setInput({ power: 150 + rng() * 150, cadence: 88, heartRate: 140 });
    const sim = new RideSimulation(world.route, (rid) => world.routeById(rid));
    sim.add(rider);
    const out = { sim, rider, nextReport: rng() * STATE_BROADCAST_INTERVAL, bytesIn: 0 };
    sims.push(out);
    const client = {
      send: (m: unknown) => (out.bytesIn += JSON.stringify(m).length),
      sendFrame: (f: Uint8Array) => (out.bytesIn += f.byteLength),
    };
    // Most riders want no bunch of their own (they have each other); one in ten asks for one.
    room.join(client, { t: "hello", v: PROTOCOL_VERSION, worldId: "cycloop-island", routeId: route.id, position: at, bots: i % 10 === 0 ? 6 : 0, profile: rider.profile });
  }

  // Warm up (JIT, groups forming), then measure.
  const warm = 3;
  let roomMs = 0;
  let worst = 0;
  let steps = 0;
  let bytesAtStart = 0;
  for (let t = 0; t < warm + seconds; t += STEP) {
    const measuring = t >= warm;
    if (measuring && !steps) bytesAtStart = sims.reduce((a, s) => a + s.bytesIn, 0);
    for (const s of sims) {
      s.sim.advance(STEP);
      if (s.sim.time >= s.nextReport) {
        s.nextReport += STATE_BROADCAST_INTERVAL;
        room.message(s.rider.profile.id, { t: "state", s: { ...s.rider.state } });
      }
    }
    const t0 = performance.now();
    room.tick(STEP);
    const ms = performance.now() - t0;
    if (measuring) {
      roomMs += ms;
      worst = Math.max(worst, ms);
      steps += 1;
    }
  }
  const stats = room.stats();
  const bytes = sims.reduce((a, s) => a + s.bytesIn, 0) - bytesAtStart;
  const perClient = n ? bytes / n / seconds : 0;
  const tick = roomMs / steps;
  return {
    players: n,
    bots: room.botCount,
    "tick ms": +tick.toFixed(2),
    "worst ms": +worst.toFixed(1),
    "budget %": +((tick / (1000 / 60)) * 100).toFixed(0),
    "bcast ms": +stats.broadcastMs.toFixed(2),
    "seen/client": Math.round(stats.visible),
    "KiB/s/client": +(perClient / 1024).toFixed(1),
    "MiB/s total": +((perClient * n) / 1024 / 1024).toFixed(2),
    "JSON MiB/s (est)": +(((perClient * n) / 1024 / 1024) * (250 / 29)).toFixed(1),
    "rss MB": Math.round(process.memoryUsage().rss / 1e6),
  };
}

console.log(`${zone ? "zone (everyone within ~300 m)" : "spread (random routes)"} · ambient ${ambient}/km · ${seconds}s measured · max ${maxVisible} visible`);
const rows = [];
for (const n of counts.length ? counts : [1, 10, 100, 250, 500, 1000]) {
  rows.push(bench(n));
  console.log(JSON.stringify(rows[rows.length - 1]));
}
console.table(rows);
