import * as THREE from "three";
import {
  P,
  arc,
  ball,
  bar,
  box,
  c,
  cone,
  cyl,
  fine,
  glow,
  group,
  part,
  phase,
  pick,
  range,
  rod,
  taper,
} from "./harbour-kit";
import { at, paintFaces, type Geo } from "./countryside-geo";
import { clothMesh, geoCache, merge, mergeCloth, pbox, withSway } from "./kit";
import type { PropDefinition } from "./types";

/**
 * Harbour village props: quayside clutter, boats and Ghibli-esque village
 * details (café tables, flower pots, laundry lines, cats).
 */

const HULL_COLOURS = [P.red, P.blue, P.teal, P.yellow, P.sky] as const;
const STRIPE_PAIRS = [
  [P.red, P.white],
  [P.blue, P.white],
  [P.teal, P.cream],
  [P.orange, P.cream],
] as const;
const FLOWER_COLOURS = [P.red, P.pink, P.purple, P.yellow, P.white, P.orange] as const;

/** Triangular prism (bow of a boat): tip points +Z, back edge width `w` at z = -len/3. */
function bow(w: number, len: number, h: number, mat: THREE.Material, y: number, z: number) {
  const m = cyl(0.5, h, mat, 0, y, z, 3);
  // seg-3 cylinder of radius 0.5: back edge width 0.866, depth 0.75 (tip at +0.5).
  m.scale.set(w / 0.866, h, len / 0.75);
  return m;
}

// ------------------------------------------------------------------- cat

const CAT_COATS = [
  { body: "#f0a040", patch: "#fbe7c6" }, // ginger
  { body: "#2b2a33", patch: "#2b2a33" }, // black
  { body: "#fbf6ec", patch: "#f0a040" }, // calico-ish
  { body: "#9aa3ad", patch: "#fbf6ec" }, // grey & white
] as const;

function buildCat(rng: () => number) {
  const coat = pick(rng, CAT_COATS);
  const body = fine(coat.body);
  const patch = fine(coat.patch);
  const cat = new THREE.Group();
  cat.add(ball(0.13, body, 0, 0.13, -0.02, 1.15, "hi")); // sitting body
  cat.add(ball(0.08, patch, 0, 0.14, 0.08, 1.2)); // chest
  const head = group(
    ball(0.1, body, 0, 0, 0, 0.9, "hi"),
    cone(0.04, 0.07, body, -0.055, 0.05, 0, 4),
    cone(0.04, 0.07, body, 0.055, 0.05, 0, 4),
    ball(0.015, fine(P.black), -0.035, 0.01, 0.088),
    ball(0.015, fine(P.black), 0.035, 0.01, 0.088),
    ball(0.035, patch, 0, -0.03, 0.07, 0.7)
  );
  head.position.set(0, 0.33, 0.02);
  head.name = "head";
  cat.add(head);
  const tail = arc(0.165, 0.022, Math.PI * 1.15, body);
  tail.rotation.x = -Math.PI / 2; // lay flat on the ground
  tail.position.set(0.0, 0.025, -0.02);
  const tailPivot = group(tail);
  tailPivot.name = "tail";
  cat.add(tailPivot);
  for (const s of [-1, 1]) cat.add(ball(0.035, patch, s * 0.05, 0.03, 0.1, 0.8));
  return cat;
}

function animateCat(root: THREE.Object3D, t: number) {
  const ph = phase(root);
  const tail = part(root, "tail");
  if (tail) tail.rotation.y = Math.sin(t * 1.8 + ph) * 0.35;
  const head = part(root, "head");
  if (head) head.rotation.z = Math.max(0, Math.sin(t * 0.4 + ph)) * 0.25;
}

// ------------------------------------------------------------------ boats

function bobbing(name = "bob") {
  return (root: THREE.Object3D, t: number) => {
    const b = part(root, name);
    if (!b) return;
    const ph = phase(root);
    b.position.y = Math.sin(t * 1.1 + ph) * 0.06;
    b.rotation.z = Math.sin(t * 0.9 + ph * 1.3) * 0.045;
    b.rotation.x = Math.sin(t * 0.7 + ph * 0.7) * 0.025;
  };
}

