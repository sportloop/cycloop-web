import * as THREE from "three";

/**
 * One canvas texture holding every string, pictogram and printed panel a
 * signage build needs, shelf-packed. Strings and pictograms are drawn white
 * on transparent and tinted per vertex (so one entry serves black-on-white
 * and white-on-blue boards); panels are drawn in full colour.
 *
 * Text is rasterised big (96 px font in 128 px rows ≈ 300+ px per metre on the
 * boards) with mipmaps + anisotropy, so it stays crisp close up and calm far
 * away. When the web font finishes loading the atlas is redrawn in place
 * (same cells; text is fitted to its cell).
 */

export type AtlasRect = { u0: number; v0: number; u1: number; v1: number; /** width / height */ aspect: number };

export type IconId =
  | "arrow"
  | "slope"
  | "bend"
  | "cow"
  | "train"
  | "cobbles"
  | "gravel"
  | "chevrons"
  | "mountain"
  | "bolt"
  | "bike"
  | "bottle";

/** A full-colour printed panel: drawn by `draw` into a w×h px cell. */
export type PanelSpec = { id: string; w: number; h: number; draw: (g: CanvasRenderingContext2D, w: number, h: number, font: string) => void };

const ROW = 112;
const FONT_PX = 96;
const PAD = 10;
const W = 2048;

export function signFontFamily() {
  if (typeof document === "undefined") return "Rubik, system-ui, sans-serif";
  const v = getComputedStyle(document.documentElement).getPropertyValue("--font-rubik").trim() || getComputedStyle(document.body).getPropertyValue("--font-rubik").trim();
  return `${v ? `${v}, ` : ""}Rubik, "Arial Narrow", system-ui, sans-serif`;
}

const textFont = (px: number, family: string) => `700 ${px}px ${family}`;

type Cell = { key: string; x: number; y: number; w: number; h: number; draw: (g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) => void };

export class SignAtlas {
  readonly texture: THREE.CanvasTexture;
  private rects = new Map<string, AtlasRect>();
  private cells: Cell[] = [];
  private canvas: HTMLCanvasElement;
  private family: string;

  /**
   * `deferDraw`: leave the canvas blank — the caller draws it a slice at a
   * time with `drawSteps()` (big atlases take tens of ms to rasterise).
   */
  constructor(strings: Iterable<string>, icons: Iterable<IconId>, panels: PanelSpec[] = [], opts: { deferDraw?: boolean } = {}) {
    this.family = signFontFamily();
    const measure = document.createElement("canvas").getContext("2d")!;
    measure.font = textFont(FONT_PX, this.family);
    const items: { key: string; w: number; h: number; draw: Cell["draw"] }[] = [];
    for (const s of new Set(strings)) {
      const tw = Math.ceil(measure.measureText(s).width) + 12;
      items.push({ key: `t:${s}`, w: Math.min(W - 2 * PAD, tw), h: ROW, draw: (g, x, y, w, h) => this.drawText(g, s, x, y, w, h) });
    }
    for (const id of new Set(icons)) {
      const w = id === "chevrons" ? ROW * 2 : ROW;
      items.push({ key: `i:${id}`, w, h: ROW, draw: (g, x, y, w, h) => drawIcon(g, id, x, y, w, h) });
    }
    for (const p of panels) items.push({ key: `p:${p.id}`, w: p.w, h: p.h, draw: (g, x, y, w, h) => (g.save(), g.translate(x, y), p.draw(g, w, h, this.family), g.restore()) });
    // Shelf pack, tallest first.
    items.sort((a, b) => b.h - a.h || b.w - a.w);
    let x = PAD;
    let y = PAD;
    let shelf = 0;
    for (const it of items) {
      if (x + it.w + PAD > W) {
        x = PAD;
        y += shelf + PAD * 2;
        shelf = 0;
      }
      this.cells.push({ key: it.key, x, y, w: it.w, h: it.h, draw: it.draw });
      x += it.w + PAD * 2;
      shelf = Math.max(shelf, it.h);
    }
    let H = 64;
    while (H < y + shelf + PAD) H *= 2;
    this.canvas = document.createElement("canvas");
    this.canvas.width = W;
    this.canvas.height = H;
    for (const c of this.cells) {
      // Half-texel inset keeps neighbours from bleeding in.
      this.rects.set(c.key, { u0: (c.x + 0.5) / W, u1: (c.x + c.w - 0.5) / W, v0: 1 - (c.y + c.h - 0.5) / H, v1: 1 - (c.y + 0.5) / H, aspect: c.w / c.h });
    }
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    if (!opts.deferDraw) this.redraw();
    // Redraw once the web font is in (first paint may have used a fallback) —
    // only if it wasn't in already, a few cells per frame.
    const fontsIn = document.fonts?.status === "loaded";
    const family = this.family;
    document.fonts?.ready.then(() => {
      const fam = signFontFamily();
      if (fontsIn && fam === family) return;
      this.family = fam;
      const steps = this.drawSteps();
      const tick = () => {
        if (this.disposed) return;
        const until = performance.now() + 2;
        for (;;) {
          if (steps.next().done) return;
          if (performance.now() > until) break;
        }
        requestAnimationFrame(tick);
      };
      tick();
    });
  }

