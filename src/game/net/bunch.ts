import { BotController } from "../core/controllers";
import { loopDelta } from "../core/math";
import type { Peloton } from "../core/peloton";
import { routePos, type RiderProfile, type RiderState } from "../core/types";
import type { World } from "../world/island";
import { BOTS, type BotDefinition } from "../world/riders";

/**
 * Spawning AI riders, shared by the offline session (bots simulated in the
 * browser) and the server (bots simulated once, for everyone).
 */

export function npcProfile(def: BotDefinition, idSuffix = ""): RiderProfile {
  return {
    ...def.profile,
    id: def.profile.id + idSuffix,
    appearance: { ...def.profile.appearance },
    kind: "bot",
    npc: { pacer: def.personality.steady, ftp: def.personality.wkg * def.profile.weight * 1.15 },
  };
}

/**
 * Bot number `index` of a bunch on `routeId`, placed around `base` (position
 * along the route). `rng` is the bunch's spawn stream: pacers lead out,
 * everyone else starts in a few loose bunches so groups form (and break up)
 * naturally within the first minute.
 */
export function spawnBunchBot(
  index: number,
  routeId: string,
  base: number,
  rng: () => number,
  peloton: Peloton,
  idSuffix = ""
): BotController {
  const def = BOTS[index];
  const bunch = [35, -45, 140, 260][index % 4];
  const offset = def.personality.steady ? 25 + index * 12 : bunch + (rng() - 0.5) * 30;
  const bot = new BotController(npcProfile(def, idSuffix), routeId, 0, (rng() - 0.5) * 3.6, def.personality, 1000 + index, peloton);
  bot.state.routeOffset = base + offset;
  return bot;
}

/**
 * Signed distance (+ = ahead of `rider`) to `other` if `other` rides the
 * same road the opposite way, else null. Never compares distances across
 * routes: `other` is projected onto `rider`'s route through the road graph.
 */
export function oncomingGapIn(world: World) {
  return (rider: RiderState, other: RiderState): number | null => {
    const route = world.routeById(rider.routeId);
    if (route.oppositeId !== other.routeId) return null;
    const q = world.project(other.routeId, routePos(other), rider.routeId);
    return q === null ? null : loopDelta(routePos(rider), q, route.length);
  };
}