function buildFishingBoat(rng: () => number) {
  const hull = c(pick(rng, HULL_COLOURS));
  const band = c(pick(rng, [P.white, P.yellow, P.cream]));
  const b = new THREE.Group();
  b.name = "bob";
  // hull
  b.add(box(1.8, 0.9, 3.4, hull, 0, -0.5, -0.3));
  b.add(bow(1.8, 1.2, 0.9, hull, -0.5, 1.8));
  b.add(box(1.84, 0.14, 3.42, band, 0, 0.2, -0.3));
  b.add(bow(1.84, 1.23, 0.14, band, 0.2, 1.81));
  b.add(box(1.7, 0.04, 3.3, c(P.woodLight), 0, 0.4, -0.3));
  // cabin
  b.add(box(1.2, 1.0, 1.1, c(P.white), 0, 0.44, -1.05));
  b.add(box(1.4, 0.12, 1.3, c(pick(rng, [P.red, P.blue, P.teal, P.orange])), 0, 1.44, -1.05));
  b.add(box(0.8, 0.32, 0.03, c("#3d6b9c"), 0, 0.95, -0.49));
  for (const s of [-1, 1]) b.add(box(0.03, 0.3, 0.5, c("#3d6b9c"), s * 0.6, 0.96, -1.05));
  // mast with crossbar & pennant
  b.add(rod(0, 0.44, 0.7, 0, 3.0, 0.7, 0.05, c(P.woodDark)));
  b.add(rod(-0.6, 2.3, 0.7, 0.6, 2.3, 0.7, 0.03, c(P.woodDark)));
  b.add(box(0.03, 0.22, 0.45, c(P.red), 0, 2.72, 0.47));
  // fenders (tyres) and a lifebuoy
  for (const s of [-1, 1]) {
    const f = arc(0.13, 0.05, Math.PI * 2, c(P.black));
    f.rotation.y = Math.PI / 2;
    f.position.set(s * 0.93, 0.05, 0.4);
    b.add(f);
  }
  const buoy = arc(0.18, 0.05, Math.PI * 2, c(P.orange));
  buoy.position.set(0, 0.85, -1.62);
  b.add(buoy);
  return group(b);
}

function buildRowboat(rng: () => number) {
  const hull = c(pick(rng, [P.white, P.sky, P.yellow, P.teal]));
  const trim = c(pick(rng, [P.red, P.blue, P.orange]));
  const inside = c(P.woodLight);
  const b = new THREE.Group();
  b.name = "bob";
  b.add(box(1.1, 0.2, 2.2, hull, 0, -0.25, -0.35)); // keel / floor
  b.add(box(0.96, 0.02, 2.1, inside, 0, -0.05, -0.35)); // floorboards
  for (const s of [-1, 1]) b.add(box(0.08, 0.32, 2.2, hull, s * 0.51, -0.05, -0.35)); // sides
  b.add(box(1.1, 0.32, 0.08, hull, 0, -0.05, -1.41)); // transom
  b.add(bow(1.1, 0.9, 0.52, hull, -0.25, 1.05));
  b.add(bow(1.13, 0.92, 0.07, trim, 0.2, 1.05));
  for (const s of [-1, 1]) b.add(box(0.1, 0.07, 2.22, trim, s * 0.51, 0.2, -0.35));
  // thwarts
  b.add(box(0.96, 0.05, 0.25, inside, 0, 0.12, 0.05));
  b.add(box(0.96, 0.05, 0.25, inside, 0, 0.12, -0.95));
  // oars resting across
  for (const s of [-1, 1]) {
    b.add(rod(s * 0.3, 0.2, -0.95, s * 0.35, 0.2, 0.9, 0.025, c(P.wood)));
    b.add(box(0.12, 0.02, 0.4, c(P.wood), s * 0.35, 0.19, 0.95));
  }
  return group(b);
}

// --------------------------------------------------------- quayside clutter

function crate(w: number, h: number, d: number, x: number, y: number, z: number, ry: number) {
  const g = group(box(w, h, d, c(P.woodLight)), box(w + 0.02, 0.08, d + 0.02, c(P.wood), 0, h * 0.62));
  g.position.set(x, y, z);
  g.rotation.y = ry;
  return g;
}

function barrel(x: number, z: number, y = 0) {
  const g = group(
    taper(0.3, 0.85, 0.42, c(P.wood), 0, 0.42, 0, 10),
    taper(0.255, 1 / 0.85, 0.42, c(P.wood), 0, 0, 0, 10),
    cyl(0.3, 0.05, c(P.iron), 0, 0.12, 0, 10),
    cyl(0.29, 0.05, c(P.iron), 0, 0.66, 0, 10)
  );
  g.position.set(x, y, z);
  return g;
}

