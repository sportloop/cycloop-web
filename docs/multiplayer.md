# Multiplayer (PoC)

`npm run server` (env `PORT` 8787, `AMBIENT` riders/km 0.15, `STATS` s 5), then `/ride?server=ws://localhost:8787`
(or `NEXT_PUBLIC_CYCLOOP_SERVER`). Production builds default to `wss://ws.cycloop.bike` (Mac mini, behind a
Cloudflare tunnel). No server URL in dev, or `?server=off`, = offline, bots in the browser.

- **Server** (`server/index.ts`, logic in `src/game/server/room.ts`): one shared world. Simulates all AI riders with the
  same `core/` code as offline: a bunch per route a player picks plus the ambient population (`world/population.ts`,
  every route both ways). Players are client-authoritative (we can't control the trainer, so we don't try); the server
  carries them forward between reports and on their last effort when reports stop.
- **Streaming**: each client hears about riders within 600 m (kept to 750 m), nearest 250, as `join`/`leave` + binary
  state frames at 10 Hz (`net/codec.ts`, 29 B a rider vs ~250 B JSON). The nearest 100 are in every frame, the rest in
  every 3rd (staggered by handle; clients extrapolate between). Clients are staggered across the 100 ms interval.
- **Rendering tiers** (`render/crowd.ts`): the nearest 24 riders by camera distance (kept until 32nd) are full
  `RiderView`s — skinned, animated, kit patterns, name tags. Everyone else is a crowd proxy: the far-LOD body + bike
  baked on the CPU into a seated pedalling pose at 8 crank phases, one `InstancedMesh` per phase, recoloured per
  instance (skin, jersey, shorts, helmet, hair, bike paint). The whole crowd costs ~16 draw calls (with shadows). At
  most 2 new full views are built per frame; 24 demoted views are kept hidden so riders on the boundary don't rebuild.
- **Timing** (what keeps riders from rubber-banding):
  - Player reports carry `at`, the sender's estimate of the server clock when the state was true. The server
    places the player at `report + speed × (now − at)` and eases any difference out over ~0.3 s, never moving them
    backwards. Before this, every report pulled a player back by speed × latency (1.2 m at 15 m/s and 80 ms),
    4 times a second.
  - The room clock keeps up with real time after a stall: it catches up on up to 5 s. Before, the simulation's
    0.25 s frame cap silently dropped the time, so clients' clock estimates jumped by the stall.
  - Clients estimate the clock from the lowest-RTT of 16 pings. They set it directly for the first 4 pings, then
    slew it at no more than 20 ms/s, so a better sample never shifts everyone on screen at once.
  - `scripts/jitter.ts` probes a running server and reports how far each rider strays, frame to frame, from
    where its speed says it should be.
- **Client**: every other rider is a `PredictedRiderController`, simulated locally rather than dragged to server
  positions.
  - **Physics:** each rider rides the shared physics on their last known power and the draft the server reports, so
    they slow on climbs and speed up on descents by themselves.
  - **Expected vs actual:** each snapshot is compared with where *we* believed that rider was at the snapshot's server
    time. There's a ~2 s belief history on the server clock, so latency and thinned update rates don't count as error.
  - **Speed only:** the mismatch becomes a pending error, paid off by riding up to 12% faster or slower. The correction
    builds and fades at no more than 1.5 m/s², and speed mismatches are eased into the physics speed. Position never
    jumps or goes backwards, except for a snap beyond 25 m (spawn, teleport, reconnect).
  - **Measured** in a 500-player bunch at 12–17 m/s: the largest frame-to-frame change in a rider's drawn speed is
    0.17 m/s; the outstanding error is 0.12 m at the median and 1 m at the 99th percentile.
  - Server gone mid-ride: everyone keeps riding their last effort, the session reconnects with backoff and resumes the
    same rider (resume token, 30 s server grace). Unreachable at start: falls back to offline bots.
- **Protocol**: `net/protocol.ts` (v3). Profile changes: `profile` message, re-dressed for whoever can see you.

## Stress results (M-series laptop, one Node process, ambient 0.15/km)

`npx tsx scripts/stress.ts 100 1000 --zone|--spread` (headless, real `Room`), `npx tsx scripts/loadgen.ts 1000` (real
sockets against a running server).

| players | where | tick (60 Hz budget 16.7 ms) | worst | per client | server out |
|---|---|---|---|---|---|
| 100 | one zone (300 m) | 0.4 ms (3%) | 1 ms | 28.5 KiB/s | 2.8 MiB/s |
| 1000 | one zone | 4.8 ms (29%) | 9 ms | 28.8 KiB/s | 28 MiB/s |
| 1000 | one zone, real sockets | 10 ms (60%) | 35 ms | 30.5 KiB/s, rtt 20 ms | 28 MiB/s |
| 2000 | one zone | 12.8 ms (77%) | 24 ms | 29 KiB/s | 57 MiB/s |
| 1000 | spread | 2.2 ms (13%) | 8 ms | 9 KiB/s | 9 MiB/s |
| 5000 | spread | 19 ms (116%) | 41 ms | 20 KiB/s | 99 MiB/s |

- Per-client bandwidth is bounded by the visibility cap, not by the crowd. The table is at the old cap (100 riders,
  every frame ≈ 29 KiB/s). Now: 250 visible, 100 at full rate ≈ 40 KiB/s ≈ 0.33 Mbit/s (71 KiB/s without the
  far-rider thinning).
- One process: comfortable to ~1000 players in a zone, ~3000 spread. Beyond: shard by region / route, and/or a
  cheaper socket layer (socket writes are ~20% of busy time at 1000).
- **Client**, before crowd tiers: in a 100-rider crowd, ~55 fps vs ~106 alone; `three.render` was 8 of 10 ms a frame
  (≈5 draw calls a rider). Networking + prediction take 0.15 ms.
- **Client**, with crowd tiers: in the middle of a 500-player bunch, 251 riders on screen (28 full + 223 proxies), 56 fps.
  With all 250 as proxies it's 60 fps. This was measured with the laptop under heavy unrelated load, so it's a lower bound.
  A proxy is ~3.4k triangles; a coarser far-crowd mesh is the next lever if triangle count starts to matter.

Fixed on the way: O(n²) bot neighbour scans (`core/neighbours.ts` route index), O(n²)/O(n³) peloton group bookkeeping,
per-client sort/encode in streaming (quickselect, pack riders once a frame), clients synchronised on one tick, group
events fanned out with every member's id.

## Not done

- Offline mode has no ambient population (only your bunch).
- One room; no auth (resume token only); handles are u16 (65k riders a room).
- Remote players' HUD map only shows riders in range.
