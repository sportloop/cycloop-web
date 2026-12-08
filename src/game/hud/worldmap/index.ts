"use client";

import { useEffect, useMemo, useState } from "react";
import { getWorld } from "../../world/island";
import { worldMapData, type WorldMapData } from "./data";
import { terrainPaths, type TerrainPaths } from "./terrain";

export { WorldMap } from "./WorldMap";
export { RouteList } from "./RouteList";
export { RouteDetails, ElevationMini } from "./RouteDetails";
export type { MapRoute, RouteCategory, WorldMapData } from "./data";

/** Map data for the live world, plus its terrain outlines once traced (time-sliced, cached). */
export function useWorldMap(): { data: WorldMapData; terrain: TerrainPaths | null } {
  const data = useMemo(() => worldMapData(getWorld()), []);
  const [terrain, setTerrain] = useState<TerrainPaths | null>(null);
  useEffect(() => {
    let live = true;
    terrainPaths(data.bounds)
      .then((t) => live && setTerrain(t))
      .catch((e) => console.warn("world map terrain", e));
    return () => {
      live = false;
    };
  }, [data]);
  return { data, terrain };
}

/** `matchMedia` as state (false during SSR / first render). */
export function useMediaQuery(query: string): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const m = matchMedia(query);
    const update = () => setOn(m.matches);
    update();
    m.addEventListener("change", update);
    return () => m.removeEventListener("change", update);
  }, [query]);
  return on;
}