function buildCrates(rng: () => number) {
  const g = new THREE.Group();
  const big = 0.7;
  g.add(crate(big, big, big, -0.4, 0, 0, range(rng, -0.15, 0.15)));
  g.add(crate(big, big, big, 0.38, 0, 0.05, range(rng, -0.15, 0.15)));
  g.add(crate(0.55, 0.5, 0.55, 0, big, 0.02, range(rng, -0.4, 0.4)));
  if (rng() < 0.6) g.add(crate(0.5, 0.45, 0.5, -0.35, 0, 0.7, range(rng, 0, 1)));
  const nb = 1 + Math.floor(rng() * 2);
  for (let i = 0; i < nb; i++) g.add(barrel(0.9 + i * 0.62, range(rng, -0.2, 0.4)));
  // fish crate with a couple of fish peeking out
  if (rng() < 0.5) {
    const fc = group(box(0.6, 0.22, 0.4, c(P.sky)), ball(0.1, fine("#b9c6d2"), -0.1, 0.24, 0, 0.5), ball(0.1, fine("#b9c6d2"), 0.12, 0.24, 0.05, 0.5));
    fc.children[1].scale.x = 0.34;
    fc.children[2].scale.x = 0.34;
    fc.position.set(0.3, 0, 0.75);
    g.add(fc);
  }
  if (rng() < 0.35) {
    const cat = buildCat(rng);
    cat.position.set(0, big + 0.5, 0.02);
    cat.rotation.y = range(rng, -0.6, 0.6);
    g.add(cat);
  }
  return g;
}

function buildNets(rng: () => number) {
  const g = new THREE.Group();
  const pole = c(P.woodDark);
  const net = c(pick(rng, ["#3e7a63", "#2f6a8a", "#5b7f3a"]));
  for (const s of [-1, 1]) g.add(cyl(0.06, 2.3, pole, s * 1.25, 0, 0, 6));
  g.add(rod(-1.25, 2.15, 0, 1.25, 2.15, 0, 0.02, c(P.rope)));
  // draped net: two sagging panels meeting low in the middle
  for (const s of [-1, 1]) {
    const panel = box(1.22, 1.05, 0.04, net, 0, -1.05, 0);
    const hang = group(panel);
    hang.position.set(s * 0.61, 2.13, 0.02);
    hang.rotation.set(0.06, s * 0.08, s * 0.1);
    g.add(hang);
  }
  // cork floats along the top rope
  for (let i = 0; i < 5; i++) g.add(ball(0.07, c(P.orange), -1.0 + i * 0.5, 2.15, 0.04));
  // heap of net and a lobster pot at the base
  g.add(ball(0.45, net, 0.6, 0.1, 0.45, 0.45));
  const pot = group(cyl(0.25, 0.35, c(P.woodLight), 0, 0, 0, 6), arc(0.22, 0.025, Math.PI, c(P.wood)));
  pot.children[1].position.y = 0.35;
  pot.position.set(-0.7, 0, 0.45);
  g.add(pot);
  return g;
}

function buildPier(rng: () => number) {
  const g = new THREE.Group();
  const W = 2.6;
  const L = 6;
  const deckY = 0.45;
  const plankA = c(P.plank);
  const plankB = c(P.woodLight);
  const n = 12;
  for (let i = 0; i < n; i++) {
    const z = -L / 2 + (i + 0.5) * (L / n);
    const b = box(W + (rng() - 0.5) * 0.12, 0.08, L / n - 0.05, i % 3 === 1 ? plankB : plankA, (rng() - 0.5) * 0.06, deckY - 0.08, z);
    g.add(b);
  }
  for (const s of [-1, 1]) g.add(box(0.14, 0.22, L, c(P.woodDark), s * (W / 2 - 0.25), deckY - 0.3, 0));
  // piles (some poke above the deck as mooring posts)
  const post = c(P.woodDark);
  for (const s of [-1, 1])
    for (const z of [-L / 2 + 0.2, 0, L / 2 - 0.2]) {
      const tall = z !== 0;
      g.add(cyl(0.13, (tall ? 1.05 : 0.45) + 0.25, post, s * (W / 2 + 0.05), -0.25, z, 8));
    }
  // bollards with rope coils
  const iron = c(P.iron);
  const bol = group(taper(0.14, 0.75, 0.32, iron, 0, 0, 0, 10), cyl(0.17, 0.08, iron, 0, 0.32, 0, 10));
  bol.position.set(W / 2 - 0.35, deckY, -1.2);
  g.add(bol);
  const coil = arc(0.2, 0.045, Math.PI * 2, c(P.rope));
  coil.rotation.x = -Math.PI / 2;
  coil.position.set(-W / 2 + 0.45, deckY + 0.05, 0.8);
  g.add(coil);
  const coil2 = arc(0.13, 0.045, Math.PI * 2, c(P.rope));
  coil2.rotation.x = -Math.PI / 2;
  coil2.position.set(-W / 2 + 0.45, deckY + 0.13, 0.8);
  g.add(coil2);
  // lifebuoy on the far post
  const buoyR = group(arc(0.28, 0.07, Math.PI * 2, c(P.red)));
  buoyR.position.set(-(W / 2 + 0.05), 0.95, -L / 2 + 0.38);
  buoyR.rotation.y = Math.PI / 2;
  g.add(buoyR);
  return g;
}

// ------------------------------------------------------------ village life

