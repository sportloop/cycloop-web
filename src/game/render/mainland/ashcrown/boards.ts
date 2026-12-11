import type { PanelSpec } from "../signage/atlas";

/**
 * Printed panels for Mount Ashcrown (drawn into the signage atlas):
 * hairpin boards ("Ashbend 7 · 1,182 m"), kilometre boards up both climbs
 * (km to the summit, elevation, the next kilometre's average grade, coloured
 * like the classic col markers), the KOM banner, the summit stone plate and
 * the café sign.
 */

const fmtM = (m: number) => `${Math.round(m).toLocaleString("en-GB")} m`;

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function fit(g: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number) {
  const w = g.measureText(text).width;
  const s = Math.min(1, maxW / Math.max(1, w));
  g.save();
  g.translate(x, y);
  g.scale(s, 1);
  g.fillText(text, 0, 0);
  g.restore();
}

/** Grade colour of a km board (green → yellow → orange → red → black). */
export function gradeColour(g: number) {
  if (g < 0.05) return "#2f9e44";
  if (g < 0.075) return "#e8b400";
  if (g < 0.095) return "#f08a2b";
  if (g < 0.115) return "#d9302c";
  return "#1d1d22";
}

/** Hairpin board: blue with a white rim; number in a disc, the road's name and the elevation. 1.9 × 1.1 m. */
export function hairpinPanel(id: string, n: number, elevation: number, title: string): PanelSpec {
  return {
    id,
    w: 380,
    h: 220,
    draw(g, w, h, font) {
      g.fillStyle = "#ffffff";
      roundRect(g, 0, 0, w, h, 22);
      g.fill();
      g.fillStyle = "#1f4fa3";
      roundRect(g, 8, 8, w - 16, h - 16, 16);
      g.fill();
      // Number disc.
      g.fillStyle = "#ffffff";
      g.beginPath();
      g.arc(96, h / 2, 74, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "#1f4fa3";
      g.font = `800 ${n >= 10 ? 84 : 100}px ${font}`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(String(n), 96, h / 2 + 6);
      g.fillStyle = "#ffffff";
      g.textAlign = "left";
      g.font = `700 40px ${font}`;
      fit(g, title.toUpperCase(), 186, 62, w - 200);
      g.font = `800 52px ${font}`;
      fit(g, "ASHBEND", 186, 116, w - 200);
      g.font = `700 42px ${font}`;
      fit(g, fmtM(elevation), 186, 170, w - 200);
    },
  };
}

/** Kilometre board: white plate, road name, km to the summit, elevation and the next km's grade. 0.8 × 1.0 m. */
export function kmPanel(id: string, title: string, kmToGo: number, elevation: number, grade: number): PanelSpec {
  return {
    id,
    w: 200,
    h: 250,
    draw(g, w, h, font) {
      g.fillStyle = "#ffffff";
      g.fillRect(0, 0, w, h);
      g.fillStyle = "#1d1d22";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.font = `700 24px ${font}`;
      fit(g, title.toUpperCase(), w / 2, 24, w - 16);
      g.font = `800 30px ${font}`;
      fit(g, "SUMMIT", w / 2, 60, w - 16);
      g.font = `800 62px ${font}`;
      fit(g, `${kmToGo} km`, w / 2, 106, w - 16);
      g.font = `700 28px ${font}`;
      fit(g, fmtM(elevation), w / 2, 150, w - 16);
      g.fillStyle = gradeColour(grade);
      g.fillRect(14, 176, w - 28, 62);
      g.fillStyle = "#ffffff";
      g.font = `800 44px ${font}`;
      fit(g, `${(grade * 100).toFixed(1)}%`, w / 2, 209, w - 36);
    },
  };
}

function polka(g: CanvasRenderingContext2D, w: number, h: number) {
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, w, h);
  g.fillStyle = "#e2262e";
  const r = h * 0.11;
  const gap = h * 0.36;
  for (let y = gap / 2, row = 0; y < h; y += gap, row += 1)
    for (let x = (row % 2 ? gap / 2 : 0) + gap / 4; x < w; x += gap) {
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    }
}

