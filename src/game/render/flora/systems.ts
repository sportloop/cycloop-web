import * as THREE from "three";
import type { FrameContext, SystemFactory, WorldSystem } from "../systems";
import { toonMaterial } from "../toon";
import { addFloraExclusion, getBlossomSites, type BlossomSite } from "./index";
import { mainlandFloraSystem } from "./mainland";
import { floraWindUniform } from "./wind";

/** Drives the shared vegetation sway uniforms from the environment wind + world clock. */
function windSystem(): WorldSystem {
  const object = new THREE.Group();
  object.name = "flora-wind";
  return {
    name: "flora-wind",
    object,
    update(ctx: FrameContext) {
      const w = ctx.env.wind;
      const len = Math.hypot(w.x, w.z) || 1;
      floraWindUniform.value.set(w.x / len, w.strength, w.z / len, ctx.time);
    },
  };
}

const PETALS = 420;
const MAX_SITES = 10;
const RANGE = 110;

/**
 * Cherry-blossom petals drifting downwind from the nearest blossom trees.
 * Cosmetic & local: only runs when a cherry tree is within ~110 m.
 */
function petalSystem(): WorldSystem {
  const geo = new THREE.PlaneGeometry(0.16, 0.11);
  geo.translate(0.03, 0, 0);
  const material = toonMaterial({ color: "#ffc2da", side: THREE.DoubleSide }, { thickness: 0 });
  const mesh = new THREE.InstancedMesh(geo, material, PETALS);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const tint = new THREE.Color();
  // Per-petal constants.
  const ang = new Float32Array(PETALS);
  const rad = new Float32Array(PETALS);
  const hgt = new Float32Array(PETALS);
  const phase = new Float32Array(PETALS);
  const spin = new Float32Array(PETALS * 3);
  for (let i = 0; i < PETALS; i += 1) {
    ang[i] = Math.random() * Math.PI * 2;
    rad[i] = Math.sqrt(Math.random()) * 3.2;
    hgt[i] = 3 + Math.random() * 2.2;
    phase[i] = Math.random() * 100;
    spin[i * 3] = 1 + Math.random() * 3;
    spin[i * 3 + 1] = 0.5 + Math.random() * 2;
    spin[i * 3 + 2] = 1 + Math.random() * 3;
    tint.setHSL(0.93 + Math.random() * 0.04, 0.9, 0.85 + Math.random() * 0.12);
    mesh.setColorAt(i, Math.random() < 0.2 ? tint.setRGB(1, 1, 1) : tint);
  }
  const near: BlossomSite[] = [];
  const d2s: number[] = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  let lastScan = -1;

  return {
    name: "flora-petals",
    object: mesh,
    update(ctx: FrameContext) {
      const cam = ctx.cameraPosition;
      // Re-pick the nearest trees a few times a second.
      if (ctx.time - lastScan > 0.4 || ctx.time < lastScan) {
        lastScan = ctx.time;
        near.length = 0;
        d2s.length = 0;
        for (const site of getBlossomSites()) {
          const d2 = (site.x - cam.x) ** 2 + (site.z - cam.z) ** 2;
          if (d2 > RANGE * RANGE) continue;
          // Insertion into a small sorted list.
          let k = near.length;
          while (k > 0 && d2s[k - 1] > d2) k -= 1;
          if (k >= MAX_SITES) continue;
          near.splice(k, 0, site);
          d2s.splice(k, 0, d2);
          if (near.length > MAX_SITES) {
            near.pop();
            d2s.pop();
          }
        }
      }
      mesh.visible = near.length > 0;
      if (!mesh.visible) return;
      const w = ctx.env.wind;
      const drift = 0.6 + 3.2 * w.strength;
      const fall = 0.55;
      const t = ctx.time;
      for (let i = 0; i < PETALS; i += 1) {
        const site = near[i % near.length];
        if (!site) {
          mesh.setMatrixAt(i, zero);
          continue;
        }
        const h0 = hgt[i] * site.s;
        const life = h0 / fall + 1.5;
        const age = (t + phase[i]) % life;
        const y = site.y + h0 - age * fall + Math.sin(age * 2.1 + phase[i]) * 0.15;
        if (y < site.y + 0.03) {
          // Resting on the grass briefly before respawning.
          p.set(site.x + Math.cos(ang[i]) * rad[i] + w.x * drift * (h0 / fall), site.y + 0.03, site.z + Math.sin(ang[i]) * rad[i] + w.z * drift * (h0 / fall));
          e.set(-Math.PI / 2, ang[i], 0);
        } else {
          const sway = Math.sin(age * 1.7 + phase[i]) * 0.6;
          p.set(
            site.x + Math.cos(ang[i]) * rad[i] * site.s + w.x * drift * age - w.z * sway,
            y,
            site.z + Math.sin(ang[i]) * rad[i] * site.s + w.z * drift * age + w.x * sway
          );
          e.set(age * spin[i * 3], age * spin[i * 3 + 1], age * spin[i * 3 + 2]);
        }
        q.setFromEuler(e);
        m.compose(p, q, s.setScalar(1));
        mesh.setMatrixAt(i, m);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      geo.dispose();
      material.dispose();
    },
  };
}

/** Billboard sight-line clearance radius (m): covers the V's arms and the verge in front of it. */
const BILLBOARD_CLEAR = 15;

/**
 * Keeps trees from standing in front of roadside billboards: watches the event
 * dressing (built per route, possibly later than the flora) for `billboard:*`
 * installations and registers a clearance disc for each.
 */
function billboardClearance(scene: THREE.Scene): WorldSystem {
  const object = new THREE.Group();
  object.name = "flora-billboard-clearance";
  const seen = new Set<string>();
  let next = 0;
  return {
    name: "flora-billboard-clearance",
    object,
    update(ctx: FrameContext) {
      if (ctx.time < next && ctx.time >= next - 5) return;
      next = ctx.time + 2;
      const root = scene.getObjectByName("event-route-dressing") ?? scene;
      root.traverse((o) => {
        if (!o.name.startsWith("billboard:") || seen.has(o.uuid)) return;
        seen.add(o.uuid);
        const p = o.getWorldPosition(new THREE.Vector3());
        addFloraExclusion(p.x, p.z, BILLBOARD_CLEAR);
      });
    },
  };
}

/** Systems owned by this area. Return factories; the renderer instantiates them. */
export function createFloraSystems(): SystemFactory[] {
  return [() => windSystem(), () => petalSystem(), mainlandFloraSystem, ({ scene }) => billboardClearance(scene)];
}
