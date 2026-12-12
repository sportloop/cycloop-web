import * as THREE from "three";
import { canvasTexture, fitFont } from "../plateau/common";
import type { V } from "./mesher";

/**
 * The business district's big screens: one shared canvas atlas (2 × 2
 * panels: live timing, the crit's banner, the cathedral prime, a sponsor
 * spot) on an unlit material, so a tile's screens are one draw call that
 * reads as lit by day and by night. Shared for the page's lifetime.
 */

let mat: THREE.MeshBasicMaterial | null = null;

const ROWS: [string, string, string][] = [
  ["1", "R. VANTERPOOL", "52:14"],
  ["2", "M. OKONKWO-REY", "+0:02"],
  ["3", "L. BRISAVERDE", "+0:02"],
  ["4", "T. HALLGRÍMSDÓTTIR", "+0:07"],
  ["5", "J. DELACROIX", "+0:11"],
];

function drawAtlas(g: CanvasRenderingContext2D) {
  const W = 512;
  const H = 288;
  const panel = (i: number, draw: (x: number, y: number) => void) => draw((i % 2) * W, Math.floor(i / 2) * H);
  // 0: live timing.
  panel(0, (x, y) => {
    g.fillStyle = "#101826";
    g.fillRect(x, y, W, H);
    g.fillStyle = "#e2483d";
    g.fillRect(x, y, W, 52);
    g.fillStyle = "#ffffff";
    g.textBaseline = "middle";
    g.textAlign = "left";
    fitFont(g, "● LIVE   LAP 14 / 25", W - 40, 30, 900);
    g.fillText("● LIVE   LAP 14 / 25", x + 20, y + 27);
    ROWS.forEach(([p, n, t], k) => {
      const yy = y + 80 + k * 44;
      g.fillStyle = k % 2 ? "#18253a" : "#1d2c44";
      g.fillRect(x + 12, yy - 20, W - 24, 40);
      g.fillStyle = "#f6c945";
      g.font = "900 26px Rubik, system-ui, sans-serif";
      g.textAlign = "left";
      g.fillText(p, x + 26, yy);
      g.fillStyle = "#ffffff";
      fitFont(g, n, 300, 24, 700);
      g.fillText(n, x + 64, yy);
      g.textAlign = "right";
      g.fillStyle = "#9fe0d8";
      g.font = "700 24px Rubik, system-ui, sans-serif";
      g.fillText(t, x + W - 26, yy);
    });
  });
  // 1: the crit's banner.
  panel(1, (x, y) => {
    const gr = g.createLinearGradient(x, y, x + W, y + H);
    gr.addColorStop(0, "#1f2a44");
    gr.addColorStop(1, "#2f6fd0");
    g.fillStyle = gr;
    g.fillRect(x, y, W, H);
    for (let k = 0; k < 12; k++) {
      g.fillStyle = k % 2 ? "#ffffff" : "#1d1b20";
      g.fillRect(x + k * (W / 12), y + H - 26, W / 12, 26);
    }
    g.textAlign = "center";
    g.fillStyle = "#f6c945";
    fitFont(g, "PORT CADENCE", W - 40, 72, 900);
    g.fillText("PORT CADENCE", x + W / 2, y + 96);
    g.fillStyle = "#ffffff";
    fitFont(g, "CRITÉRIUM", W - 60, 54, 900);
    g.fillText("CRITÉRIUM", x + W / 2, y + 160);
  });
  // 2: the cathedral prime.
  panel(2, (x, y) => {
    g.fillStyle = "#3b2216";
    g.fillRect(x, y, W, H);
    g.fillStyle = "#c9822b";
    g.fillRect(x, y, 18, H);
    g.textAlign = "left";
    g.fillStyle = "#f6c945";
    fitFont(g, "CATHEDRAL PRIME", W - 60, 56, 900);
    g.fillText("CATHEDRAL PRIME", x + 40, y + 70);
    g.fillStyle = "#ffffff";
    fitFont(g, "220 m · 5 % · 8 % AT THE TOP", W - 60, 30, 700);
    g.fillText("220 m · 5 % · 8 % AT THE TOP", x + 40, y + 130);
    // A little profile.
    g.fillStyle = "#e2483d";
    g.beginPath();
    g.moveTo(x + 40, y + 250);
    g.lineTo(x + 330, y + 200);
    g.lineTo(x + 440, y + 165);
    g.lineTo(x + 470, y + 165);
    g.lineTo(x + 470, y + 250);
    g.closePath();
    g.fill();
  });
  // 3: sponsor spot.
  panel(3, (x, y) => {
    g.fillStyle = "#f6c945";
    g.fillRect(x, y, W, H);
    g.fillStyle = "#1d1b20";
    g.textAlign = "center";
    fitFont(g, "SPORTLOOP", W - 60, 92, 900);
    g.fillText("SPORTLOOP", x + W / 2, y + 120);
    fitFont(g, "RIDE EVERY ROAD", W - 80, 34, 700);
    g.fillText("RIDE EVERY ROAD", x + W / 2, y + 190);
  });
}

export function screenMaterial(): THREE.MeshBasicMaterial {
  if (mat) return mat;
  const tex = canvasTexture(1024, 576, drawAtlas);
  mat = new THREE.MeshBasicMaterial({ map: tex ?? null, color: tex ? "#ffffff" : "#2f6fd0", toneMapped: false });
  mat.name = "cadence-screen";
  return mat;
}

/** World quads (bottom-left, bottom-right, top-right, top-left) → one geometry with atlas uvs. */
export function screenGeometry(quads: { q: [V, V, V, V]; panel: number }[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  for (const { q, panel } of quads) {
    const u0 = (panel % 2) * 0.5;
    const v0 = 1 - (Math.floor(panel / 2) + 1) * 0.5;
    const uvs = [
      [u0, v0],
      [u0 + 0.5, v0],
      [u0 + 0.5, v0 + 0.5],
      [u0, v0 + 0.5],
    ];
    for (const k of [0, 1, 2, 0, 2, 3]) {
      pos.push(...q[k]);
      uv.push(...uvs[k]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}
