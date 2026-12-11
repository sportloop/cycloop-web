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
- [ ] **Ashcrown v2** and **Port Cadence v2**: proposed in `docs/mountain-city-proposal.svg`, awaiting approval
