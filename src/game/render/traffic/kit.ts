import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { addShaderPatch, glowMaterial } from "../toon";

/**
 * Small geometry kit for the traffic area: vertex-coloured parts merged into
 * one geometry per model. Every part also carries a `paint` attribute (0..1)
 * so instanced bodies can be tinted per instance only where it's paintwork.
 */

export type Part = THREE.BufferGeometry;

export function colorize(geo: THREE.BufferGeometry, hex: string, paint = 0): Part {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const c = new THREE.Color(hex);
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  const pm = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
    pm[i] = paint;
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.setAttribute("paint", new THREE.BufferAttribute(pm, 1));
  if (g.attributes.uv) g.deleteAttribute("uv");
  return g;
}

export function box(w: number, h: number, d: number, x: number, y: number, z: number, hex: string, paint = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return colorize(g, hex, paint);
}

/** Box whose top face is shrunk (cabins, roofs): bottom w0×d0, top w1×d1, top shifted dz. */
export function taper(
  w0: number,
  d0: number,
  w1: number,
  d1: number,
  h: number,
  x: number,
  y: number,
  z: number,
  hex: string,
  paint = 0,
  dz = 0
) {
  const g = new THREE.BoxGeometry(1, 1, 1);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i += 1) {
    const top = p.getY(i) > 0;
    const sx = top ? w1 : w0;
    const sz = top ? d1 : d0;
    p.setXYZ(i, p.getX(i) * sx + x, (p.getY(i) + 0.5) * h + y, p.getZ(i) * sz + z + (top ? dz : 0));
  }
  g.computeVertexNormals();
  return colorize(g, hex, paint);
}

export function cyl(rt: number, rb: number, h: number, x: number, y: number, z: number, hex: string, seg = 10, paint = 0) {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg);
  g.translate(x, y, z);
  return colorize(g, hex, paint);
}

export function sphere(r: number, x: number, y: number, z: number, hex: string, paint = 0, w = 10, h = 7) {
  const g = new THREE.SphereGeometry(r, w, h);
  g.translate(x, y, z);
  return colorize(g, hex, paint);
}

export function merge(parts: Part[]) {
  const m = mergeGeometries(parts, false)!;
  m.computeVertexNormals();
  m.computeBoundingSphere();
  return m;
}

/**
 * Patch a vertex-coloured material so `instanceColor` only tints vertices
 * whose `paint` attribute is 1 (body panels), leaving glass, tyres and trim.
 */
export function usePaintMask(material: THREE.Material) {
  return addShaderPatch(material, {
    key: "traffic-paint-mask",
    apply(shader) {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float paint;")
        .replace(
          "#include <color_vertex>",
          THREE.ShaderChunk.color_vertex.replace(
            "vColor.rgb *= instanceColor.rgb;",
            "vColor.rgb *= mix( vec3( 1.0 ), instanceColor.rgb, paint );"
          )
        );
    },
  });
}

/** Simple hashed float in [0,1) for deterministic per-index variation. */
export function hash01(n: number) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Ink outline for InstancedMeshes. three's OutlineEffect offsets along the
 * normal without `instanceMatrix`, which smears the hull over instanced
 * bodies — so instanced meshes get outline thickness 0 there and use this
 * inverted hull (an extra instanced draw sharing the instance matrices).
 */
export function instancedOutlineMaterial(width = 0.05): THREE.MeshBasicMaterial {
  const m = glowMaterial("#140f1a");
  m.side = THREE.BackSide;
  return addShaderPatch(m, {
    key: `traffic-hull-${width}`,
    apply(shader) {
      shader.vertexShader = shader.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        transformed += normalize( normal ) * ${width.toFixed(3)};`
      );
    },
  }) as THREE.MeshBasicMaterial;
}

/** Position-only copy with welded, smoothed normals — for inverted-hull outlines. */
export function hullGeometry(geo: THREE.BufferGeometry) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", geo.attributes.position.clone());
  const welded = mergeVertices(g, 1e-3);
  welded.computeVertexNormals();
  return welded;
}
