/**
 * Mainland signage kit: road signs from a `SignagePlan` (world/signage.ts) and
 * race furniture from route segments. See signs.ts / furniture.ts.
 */
export { buildSignage, signageSteps, SIGN_COLORS, type SignageBuildOptions } from "./signs";
export { buildSegmentFurniture, type FeedZoneSpec, type SegmentFurnitureSpec } from "./furniture";
export { SignAtlas, type AtlasRect, type IconId, type PanelSpec } from "./atlas";
