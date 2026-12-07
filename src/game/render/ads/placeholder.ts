import * as THREE from "three";
import { AD_FORMATS, type AdCreative, type AdFormat, type AdProvider, type AdSlotSpec } from "./types";

/**
 * Placeholder creatives: fictitious, clearly-fake brands drawn on a canvas in
 * a cohesive anime-sports style (bold rounded type, flat colour, speed lines,
 * chunky ink outlines). One texture per (brand, format), shared by all slots.
 *
 * Brand choice is a pure function of the slot id, so every client shows the
 * same creative in the same slot.
 */

type Ctx = CanvasRenderingContext2D;

export type AdBrand = {
  id: string;
  name: string;
  tagline: string;
  /** Background, foreground text, accent. */
  colors: [string, string, string];
  /** Optional area affinity (e.g. tyres at the sprint, oats on the climb). */
  areas?: string[];
  /** Logo mark drawn in a unit box centred on (0,0), radius ~1. */
  mark(g: Ctx, accent: string, fg: string): void;
};

const INK = "#1b1530";

function circle(g: Ctx, x: number, y: number, r: number) {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
}

export const AD_BRANDS: AdBrand[] = [
  {
    id: "kumo-cola",
    name: "Kumo Cola",
    tagline: "Float on.",
    colors: ["#e63946", "#ffffff", "#ffd6dc"],
    mark(g, accent, fg) {
      g.fillStyle = fg;
      circle(g, -0.35, 0.15, 0.45);
      g.fill();
      circle(g, 0.2, -0.05, 0.55);
      g.fill();
      circle(g, 0.55, 0.25, 0.35);
      g.fill();
      g.fillRect(-0.8, 0.15, 1.6, 0.45);
      g.fillStyle = accent;
      g.fillRect(-0.6, 0.38, 1.2, 0.1);
    },
  },
  {
    id: "velocity-oats",
    name: "Velocity Oats",
    tagline: "Breakfast of climbers",
    colors: ["#ffcf3f", "#3a2412", "#e07a1f"],
    areas: ["kom"],
    mark(g, accent, fg) {
      g.strokeStyle = fg;
      g.lineWidth = 0.12;
      g.beginPath();
      g.moveTo(0, 0.9);
      g.lineTo(0, -0.7);
      g.stroke();
      g.fillStyle = accent;
      for (let i = 0; i < 4; i += 1) {
        const y = -0.65 + i * 0.36;
        for (const s of [-1, 1]) {
          g.save();
          g.translate(s * 0.22, y);
          g.rotate(s * 0.6);
          g.beginPath();
          g.ellipse(0, 0, 0.14, 0.28, 0, 0, Math.PI * 2);
          g.fill();
          g.restore();
        }
      }
    },
  },
  {
    id: "harbour-coffee",
    name: "Harbour Coffee Co.",
    tagline: "Brewed by the sea",
    colors: ["#17324d", "#fbeed7", "#c98a4b"],
    areas: ["harbour", "village"],
    mark(g, accent, fg) {
      g.fillStyle = fg;
      g.beginPath();
      g.moveTo(-0.6, -0.3);
      g.lineTo(0.5, -0.3);
      g.lineTo(0.4, 0.7);
      g.lineTo(-0.5, 0.7);
      g.closePath();
      g.fill();
      g.strokeStyle = fg;
      g.lineWidth = 0.13;
      g.beginPath();
      g.arc(0.55, 0.15, 0.22, -Math.PI / 2, Math.PI / 2);
      g.stroke();
      g.strokeStyle = accent;
      g.lineWidth = 0.09;
      for (const x of [-0.25, 0.05, 0.3]) {
        g.beginPath();
        g.moveTo(x, -0.45);
        g.quadraticCurveTo(x + 0.15, -0.65, x, -0.9);
        g.stroke();
      }
      // tiny anchor
      g.strokeStyle = accent;
      g.lineWidth = 0.07;
      g.beginPath();
      g.moveTo(-0.05, -0.1);
      g.lineTo(-0.05, 0.45);
      g.moveTo(-0.25, 0.3);
      g.quadraticCurveTo(-0.05, 0.6, 0.15, 0.3);
      g.stroke();
    },
  },
  {
    id: "tsubasa-tyres",
    name: "Tsubasa Tyres",
    tagline: "Grip the island",
    colors: ["#111318", "#ffffff", "#ff7a1a"],
    areas: ["sprint"],
    mark(g, accent, fg) {
      g.strokeStyle = fg;
      g.lineWidth = 0.22;
      circle(g, 0.15, 0.05, 0.55);
      g.stroke();
      g.strokeStyle = accent;
      g.lineWidth = 0.08;
      circle(g, 0.15, 0.05, 0.3);
      g.stroke();
      g.fillStyle = accent;
      for (let i = 0; i < 3; i += 1) {
        g.beginPath();
        g.moveTo(-0.35, -0.25 + i * 0.25);
        g.lineTo(-1.0 + i * 0.12, -0.55 + i * 0.3);
        g.lineTo(-0.9 + i * 0.12, -0.3 + i * 0.3);
        g.closePath();
        g.fill();
      }
    },
  },
  {
    id: "hoshi-hydration",
    name: "Hoshi Hydration",
    tagline: "Every drop counts",
    colors: ["#18b8d8", "#ffffff", "#fff27a"],
    mark(g, accent, fg) {
      g.fillStyle = fg;
      g.beginPath();
      g.moveTo(0, -0.95);
      g.bezierCurveTo(0.35, -0.4, 0.62, -0.05, 0.62, 0.3);
      g.arc(0, 0.3, 0.62, 0, Math.PI);
      g.bezierCurveTo(-0.62, -0.05, -0.35, -0.4, 0, -0.95);
      g.fill();
      g.fillStyle = accent;
      g.beginPath();
      for (let i = 0; i < 10; i += 1) {
        const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
        const r = i % 2 ? 0.13 : 0.3;
        g.lineTo(Math.cos(a) * r, 0.32 + Math.sin(a) * r);
      }
      g.fill();
    },
  },
  {
    id: "sora-air",
    name: "Sora Air",
    tagline: "Fly the island",
    colors: ["#5db7ff", "#ffffff", "#1d3f9e"],
    mark(g, accent, fg) {
      g.fillStyle = fg;
      g.beginPath();
      g.moveTo(-0.9, 0.1);
      g.lineTo(0.95, -0.55);
      g.lineTo(0.15, 0.7);
      g.lineTo(-0.05, 0.25);
      g.closePath();
      g.fill();
      g.fillStyle = accent;
      g.beginPath();
      g.moveTo(-0.05, 0.25);
      g.lineTo(0.95, -0.55);
      g.lineTo(0.05, 0.55);
      g.closePath();
      g.fill();
    },
  },
  {
    id: "lumo-bikes",
    name: "Lumo Bikes",
    tagline: "Ride the light",
    colors: ["#7b3fe4", "#ffffff", "#b6ff3b"],
    areas: ["sprint", "kom"],
    mark(g, accent, fg) {
      g.strokeStyle = fg;
      g.lineWidth = 0.1;
      circle(g, -0.5, 0.3, 0.38);
      g.stroke();
      circle(g, 0.55, 0.3, 0.38);
      g.stroke();
      g.strokeStyle = accent;
      g.lineWidth = 0.12;
      g.beginPath();
      g.moveTo(-0.5, 0.3);
      g.lineTo(-0.1, -0.3);
      g.lineTo(0.4, -0.3);
      g.lineTo(0.55, 0.3);
      g.moveTo(-0.1, -0.3);
      g.lineTo(0.05, 0.3);
      g.lineTo(0.4, -0.3);
      g.moveTo(-0.15, -0.45);
      g.lineTo(0.0, -0.45);
      g.stroke();
    },
  },
  {
    id: "natsu-sunscreen",
    name: "Natsu SPF50",
    tagline: "Shine responsibly",
    colors: ["#ff8a3d", "#ffffff", "#ff3d7f"],
    areas: ["harbour"],
    mark(g, accent, fg) {
      g.fillStyle = fg;
      circle(g, 0, 0, 0.42);
      g.fill();
      g.strokeStyle = fg;
      g.lineWidth = 0.12;
      g.lineCap = "round";
      for (let i = 0; i < 8; i += 1) {
        const a = (i / 8) * Math.PI * 2;
        g.beginPath();
        g.moveTo(Math.cos(a) * 0.6, Math.sin(a) * 0.6);
        g.lineTo(Math.cos(a) * 0.9, Math.sin(a) * 0.9);
        g.stroke();
      }
      g.fillStyle = accent;
      circle(g, -0.14, -0.05, 0.06);
      g.fill();
      circle(g, 0.14, -0.05, 0.06);
      g.fill();
      g.strokeStyle = accent;
      g.lineWidth = 0.06;
      g.beginPath();
      g.arc(0, 0.05, 0.18, 0.2, Math.PI - 0.2);
      g.stroke();
    },
  },
];

