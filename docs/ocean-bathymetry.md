# Ocean bathymetry (GEBCO)

Sea floors come from the [GEBCO_2026 Grid](https://www.gebco.net/data-products/gridded-bathymetry-data/gebco2026-grid), a global terrain model with 15 arc-second spacing (about 460 m). It replaces Mapzen's ETOPO-class ocean, which has about 1.8 km spacing. The Japan spike measurements are in [reports/japan-fidelity-spike-2026-11.md](reports/japan-fidelity-spike-2026-11.md).

## How the studio uses it

- **Registration:** `gebco-2026-ocean-v1` is a terrain source of kind `bathymetry-grid`, with priority 100, zooms 0–9 and the `MSL` datum. See [terrain-selection.md](terrain-selection.md).
- **Where it applies:** it replaces only pixels that both GEBCO and the base terrain put at or below sea level. It never moves the coastline or lifts land, and tiles whose base terrain is all above sea level are never fetched.
- **Fine grids:** a grid of 50 m or finer also replaces base terrain up to 2 m, and base terrain of any height inside the map's sea outline (`applySeaDepths`). See [terrain-selection.md](terrain-selection.md#coverage-and-failure-behavior).
- **Closer views:** requests finer than z9 are upsampled bilinearly from z9. Where GEBCO has no data, the base value stands in at the corners, so the coast feathers into the base over one GEBCO cell.
- **Depth in the model:** ocean depth reaches the model through the DEM, as before. `keepDemBasin` in `packages/core/src/water/water.ts` scales depths below sea level by the water depth exaggeration, so nothing in core changed.
- **Fitting the sea:** with a depth-layer limit and `fitSeaDepth`, `fitSeaToLadder` scales the sea about sea level so the depth exceeded by only 2% of its cells lands that many steps below sea level. It stretches a bay shallower than one land step as well as compressing a deep shelf; land and the step are untouched. Without it, a sea no deeper than one step raises the `SEA_DEPTH_FLAT` notice, which offers the fit. A fitted depth sheet keeps its ladder elevation in `elevationM` and carries the water depth it stands for in `realElevationM`; engraved labels, the assembly guide and the studio readouts show that (`layerElevationM`). Agents set the same thing with the request field `seaDepthLayers`.

## The coastline

A layered model's coast is its sea-level cut. Before slicing, `fitTerrainToCoastline` (`packages/core/src/water/water.ts`) makes the DEM agree with the OpenStreetMap ocean outline:

- Mapped sea the DEM has above sea level drops to −0.5 m.
- Land at or below sea level rises to +0.5 m where it reaches the sea through other such cells. This catches reclaimed land a dated DEM still shows as sea, while a polder behind a dike the DEM resolves keeps its depth.

The sea-level contour then runs between the two margins, close to the vector shore. At Hiroshima Bay this moved the coast for 19% of the mapped sea and 1.8% of the land. Flat engravings draw the shore from the outline already and keep the DEM unchanged.

### Tracing the shore between cells

Those margins only settle which side of the shore each cell is on. Contours are interpolated between cells, so on their own they put the cut halfway between two cells, which steps along a sloping shore. Where real heights remain, a deep sea cell outweighs a low land cell and pulls the cut inland: a causeway mapped 0.83 mm wide was cut at 0.44 mm.

`traceableCoastline` (`packages/core/src/water/coastline-trace.ts`) runs last, after every depth fit. It gives the cells touching a shore heights in proportion to their distance from the outline, so the sea-level contour falls on the outline itself. Only the contour tracing reads these heights; labels, markings and statistics keep the terrain. Cells never change sides, and ground below sea level behind a dike keeps its depth.

Measured on the Courtney Campbell Causeway in Old Tampa Bay, 300 mm model:

| Crop width | On the map | Cut before | Cut now | Missing before | Missing now |
| --- | --- | --- | --- | --- | --- |
| 20 km | 1.06 mm | 0.57 mm | 1.06 mm | 1% | 0% |
| 25 km | 0.83 mm | 0.44 mm | 0.81 mm | 3% | 0% |
| 30 km | 0.69 mm | 0.41 mm | 0.69 mm | 11% | 0% |
| 40 km | 0.52 mm | 0 mm | 0.37 mm | 68% | 41% |

A strip narrower than a terrain cell can still fall between samples, as at 40 km.

### Tidal water mapped as plain water

OpenStreetMap tags lagoons, sounds, tidal rivers and canals as plain water, so they arrive as lakes rather than as ocean. The fit also reaches them:

- **Which water:** a lake outline from the map that has no survey, chart or published depth. Water with depth data stays a lake whatever it touches.
- **How far:** the sea spreads into such water cell by cell through cells the DEM has at or below `TIDAL_WATER_MAX_M` (2 m). A river rising inland is sea up to that height and keeps its own level beyond it.
- **What changes:** those cells drop to −0.5 m like mapped sea, and **Fit sea depth** scales them with the sea (`tidalMask` on `CarvedWater`). Low land beside them is not raised, because canals also run through polders.
- **Limit:** a canal narrower than a few DEM cells shows as land in the DEM, often 2–8 m, so it stays above the limit and is cut as land. At Perdido Key (Mapzen at about 9 m per cell) the finger canals are also narrower than the minimum feature size.

A sweep of twelve coasts (Perdido Key, Tampa, Oregon Inlet, Charleston, Galveston, Carquinez, Hiroshima, Venice, Den Helder, the Walton County dune lakes, New Orleans and Biscayne Bay) left every layer ladder unchanged. Only the tidal cells moved.

## The archive

- **Contents:**
  - **Zooms:** z0–9 PNG tiles in Terrarium encoding.
  - **Values:** elevations from −11,000 to +10 m, rounded to whole metres.
  - **Masking:** land (TID 0) and every sample at or above 0 m are transparent, and tiles without ocean are omitted.
  - **Size:** 220,138 addressed tiles cover the world's ocean at z0–9 in the published archive.
- **Building:**
  - **Resampling:** depth is reprojected to Web Mercator per z5 block, bilinear for depth and nearest for TID. The z6–8 levels are 2×2 means of valid samples, and z0–4 come from one global z5 mosaic.
  - **Tile boundaries:** every z9 tile lies inside one of GEBCO's eight 90° GeoTIFF tiles.
- **Pinning:** `scripts/data/gebco-sources.json` holds the source entry and its pin:
  - the ice-surface GeoTIFF zip by ETag, size and SHA-256 (`snapshotSha256`);
  - the TID zip by SHA-256 (`samplesSha256`).

## Build and provision

```bash
REQ="uv run --no-project --python 3.13 --with-requirements scripts/data-build/requirements.txt python"
# 4.24 GB and 96 MB from CEDA. macOS curl cannot complete CEDA's TLS handshake; use Python, and expect retries.
$REQ scripts/data-build/build-gebco-bathymetry.py \
  --grid .topostack/gebco/gebco_2026_geotiff.zip --tid .topostack/gebco/gebco_2026_tid_geotiff.zip \
  --out-dir .topostack/gebco/build-1 --register
node scripts/provision/provision-lake-data.mjs .topostack/gebco/build-1/gebco-2026-ocean-v1.pmtiles \
  --source=gebco-2026-ocean-v1 --provision --promote --expected-sha256=<receipt sha256> [--prod]
```

- `--bounds west,south,east,north` builds part of the world for a trial. A trial build is never registered.
- Full remote verification reads the whole multi-GB object back, which takes a while.

## Attribution

GEBCO Compilation Group (2026) GEBCO 2026 Grid. Public domain; free to use with attribution. Not for navigation.

The studio credits it whenever it contributes depths. Agent coverage answers list it under `terrain.ocean` and credit it for any area that may reach the sea.

## US coasts: NOAA BlueTopo

`noaa-bluetopo-us-v1` holds surveyed depths for the US coasts, z8–12, above GEBCO at priority 150. It covers the Atlantic, Gulf and Pacific coasts of the contiguous states, Southeast Alaska, Puerto Rico and the US Virgin Islands. NOAA has published nothing in it for Hawaii and the Pacific territories (see [below](#pacific-islands-noaa-cudem)) or the rest of Alaska. Results are in [reports/bluetopo-us-coasts-2026-12-22.md](reports/bluetopo-us-coasts-2026-12-22.md).

```bash
$REQ scripts/data-build/build-bluetopo-bathymetry.py \
  --cache .topostack/bluetopo/cache --out-dir .topostack/bluetopo/us-1 [--pin] --register
node --env-file=.env scripts/provision/provision-lake-data.mjs .topostack/bluetopo/us-1/noaa-bluetopo-us-v1.pmtiles \
  --source=noaa-bluetopo-us-v1 --provision --promote --expected-sha256=<receipt sha256> [--prod]
```

- NOAA's tiles are about 100 GB, so the builder downloads, checks, reduces and deletes them one at a time. The reduced tiles take about 9 GB in the cache, and an interrupted run resumes from them.
- `scripts/data/bluetopo-sources.json` holds the source, the excluded areas and the pin. `--pin` lists NOAA's current tiles in the cache as `tiles-<digest>.json`, and the pin records that list's digest.
- NOAA replaces tiles in place, sometimes before its tile scheme lists them. Such a tile is pinned by the hash of the file on the day. If a run reports missing tiles, run it again with `--pin`.
- An archive can be rebuilt only from a kept cache: the tile list and the `parts-*` directory.
- The Great Lakes are excluded. They are not sea, and have their own survey archives.
- Depths are in decimetres to 100 m and whole metres below.
- NOAA's interpolated fill is left out, because it spreads false water along the shore, and so are cells from a source without an open licence.
- Heights are NAVD88, except Puerto Rico and the US Virgin Islands, which NOAA publishes above mean sea level. The difference is within the tolerance of the other height systems.

## Pacific islands and Alaska: NOAA CUDEM

Four archives hold depths where BlueTopo has none, z8–12:

| Source | Covers | Priority |
| --- | --- | --- |
| `noaa-cudem-hawaii-v1` | Main Hawaiian islands | 150 |
| `noaa-cudem-mariana-v1` | Guam, Rota, Tinian and Saipan | 150 |
| `noaa-cudem-american-samoa-v1` | Tutuila, Aunuu and the Manua islands | 150 |
| `noaa-cudem-alaska-v1` (`development`) | Nome, Unimak Pass, eastern and upper Cook Inlet, Dixon Entrance and the outer coast of Prince of Wales Island | 140, below BlueTopo |

Their source is NOAA NCEI's Continuously Updated Digital Elevation Model: seamless land and sea grids at 1/9 arc-second (about 3 m) along the coasts and 1/3 arc-second (about 10 m) offshore. Results are in [reports/cudem-hawaii-2026-12-23.md](reports/cudem-hawaii-2026-12-23.md) [reports/cudem-pacific-2026-12-23.md](reports/cudem-pacific-2026-12-23.md) and [reports/cudem-alaska-2026-12-25.md](reports/cudem-alaska-2026-12-25.md).

```bash
$REQ scripts/data-build/build-cudem-bathymetry.py --region hawaii \
  --cache .topostack/cudem/cache --out-dir .topostack/cudem/hawaii-1 [--pin] --register
node --env-file=.env scripts/provision/provision-lake-data.mjs .topostack/cudem/hawaii-1/noaa-cudem-hawaii-v1.pmtiles \
  --source=noaa-cudem-hawaii-v1 --provision --promote --expected-sha256=<receipt sha256> [--prod]
```

- `scripts/data/cudem-<region>-sources.json` holds the source, NOAA's tile lists, the pin and every tile's size and SHA-256. The tiles are about 10 GB for Hawaii, 4.3 GB for Alaska, 1.6 GB for the Marianas and 1.2 GB for American Samoa; each is deleted once it is reduced, and fetched again when the cache lacks it.
- The Pacific islands' heights are above local mean sea level, like GEBCO's, so nothing is shifted. The territories' tiles name their island datums (GUVD04, NMVD03, ASVD02), which are set at mean sea level.
- Alaska's heights are above NAVD88, whose zero is 0.8 to 1.5 m below sea level there. The registration's `areas` give the height of mean sea level above NAVD88, from tide gauges and NOAA's original surveys, and the builder subtracts it. Tiles outside every area are left out, because BlueTopo already covers them.
- NOAA publishes no such grid for Dutch Harbor, Homer or most of Alaska's coast. Those places keep GEBCO.
- Land and dry cells are transparent. NOAA fills gaps between surveys by interpolation and does not mark the filled cells in the grid, so they are kept.
- It shares its reduction and pyramid code with the BlueTopo builder in `scripts/data-build/coastal_tiles.py`, so depths are rounded the same way.
