# IMPERION — Geographic elevation and hydrography data plan

## Objective

Replace the procedural roughness multiplier in `server/land-routing.js` with reproducible terrain costs derived from real geographic datasets. Keep the existing Natural Earth coastline mask and preserve the current route API until the new data has been validated.

## Selected source datasets

### Elevation: Copernicus DEM GLO-90

- Global land coverage, approximately 90 m posting.
- GeoTIFF/DTED source products; 1° x 1° tiles are available in the DGED/DTED distribution.
- Public access is free under the applicable Copernicus WorldDEM-90 licence. The game must retain the required source attribution when redistributing derived data.
- Important limitation: this is a Digital Surface Model (DSM), not a bare-earth Digital Terrain Model (DTM). Vegetation and buildings can affect elevations. Do not treat individual pixel values as perfect ground truth.
- Official source and licence: https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM

Required attribution for adapted GLO-90 data:
"produced using Copernicus WorldDEM-90 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved"

### Hydrography: HydroSHEDS

- Use HydroSHEDS flow direction, flow accumulation and river-network products to identify major rivers and drainage corridors.
- Start with a coarser global product for strategic routing; do not bundle the multi-gigabyte 3-arc-second continental rasters into the game server.
- Convert selected river data into compact vector or raster barrier layers during an offline preprocessing step.
- Official downloads and documentation: https://www.hydrosheds.org/hydrosheds-core-downloads

## Runtime architecture

1. Download source tiles in a separate data-preparation workflow; never download global source rasters when the game server starts.
2. Preprocess the source DEM into a compact, versioned strategic terrain grid. Preserve source metadata, no-data values, coordinate reference system, vertical units and attribution.
3. Derive elevation, local slope and a confidence/no-data mask. Do not infer a pass from elevation alone; a pass is a low-slope corridor through high surrounding terrain.
4. Rasterize major river barriers and classify crossings. Until bridge/ford rules exist, only major rivers should impose a strong movement penalty, not an absolute global wall.
5. Let the server load the prepared grid once at startup and expose a terrain sampler to A*. Missing tiles must fall back explicitly to the current provisional cost rather than silently making terrain impassable.
6. Version the generated data independently from game code so map-data updates can be tested and rolled back.

## Routing design

- Replace the procedural `terrainFactor` with a cost composed of distance, slope class, elevation class and river-crossing penalty.
- Keep the A* heuristic admissible: use the geodesic/grid distance as the lower bound and apply terrain multipliers only to edge costs.
- The current 2.5° route grid is too coarse to represent mountain passes or narrow valleys. Introduce a finer strategic routing grid only after benchmarking memory and route time. Keep rendering/map geometry separate from the server navigation grid.
- Add explicit terrain classes (plain, hill, mountain, extreme mountain) and later unit-specific modifiers.
- Roads, bridges, fords and tunnels will be separate infrastructure rules, not fabricated geographic facts.

## Validation before activation

- Compare elevation samples against known reference locations and inspect no-data seams at tile boundaries.
- Test mountain barriers and pass corridors in the Alps, Himalayas and Andes.
- Test major river crossings and coastlines.
- Test dateline wrapping and high-latitude distance calculations.
- Benchmark route latency and memory with concurrent path requests.
- Keep the existing routing tests and add deterministic tests using small synthetic elevation/river fixtures.
- Do not enable the new costs globally until all tests pass and a representative world route has been reviewed.

## Current implementation status

This document records the selected data sources and implementation contract only. The repository does not yet contain Copernicus elevation tiles or HydroSHEDS river data, and the live pathfinder still uses its provisional procedural terrain multiplier. No claim is made that real elevation or river barriers are active in gameplay.


## First elevation pilot importer

A first offline preprocessing tool is available at `tools/build-elevation-grid.py`.

It accepts one or more adjacent Copernicus GLO-90 GeoTIFF tiles in EPSG:4326 and produces a versioned JSON grid in metres. It intentionally limits each run to a 30° x 30° area and defaults to 0.05° output spacing (roughly 5.5 km north-south), suitable for an initial strategic prototype, not tactical battlefield simulation.

Install its optional Python dependencies:

```bash
python -m pip install rasterio numpy
```

After registering for free public access to Copernicus DEM, obtain the single GLO-90 GeoTIFF tile covering the Mont Blanc area (6°E–7°E, 45°N–46°N). Place it in `data/source/copernicus-glo90/` and run:

```bash
python tools/build-elevation-grid.py --input "data/source/copernicus-glo90/*.tif" --bounds 6 45 7 46 --resolution 0.01 --output data/terrain/mont-blanc-elevation-v1.json
```

The script does not download data, commit large source rasters, alter the live pathfinder, or activate elevation costs. The resulting pilot grid must be inspected for valid coverage and no-data cells before a Node.js sampler and route-cost integration are implemented.

## Hydrography refinement

For strategic river barriers, prefer the HydroRIVERS vector product (major river reaches with catchment area >=10 km² or estimated average flow >=0.1 m³/s) over treating every drainage pixel as an impassable river. Its global dataset is large (about 618 MB in geodatabase form), so the production pipeline should extract only the relevant region and simplify it for the game grid. HydroSHEDS v1 has limited high-resolution coverage north of 60°N; this limitation must be accounted for in future polar-region routing.


## Node.js elevation sampler

