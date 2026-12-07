import type { CSSProperties } from "react";
import { brandById, wordmarkFont, wordmarkText } from "../../catalog";

/**
 * Brand wordmark rendered in CSS from the catalog `wordmark` spec (no logo
 * assets) — the same spec drives the 3D downtube decals (render/bikes/wordmark.ts).
 */
export function Wordmark({ brandId, className = "", style }: { brandId: string; className?: string; style?: CSSProperties }) {
  const brand = brandById(brandId);
  if (!brand) return null;
  const w = brand.wordmark;
  const serif = wordmarkFont(w).includes("serif") && !wordmarkFont(w).includes("sans-serif");
  return (
    <span
      className={`inline-block whitespace-nowrap leading-none ${className}`}
      style={{
        fontFamily: wordmarkFont(w),
        fontWeight: w.weight,
        fontStyle: w.italic ? "italic" : "normal",
        letterSpacing: `${w.tracking}em`,
        // Echo the feel: italic marks lean harder, wide marks stretch a touch.
        transform: w.italic && !serif ? "skewX(-6deg)" : undefined,
        fontStretch: /wide/i.test(w.feel) ? "expanded" : undefined,
        ...style,
      }}
    >
      {wordmarkText(brand.name, w)}
    </span>
  );
}
