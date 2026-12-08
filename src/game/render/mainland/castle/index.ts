/**
 * Castle & market-town kit for the Cycloopia mainland. Self-contained
 * builders that take a SiteContext + placement spec (see `../types.ts`).
 */
export { buildMarketTown, marketTownSteps, type MarketTownSpec, type MarketTownBuild, type SquareEdge } from "./town";
export { buildCastleClimb, castleClimbSteps, type CastleClimbSpec, type CastleClimbBuild } from "./climb";
export { cobbleRoadMaterial, createCobbleTexture, cobbleUv, COBBLE_TILE, type CobbleOptions } from "./cobble";
export type { KitLamp } from "./common";
