/**
 * Probe a running server for rubber-banding: connect as one (parked) player,
 * decode the state frames, and for every rider compare how far the server
 * moved them between two frames with how far their speed says they should
 * have gone. Prints the error distribution every 5 s, split by rider kind
 * (players vs bots) and by how often the rider is sent (every frame vs thinned).
 *
 *   npx tsx scripts/jitter.ts [--url ws://localhost:8787] [--route island-loop] [--at 3000]
 */
import WebSocket from "ws";
import { StateCodec } from "../src/game/net/codec";
import { PROTOCOL_VERSION, type ServerMessage } from "../src/game/net/protocol";
import { getWorld } from "../src/game/world/island";

const args = process.argv.slice(2);
const opt = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const world = getWorld();
const route = world.routeById(opt("route", world.route.id));
const codec = new StateCodec(world.routes.map((r) => r.id));
const ws = new WebSocket(opt("url", "ws://localhost:8787"));
ws.binaryType = "arraybuffer";
const id = `jitter-${process.pid}`;
const handles = new Map<number, string>();
const kinds = new Map<string, string>();
const last = new Map<string, { t: number; pos: number; speed: number; route: string; off: number }>();
type Sample = { err: number; gap: number; player: boolean };
let samples: Sample[] = [];

ws.on("open", () => {
  ws.send(
    JSON.stringify({
      t: "hello",
      v: PROTOCOL_VERSION,
      worldId: "cycloop-island",
      routeId: route.id,
      position: Number(opt("at", "3000")),
      bots: 0,
      profile: { id, name: "Jitter probe", kind: "local", weight: 70, height: 178, appearance: { jersey: "#fff", accent: "#000", skin: "#e0b38f", bike: "#000" } },
    })
  );
  // Keep "riding" at a standstill so the server holds us in place.
  setInterval(() => {
    ws.send(JSON.stringify({ t: "state", s: { id, routeId: route.id, distance: 0, routeOffset: Number(opt("at", "3000")), lateral: 0, speed: 0, power: 0, cadence: 0, heartRate: 0, draft: 0, crank: 0, time: Date.now() } }));
  }, 250);
});

ws.on("message", (data, binary) => {
  if (!binary) {
    const m = JSON.parse(String(data)) as ServerMessage;
    if (m.t === "welcome") for (const r of m.riders) (handles.set(r.h, r.profile.id), kinds.set(r.profile.id, r.profile.kind));
    if (m.t === "join") (handles.set(m.h, m.profile.id), kinds.set(m.profile.id, m.profile.kind));
    return;
  }
  const frame = codec.decode(data as ArrayBuffer, (h) => handles.get(h) ?? null);
  if (!frame) return;
  for (const { state: s } of frame.riders) {
    const prev = last.get(s.id);
    const pos = s.distance;
    if (prev && prev.route === s.routeId && prev.off === s.routeOffset) {
      const dt = (frame.time - prev.t) / 1000;
      if (dt > 0) {
        // Expected travel: the average of the two reported speeds over the gap.
        const expected = ((prev.speed + s.speed) / 2) * dt;
        samples.push({ err: pos - prev.pos - expected, gap: dt, player: kinds.get(s.id) !== "bot" });
      }
    }
    last.set(s.id, { t: frame.time, pos, speed: s.speed, route: s.routeId, off: s.routeOffset });
  }
});

const pct = (xs: number[], p: number) => (xs.length ? xs[Math.min(xs.length - 1, Math.floor(p * xs.length))] : NaN);
const describe = (name: string, xs: Sample[]) => {
  const abs = xs.map((x) => Math.abs(x.err)).sort((a, b) => a - b);
  const back = xs.filter((x) => x.err < -0.5).length;
  return `${name}: n ${xs.length} · |err| p50 ${pct(abs, 0.5).toFixed(2)} m p95 ${pct(abs, 0.95).toFixed(2)} m max ${(abs[abs.length - 1] ?? NaN).toFixed(2)} m · >0.5 m behind ${((back / Math.max(1, xs.length)) * 100).toFixed(1)}%`;
};
setInterval(() => {
  const s = samples;
  console.log(`riders known ${handles.size}`);
  samples = [];
  console.log(
    [
      describe("players  ", s.filter((x) => x.player)),
      describe("bots     ", s.filter((x) => !x.player)),
      describe("every frm", s.filter((x) => x.gap < 0.15)),
      describe("thinned  ", s.filter((x) => x.gap >= 0.15)),
    ].join("\n") + "\n"
  );
}, 5000);
