/**
 * Cycloop game server (PoC): one shared world whose AI riders are simulated
 * here, for everyone. `npm run server`, then open
 * `/ride?server=ws://localhost:8787` (or set NEXT_PUBLIC_CYCLOOP_SERVER).
 *
 * Env: PORT (8787), HOST (all interfaces), AMBIENT (ambient riders per km of route, 0.15),
 * STATS (seconds between stats lines, 5; 0 = off).
 */
import { WebSocketServer, type WebSocket } from "ws";
import type { ClientMessage } from "../src/game/net/protocol";
import { Room, type RoomClient } from "../src/game/server/room";
import { getWorld } from "../src/game/world/island";

const PORT = Number(process.env.PORT ?? 8787);
/** Bind address; behind a tunnel or proxy use 127.0.0.1 so the port isn't reachable from the network. */
const HOST = process.env.HOST || undefined;
const AMBIENT = Number(process.env.AMBIENT ?? 0.15);
const STATS = Number(process.env.STATS ?? 5);
const TICK_MS = 1000 / 60;
const WORLD_ID = "cycloop-island";

const started = performance.now();
const world = getWorld();
const room = new Room(world, { worldId: WORLD_ID, ambientDensity: AMBIENT });
console.log(`world built in ${Math.round(performance.now() - started)} ms · ${room.ambientCount} ambient riders`);

const wss = new WebSocketServer({ port: PORT, host: HOST, perMessageDeflate: false });
wss.on("connection", (ws: WebSocket) => {
  let id: string | null = null;
  const client: RoomClient = {
    send: (m) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m));
    },
    sendFrame: (frame) => {
      if (ws.readyState === ws.OPEN) ws.send(frame, { binary: true });
    },
  };
  ws.on("message", (data, isBinary) => {
    if (isBinary) return;
    let m: ClientMessage;
    try {
      m = JSON.parse(String(data));
    } catch {
      return;
    }
    if (!m || typeof m !== "object") return;
    if (id === null) {
      if (m.t !== "hello") return;
      id = room.join(client, m);
      if (id === null) ws.close();
      else log(`+ ${m.profile.name} (${id}) on ${m.routeId}${m.resume ? " (resumed)" : ""}`);
      return;
    }
    room.message(id, m);
    if (m.t === "bye") {
      log(`- ${id} (bye)`);
      id = null;
      ws.close();
    }
  });
  ws.on("close", () => {
    if (id === null) return;
    // No goodbye: keep them riding (last effort) for a while, waiting for a resume.
    room.disconnect(id);
    log(`~ ${id} (dropped)`);
    id = null;
  });
});

function log(line: string) {
  console.log(`${line} · ${room.playerCount} players, ${room.botCount} bots`);
}

let last = performance.now();
setInterval(() => {
  const now = performance.now();
  room.tick((now - last) / 1000);
  last = now;
}, TICK_MS);

if (STATS > 0) {
  setInterval(() => {
    const s = room.stats();
    if (!s.players) return;
    const mem = process.memoryUsage().rss / 1e6;
    console.log(
      `[stats] ${s.connected}/${s.players} players · ${s.bots} bots · tick ${s.tickMs.toFixed(2)} ms (max ${s.tickMaxMs.toFixed(1)}) · ` +
        `broadcast ${s.broadcastMs.toFixed(2)} ms · ${s.visible.toFixed(0)} riders/client · out ${(s.bytesOut / 1024).toFixed(0)} KiB/s · rss ${mem.toFixed(0)} MB`
    );
  }, STATS * 1000);
}

console.log(`cycloop server on ws://${HOST ?? "localhost"}:${PORT}`);

// Exit cleanly (lets `node --cpu-prof` write its profile).
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    wss.close();
    process.exit(0);
  });
}
