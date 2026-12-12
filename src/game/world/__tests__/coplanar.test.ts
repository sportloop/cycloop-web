import * as THREE from "three";
import { coplanarPairs, TriSet, visibleFight } from "../../dev/coplanar";
import { FLUSH_STEP, resolveFlush } from "../../render/mainland/flush";
import { mergeParts, rangesOf } from "../../render/props/countryside-geo";
import { pbox } from "../../render/props/kit";

/**
 * Z-fighting guardrails (docs/cycloopia-stack.md, "Coplanar faces"): the
 * detector the dev audit (`__cycloopCoplanarAudit`) runs on every kit, and
 * the merge-time rule that resolves flush faces between the parts of a
 * merged mesh (render/mainland/flush: the smaller part steps out).
 */

/** Local depths (z, rounded to 0.1 mm) of a merged geometry's corners (`m`: its placement) inside the local box. */
function depths(g: THREE.BufferGeometry, m: THREE.Matrix4, box: THREE.Box3) {
  const inv = m.clone().invert();
  const pos = g.attributes.position;
  const v = new THREE.Vector3();
  const out = new Set<number>();
  for (let i = 0; i < pos.count; i += 1) {
    v.fromBufferAttribute(pos, i).applyMatrix4(inv);
    if (box.containsPoint(v)) out.add(Math.round(v.z * 10000) / 10000);
  }
  return [...out].sort((a, b) => a - b);
}

describe("coplanar faces", () => {
  it("the detector finds flush overlaps (and exact duplicates), and skips faces a gap or an angle apart", () => {
    const s = new TriSet();
    s.add([0, 0, 0, 0, 0, 1, 1, 0, 0], 0, 0, 1);
    s.add([0, 0.001, 0, 0, 0.001, 1, 1, 0.001, 0], 0, 1, 2); // 1 mm over: a fight
    s.add([0, 0, 0, 1, 0, 0, 0, 0, 1], 0, 2, 2); // the first one again, wound the other way: back to back
    s.add([5, 0, 0, 5, 0, 1, 6, 0, 0], 0, 3, 3);
    s.add([5, 0.2, 0, 5, 0.2, 1, 6, 0.2, 0], 0, 4, 4); // 20 cm over: no fight
    s.add([9, 0, 0, 9, 0, 1, 10, 0, 0], 0, 5, 5);
    s.add([9, 0, 0, 9, 0.2, 1, 10, 0, 0], 0, 6, 6); // tilted 11°: no fight
    const pairs = coplanarPairs(s);
    const key = (a: number, b: number) => pairs.find((p) => (p.a === a && p.b === b) || (p.a === b && p.b === a));
    expect(key(0, 1)?.area).toBeCloseTo(0.5, 3);
    expect(key(0, 2)?.exact).toBe(true);
    expect(key(3, 4)).toBeUndefined();
    expect(key(5, 6)).toBeUndefined();
    // Same look or back to back (single-sided): no visible fight.
    expect(visibleFight(s, key(0, 1)!)).toBe(true);
    expect(visibleFight(s, key(0, 2)!)).toBe(false);
  });

  it("a merged window frame and its glass, flush, end a step apart (the smaller part steps out)", () => {
    const m = new THREE.Matrix4().makeRotationY(0.7).setPosition(-2541, 75, -13576);
    // Frame 6 cm deep, glass 8 cm deep 1 cm forward: their back faces are flush at z = -0.03.
    const frame = pbox(1.15, 1.3, 0.06, "#f3eee2", 0, -0.08, 0).applyMatrix4(m);
    const glass = pbox(0.9, 1.1, 0.08, "#27303a", 0, 0, 0.01).applyMatrix4(m);
    const merged = mergeParts([frame, glass]);
    // The glass's back corners (inside the frame's outline): stepped FLUSH_STEP out behind the frame's back face.
    const d = depths(merged, m, new THREE.Box3(new THREE.Vector3(-0.46, -0.01, -0.1), new THREE.Vector3(0.46, 1.11, -0.02)));
    // (float32 world coordinates: ~1 mm.)
    expect(d.length).toBeGreaterThan(0);
    for (const z of d) expect(Math.abs(z - (-0.03 - FLUSH_STEP))).toBeLessThan(0.0012);
  });

  it("two runs of wall meeting at a slight angle are stepped apart where they overlap; the lifted run stays closed", () => {
    // Two 6 m wall slabs, 0.25° apart, overlapping 0.5 m at the joint (the second turned about its own start), different colours.
    const a = pbox(6, 3, 0.4, "#e3d5b8", 0, 0, 0);
    const b = pbox(6, 3, 0.4, "#a8977c", 3, 0, 0).applyMatrix4(new THREE.Matrix4().makeRotationY(0.004).setPosition(2.5, 0, 0));
    const fightsIn = (g: THREE.BufferGeometry) => {
      const s = new TriSet();
      const pos = g.attributes.position.array as Float32Array;
      const split = (a.index ? a.index.count : a.attributes.position.count) / 3;
      for (let t = 0; t < pos.length / 9; t += 1) s.add(pos, t * 9, t < split ? 0 : 1, t < split ? 0 : 1);
      return coplanarPairs(s, { crossOnly: true }).filter((p) => p.gap < 0.005 && visibleFight(s, p));
    };
    const raw = new THREE.BufferGeometry().copy(a.index ? a.toNonIndexed() : a);
    const rawB = b.index ? b.toNonIndexed() : b;
    const pos = new Float32Array([...(raw.attributes.position.array as Float32Array), ...(rawB.attributes.position.array as Float32Array)]);
    const both = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(pos, 3));
    expect(fightsIn(both).length).toBeGreaterThan(0);
    const fights = fightsIn(mergeParts([a, b]));
    expect(fights).toEqual([]);
  });

  it("a face stepped out in one merge keeps its step when its piece is lifted again in the next", () => {
    // A tower (1 × 1 block) with a cap plate flush on its top, merged; then the tower in a merge with a roof slab (a bigger piece: three blocks) flush with its top.
    const tower = mergeParts([pbox(1, 3, 1, "#aaaaaa", 0, 0, 0), pbox(1.2, 0.3, 1.2, "#555555", 0, 2.7, 0)]);
    const slab = mergeParts([0, 2, 4].map((x) => pbox(2, 0.5, 6, "#ff0000", x, 2.5, 0)));
    const g = mergeParts([slab, tower]);
    const tops = new Set<number>();
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i += 1) if (Math.abs(pos.getX(i)) <= 0.61 && Math.abs(pos.getZ(i)) <= 0.61 && pos.getY(i) > 2.95) tops.add(Math.round(pos.getY(i) * 1000));
    // The slab's top stays at 3 (its corners are outside the tower), the tower's top a step over it, the cap a step over that.
    expect([...tops].sort((a, b) => a - b)).toEqual([3000 + FLUSH_STEP * 1000, 3000 + FLUSH_STEP * 2000]);
  });

  it("parts with nothing flush are left exactly as they were", () => {
    const a = pbox(1, 1, 1, "#ff0000", 0, 0, 0);
    const b = pbox(1, 1, 1, "#00ff00", 3, 0, 0);
    const before = mergeParts([a.clone(), b.clone()]).attributes.position.array.slice();
    const g = new THREE.BufferGeometry().copy(mergeParts([a, b]));
    expect(resolveFlush(g, rangesOf([a, b]))).toBe(0);
    expect(Array.from(g.attributes.position.array)).toEqual(Array.from(before));
  });
});
