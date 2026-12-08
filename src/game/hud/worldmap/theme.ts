/** Shared map / list palette (matches docs/cycloopia-map.svg and the in-game toon look). */
export const INK = "#123047";
export const ROUTE_COLOUR = "#ff6a3d";

/** Segment overlays: KOM = polka-dot (white, red dots), sprint = green with white dashes. */
export const SEGMENT_STYLE = {
  climb: { base: "#ffffff", dot: "#e5383b", dotWidth: 4.5, dash: "0 7", cap: "round" as const },
  sprint: { base: "#22c55e", dot: "#ffffff", dotWidth: 2, dash: "4 4", cap: "butt" as const },
};
