import { getWorld } from "../island";
import { TUNNEL_BORE } from "../roads/ashcrownPlan";
import { NODE } from "../mainlandLayout";
import { ASHCROWN_ROADS, ASHCROWN_ROUTE_IDS } from "../roads/ashcrown";
import { mainlandHeight } from "../mainland";
import { ACT, ACT_GRADES, GRADES, HAIRPIN_R, ashcrownPlan } from "../roads/ashcrownPlan";
import { createMainlandScatter } from "../../render/workers/mainlandScatter";

describe("Mount Ashcrown", () => {
  const world = getWorld();
  const sections = (world.roads.chains.get(ASHCROWN_ROADS.chain) ?? []).map((id) => world.roads.edge(id)!);
  const part = (prefix: string) => sections.filter((e) => e.id.startsWith(prefix));
  type Line = (typeof sections)[number]["line"];
  const lines = (roads: typeof sections): Line[] => roads.map((e) => e.line);

  /** Max grade over 20 m windows, and rise / length. */
  const profile = (edges: typeof sections) => {
    const roads = lines(edges);
    let max = 0;
    let len = 0;
    for (const r of roads) {
      const w = Math.max(1, Math.round(10 / r.step));
      for (let i = w; i + w < r.count; i += 1) max = Math.max(max, Math.abs(r.ys[i + w] - r.ys[i - w]) / (2 * w * r.step));
      len += (r.count - 1) * r.step;
    }
    const first = roads[0];
    const last = roads[roads.length - 1];
    return { max, len, rise: last.ys[last.count - 1] - first.ys[0] };
  };

  /** Smallest turning radius (circumcircle through points `gap` m apart) along a set of roads. */
  const minRadius = (edges: typeof sections, gap = 6) => {
    const roads = lines(edges);
    let min = Infinity;
    for (const r of roads) {
      const k = Math.max(1, Math.round(gap / r.step));
      for (let i = k; i + k < r.count; i += 1) {
        const ax = r.xs[i - k];
        const az = r.zs[i - k];
        const bx = r.xs[i];
        const bz = r.zs[i];
        const cx = r.xs[i + k];
        const cz = r.zs[i + k];
        const a = Math.hypot(bx - cx, bz - cz);
        const b = Math.hypot(ax - cx, az - cz);
        const c = Math.hypot(ax - bx, az - bz);
        const area2 = Math.abs((bx - ax) * (cz - az) - (bz - az) * (cx - ax));
        if (area2 > 1e-6) min = Math.min(min, (a * b * c) / (2 * area2));
      }
    }
    return min;
  };

  it("climbs from V to the summit within the grade limits", () => {
    const climb = part(ASHCROWN_ROADS.climb);
    expect(climb.length).toBeGreaterThan(15);
    const p = profile(climb);
    expect(p.len).toBeGreaterThan(12000);
    expect(p.rise).toBeGreaterThan(1300);
    expect(p.rise / p.len).toBeGreaterThan(0.07);
    expect(p.rise / p.len).toBeLessThan(0.095);
    expect(p.max).toBeLessThanOrEqual(GRADES.climb.max + 0.005);
  });

  it("descends the west face on a steeper, narrower back road", () => {
    const back = part(ASHCROWN_ROADS.back);
    const p = profile(back);
    expect(-p.rise).toBeGreaterThan(1200);
    // Design max 14.5%; the builder's own cap is 15%.
    expect(p.max).toBeLessThanOrEqual(0.151);
    expect(back[0].style.half).toBeLessThan(part(ASHCROWN_ROADS.climb)[0].style.half);
  });

  it("keeps hairpins wide enough (inner radius >= 12 m)", () => {
    const plan = ashcrownPlan();
    const pins = plan.hairpins;
    // Six in the forest, five on the Wall; six down the west-face cliff.
    expect(pins.filter((h) => h.part === 0 && h.act === ACT.forest)).toHaveLength(6);
    expect(pins.filter((h) => h.part === 0 && h.act === ACT.wall)).toHaveLength(5);
    expect(pins.filter((h) => h.part === 1 && h.act === ACT.cliff)).toHaveLength(6);
    for (const h of pins) {
      expect(h.r).toBeGreaterThanOrEqual(Math.min(HAIRPIN_R.climb, HAIRPIN_R.back));
      const half = h.part === 0 ? 4 : 3.5;
      expect(h.r - half).toBeGreaterThanOrEqual(12);
    }
    // The built centreline (after smoothing) keeps the radius, too.
    expect(minRadius(part(ASHCROWN_ROADS.climb))).toBeGreaterThan(16);
    expect(minRadius(part(ASHCROWN_ROADS.back))).toBeGreaterThan(15.2);
  });

  it("tells the climb in eight acts, each in its own grade band", () => {
    const plan = ashcrownPlan();
    const y = plan.design(mainlandHeight);
    const acts = [ACT.orchard, ACT.gorge, ACT.lava, ACT.forest, ACT.meadow, ACT.tunnel, ACT.balcony, ACT.wall];
    let prev = -1;
    for (const a of acts) {
      const i0 = plan.actStart[a];
      expect(i0).toBeGreaterThan(prev);
      prev = i0;
      let i1 = i0;
      while (i1 + 1 < plan.act.length && plan.act[i1 + 1] === a) i1 += 1;
      const len = plan.cum[i1] - plan.cum[i0];
      const grade = (y[i1] - y[i0]) / len;
      // ±20% on the brief's lengths; the act's mean grade inside its band (with a little slack for the eased ends).
      expect(len).toBeGreaterThan(900);
      expect(grade).toBeGreaterThanOrEqual(ACT_GRADES[a].lo - 0.012);
      expect(grade).toBeLessThanOrEqual(ACT_GRADES[a].hi + 0.005);
    }
    // The two recoveries really are easier than what's either side of them.
    const mean = (a: number) => {
      const i0 = plan.actStart[a];
      let i1 = i0;
      while (i1 + 1 < plan.act.length && plan.act[i1 + 1] === a) i1 += 1;
      return (y[i1] - y[i0]) / (plan.cum[i1] - plan.cum[i0]);
    };
    expect(mean(ACT.lava)).toBeLessThan(mean(ACT.gorge) - 0.02);
    expect(mean(ACT.meadow)).toBeLessThan(mean(ACT.forest) - 0.03);
    expect(mean(ACT.wall)).toBeGreaterThan(0.1);
  });

  it("carries the climb over two stone bridges and through the ridge tunnel", () => {
    const climb = part(ASHCROWN_ROADS.climb);
    const bridges = climb.filter((e) => e.kind === "bridge-stone");
    expect(bridges.map((e) => e.name).sort()).toEqual(["Ashfall Bridge", "Ravine Arch"]);
    // Real gaps under them: the torrent's gorge and the ravine.
    const under = (e: (typeof climb)[number]) => {
      const L = e.line;
      const m = L.count >> 1;
      return L.ys[m] - world.heightAt(L.xs[m], L.zs[m]);
    };
    expect(under(bridges.find((e) => e.name === "Ashfall Bridge")!)).toBeGreaterThan(8);
    expect(under(bridges.find((e) => e.name === "Ravine Arch")!)).toBeGreaterThan(30);
    const tunnels = climb.filter((e) => e.tunnels?.length);
    expect(tunnels).toHaveLength(1);
    const t = tunnels[0].line;
    expect((t.count - 1) * t.step).toBeGreaterThan(800);
    // A real tunnel: the mountain stays over the bore (crown + cover) all the way through, bar the
    // portals' first ~20 m (the terrain shader opens those, render/tunnelClip.ts).
    const bad: string[] = [];
    const len = (t.count - 1) * t.step;
    const roof = TUNNEL_BORE.spring + TUNNEL_BORE.r + TUNNEL_BORE.cover - 0.6;
    for (let i = 0; i < t.count; i += 2) {
      const s = i * t.step;
      if (s < 20 || s > len - 20) continue;
      const rx = -t.tzs[i];
      const rz = t.txs[i];
      for (const u of [-5, 0, 5]) {
        const over = world.heightAt(t.xs[i] + rx * u, t.zs[i] + rz * u) - t.ys[i];
        if (over < roof) bad.push(`@${s.toFixed(0)} u ${u}: ${over.toFixed(2)}`);
      }
    }
    expect(bad.slice(0, 10)).toEqual([]);
    expect(profile(tunnels).max).toBeLessThanOrEqual(0.085);
  });

  it("joins the network at V and on the Hollowpine road", () => {
    const tees = world.roads.tees.filter((t) => t.branch.chain === ASHCROWN_ROADS.chain);
    expect(tees).toHaveLength(2);
    const atV = tees.find((t) => Math.hypot(t.mx - NODE.V[0], t.mz - NODE.V[1]) < 60);
    expect(atV).toBeDefined();
    expect(tees.some((t) => t.branch.id === ASHCROWN_ROADS.link)).toBe(true);
  });

  it("rides smoothly: no route anywhere > 16% over 10 m, no climb gives > 1.5 m back in its first 500 m", () => {
    const bad: string[] = [];
    for (const r of world.routes) {
      for (let s = 10; s <= r.length; s += 2) {
        const g = Math.abs(r.elevationAt(s) - r.elevationAt(s - 10)) / 10;
        if (g > 0.16) {
          bad.push(`${r.id} @${s}: ${(g * 100).toFixed(1)}%`);
          s += 200;
        }
      }
      for (const seg of r.segments) {
        if (seg.kind !== "climb") continue;
        const y0 = r.elevationAt(seg.start);
        let min = y0;
        for (let s = seg.start; s <= Math.min(seg.end, seg.start + 500); s += 2) min = Math.min(min, r.elevationAt(s));
        if (y0 - min > 1.5) bad.push(`${r.id} ${seg.name} @${seg.start.toFixed(0)} loses ${(y0 - min).toFixed(2)} m`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("has no step in the road: Ashcrown routes' elevation and the chain's paved width are continuous", () => {
    const bad: string[] = [];
    for (const id of Object.values(ASHCROWN_ROUTE_IDS)) {
      const r = world.routeById(id);
      let prev = r.elevationAt(0);
      for (let s = 2; s <= r.length; s += 2) {
        const y = r.elevationAt(s);
        if (Math.abs(y - prev) > 0.3) bad.push(`${id} @${s}: ${(y - prev).toFixed(2)} m step`);
        prev = y;
      }
    }
    // Section joints: a narrower section eases in from the wider one (RoadSection.taperFrom).
    for (let k = 1; k < sections.length; k += 1) {
      const a = sections[k - 1];
      const b = sections[k];
      const startHalf = b.taperFrom ?? b.style.half;
      if (Math.abs(startHalf - a.style.half) > 0.05) bad.push(`${a.id} → ${b.id}: ${a.style.half} → ${startHalf} m half width`);
    }
    expect(bad).toEqual([]);
  });

  it("keeps the summit plateau flush: no drop beside the road across it", () => {
    const scatter = createMainlandScatter(world, {});
    const plan = ashcrownPlan();
    const bad: string[] = [];
    // The plateau (the climb's last section, KOM line → summit joint) and ±40 m round its two joints.
    const plateauId = part(ASHCROWN_ROADS.climb).slice(-1)[0].id;
    for (const e of sections) {
      const L = e.line;
      for (let i = 0; i < L.count; i += 2) {
        const x = L.xs[i];
        const z = L.zs[i];
        const near = Math.hypot(x - plan.xs[plan.summit], z - plan.zs[plan.summit]) < 40 || Math.hypot(x - plan.xs[plan.kom], z - plan.zs[plan.kom]) < 40;
        if (!near && e.id !== plateauId) continue;
        for (const side of [-1, 1]) {
          for (const u of [1.5, 3, 6]) {
            const lat = side * (e.style.half + u);
            const gx = x - L.tzs[i] * lat;
            const gz = z + L.txs[i] * lat;
            const drop = L.ys[i] - scatter.surface(gx, gz);
            if (drop > 1.5) bad.push(`${e.id} @${i * L.step} ${side > 0 ? "right" : "left"} +${u} m: ${drop.toFixed(2)} m below`);
          }
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it("registers both routes with reverses and per-direction KOMs", () => {
    const ids = Object.values(ASHCROWN_ROUTE_IDS);
    for (const id of ids) expect(world.hasRoute(id)).toBe(true);
    for (const id of [ASHCROWN_ROUTE_IDS.ascent, ASHCROWN_ROUTE_IDS.loop]) {
      const fwd = world.routeById(id);
      const rev = world.routeById(`${id}-reverse`);
      expect(rev.length).toBeCloseTo(fwd.length, -1);
      const kf = fwd.segments.find((s) => s.name === "Ashcrown KOM");
      const kr = rev.segments.find((s) => s.name === "Ashcrown West Face KOM");
      expect(kf).toBeDefined();
      expect(kr).toBeDefined();
      expect(fwd.elevationAt(kf!.end) - fwd.elevationAt(kf!.start)).toBeGreaterThan(1300);
      expect(rev.elevationAt(kr!.end) - rev.elevationAt(kr!.start)).toBeGreaterThan(1200);
    }
  });
});
