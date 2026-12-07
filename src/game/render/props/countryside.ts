import { FARM_PROPS } from "./countryside-farm";
import { MISC_PROPS } from "./countryside-misc";
import { SIGN_PROPS } from "./countryside-signs";
import type { PropDefinition } from "./types";

/**
 * Countryside props (roadside, meadow, forest, hillside, beach) in the
 * cel-shaded Ghibli-countryside style. Implementations live in
 * countryside-farm.ts, countryside-signs.ts and countryside-misc.ts; shared
 * geometry helpers (blobs, vertex painting, stroke font) in countryside-geo.ts.
 */
export const COUNTRYSIDE_PROPS: PropDefinition[] = [...FARM_PROPS, ...SIGN_PROPS, ...MISC_PROPS];
