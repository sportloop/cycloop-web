"use client";

import { useEffect, useState } from "react";
import type { GameEngine, HudState } from "../engine";

export function useEngineHud(engine: GameEngine | null): HudState | null {
  const [hud, setHud] = useState<HudState | null>(null);
  useEffect(() => {
    if (!engine) return undefined;
    return engine.subscribe(setHud);
  }, [engine]);
  return hud;
}