/** KOM banner across the gantry (polka dots, name, elevation). */
export function komBanner(id: string, name: string, elevation: number): PanelSpec {
  return {
    id,
    w: 1024,
    h: 160,
    draw(g, w, h, font) {
      polka(g, w, h);
      g.fillStyle = "rgba(255,255,255,0.88)";
      roundRect(g, w * 0.14, h * 0.12, w * 0.72, h * 0.76, 18);
      g.fill();
      g.fillStyle = "#d1121c";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.font = `800 ${Math.round(h * 0.42)}px ${font}`;
      fit(g, `${name.toUpperCase()} · ${fmtM(elevation)}`, w / 2, h * 0.38, w * 0.68);
      g.font = `800 ${Math.round(h * 0.22)}px ${font}`;
      fit(g, "GRAND PRIX DE LA MONTAGNE · KOM", w / 2, h * 0.72, w * 0.68);
    },
  };
}

/** Summit stone plate. */
export function summitPlate(id: string, elevation: number): PanelSpec {
  return {
    id,
    w: 300,
    h: 360,
    draw(g, w, h, font) {
      g.fillStyle = "#f3eee2";
      g.fillRect(0, 0, w, h);
      g.fillStyle = "#3b3631";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.font = `700 34px ${font}`;
      fit(g, "MOUNT", w / 2, 60, w - 30);
      g.font = `800 54px ${font}`;
      fit(g, "ASHCROWN", w / 2, 116, w - 30);
      g.fillRect(40, 160, w - 80, 4);
      g.font = `800 64px ${font}`;
      fit(g, fmtM(elevation), w / 2, 220, w - 30);
      g.font = `700 26px ${font}`;
      fit(g, "CYCLOOPIA", w / 2, 300, w - 30);
    },
  };
}

/** The café's name board. */
export function cafePanel(id: string): PanelSpec {
  return {
    id,
    w: 640,
    h: 140,
    draw(g, w, h, font) {
      g.fillStyle = "#6f4a2e";
      roundRect(g, 0, 0, w, h, 20);
      g.fill();
      g.strokeStyle = "#f2c84b";
      g.lineWidth = 8;
      roundRect(g, 10, 10, w - 20, h - 20, 14);
      g.stroke();
      g.fillStyle = "#fff3d6";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.font = `800 ${Math.round(h * 0.46)}px ${font}`;
      fit(g, "CRATER CAFÉ", w / 2, h * 0.42, w - 60);
      g.font = `700 ${Math.round(h * 0.18)}px ${font}`;
      fit(g, "COFFEE · CAKE · TYRE PUMP", w / 2, h * 0.78, w - 60);
    },
  };
}

/** Observatory name board. */
export function observatoryPanel(id: string): PanelSpec {
  return {
    id,
    w: 520,
    h: 110,
    draw(g, w, h, font) {
      g.fillStyle = "#26406e";
      roundRect(g, 0, 0, w, h, 14);
      g.fill();
      g.fillStyle = "#ffffff";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.font = `800 ${Math.round(h * 0.44)}px ${font}`;
      fit(g, "ASHCROWN OBSERVATORY", w / 2, h / 2 + 2, w - 40);
    },
  };
}

/** A building's name board: coloured plate, pale rim, name and an optional second line. */
export function namePanel(id: string, name: string, sub: string | null, bg: string, fg = "#fff6e0"): PanelSpec {
  return {
    id,
    w: 560,
    h: 120,
    draw(g, w, h, font) {
      g.fillStyle = bg;
      g.fillRect(0, 0, w, h);
      g.strokeStyle = fg;
      g.lineWidth = 5;
      g.strokeRect(9, 9, w - 18, h - 18);
      g.fillStyle = fg;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.font = `800 ${Math.round(h * (sub ? 0.42 : 0.5))}px ${font}`;
      fit(g, name.toUpperCase(), w / 2, h * (sub ? 0.4 : 0.53), w - 50);
      if (sub) {
        g.font = `700 ${Math.round(h * 0.18)}px ${font}`;
        fit(g, sub.toUpperCase(), w / 2, h * 0.77, w - 60);
      }
    },
  };
}