/** FNV-1a — stable small hash of the slot id. */
export function hashString(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const FONT = "Rubik, 'Arial Rounded MT Bold', system-ui, sans-serif";

function fitFont(g: Ctx, text: string, weight: number, size: number, maxWidth: number) {
  let s = size;
  g.font = `${weight} ${s}px ${FONT}`;
  while (s > 8 && g.measureText(text).width > maxWidth) {
    s -= 2;
    g.font = `${weight} ${s}px ${FONT}`;
  }
  return s;
}

function speedLines(g: Ctx, w: number, h: number, color: string, seed: number) {
  g.save();
  g.fillStyle = color;
  let a = seed;
  const rnd = () => {
    a = (Math.imul(a ^ (a >>> 15), 2246822507) + 0x9e3779b9) >>> 0;
    return a / 4294967296;
  };
  for (let i = 0; i < 18; i += 1) {
    const y = rnd() * h;
    const len = w * (0.15 + rnd() * 0.35);
    const x = w - len - rnd() * w * 0.2;
    const t = 1 + rnd() * 3;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + len, y - t);
    g.lineTo(x + len, y + t);
    g.closePath();
    g.fill();
  }
  g.restore();
}

function outlinedText(g: Ctx, text: string, x: number, y: number, fill: string, stroke: string, lw: number) {
  g.lineJoin = "round";
  g.lineWidth = lw;
  g.strokeStyle = stroke;
  g.strokeText(text, x, y);
  g.fillStyle = fill;
  g.fillText(text, x, y);
}