function buildCafe(rng: () => number) {
  const g = new THREE.Group();
  const iron = c(P.ironGreen);
  // table
  g.add(cyl(0.38, 0.04, c(P.white), 0, 0.72, 0, 12));
  g.add(cyl(0.03, 0.72, iron, 0, 0, 0, 6));
  g.add(cyl(0.2, 0.04, iron, 0, 0, 0, 8));
  g.add(cyl(0.04, 0.09, c(P.white), 0.12, 0.76, 0.05, 8)); // cup
  g.add(ball(0.05, c(pick(rng, FLOWER_COLOURS)), -0.1, 0.86, -0.05)); // tiny bud vase flower
  g.add(cyl(0.025, 0.08, c(P.sky), -0.1, 0.76, -0.05, 6));
  // two chairs facing the table
  const seatCol = c(pick(rng, [P.blue, P.red, P.teal, P.yellow]));
  for (const s of [-1, 1]) {
    const ch = group(
      box(0.42, 0.05, 0.42, seatCol, 0, 0.44, 0),
      box(0.42, 0.42, 0.05, seatCol, 0, 0.49, -0.19),
      box(0.04, 0.44, 0.4, iron, -0.19, 0, 0),
      box(0.04, 0.44, 0.4, iron, 0.19, 0, 0)
    );
    ch.position.set(s * 0.72, 0, 0);
    ch.rotation.y = -s * Math.PI / 2 + range(rng, -0.25, 0.25);
    g.add(ch);
  }
  // parasol
  const [a, b] = pick(rng, STRIPE_PAIRS);
  g.add(cyl(0.025, 2.3, c(P.white), 0, 0.76, 0, 6));
  g.add(
    clothMesh(
      geoCache(`parasol|${a}|${b}`, () => {
        const cone = new THREE.ConeGeometry(1.1, 0.5, 8, 1, false);
        const painted = paintFaces(at(cone, 0, 2.8, 0), (f) => (Math.floor(f / 2) % 2 ? a : b));
        const valance = new THREE.CylinderGeometry(1.1, 1.1, 0.14, 8, 1, true);
        const v = paintFaces(at(valance, 0, 2.5, 0), (f) => (Math.floor(f / 2) % 2 ? b : a));
        return mergeCloth([withSway(merge([painted, v]), (p) => (Math.hypot(p.x, p.z) / 1.1) ** 2 * 0.3, 0)]);
      })
    )
  );
  g.add(ball(0.05, c(b), 0, 3.08, 0));
  return g;
}

function buildMarketStall(rng: () => number) {
  const g = new THREE.Group();
  const W = 2.4;
  const wood = c(P.wood);
  g.add(box(W, 0.85, 0.9, c(P.woodLight), 0, 0, 0));
  g.add(box(W + 0.08, 0.06, 1.0, wood, 0, 0.85, 0.02));
  for (const sx of [-1, 1]) {
    g.add(box(0.08, 2.3, 0.08, wood, sx * (W / 2 - 0.04), 0, -0.4));
    g.add(box(0.08, 2.0, 0.08, wood, sx * (W / 2 - 0.04), 0, 0.42));
  }
  // striped sloping awning
  const [a, b] = pick(rng, STRIPE_PAIRS);
  const awning = new THREE.Group();
  const n = 6;
  for (let i = 0; i < n; i++) awning.add(box(W / n + 0.01, 0.05, 1.35, c(i % 2 ? b : a), -W / 2 + (i + 0.5) * (W / n), 0, 0));
  // front valance
  awning.add(box(W + 0.02, 0.18, 0.03, c(a), 0, -0.18, 0.66));
  awning.position.set(0, 2.15, 0.12);
  awning.rotation.x = 0.28;
  g.add(awning);
  // fruit crates on the counter
  const fruits = [P.orange, P.red, P.yellow, P.green, P.purple];
  for (let i = 0; i < 3; i++) {
    const x = -0.75 + i * 0.75;
    const col = c(fruits[(i + Math.floor(rng() * fruits.length)) % fruits.length]);
    g.add(box(0.6, 0.16, 0.5, c(P.plank), x, 0.91, 0.1));
    g.add(ball(0.28, col, x, 1.1, 0.1, 0.45));
    g.add(ball(0.08, col, x + 0.1, 1.22, 0.22));
  }
  g.add(ball(0.22, c("#3f8f3d"), W / 2 - 0.3, 0.22, 0.7, 0.8, "hi")); // watermelon on the ground
  g.add(box(0.7, 0.3, 0.04, c(P.cream), 0, 0.3, 0.47)); // price sign
  return g;
}

