import * as THREE from "three";
import { bakedMaterial } from "../props/kit";
import { emitZebra, type Zebra } from "./sidewalk";

/**
 * Zebra crossings as their own mesh: road paint pulled towards the camera in
 * depth (polygon offset), so it shows on junction aprons and crowned lanes
 * that stand a few centimetres over their centreline's level — while the
 * paint itself stays under the roads' clear envelope (10 cm).
 */
let mat: THREE.Material | null = null;
function zebraMaterial() {
  if (!mat) {
    mat = bakedMaterial().clone();
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = -4;
    mat.polygonOffsetUnits = -16;
    mat.name = "zebra";
  }
  return mat;
}

/** One mesh for a kit's zebras (null if none). */
export function zebraMesh(zebras: Zebra[], surfaceY?: (x: number, z: number) => number | null, lift = 0.05): THREE.Mesh | null {
  const pos: number[] = [];
  const col: number[] = [];
  const c = new THREE.Color("#f4f2ec");
  for (const z of zebras)
    emitZebra(z, (a, b, cc, d) => {
      for (const p of [a, b, cc, a, cc, d]) {
        pos.push(p[0], p[1], p[2]);
        col.push(c.r, c.g, c.b);
      }
    }, surfaceY, "#f4f2ec", lift);
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, zebraMaterial());
  m.name = "zebras";
  m.receiveShadow = true;
  return m;
}