function drawMark(g: Ctx, brand: AdBrand, cx: number, cy: number, r: number) {
  const [bg, fg, accent] = brand.colors;
  // badge disc with ink ring
  g.fillStyle = INK;
  circle(g, cx, cy, r * 1.08);
  g.fill();
  g.fillStyle = accent === fg ? bg : shade(bg, -0.18);
  circle(g, cx, cy, r);
  g.fill();
  g.save();
  g.translate(cx, cy);
  g.scale(r * 0.62, r * 0.62);
  brand.mark(g, accent, fg);
  g.restore();
}

function luminance(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
}

/** Ink outline for light type, white outline for dark type. */
const strokeFor = (fg: string) => (luminance(fg) < 0.45 ? "#ffffff" : INK);

function shade(hex: string, amt: number) {
  const n = parseInt(hex.slice(1), 16);
  const f = (c: number) => Math.max(0, Math.min(255, Math.round(amt < 0 ? c * (1 + amt) : c + (255 - c) * amt)));
  const r = f(n >> 16);
  const gg = f((n >> 8) & 255);
  const b = f(n & 255);
  return `#${((r << 16) | (gg << 8) | b).toString(16).padStart(6, "0")}`;
}

/** Draw one creative. Exported for the dev gallery. */
export function drawCreative(g: Ctx, brand: AdBrand, format: AdFormat, w: number, h: number) {
  const [bg, fg, accent] = brand.colors;
  const seed = hashString(brand.id + format);
  // Background: diagonal two-tone split + speed lines.
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  g.fillStyle = shade(bg, 0.12);
  g.beginPath();
  g.moveTo(w * 0.62, 0);
  g.lineTo(w, 0);
  g.lineTo(w, h);
  g.lineTo(w * 0.5, h);
  g.closePath();
  g.fill();
  speedLines(g, w, h, shade(bg, 0.22), seed);
  // Accent ribbon along the bottom
  g.fillStyle = accent;
  g.fillRect(0, h - Math.max(4, h * 0.06), w, Math.max(4, h * 0.06));

  g.textBaseline = "middle";
  g.textAlign = "left";
  if (format === "vertical") {
    const r = w * 0.36;
    drawMark(g, brand, w / 2, h * 0.2, r);
    g.save();
    g.translate(w * 0.5, h * 0.66);
    g.rotate(-Math.PI / 2);
    g.textAlign = "center";
    const s = fitFont(g, brand.name.toUpperCase(), 900, w * 0.42, h * 0.58);
    outlinedText(g, brand.name.toUpperCase(), 0, 0, fg, strokeFor(fg), s * 0.22);
    g.restore();
  } else if (format === "billboard") {
    const r = h * 0.3;
    drawMark(g, brand, w * 0.2, h * 0.45, r);
    const tx = w * 0.38;
    const s = fitFont(g, brand.name, 900, h * 0.24, w * 0.58);
    outlinedText(g, brand.name, tx, h * 0.38, fg, strokeFor(fg), s * 0.2);
    const ts = fitFont(g, brand.tagline, 700, h * 0.11, w * 0.56);
    g.fillStyle = INK;
    g.globalAlpha = 0.85;
    const tw = g.measureText(brand.tagline).width;
    g.beginPath();
    g.roundRect(tx - ts * 0.4, h * 0.63 - ts * 0.75, tw + ts * 0.8, ts * 1.5, ts * 0.75);
    g.fill();
    g.globalAlpha = 1;
    g.fillStyle = [accent, fg, bg].find((c) => luminance(c) > 0.55) ?? "#ffffff";
    g.fillText(brand.tagline, tx, h * 0.63);
    // sparkle
    g.fillStyle = fg;
    star(g, w * 0.93, h * 0.18, h * 0.06);
  } else {
    // barrier (4:1) / header (6:1): mark | NAME / tagline
    const r = h * 0.36;
    drawMark(g, brand, h * 0.55, h * 0.47, r);
    const tx = h * 1.05;
    const avail = w - tx - h * 0.25;
    const s = fitFont(g, brand.name, 900, h * 0.42, avail * (format === "header" ? 0.62 : 0.98));
    const nameY = format === "header" ? h * 0.48 : h * 0.4;
    outlinedText(g, brand.name, tx, nameY, fg, strokeFor(fg), s * 0.2);
    if (format === "header") {
      const nameW = g.measureText(brand.name).width;
      fitFont(g, brand.tagline, 800, h * 0.22, avail - nameW - h * 0.3);
      g.fillStyle = accent === fg ? shade(bg, 0.5) : accent;
      g.fillText(brand.tagline, tx + nameW + h * 0.3, h * 0.5);
    } else {
      fitFont(g, brand.tagline, 800, h * 0.17, avail);
      g.fillStyle = accent === fg ? shade(bg, 0.5) : accent;
      g.fillText(brand.tagline, tx + 2, h * 0.76);
    }
  }
  // Ink frame
  g.strokeStyle = INK;
  g.lineWidth = Math.max(4, h * 0.035);
  g.strokeRect(0, 0, w, h);
}