function buildFountain(rng: () => number) {
  const g = new THREE.Group();
  const stone = c(P.stone);
  const stone2 = c(P.stoneDark);
  const water = c(P.water);
  g.add(cyl(1.45, 0.12, stone2, 0, 0, 0, 8));
  g.add(cyl(1.35, 0.5, stone, 0, 0.12, 0, 8));
  g.add(cyl(1.18, 0.05, water, 0, 0.5, 0, 16));
  g.add(taper(0.3, 0.6, 1.0, stone, 0, 0.5, 0, 8));
  g.add(taper(0.25, 2.6, 0.22, stone, 0, 1.45, 0, 10)); // upper bowl
  g.add(cyl(0.6, 0.04, water, 0, 1.64, 0, 12));
  g.add(taper(0.1, 0.5, 0.45, stone2, 0, 1.64, 0, 8));
  g.add(ball(0.11, stone, 0, 2.15, 0, 1, "hi"));
  // water jet & splash (unlit so it reads as sparkling)
  const jet = taper(0.06, 0.4, 0.5, glow("#e8fbff"), 0, 2.2, 0, 6);
  jet.name = "jet";
  g.add(jet);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + rng();
    g.add(rod(Math.cos(a) * 0.62, 1.62, Math.sin(a) * 0.62, Math.cos(a) * 0.9, 0.55, Math.sin(a) * 0.9, 0.03, glow("#d4f5ff"), 5));
  }
  // flower tubs on the rim
  for (const a of [0.6, 3.5]) g.add(ball(0.2, c(pick(rng, FLOWER_COLOURS)), Math.cos(a) * 1.25, 0.72, Math.sin(a) * 1.25, 0.8));
  return g;
}

function buildLamp(rng: () => number) {
  const g = new THREE.Group();
  const iron = c(P.iron);
  g.add(taper(0.16, 0.5, 0.45, iron, 0, 0, 0, 8));
  g.add(cyl(0.05, 3.0, iron, 0, 0.45, 0, 8));
  g.add(ball(0.08, iron, 0, 3.5, 0));
  // arm over the road (+Z) with a decorative curl underneath
  g.add(rod(0, 3.35, 0, 0, 3.35, 0.7, 0.035, iron));
  const curl = arc(0.16, 0.025, Math.PI * 1.6, iron);
  curl.rotation.y = -Math.PI / 2;
  curl.position.set(0, 3.17, 0.22);
  g.add(curl);
  // hanging lantern
  const lantern = group(
    rod(0, 0, 0, 0, -0.15, 0, 0.015, iron, 4),
    cone(0.18, 0.16, iron, 0, -0.27, 0, 6),
    box(0.2, 0.28, 0.2, glow("#ffe08a"), 0, -0.55, 0),
    box(0.24, 0.05, 0.24, iron, 0, -0.6, 0)
  );
  lantern.position.set(0, 3.35, 0.68);
  g.add(lantern);
  // flower basket on the post
  if (rng() < 0.7) {
    g.add(taper(0.14, 1.4, 0.16, c(P.woodLight), 0, 2.2, 0.15, 8));
    g.add(ball(0.2, c(P.leaf), 0, 2.4, 0.15, 0.7));
    for (let i = 0; i < 3; i++) g.add(ball(0.07, c(pick(rng, FLOWER_COLOURS)), Math.cos(i * 2.1) * 0.13, 2.47, 0.15 + Math.sin(i * 2.1) * 0.13));
  }
  return g;
}

function buildBench(rng: () => number) {
  const g = new THREE.Group();
  const iron = c(P.ironGreen);
  const slat = c(pick(rng, [P.wood, P.plank, P.sky]));
  const L = 1.7;
  for (let i = 0; i < 3; i++) g.add(box(L, 0.04, 0.12, slat, 0, 0.44, 0.17 - i * 0.15));
  for (let i = 0; i < 2; i++) {
    const s = box(L, 0.12, 0.04, slat, 0, 0, 0);
    s.position.set(0, 0.68 + i * 0.17, -0.2 - i * 0.03);
    s.rotation.x = -0.15;
    g.add(s);
  }
  for (const sx of [-1, 1]) {
    const x = sx * (L / 2 - 0.12);
    g.add(box(0.05, 0.44, 0.06, iron, x, 0, 0.18));
    g.add(bar(x, 0, -0.18, x, 0.95, -0.27, 0.05, iron));
    g.add(box(0.06, 0.04, 0.45, iron, x, 0.64, 0.0));
    g.add(box(0.05, 0.2, 0.04, iron, x, 0.44, 0.2));
  }
  return g;
}

function flowerClump(rng: () => number, r: number, x: number, y: number, z: number, n: number) {
  const g = group(ball(r, c(P.leaf), x, y, z, 0.7));
  const col = c(pick(rng, FLOWER_COLOURS));
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2;
    const d = r * range(rng, 0.2, 0.75);
    g.add(ball(r * 0.32, rng() < 0.75 ? col : c(pick(rng, FLOWER_COLOURS)), x + Math.cos(a) * d, y + r * 0.55, z + Math.sin(a) * d));
  }
  return g;
}

