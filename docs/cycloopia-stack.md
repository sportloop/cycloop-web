# Cycloopia build stack

Layout: `docs/cycloopia-map.svg` (generator `docs/cycloopia-map.py`). Descoped: regional weather.

## Wave 1 (parallel)
- [x] **Streaming pass**: worker-based generation (terrain heights, flora scatter, kit geometry), route-aware lookahead prefetch, GPU upload budget, sliced kit builds, screen-space-error terrain LOD with geomorphing (no terrain pop)
- [x] **Mount Ashcrown**: summit climb V→summit (hairpins + flank traverses), back road summit→west foot (Wf), summit dressing (observatory, crater rim, KOM), routes
- [x] **Port Cadence**: city streets, downtown crit dressing, docks + drawbridge, promenade, suburban switchback hill, stadium access road + rideable velodrome finish, night crit, routes
- [x] **Mainland gaps**: railway east section + train continuity, field dressing + lavender distillery, airfield access (no dead ends), Causeway-to-Castle hairpin at node B
- [x] **Mainland features**: river gorge, reservoir + dam crossing, Roman road, clifftop south coast + fishing village, salt-marsh boardwalk, beach pier + TT start house
- [x] **Rider draw calls**: merge bike/rider meshes (riders dominate draw calls in busy areas)
- [x] **Lobby world map**: archipelago map picker for islands/routes

## Wave 2
- [x] **Hollowpine**: forest/gravel island, suspension bridge to A (longest crossing), stone bridge to Wf, gravel loop
- [x] **The Spokes**: islets with wooden bridges, stone bridges to E and F (replaces provisional E–F coast link)
- [x] **Grand Tour**: every junction even (Euler circuit test), "Tour of Cycloopia" route covering every road once, ride-every-road achievement
  - Graph: `world/grandTour.ts` (tees within 40 m on one road = one junction; castle courtyard = roundabout; hidden edges count, the dual carriageway doesn't). Test: `world/__tests__/grandTour.test.ts`.
  - Odd junctions fixed (32 → 0): re-attached the north road's end (opposite the farm gravel's start), the farm gravel's end (opposite the harbour front's end), the dune road's end (opposite Saltings Lane), Saltings Lane east (to the towpath's foot) and the pier's legs (30 m apart); new lanes in `world/roads/grandTour.ts`: North Shore Lane, Mill Lane (island, crosses the farm gravel), Brisa / Calcavento High Roads, Castle Ridge Road (postern gate), Vineyard Lane, Sector Poggio (strade), Weir Lane, Mill Lane (town, river + towpath), Saltmarsh Lane, Whitefall Lane.
  - Route `tour-of-cycloopia` (+ reverse): `world/routes/tour.ts`, Euler circuit at load time from the island start line; segments borrowed from the other routes (`borrowSegments`).
  - Achievement: `world/roadCoverage.ts` (localStorage `cycloop:roads-ridden`; a road counts at 90 % of it ridden), HUD callouts in `engine.ts`, progress in the lobby.
- [x] Final perf/visual audit across all regions (screenshots per region; stalls sliced, workers opt-in; tsc, jest 114/114, next build clean)
  - Open: single 20–43 ms slices in stadium, ashcrown-road, rail-track, river-cadence, causeway, fields tiles; island load 4.6 s vs 3.8 s baseline

## Round 3 (feedback)
- [x] Roads clear of terrain and scenery, signs, floating props, lavender, bridges, summit plateau
  - Guardrails: `world/__tests__/worldAudit.test.ts` (`npx jest -c jest.node.config.js src/game`), and `__cycloopAudit()` on the dev ride page (every built triangle against every road).
- [x] **Ashcrown v2** (eight acts, tunnel, two bridges, waterfall, snow line + snowfall) and **Port Cadence v2** (2.4 km downtown crit, old town, canal, towers, harbour), per `docs/mountain-city-proposal.svg`
- [x] **Coplanar faces / z-fighting**: flush faces of different colours flicker as the camera moves
  - Depth: reversed float depth buffer (`GameRenderer`), so only faces within millimetres fight; the audit counts a pair as *coincident* under 5 mm (5–30 mm *close*: only matters without reversed depth).
  - Merge rule (`render/mainland/flush.ts`, run by every merge: `mergeParts` / `merge`, `mergeCloth`, `mergeVC`, `mergeSteps` (Sink, Builder, KitBaker, `mergeVCSteps`), `Facets.geometry` / `geometrySteps` with `part()` marks, `closedStrip` its own part): parts of one merge whose faces share a plane (normals within ~1.8°, ≤ 5 mm apart where they overlap), overlap and differ in colour / mortar get resolved: the smaller part's face steps `FLUSH_STEP` (12 mm) out along its normal; all its corners in that plane move, so it stays closed. Levels cycle 1, 2 (a chain of overlapping runs alternates); faces an earlier merge stepped out ride along. Parts over 6000 vertices are never moved (a long composite run: its joints would open) — keep those flush-free by construction. Sliced (`STEP_TRIS` 4000 triangles, ≤ ~3 ms a step); ~12 % of kit build time.
  - Overlays meant to sit on a surface: layer them with `polygonOffset` (roads: asphalt −2, paint −4, matched by the audit as a separate layer) or build them proud by ≥ 12 mm; never flush.
  - Audit: `__cycloopCoplanarAudit(filter?, opts?)` on the dev ride page (`src/game/dev/coplanarAudit.ts`, detector `dev/coplanar.ts`): every kit (near and far LOD), against itself, the road meshes (hidden generic decks excluded), the drawn terrain and overlapping kits; hits clustered by kit / mesh with location and nearest road / s. `opts.buildOnly` times builds and the flush. Same-look, back-to-back (single-sided) and no-depth-write blended pairs are not fights.
  - Numbers (all 385 kits, coincident): 10 061 hits / 19 340 m² before → 489 hits / 84 m² after (left: Port Cadence tile seams `cadence-city:18,-15 × 19,-15` 30 m², `market-town` 11 m², `ashcrown-scenes:village` 8 m², `ashcrown-tunnel` 8 m², the rest < 4 m² a kit). Guardrail: `world/__tests__/coplanar.test.ts` (detector cases, frame / glass, angled wall runs, nested merges); threshold: no new kit with more than 1 m² coincident (run the audit after scenery changes).