The server now has a standalone sampler at `server/elevation-grid.js`. It validates the versioned grid format, samples pixel-centre elevations with bilinear interpolation, respects the north-to-south row order, and returns `null` outside coverage or where the interpolation footprint is mostly no-data.

Automated fixture tests are in `tests/elevation-grid.test.js`. This is intentionally not wired into `server/land-routing.js` yet: the real Mont Blanc source tile must first be obtained, processed, and inspected. Until then, the current movement-cost behavior remains unchanged.


## Optional server activation

The server can now load a prepared grid when the environment variable `IMPERION_ELEVATION_GRID` points to its JSON file (absolute path or path relative to the repository root). The server validates the file at startup and supplies its sampler to land routing. For covered route segments, the router applies a provisional slope penalty derived from the elevation difference between segment endpoints. Segments without valid samples continue to use the previous procedural fallback. The A* distance heuristic remains a lower bound because all movement multipliers are at least 1.

Example for a prepared pilot grid:

```bash
IMPERION_ELEVATION_GRID=data/terrain/mont-blanc-elevation-v1.json npm start
```

This switch is deliberately opt-in. No real Copernicus grid is currently committed or activated by default; the gameplay world therefore continues using the provisional terrain cost unless an operator supplies a validated grid. The slope formula is an initial strategic approximation and still needs calibration against real routes. Rivers, passes, roads, bridges and tactical movement modifiers are not implemented by this integration.


## Global strategic relief approximation

Until a measured DEM is available, the server now uses a clearly identified hand-authored approximation of major mountain belts (including the Andes, Rockies, Alps, Himalaya, Atlas and others). It returns illustrative ridge-height estimates and applies the existing strategic slope-cost formula between route nodes. This is intended only to make large mountain regions influence early strategic movement; it is not a terrain dataset, does not describe local valleys or passes, and must not be presented as real measured altitude.

A validated Copernicus grid supplied through `IMPERION_ELEVATION_GRID` takes precedence over this approximation. The approximation is the fallback when no real grid is configured. Keep it replaceable and do not use it for geographic claims, scientific analysis or tactical battlefield simulation.


## Approximate strategic river crossings

The server includes a schematic set of selected major river corridors (Amazon, Nile, Congo, Mississippi, Danube, Rhine, Volga, Ganges, Yangtze, Mekong and others). A route segment crossing one of these schematic lines receives a movement-cost penalty; rivers are not impassable and no bridge/ford is implied. This is a coarse gameplay approximation only: the route grid is 2.5°, the river geometry is hand-authored and simplified, and exact crossings may be misplaced. Replace it with HydroRIVERS-derived geometry before relying on it for geographic accuracy.

Mountain-pass corridors are not yet represented as verified route choices. The current mountain approximation only shapes broad ridge costs; it cannot reliably identify real passes or valleys.


## Strategic bridges and mountain corridors

The approximate hydrography module now includes a very small set of schematic crossing corridors. A river crossing near one of these corridors receives a much smaller penalty than an unassisted crossing; this models the strategic benefit of a bridge corridor, but does not create an owned/buildable bridge asset and does not guarantee that a physical bridge exists at that coordinate. Replace these placeholders with verified bridge locations or player-built bridge infrastructure before representing them as factual map features.

Mountain passes remain an approximation in the relief layer; there is not yet a route graph that forces armies through named passes. The global 2.5° routing grid is too coarse to model individual passes safely.

## Approximate mountain-pass corridors

`server/approximate-passes.js` adds a small set of schematic strategic pass corridors (including Alpine, Pyrenean, Central Asian, Andean and Rocky Mountain examples). When a route segment falls inside one of these corridors, it reduces the surcharge above baseline terrain cost; it does not make the pass flat or guarantee a road exists there.

These coordinates and radii are gameplay placeholders, not surveyed pass geometry. The server startup now supplies the pass sampler to the land router, so the modifier is active in server-calculated movement costs. The current 2.5° routing grid is too coarse to force precise movement through narrow real-world passes. The pass sampler is deliberately marked approximate and must be replaced or calibrated against verified elevation and transport data before factual map claims or tactical chokepoint ownership are introduced.


## Official mountain-data policy

IMPERION must not present hand-authored mountain belts or approximate named-pass coordinates as official geography. The files `server/approximate-relief.js` and `server/approximate-passes.js` are explicitly illustrative prototypes only and are no longer activated by the live server router.

The live server uses elevation-derived slope costs only when an explicit, validated `IMPERION_ELEVATION_GRID` is configured. Until an official Copernicus DEM-derived grid has been imported and validated, the server uses baseline provisional terrain costs rather than inventing mountain elevations or pass advantages. The Copernicus source is official; a derived game grid becomes usable only after its source metadata, coverage, coordinate reference system, vertical units, no-data handling and attribution have been checked.

Likewise, the hand-authored river and bridge sketch is a prototype, not an official hydrography layer. Replace it with validated HydroSHEDS/HydroRIVERS data and verified bridge/ford infrastructure before treating those features as factual map data.


## Territory coverage fallback

The bundled Natural Earth admin-1 file has incomplete country coverage. To avoid countries
being selectable but having no playable territory, the server derives one national-level
territory from the matching official country polygon for each country with no admin-1
feature. These IDs use the `NAT-<ISO2>` form. They are runtime-derived records only:
the protected GeoJSON files and their lock hashes are never edited. No artificial
subnational boundaries are created. When a verified admin-1 dataset is added in a future
approved data update, those countries can receive their real regional territories.