function buildPlanters(rng: () => number) {
  const g = new THREE.Group();
  if (rng() < 0.4) {
    // long painted window-box style planter
    g.add(box(1.4, 0.45, 0.45, c(pick(rng, [P.blue, P.teal, P.white])), 0, 0, 0));
    g.add(box(1.46, 0.06, 0.5, c(P.white), 0, 0.45, 0));
    for (let i = 0; i < 3; i++) g.add(flowerClump(rng, 0.27, -0.45 + i * 0.45, 0.55, 0, 3));
  } else {
    // cluster of terracotta pots
    const n = 2 + Math.floor(rng() * 2);
    for (let i = 0; i < n; i++) {
      const s = range(rng, 0.7, 1.15);
      const x = (i - (n - 1) / 2) * 0.55 + range(rng, -0.08, 0.08);
      const z = (i % 2) * 0.3 - 0.15;
      g.add(taper(0.16 * s, 1.35, 0.38 * s, c(P.terracotta), x, 0, z, 10));
      g.add(cyl(0.23 * s, 0.07 * s, c("#c35a30"), x, 0.36 * s, z, 10));
      g.add(flowerClump(rng, 0.25 * s, x, 0.47 * s, z, 3));
    }
  }
  return g;
}

function buildFlagpole(rng: () => number) {
  const g = new THREE.Group();
  const H = 6;
  g.add(box(0.5, 0.25, 0.5, c(P.stone), 0, 0, 0));
  g.add(taper(0.07, 0.55, H, c(P.white), 0, 0.25, 0, 8));
  g.add(ball(0.09, c(P.yellow), 0, H + 0.3, 0, 1, "hi"));
  // Two-band flag as wind-animated cloth (bakes; flutters in the shader).
  const [top, bottom] = pick(rng, [
    [P.blue, P.white],
    [P.red, P.yellow],
    [P.teal, P.white],
    [P.white, P.blue],
  ]);
  const key = `flag|${top}|${bottom}`;
  g.add(
    clothMesh(
      geoCache(key, () => {
        const f = merge([pbox(1.3, 0.38, 0.03, top, 0.7, H - 0.55 + 0.38), pbox(1.3, 0.38, 0.03, bottom, 0.7, H - 0.55)]);
        return mergeCloth([withSway(f, (p) => (p.x - 0.05) * 0.75, 0)]);
      })
    )
  );
  return g;
}


const CLOTHES = ["shirt", "sheet", "towel", "socks"] as const;
function buildLaundry(rng: () => number) {
  const g = new THREE.Group();
  const pole = c(P.woodDark);
  const span = 3.4;
  const H = 2.1;
  for (const s of [-1, 1]) {
    g.add(cyl(0.05, H + 0.1, pole, (s * span) / 2, 0, 0, 6));
    g.add(rod((s * span) / 2 - 0.15, H, 0, (s * span) / 2 + 0.15, H, 0, 0.025, pole, 4));
  }
  const sag = 0.18;
  const lineY = (x: number) => H - sag * (1 - Math.abs((2 * x) / span));
  g.add(rod(-span / 2, H, 0, 0, H - sag, 0, 0.01, c(P.white), 4));
  g.add(rod(0, H - sag, 0, span / 2, H, 0, 0.01, c(P.white), 4));
  const n = 4 + Math.floor(rng() * 2);
  const cloth: Geo[] = [];
  for (let i = 0; i < n; i++) {
    const x = -span / 2 + ((i + 0.6) / (n + 0.2)) * span;
    const kind = pick(rng, CLOTHES);
    const col = pick(rng, [P.white, P.sky, P.pink, P.yellow, P.red, P.blue, P.cream]);
    const y0 = lineY(x);
    const item: Geo[] = [];
    if (kind === "shirt") {
      item.push(pbox(0.36, 0.42, 0.03, col, x, y0 - 0.66), pbox(0.62, 0.12, 0.03, col, x, y0 - 0.2));
      item.push(pbox(0.1, 0.05, 0.035, P.white, x, y0 - 0.28));
    } else if (kind === "sheet") {
      item.push(pbox(0.6, 0.78, 0.02, col, x, y0 - 0.78), pbox(0.6, 0.06, 0.025, P.white, x, y0 - 0.72));
    } else if (kind === "towel") {
      item.push(pbox(0.4, 0.5, 0.03, col, x, y0 - 0.5), pbox(0.4, 0.06, 0.035, P.white, x, y0 - 0.42));
    } else {
      item.push(pbox(0.09, 0.24, 0.04, col, x - 0.06, y0 - 0.24), pbox(0.09, 0.24, 0.04, col, x + 0.08, y0 - 0.24));
    }
    // Pegs.
    item.push(pbox(0.03, 0.07, 0.05, P.woodLight, x - 0.12, y0 - 0.05), pbox(0.03, 0.07, 0.05, P.woodLight, x + 0.12, y0 - 0.05));
    cloth.push(withSway(merge(item), (p) => Math.max(0, y0 - p.y) * 0.9, i * 1.1));
  }
  g.add(clothMesh(mergeCloth(cloth)));
  return g;
}


