/**
 * Foothills of Mount Ashcrown — scenery kit (vineyard terraces, winery,
 * railway viaduct / tunnel / track / steam train, wind farm, lava field,
 * hot-springs village). Every builder takes a `SiteContext` + a placement
 * spec and returns a self-contained `KitBuild`.
 */
export { buildVineyardTerraces, type VineyardSpec } from "./vineyard";
export { buildWinery, type WinerySpec } from "./winery";
export {
  buildRailwayViaduct,
  railwayViaductSteps,
  buildRailTunnelPortal,
  buildRailTrack,
  RAIL_ON_GROUND,
  type ViaductSpec,
  type TunnelPortalSpec,
  type RailTrackSpec,
  type TrainSpec,
} from "./railway";
export { buildWindFarm, type WindFarmSpec } from "./windfarm";
export { buildLavaField, lavaFieldSteps, type LavaFieldSpec } from "./lava";
export { buildHotSprings, type HotSpringsSpec } from "./hotsprings";
