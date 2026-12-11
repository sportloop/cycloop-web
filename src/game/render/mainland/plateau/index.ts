/**
 * Plateau scenery kit (Grand Cycloop farmland plateau + Port Cadence stadium).
 * Every builder takes a `SiteContext` (terrain sampler + seed) and an explicit
 * placement spec and returns a `KitBuild` (see ../types.ts).
 */
export { STRADE_FRINGE, buildStradeDressing, stradeRibbonGeometry, stradeRoadMaterial } from "./strade";
export type { StradeDressingBuild, StradeDressingSpec, StradeMaterialOptions, StradeRibbonOptions, StradeSectorSpec } from "./strade";
export { buildVillage } from "./village";
export type { VillageBuild, VillageSpec, VillageStyle } from "./village";
export { airfieldSteps, buildAirfield } from "./airfield";
export type { AirfieldBuild, AirfieldSpec } from "./airfield";
export { buildLevelCrossing } from "./crossing";
export type { CrossingState, LevelCrossingBuild, LevelCrossingSpec } from "./crossing";
export { buildStadium } from "./stadium";
export type { StadiumBuild, StadiumSpec, VelodromeTrack } from "./stadium";
export { buildFieldDressing } from "./fields";
export type { DistillerySpec, FieldDressingBuild, FieldDressingSpec, FieldKind, FieldSpec, HiveSpec } from "./fields";
export { bikeGeometry, carGeometry, gliderGeometry, lightAircraftGeometry, regionalTrainGeometry, scooterGeometry } from "./vehicles";
export type { CarKind } from "./vehicles";
export { PLATEAU_UNIFORMS, nightFactor, tickPlateau } from "./common";
export type { Vec2, Vec3 } from "./common";