function buildBikeRack(rng: () => number) {
  const g = new THREE.Group();
  const steel = c("#8b96a3");
  const n = 3;
  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * 0.7;
    const hoop = arc(0.3, 0.025, Math.PI, steel);
    hoop.rotation.y = Math.PI / 2;
    hoop.position.set(x, 0.55, 0);
    g.add(hoop);
    for (const s of [-1, 1]) g.add(rod(x, 0, s * 0.3, x, 0.55, s * 0.3, 0.025, steel));
  }
  // parked city bikes leaning on the hoops
  const nb = 1 + Math.floor(rng() * 3);
  for (let k = 0; k < nb; k++) {
    const frame = c(pick(rng, [P.red, P.sky, P.yellow, P.pink, P.teal]));
    const tyre = c(P.black);
    const bike = new THREE.Group();
    const wr = 0.33;
    for (const z of [-0.5, 0.5]) {
      const w = arc(wr, 0.022, Math.PI * 2, tyre);
      w.rotation.y = Math.PI / 2;
      w.position.set(0, wr, z);
      bike.add(w);
    }
    bike.add(rod(0, wr, -0.5, 0, 0.75, -0.18, 0.022, frame)); // seat stay
    bike.add(rod(0, 0.3, -0.05, 0, 0.75, -0.18, 0.025, frame)); // seat tube
    bike.add(rod(0, 0.3, -0.05, 0, 0.78, 0.38, 0.025, frame)); // down tube
    bike.add(rod(0, wr, -0.5, 0, 0.3, -0.05, 0.02, frame)); // chain stay
    bike.add(rod(0, wr, 0.5, 0, 0.92, 0.38, 0.022, frame)); // fork + head
    bike.add(box(0.14, 0.05, 0.24, c(P.woodDark), 0, 0.8, -0.2)); // saddle
    bike.add(rod(-0.25, 0.95, 0.33, 0.25, 0.95, 0.33, 0.016, c(P.iron))); // bar
    bike.add(box(0.26, 0.14, 0.2, c(P.woodLight), 0, 0.92, 0.55)); // front basket
    bike.position.set(-0.7 + 0.12 + k * 0.7, 0, 0.05 + (k % 2) * 0.1);
    bike.rotation.z = 0.06 * (k % 2 ? -1 : 1);
    g.add(bike);
  }
  return g;
}

function buildVending(rng: () => number) {
  const g = new THREE.Group();
  const body = c(pick(rng, [P.red, P.blue, P.white, "#e8eef2"]));
  const W = 1.0;
  const H = 1.85;
  const D = 0.72;
  g.add(box(W, 0.08, D, c(P.black), 0, 0, 0));
  g.add(box(W, H - 0.08, D, body, 0, 0.08, 0));
  g.add(box(W + 0.04, 0.1, D + 0.04, body, 0, H, 0));
  // display window with two shelves of colourful cans
  g.add(box(0.8, 0.85, 0.02, glow("#f4fbff"), 0, 0.85, D / 2));
  const cans = [P.red, P.orange, P.green, P.blue, P.yellow, "#8a4a2a", P.pink, P.teal];
  for (let r = 0; r < 2; r++)
    for (let i = 0; i < 4; i++) {
      const col = glow(cans[(i + r * 4 + Math.floor(rng() * 3)) % cans.length]);
      g.add(cyl(0.055, 0.2, col, -0.27 + i * 0.18, 0.95 + r * 0.38, D / 2 + 0.02, 6));
    }
  // button strip, coin slot, logo panel and dispenser hatch
  g.add(box(0.8, 0.05, 0.03, glow("#ff6b5a"), 0, 0.78, D / 2));
  g.add(box(0.12, 0.25, 0.03, c("#c9d0d6"), 0.3, 0.45, D / 2));
  g.add(box(0.8, 0.12, 0.02, glow("#fff2a8"), 0, 1.74, D / 2));
  g.add(box(0.55, 0.18, 0.03, c(P.black), -0.08, 0.18, D / 2));
  // little recycling bin beside it
  g.add(cyl(0.16, 0.6, c(P.blue), W / 2 + 0.25, 0, 0.1, 8));
  g.add(cyl(0.17, 0.05, c(P.white), W / 2 + 0.25, 0.6, 0.1, 8));
  return g;
}

