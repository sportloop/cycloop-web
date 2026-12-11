/**
 * River-valley scenery kit (mainland "Grand Cycloop").
 *
 * - `buildRiver`      flowing toon river + banks + dressing (windowed, 10 km+)
 * - `buildBridge`     stone-arch / covered-wood / iron-truss road bridges (+ deck profile)
 * - `buildFootbridge` small humped wooden footbridge
 * - `planTowpath` / `buildTowpath` canal towpath, locks, cottages, narrowboats
 * - `towpathMaterial` gravel surface (UVs in metres)
 * - `buildWatermill`  mill with a turning wheel;  `buildWeir` stone weir
 */
export { buildRiver, riverSteps, type RiverBuild, type RiverDressing, type RiverInfo, type RiverRapids, type RiverSample, type RiverSpec, type RiverWeir, type WeirPlacement } from "./river";
export { buildTowpath, planTowpath, towpathSteps, type CanalPlan, type CanalSpec, type LockPlan, type TowpathBuild, type TowpathPlan, type TowpathSpec } from "./towpath";
export { bankMaterial, riverWaterMaterial, tickRiverTime, towpathMaterial, RIVER_UNIFORMS, type WaterLook } from "./materials";
export { buildBridge, buildFootbridge, type BridgeBuild, type BridgeDeck, type BridgeKind, type BridgeSpec, type FootbridgeSpec } from "./bridges";
export { buildWatermill, buildWeir, type WatermillSpec, type WeirSpec } from "./mill";
