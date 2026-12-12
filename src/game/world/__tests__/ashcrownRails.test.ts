import { getWorld } from "../island";
import { ashcrownHairpins, ashcrownPath } from "../../render/mainland/ashcrown";
import { nearestAsh, sampleAsh } from "../../render/mainland/ashcrown/path";
import { armcoLine } from "../../render/mainland/ashcrown/road";

/**
 * Guardrail: the Armco round Mount Ashcrown's hairpins runs in one fair line
 * at the road edge's height — it never dips into the ground's hollows or
 * kinks up and down between posts (the rails looked "bent" when they
 * followed the drawn ground).
 */
describe("Mount Ashcrown Armco", () => {
  const world = getWorld();
  const P = ashcrownPath(world)!;
  const hairpins = ashcrownHairpins(P);

  it("sits at the road edge's height round every hairpin", () => {
    const bad: string[] = [];
    for (const h of hairpins) {
      for (const p of armcoLine(P, h)) {
        const n = nearestAsh(P, p.x, p.z, Math.max(0, Math.floor((h.s - 80) / P.step)), Math.min(P.count, Math.ceil((h.s + 80) / P.step)));
        const S = sampleAsh(P, n.s);
        // Signed lateral offset (left of travel +): the surface rises `bank` per m to the left, out to the paved edge.
        const lat = (p.x - S.x) * S.tz - (p.z - S.z) * S.tx;
        const edge = S.y + (S.bank ?? 0) * Math.sign(lat) * Math.min(Math.abs(lat), S.half);
        if (Math.abs(p.y - edge) > 0.25) bad.push(`hairpin ${h.part}:${h.n} rail ${p.y.toFixed(2)} vs edge ${edge.toFixed(2)}`);
      }
    }
    expect(bad.slice(0, 10)).toEqual([]);
  });

  it("has no kinks: the rail's grade changes by < 3% between neighbouring rail segments", () => {
    const bad: string[] = [];
    for (const h of hairpins) {
      const pts = armcoLine(P, h);
      for (let i = 1; i + 1 < pts.length; i += 1) {
        const a = pts[i - 1];
        const b = pts[i];
        const c = pts[i + 1];
        const g1 = (b.y - a.y) / Math.max(0.1, Math.hypot(b.x - a.x, b.z - a.z));
        const g2 = (c.y - b.y) / Math.max(0.1, Math.hypot(c.x - b.x, c.z - b.z));
        if (Math.abs(g2 - g1) > 0.03) bad.push(`hairpin ${h.part}:${h.n} @${i}: ${g1.toFixed(3)} → ${g2.toFixed(3)}`);
      }
    }
    expect(bad.slice(0, 10)).toEqual([]);
  });
});