// --------------------------------------------------------- definitions

/** Wrap a builder so every instance gets a random animation phase. */
function withPhase(build: (rng: () => number) => THREE.Object3D) {
  return (rng: () => number) => {
    const o = build(rng);
    o.userData.phase = rng() * Math.PI * 2;
    return o;
  };
}

export const HARBOUR_PROPS: PropDefinition[] = [
  {
    id: "harbour-pier",
    name: "Wooden jetty",
    zones: ["shore"],
    radius: 3.3,
    weight: 0.5,
    maxCount: 6,
    orient: "face-road",
    ground: "water",
    // Land end at the origin, deck runs out to sea (+Z).
    build: (rng) => {
      const p = buildPier(rng);
      p.position.set(0, 0.5, 2.6);
      return group(p);
    },
  },
  {
    id: "harbour-fishing-boat",
    name: "Fishing boat",
    zones: ["water"],
    radius: 2.8,
    weight: 0.8,
    maxCount: 12,
    orient: "random",
    build: withPhase(buildFishingBoat),
    animate: bobbing(),
  },
  {
    id: "harbour-rowboat",
    name: "Moored rowboat",
    zones: ["water"],
    radius: 1.6,
    weight: 1,
    maxCount: 16,
    orient: "random",
    build: withPhase(buildRowboat),
    animate: bobbing(),
  },
  {
    id: "harbour-crates",
    name: "Crates & barrels",
    zones: ["harbour", "village"],
    radius: 1.3,
    weight: 1,
    orient: "random",
    ground: "align",
    sink: 0.03,
    build: buildCrates,
  },
  {
    id: "harbour-nets",
    name: "Fishing nets drying",
    zones: ["harbour"],
    radius: 1.6,
    weight: 0.7,
    orient: "face-road",
    build: buildNets,
  },
  {
    id: "harbour-cafe-set",
    name: "Café table with parasol",
    zones: ["harbour", "village"],
    radius: 1.3,
    weight: 1,
    orient: "face-road",
    build: buildCafe,
  },
  {
    id: "harbour-market-stall",
    name: "Fruit market stall",
    zones: ["village", "harbour"],
    radius: 1.6,
    weight: 0.6,
    maxCount: 8,
    orient: "face-road",
    build: buildMarketStall,
  },
  {
    id: "harbour-fountain",
    name: "Stone fountain",
    zones: ["village"],
    radius: 1.7,
    weight: 0.2,
    maxCount: 2,
    orient: "random",
    ground: "level",
    foundation: { shape: "round", w: 3.0, d: 3.0, color: "#b8a68a" },
    build: buildFountain,
    animate(o, t) {
      const jet = part(o, "jet");
      if (jet) jet.scale.y = 0.5 * (1 + 0.12 * Math.sin(t * 6 + phase(o)));
    },
  },
  {
    id: "harbour-street-lamp",
    name: "Wrought-iron street lamp",
    zones: ["harbour", "village"],
    radius: 0.5,
    weight: 1.2,
    orient: "face-road",
    build: buildLamp,
  },
  {
    id: "harbour-bench",
    name: "Park bench",
    zones: ["harbour", "village"],
    radius: 1.0,
    weight: 1,
    orient: "face-road",
    build: buildBench,
  },
  {
    id: "harbour-planters",
    name: "Flower pots",
    zones: ["village", "harbour"],
    radius: 0.9,
    weight: 1.3,
    orient: "face-road",
    build: buildPlanters,
  },
  {
    id: "harbour-flagpole",
    name: "Harbour flagpole",
    zones: ["harbour"],
    radius: 0.6,
    weight: 0.3,
    maxCount: 3,
    orient: "random",
    build: buildFlagpole,
  },
  {
    id: "harbour-laundry-line",
    name: "Laundry line",
    zones: ["village"],
    radius: 1.9,
    weight: 0.6,
    orient: "along-road",
    build: buildLaundry,
  },
  {
    id: "harbour-bike-rack",
    name: "Bike rack",
    zones: ["village", "harbour"],
    radius: 1.2,
    weight: 0.5,
    maxCount: 8,
    orient: "face-road",
    build: buildBikeRack,
  },
  {
    id: "harbour-vending-machine",
    name: "Drinks vending machine",
    zones: ["village", "harbour"],
    radius: 0.8,
    weight: 0.35,
    maxCount: 4,
    orient: "face-road",
    build: buildVending,
  },
  {
    id: "harbour-cat",
    name: "Sitting cat",
    zones: ["village", "harbour"],
    radius: 0.3,
    weight: 0.6,
    maxCount: 10,
    orient: "random",
    build: withPhase(buildCat),
    animate: animateCat,
  },
];
