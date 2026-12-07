import * as THREE from "three";
import { createRng } from "../core/math";

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d")!] as const;
}

/** Route asphalt colour and aggregate (the road graph's shared asphalt is this colour). */
export const ASPHALT = "#5d6475";
function speckle(g: CanvasRenderingContext2D, w: number, h: number, count: number, seed: number) {
  const rng = createRng(seed);
  for (let i = 0; i < count; i += 1) {
    const v = 80 + rng() * 40;
    g.fillStyle = `rgba(${v},${v + 4},${v + 14},0.35)`;
    g.fillRect(rng() * w, rng() * h, 2, 2);
  }
}

/**
 * Asphalt with edge lines and a dashed centre line (dev scenes' standalone
 * route; the game's roads are built from the road graph, render/roads.ts).
 * U runs across, V along the road (256 px = 8 m across, 512 px = 9 m along).
 */
export function createRoadTexture(anisotropy: number) {
  const [c, g] = canvas(256, 512);
  g.fillStyle = ASPHALT;
  g.fillRect(0, 0, 256, 512);
  // Sparse, soft aggregate — anime roads read as clean flat colour
  speckle(g, 256, 512, 1800, 9127);
  // Painted tyre tracks
  g.fillStyle = "rgba(40,44,58,0.18)";
  [60, 196].forEach((x) => g.fillRect(x - 16, 0, 32, 512));
  // Edge lines
  g.fillStyle = "#ffffff";
  g.fillRect(9, 0, 9, 512);
  g.fillRect(256 - 18, 0, 9, 512);
  // Centre dashes
  g.fillStyle = "#ffd84a";
  g.fillRect(124, 0, 8, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Plain route asphalt (no markings), tiling both ways; 256 px = 8 m, for world-planar UVs (render/roads.ts). */
export function createAsphaltTexture(anisotropy: number) {
  const [c, g] = canvas(256, 256);
  g.fillStyle = ASPHALT;
  g.fillRect(0, 0, 256, 256);
  speckle(g, 256, 256, 1600, 3301);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createCheckerTexture() {
  const [c, g] = canvas(256, 32);
  for (let x = 0; x < 16; x += 1) {
    for (let y = 0; y < 2; y += 1) {
      g.fillStyle = (x + y) % 2 ? "#111" : "#f5f5f5";
      g.fillRect(x * 16, y * 16, 16, 16);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export type BannerIcon = "mountain" | "bolt" | "flag" | "wheel";

function drawBannerIcon(g: CanvasRenderingContext2D, icon: BannerIcon, x: number, y: number, r: number, fg: string, accent: string) {
  g.save();
  g.translate(x, y);
  g.fillStyle = "#1b1530";
  g.beginPath();
  g.arc(0, 0, r * 1.1, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = accent;
  g.beginPath();
  g.arc(0, 0, r, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = fg;
  g.strokeStyle = fg;
  g.lineJoin = "round";
  g.lineCap = "round";
  g.beginPath();
  if (icon === "mountain") {
    g.moveTo(-r * 0.75, r * 0.45);
    g.lineTo(-r * 0.2, -r * 0.5);
    g.lineTo(r * 0.05, -r * 0.1);
    g.lineTo(r * 0.3, -r * 0.35);
    g.lineTo(r * 0.75, r * 0.45);
    g.closePath();
    g.fill();
    g.fillStyle = accent;
    g.beginPath();
    g.moveTo(-r * 0.2, -r * 0.5);
    g.lineTo(-r * 0.36, -r * 0.22);
    g.lineTo(-r * 0.04, -r * 0.22);
    g.closePath();
    g.fill();
  } else if (icon === "bolt") {
    g.moveTo(r * 0.15, -r * 0.8);
    g.lineTo(-r * 0.45, r * 0.1);
    g.lineTo(-r * 0.02, r * 0.1);
    g.lineTo(-r * 0.15, r * 0.8);
    g.lineTo(r * 0.45, -r * 0.12);
    g.lineTo(r * 0.02, -r * 0.12);
    g.closePath();
    g.fill();
  } else if (icon === "flag") {
    g.lineWidth = r * 0.12;
    g.moveTo(-r * 0.45, r * 0.7);
    g.lineTo(-r * 0.45, -r * 0.7);
    g.stroke();
    const s = r * 0.22;
    for (let i = 0; i < 4; i += 1) {
      for (let j = 0; j < 3; j += 1) {
        g.fillStyle = (i + j) % 2 ? fg : "#1b1530";
        g.fillRect(-r * 0.4 + i * s, -r * 0.65 + j * s, s, s);
      }
    }
  } else {
    g.lineWidth = r * 0.14;
    g.arc(0, 0, r * 0.6, 0, Math.PI * 2);
    g.stroke();
    for (let i = 0; i < 6; i += 1) {
      const a = (i / 6) * Math.PI * 2;
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(Math.cos(a) * r * 0.6, Math.sin(a) * r * 0.6);
      g.lineWidth = r * 0.06;
      g.stroke();
    }
  }
  g.restore();
}

/** Banner with text — used for arches. Anime-poster style: bold outlined type, speed lines, optional icon badges. */
export function createBannerTexture(
  text: string,
  bg: string,
  fg: string,
  pattern?: "polka" | "stripes",
  opts: { icon?: BannerIcon; accent?: string; sub?: string } = {}
) {
  const W = 1024;
  const H = 192;
  const [c, g] = canvas(W, H);
  const accent = opts.accent ?? (pattern === "polka" ? "#d62828" : "#ffd84a");
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  if (pattern === "polka") {
    g.fillStyle = "#d62828";
    for (let x = 20; x < W + 40; x += 60) {
      for (let y = 18; y < H + 30; y += 52) {
        g.beginPath();
        g.arc(x + ((Math.round(y / 52) % 2) * 30), y, 14, 0, Math.PI * 2);
        g.fill();
      }
    }
    // White plate behind the text so it stays readable over the dots
    g.fillStyle = bg;
    g.beginPath();
    g.roundRect(150, 26, W - 300, H - 52, 40);
    g.fill();
  } else if (pattern === "stripes") {
    g.fillStyle = "rgba(255,255,255,0.13)";
    for (let x = -200; x < W; x += 70) {
      g.beginPath();
      g.moveTo(x, H);
      g.lineTo(x + 34, H);
      g.lineTo(x + 234, 0);
      g.lineTo(x + 200, 0);
      g.fill();
    }
  }
  // Speed lines converging on the title
  g.fillStyle = "rgba(255,255,255,0.18)";
  for (let i = 0; i < 14; i += 1) {
    const y = 20 + ((i * 37) % (H - 40));
    const len = 60 + ((i * 53) % 90);
    g.fillRect(i % 2 ? 40 : W - 40 - len, y, len, 3);
  }
  // Top/bottom trim
  g.fillStyle = accent;
  g.fillRect(0, 0, W, 10);
  g.fillRect(0, H - 10, W, 10);
  g.fillStyle = "#1b1530";
  g.fillRect(0, 10, W, 3);
  g.fillRect(0, H - 13, W, 3);

  if (opts.icon) {
    drawBannerIcon(g, opts.icon, 92, H / 2, 54, fg === "#111" || fg === "#111111" ? "#ffffff" : fg, accent);
    drawBannerIcon(g, opts.icon, W - 92, H / 2, 54, fg === "#111" || fg === "#111111" ? "#ffffff" : fg, accent);
  }
  let size = 112;
  g.font = `900 ${size}px Rubik, system-ui, sans-serif`;
  while (g.measureText(text).width > W - 300 && size > 40) {
    size -= 4;
    g.font = `900 ${size}px Rubik, system-ui, sans-serif`;
  }
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineJoin = "round";
  const ty = opts.sub ? H / 2 - 12 : H / 2 + 4;
  // Drop shadow + ink outline
  g.lineWidth = 16;
  g.strokeStyle = "#1b1530";
  g.strokeText(text, W / 2 + 5, ty + 6);
  g.fillStyle = "#1b1530";
  g.fillText(text, W / 2 + 5, ty + 6);
  g.strokeText(text, W / 2, ty);
  g.fillStyle = fg;
  g.fillText(text, W / 2, ty);
  if (opts.sub) {
    g.font = "800 30px Rubik, system-ui, sans-serif";
    g.fillStyle = fg;
    g.fillText(opts.sub, W / 2, H - 34);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Atlas of painted road slogans, one per row (row 0 at the top). Glyphs are
 * stretched vertically, like real road paint, so they read at a grazing angle.
 */
export function createRoadWritingAtlas(phrases: string[]) {
  const W = 1024;
  const rowH = 128;
  const H = rowH * phrases.length;
  const [c, g] = canvas(W, H);
  g.clearRect(0, 0, W, H);
  g.textAlign = "center";
  g.textBaseline = "middle";
  phrases.forEach((p, i) => {
    let size = 120;
    g.font = `900 ${size}px Rubik, system-ui, sans-serif`;
    while (g.measureText(p).width > W * 0.9 && size > 30) {
      size -= 4;
      g.font = `900 ${size}px Rubik, system-ui, sans-serif`;
    }
    g.save();
    g.translate(W / 2, i * rowH + rowH / 2 + 4);
    // Hand-painted: slight wobble per phrase, chunky white with a yellow underline.
    g.rotate(((i % 3) - 1) * 0.02);
    g.fillStyle = i % 4 === 1 ? "#ffe14a" : "#fbfbf4";
    g.fillText(p, 0, 0);
    g.fillRect(-g.measureText(p).width / 2, size * 0.44, g.measureText(p).width, 6);
    g.restore();
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return { texture: tex, rows: phrases.length };
}

/** Atlas of hand-held fan signs (cols x 2 rows, each cell 2:1). */
export function createSignAtlas(texts: string[], cols = 4) {
  const cw = 256;
  const ch = 128;
  const rows = Math.ceil(texts.length / cols);
  const [c, g] = canvas(cw * cols, ch * rows);
  const inks = ["#e11d48", "#1d4ed8", "#16a34a", "#9333ea", "#ea580c", "#0f172a"];
  texts.forEach((t, i) => {
    const x = (i % cols) * cw;
    const y = Math.floor(i / cols) * ch;
    g.fillStyle = i % 3 === 2 ? "#fff6a8" : "#ffffff";
    g.fillRect(x, y, cw, ch);
    g.strokeStyle = inks[(i + 2) % inks.length];
    g.lineWidth = 10;
    g.strokeRect(x + 6, y + 6, cw - 12, ch - 12);
    let size = 64;
    g.font = `900 ${size}px Rubik, system-ui, sans-serif`;
    while (g.measureText(t).width > cw - 36 && size > 18) {
      size -= 2;
      g.font = `900 ${size}px Rubik, system-ui, sans-serif`;
    }
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillStyle = inks[i % inks.length];
    g.fillText(t, x + cw / 2, y + ch / 2 + 3);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return { texture: tex, cols, rows };
}

/** LED timing clock face; call `draw(text)` to update (cheap, only when the text changes). */
export function createClockTexture(label: string) {
  const [c, g] = canvas(512, 160);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  let last = "";
  const draw = (text: string) => {
    if (text === last) return;
    last = text;
    g.fillStyle = "#0d0f1a";
    g.fillRect(0, 0, 512, 160);
    g.fillStyle = "#ffd84a";
    g.fillRect(0, 0, 512, 34);
    g.fillStyle = "#0d0f1a";
    g.font = "900 26px Rubik, system-ui, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(label, 256, 18);
    g.font = "700 96px 'Courier New', ui-monospace, monospace";
    g.shadowColor = "#ff5a3c";
    g.shadowBlur = 18;
    g.fillStyle = "#ffb03a";
    g.fillText(text, 256, 100);
    g.shadowBlur = 0;
    tex.needsUpdate = true;
  };
  draw("0:00.0");
  return { texture: tex, draw };
}

/** Big fan flag: KOM polka dots or a bold tricolour. */
export function createFanFlagTexture(kind: "polka" | "tricolour", colors: [string, string, string] = ["#ffffff", "#d62828", "#1b1530"]) {
  const [c, g] = canvas(256, 160);
  g.fillStyle = colors[0];
  g.fillRect(0, 0, 256, 160);
  if (kind === "polka") {
    g.fillStyle = colors[1];
    for (let x = 16; x < 270; x += 44) {
      for (let y = 16; y < 175; y += 38) {
        g.beginPath();
        g.arc(x + ((Math.round(y / 38) % 2) * 22), y, 12, 0, Math.PI * 2);
        g.fill();
      }
    }
  } else {
    g.fillStyle = colors[1];
    g.fillRect(85, 0, 86, 160);
    g.fillStyle = colors[2];
    g.fillRect(171, 0, 85, 160);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Floating name tag for other riders. */
export function createLabelTexture(text: string, color: string) {
  const [c, g] = canvas(512, 96);
  g.font = "700 46px Nunito, system-ui, sans-serif";
  const w = Math.min(500, g.measureText(text).width + 64);
  const x = (512 - w) / 2;
  g.fillStyle = "rgba(10,12,16,0.72)";
  g.beginPath();
  g.roundRect(x, 14, w, 68, 34);
  g.fill();
  g.fillStyle = color;
  g.beginPath();
  g.arc(x + 32, 48, 10, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = "#fff";
  g.textBaseline = "middle";
  g.fillText(text, x + 52, 50);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