  private disposed = false;

  private redraw() {
    for (const _ of this.drawSteps());
  }

  /**
   * (Re)draw every cell, yielding every ~1.5 ms. Cells are cleared one by one
   * and the texture is only flagged for upload at the end, so a redraw in
   * progress never shows half-drawn.
   */
  *drawSteps(): Generator<void, void, void> {
    const g = this.canvas.getContext("2d")!;
    let t = performance.now();
    for (const c of this.cells) {
      g.clearRect(c.x - PAD, c.y - PAD, c.w + PAD * 2, c.h + PAD * 2);
      c.draw(g, c.x, c.y, c.w, c.h);
      if (performance.now() - t > 1.5) {
        yield;
        t = performance.now();
      }
    }
    this.texture.needsUpdate = true;
  }

  private drawText(g: CanvasRenderingContext2D, s: string, x: number, y: number, w: number, h: number) {
    g.save();
    g.font = textFont(FONT_PX, this.family);
    const tw = g.measureText(s).width;
    const sx = Math.min(1, (w - 12) / Math.max(1, tw));
    g.translate(x + w / 2, y + h / 2 + 4);
    g.scale(sx, 1);
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillStyle = "#ffffff";
    g.fillText(s, 0, 0);
    g.restore();
  }

  text(s: string) {
    return this.rects.get(`t:${s}`) ?? null;
  }
  icon(id: IconId) {
    return this.rects.get(`i:${id}`)!;
  }
  panel(id: string) {
    return this.rects.get(`p:${id}`)!;
  }
  /** Font cap height as a share of a text cell's height (for sizing quads). */
  static readonly CAP = (FONT_PX * 0.7) / ROW;

  dispose() {
    this.disposed = true;
    this.texture.dispose();
  }
}

// ---------------------------------------------------------------------------
// Pictograms (white on transparent; tinted by vertex colour)
// ---------------------------------------------------------------------------

