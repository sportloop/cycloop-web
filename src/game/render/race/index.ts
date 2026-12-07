import type { SystemFactory } from "../systems";
import { createConfettiSystem } from "./confetti";
import { createDraftStreaksSystem } from "./draftStreaks";

/**
 * Race action FX: confetti when you finish a segment and wind ribbons while
 * you're drafting. All local cosmetics. (Anime speed lines are a DOM overlay —
 * see `hud/Callouts.tsx` — so the post pipeline's tilt-shift/mist can't eat them.)
 */
export function createRaceFxSystems(): SystemFactory[] {
  return [createConfettiSystem, createDraftStreaksSystem];
}
