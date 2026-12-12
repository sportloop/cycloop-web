import * as THREE from "three";
import type { AshSample } from "./path";

/**
 * A side lane / drive off the Ashcrown road, draped on the drawn ground: it
 * leaves the road square through a flared mouth (rounded corners) flush with
 * the road's edge, eases down onto the ground over the first few metres and
 * runs on through `pts` (world XZ). Vertex-coloured, facing up.
 *
 * `road`: the road sample the lane leaves from; `side`: +1 right of the
 * road's direction, −1 left. Returns the geometry and the lane's centreline
 * (for keep-outs / the access check: root.userData.lanes).
 */
export function laneGeometry(
  H: (x: number, z: number) => number,
  road: AshSample,
  side: number,
  pts: [number, number][],
  width: number,
  colour: string,
  lift = 0.07
): { geo: THREE.BufferGeometry; line: [number, number][] } {
  const nx = -road.tz * side;
  const nz = road.tx * side;
  const at = (u: number): [number, number] => [road.x + nx * u, road.z + nz * u];
  const IN = 1.5;
  const all: [number, number][] = [at(road.half - IN), at(road.half + 3), ...pts];
  const curve = new THREE.CatmullRomCurve3(all.map(([x, z]) => new THREE.Vector3(x, 0, z)));
  const len = curve.getLength();
  const rows = Math.max(2, Math.round(len / 2));
  const R = Math.min(6, width);
  const across = [-0.5, -0.25, 0, 0.25, 0.5];
  const pos: number[] = [];
  const line: [number, number][] = [];
  const grid: { x: number; y: number; z: number }[][] = [];
  for (let i = 0; i <= rows; i += 1) {
    const p = curve.getPointAt(i / rows);
    const t = curve.getTangentAt(i / rows);
    const d = (i / rows) * len;
    // Rounded mouth corners: a quarter circle of radius R either side, out from the road's edge.
    const e = Math.max(0, d - IN);
    const extra = e < R ? R - Math.sqrt(Math.max(0, R * R - (R - e) ** 2)) : 0;
    const w = width + 2 * extra;
    // Flush with the road surface at its edge, easing down onto the ground over ~7 m.
    const k = Math.min(1, Math.max(0, (d - IN) / 7));
    const ease = k * k * (3 - 2 * k);
    grid.push(
      across.map((a) => {
        const x = p.x - t.z * w * a;
        const z = p.z + t.x * w * a;
        const g = H(x, z) + lift;
        // The road's surface here (its grade along, its crossfall across: RoadEdge.bank, + towards the road's left).
        const ry = road.y + (road.grade ?? 0) * ((x - road.x) * road.tx + (z - road.z) * road.tz) + (road.bank ?? 0) * ((x - road.x) * -road.tz + (z - road.z) * road.tx);
        // Over the tarmac (the flared corners run along its edge) it stays just under the road's surface.
        const out = (x - road.x) * nx + (z - road.z) * nz;
        const y = d < IN || out < road.half + 0.1 ? ry - 0.04 : Math.max(g, (ry - 0.02) * (1 - ease) + g * ease);
        return { x, y, z };
      })
    );
    line.push([p.x, p.z]);
  }
  const col: number[] = [];
  const c = new THREE.Color(colour);
  for (let i = 0; i + 1 < grid.length; i += 1)
    for (let j = 0; j + 1 < across.length; j += 1) {
      const a = grid[i][j];
      const b = grid[i + 1][j];
      const d = grid[i + 1][j + 1];
      const e = grid[i][j + 1];
      // Facing up whichever way the strip runs.
      const up = (b.z - a.z) * (e.x - a.x) - (b.x - a.x) * (e.z - a.z) > 0;
      for (const q of up ? [a, b, d, a, d, e] : [a, d, b, a, e, d]) {
        pos.push(q.x, q.y, q.z);
        col.push(c.r, c.g, c.b);
      }
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  return { geo, line };
}
