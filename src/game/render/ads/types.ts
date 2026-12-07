import type * as THREE from "three";

export type AdFormat =
  /** 4:1 — barrier boards, bridge sides. */
  | "barrier"
  /** 6:1 — arch / gantry headers. */
  | "header"
  /** 2:1 — roadside billboards. */
  | "billboard"
  /** 1:2 — flags / vertical banners. */
  | "vertical";

export const AD_FORMATS: Record<AdFormat, { aspect: number; px: [number, number] }> = {
  barrier: { aspect: 4, px: [512, 128] },
  header: { aspect: 6, px: [768, 128] },
  billboard: { aspect: 2, px: [512, 256] },
  vertical: { aspect: 0.5, px: [128, 256] },
};

export type AdSlotSpec = {
  /** Stable, unique, human-readable id, e.g. "kom-barrier-left-03". */
  id: string;
  format: AdFormat;
  /** Width in metres; height follows the format's aspect. */
  width: number;
  /** Optional grouping used for targeting, e.g. "kom", "sprint", "harbour", "bridge". */
  area?: string;
};

export type AdCreative = { id: string; texture: THREE.Texture };

export interface AdProvider {
  /** Return the creative for a slot. Called once per slot at build time; may later be re-called on rotation. */
  creativeFor(slot: AdSlotSpec): AdCreative;
}