function drawIcon(g: CanvasRenderingContext2D, id: IconId, x: number, y: number, w: number, h: number) {
  g.save();
  g.translate(x, y);
  g.fillStyle = "#fff";
  g.strokeStyle = "#fff";
  g.lineJoin = "round";
  g.lineCap = "round";
  const S = h; // 128
  const p = (pts: [number, number][]) => {
    g.beginPath();
    pts.forEach(([a, b], i) => (i ? g.lineTo(a * S, b * S) : g.moveTo(a * S, b * S)));
    g.closePath();
    g.fill();
  };
  switch (id) {
    case "arrow": {
      // Bold arrow pointing up.
      p([
        [0.5, 0.06],
        [0.86, 0.46],
        [0.62, 0.46],
        [0.62, 0.94],
        [0.38, 0.94],
        [0.38, 0.46],
        [0.14, 0.46],
      ]);
      break;
    }
    case "slope": {
      // Wedge rising to the right with a tiny cyclist on it.
      p([
        [0.06, 0.86],
        [0.94, 0.86],
        [0.94, 0.42],
      ]);
      g.lineWidth = 6;
      g.beginPath();
      g.arc(0.42 * S, 0.5 * S, 0.075 * S, 0, Math.PI * 2);
      g.arc(0.66 * S, 0.37 * S, 0.075 * S, 0, Math.PI * 2);
      g.stroke();
      g.beginPath();
      g.moveTo(0.42 * S, 0.5 * S);
      g.lineTo(0.53 * S, 0.33 * S);
      g.lineTo(0.66 * S, 0.37 * S);
      g.moveTo(0.53 * S, 0.33 * S);
      g.lineTo(0.55 * S, 0.2 * S);
      g.stroke();
      g.beginPath();
      g.arc(0.6 * S, 0.14 * S, 0.045 * S, 0, Math.PI * 2);
      g.fill();
      break;
    }
    case "bend": {
      // Road bending right: thick stroke with an arrow head.
      g.lineWidth = 0.15 * S;
      g.lineCap = "butt";
      g.beginPath();
      g.moveTo(0.38 * S, 0.95 * S);
      g.lineTo(0.38 * S, 0.55 * S);
      g.quadraticCurveTo(0.38 * S, 0.3 * S, 0.62 * S, 0.3 * S);
      g.stroke();
      p([
        [0.6, 0.1],
        [0.88, 0.3],
        [0.6, 0.5],
      ]);
      break;
    }
    case "cow": {
      // Side-on cow.
      g.beginPath();
      g.ellipse(0.48 * S, 0.5 * S, 0.3 * S, 0.17 * S, 0, 0, Math.PI * 2);
      g.fill();
      g.beginPath();
      g.ellipse(0.83 * S, 0.4 * S, 0.1 * S, 0.075 * S, -0.5, 0, Math.PI * 2);
      g.fill();
      g.lineWidth = 0.065 * S;
      g.lineCap = "round";
      g.beginPath();
      for (const lx of [0.26, 0.36, 0.6, 0.7]) {
        g.moveTo(lx * S, 0.6 * S);
        g.lineTo(lx * S, 0.86 * S);
      }
      g.moveTo(0.8 * S, 0.33 * S);
      g.lineTo(0.78 * S, 0.22 * S);
      g.moveTo(0.18 * S, 0.45 * S);
      g.lineTo(0.1 * S, 0.66 * S);
      g.stroke();
      break;
    }
    case "train": {
      // Steam locomotive.
      g.fillRect(0.12 * S, 0.4 * S, 0.5 * S, 0.3 * S); // boiler
      g.fillRect(0.58 * S, 0.24 * S, 0.3 * S, 0.46 * S); // cab
      g.fillRect(0.2 * S, 0.22 * S, 0.1 * S, 0.2 * S); // chimney
      g.fillRect(0.14 * S, 0.17 * S, 0.22 * S, 0.07 * S);
      for (const cx of [0.22, 0.42, 0.72]) {
        g.beginPath();
        g.arc(cx * S, 0.78 * S, 0.09 * S, 0, Math.PI * 2);
        g.fill();
      }
      g.fillRect(0.06 * S, 0.9 * S, 0.88 * S, 0.04 * S);
      break;
    }
    case "cobbles": {
      // Rows of rounded setts, staggered.
      for (let r = 0; r < 4; r += 1) {
        for (let c = -1; c < 5; c += 1) {
          const cx = 0.1 + c * 0.22 + (r % 2) * 0.11;
          if (cx < 0.04 || cx > 0.8) continue;
          g.beginPath();
          g.roundRect(cx * S, (0.14 + r * 0.19) * S, 0.18 * S, 0.15 * S, 0.05 * S);
          g.fill();
        }
      }
      break;
    }
    case "gravel": {
      // Loose stones thrown up by a wheel.
      g.lineWidth = 0.06 * S;
      g.beginPath();
      g.arc(0.32 * S, 0.68 * S, 0.2 * S, 0, Math.PI * 2);
      g.stroke();
      const stones: [number, number, number][] = [
        [0.62, 0.78, 0.05],
        [0.74, 0.66, 0.045],
        [0.84, 0.8, 0.055],
        [0.7, 0.5, 0.035],
        [0.86, 0.56, 0.04],
        [0.58, 0.9, 0.04],
        [0.18, 0.92, 0.035],
        [0.44, 0.93, 0.03],
      ];
      for (const [sx, sy, r] of stones) {
        g.beginPath();
        g.arc(sx * S, sy * S, r * S, 0, Math.PI * 2);
        g.fill();
      }
      g.fillRect(0.04 * S, 0.88 * S, 0.92 * S, 0.035 * S);
      break;
    }
    case "chevrons": {
      // Three chevrons pointing right across a 2:1 cell.
      g.lineWidth = 0.16 * S;
      g.lineCap = "butt";
      g.lineJoin = "miter";
      g.beginPath();
      for (const cx of [0.42, 1.0, 1.58]) {
        g.moveTo((cx - 0.16) * S, 0.16 * S);
        g.lineTo((cx + 0.16) * S, 0.5 * S);
        g.lineTo((cx - 0.16) * S, 0.84 * S);
      }
      g.stroke();
      break;
    }
    case "mountain": {
      p([
        [0.04, 0.88],
        [0.38, 0.22],
        [0.54, 0.5],
        [0.68, 0.36],
        [0.96, 0.88],
      ]);
      break;
    }
    case "bolt": {
      p([
        [0.58, 0.04],
        [0.2, 0.56],
        [0.46, 0.56],
        [0.38, 0.96],
        [0.8, 0.4],
        [0.54, 0.4],
      ]);
      break;
    }
    case "bike": {
      g.lineWidth = 0.07 * S;
      g.beginPath();
      g.arc(0.25 * S, 0.66 * S, 0.17 * S, 0, Math.PI * 2);
      g.moveTo(0.92 * S, 0.66 * S);
      g.arc(0.75 * S, 0.66 * S, 0.17 * S, 0, Math.PI * 2);
      g.stroke();
      g.beginPath();
      g.moveTo(0.25 * S, 0.66 * S);
      g.lineTo(0.45 * S, 0.66 * S);
      g.lineTo(0.66 * S, 0.38 * S);
      g.lineTo(0.38 * S, 0.38 * S);
      g.lineTo(0.25 * S, 0.66 * S);
      g.moveTo(0.45 * S, 0.66 * S);
      g.lineTo(0.35 * S, 0.3 * S);
      g.moveTo(0.28 * S, 0.3 * S);
      g.lineTo(0.42 * S, 0.3 * S);
      g.moveTo(0.75 * S, 0.66 * S);
      g.lineTo(0.64 * S, 0.24 * S);
      g.lineTo(0.74 * S, 0.22 * S);
      g.stroke();
      break;
    }
    case "bottle": {
      g.beginPath();
      g.roundRect(0.34 * S, 0.24 * S, 0.32 * S, 0.68 * S, 0.08 * S);
      g.fill();
      g.fillRect(0.43 * S, 0.08 * S, 0.14 * S, 0.18 * S);
      break;
    }
  }
  g.restore();
}
