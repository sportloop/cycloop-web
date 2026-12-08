# Cycloopia build stack

Layout: `docs/cycloopia-map.svg` (generator `docs/cycloopia-map.py`). Descoped: regional weather.

## Wave 1 (parallel)
- [ ] **Streaming pass**: worker-based generation (terrain heights, flora scatter, kit geometry), route-aware lookahead prefetch, GPU upload budget, sliced kit builds, screen-space-error terrain LOD with geomorphing (no terrain pop)
- [ ] **Mount Ashcrown**: summit climb V→summit (hairpins + flank traverses), back road summit→west foot (Wf), summit dressing (observatory, crater rim, KOM), routes
- [ ] **Port Cadence**: city streets, downtown crit dressing, docks + drawbridge, promenade, suburban switchback hill, stadium access road + rideable velodrome finish, night crit, routes
- [ ] **Mainland gaps**: railway east section + train continuity, field dressing + lavender distillery, airfield access (no dead ends), Causeway-to-Castle hairpin at node B
- [ ] **Mainland features**: river gorge, reservoir + dam crossing, Roman road, clifftop south coast + fishing village, salt-marsh boardwalk, beach pier + TT start house
- [ ] **Rider draw calls**: merge bike/rider meshes (riders dominate draw calls in busy areas)
- [ ] **Lobby world map**: archipelago map picker for islands/routes

## Wave 2
- [ ] **Hollowpine**: forest/gravel island, suspension bridge to A (longest crossing), stone bridge to Wf, gravel loop
- [ ] **The Spokes**: islets with wooden bridges, stone bridges to E and F (replaces provisional E–F coast link)
- [ ] **Grand Tour**: every junction even (Euler circuit test), "Tour of Cycloopia" route covering every road once, ride-every-road achievement
- [ ] Final perf/visual audit across all regions
