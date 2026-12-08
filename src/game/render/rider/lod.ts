import * as THREE from "three";

/**
 * Cheap far-LOD index buffers by vertex clustering.
 *
 * Vertices are snapped to a grid (per `group` — a bone/colour id, so parts and
 * colour regions never melt into each other) and every vertex is remapped to
 * the first vertex of its cell. Triangles that collapse are dropped. The
 * result indexes the SAME vertex buffer, so a far rider just swaps
 * `geometry.index` — no second vertex buffer, no extra draw call.
 */
export function clusterIndex(
  position: THREE.BufferAttribute,
  group: ArrayLike<number>,
  cell: number,
  source?: ArrayLike<number> | null,
  count = source ? source.length : position.count
): number[] {
  const n = position.count;
  const rep = new Int32Array(n);
  const cells = new Map<string, number>();
  const inv = 1 / cell;
  for (let i = 0; i < n; i += 1) {
    const key = `${group[i]}:${Math.floor(position.getX(i) * inv)}:${Math.floor(position.getY(i) * inv)}:${Math.floor(position.getZ(i) * inv)}`;
    let r = cells.get(key);
    if (r === undefined) {
      r = i;
      cells.set(key, i);
    }
    rep[i] = r;
  }
  const out: number[] = [];
  const seen = new Set<string>();
  for (let t = 0; t + 2 < count; t += 3) {
    const a = rep[source ? source[t] : t];
    const b = rep[source ? source[t + 1] : t + 1];
    const c = rep[source ? source[t + 2] : t + 2];
    if (a === b || b === c || a === c) continue;
    // Canonical rotation keeps winding; drop exact duplicates.
    const k = a < b && a < c ? `${a},${b},${c}` : b < c ? `${b},${c},${a}` : `${c},${a},${b}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(a, b, c);
  }
  return out;
}

/** Index attribute sized for `n` vertices. */
export function indexAttribute(indices: number[], vertexCount: number) {
  return vertexCount > 65535 ? new THREE.Uint32BufferAttribute(indices, 1) : new THREE.Uint16BufferAttribute(indices, 1);
}