function star(g: Ctx, x: number, y: number, r: number) {
  g.beginPath();
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * Math.PI * 2;
    const rr = i % 2 ? r * 0.3 : r;
    g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  g.fill();
}

/** Pick a brand for a slot: stable hash, nudged towards area-affine brands. */
export function brandForSlot(slot: AdSlotSpec): AdBrand {
  const h = hashString(slot.id);
  const affine = slot.area ? AD_BRANDS.filter((b) => b.areas?.includes(slot.area!)) : [];
  if (affine.length && h % 3 === 0) return affine[(h >>> 3) % affine.length];
  return AD_BRANDS[(h >>> 5) % AD_BRANDS.length];
}

export class PlaceholderAdProvider implements AdProvider {
  private cache = new Map<string, THREE.Texture>();

  creativeFor(slot: AdSlotSpec): AdCreative {
    const brand = brandForSlot(slot);
    return { id: `${brand.id}:${slot.format}`, texture: this.texture(brand, slot.format) };
  }

  texture(brand: AdBrand, format: AdFormat): THREE.Texture {
    const key = `${brand.id}|${format}`;
    let tex = this.cache.get(key);
    if (tex) return tex;
    const [pw, ph] = AD_FORMATS[format].px;
    const w = pw * 2;
    const h = ph * 2;
    if (typeof document === "undefined") {
      const data = new Uint8Array(4 * 4).fill(235);
      tex = new THREE.DataTexture(data, 2, 2);
      tex.needsUpdate = true;
    } else {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      drawCreative(c.getContext("2d")!, brand, format, w, h);
      tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
    }
    this.cache.set(key, tex);
    return tex;
  }
}
