# Ocean depths inside the map's sea outline, 2026-12-22

A fine ocean grid may replace base terrain up to 2 m. That limit keeps land dry, but it also rejected most of the water in the fjord at Ketchikan, where the base composite stands tens of metres too high. A fine grid may now replace base terrain of any height where the map shows sea. Everywhere else the 2 m limit stays.

![NOAA reference, terrain grid before and after at Ketchikan and Miami](data/sea-outline-depths-20261222.png)

## Why the outline works

These are the depths the 2 m limit rejected, checked against the reference:

| Crop | Share of the model | Inside mapped sea | Of those inside, water | Of those outside sea and lakes, land |
| --- | --- | --- | --- | --- |
| Ketchikan | 17.3% | 99% | 95% | 34% |
| Miami | 7.7% | 65% | 99% | 81% |
| San Diego | 1.3% | 9% | 59% | 71% |
| Astoria | 0.2% | 48% | 32% | 99% |
| Foster City | 0.35% | 2% | 0% | 100% |

Where the outline and the reference disagree, the coastline fit already cut those cells as sea, so using a depth there does not remove land from the model.

## Results

The method is that of the [Tampa Bay trial](bluetopo-tampa-trial-2026-12-22.md): 300 mm layered models with three sea sheets, compared with NOAA NCEI's `DEM_all` mosaic. The depths come from the [US coasts archive](bluetopo-us-coasts-2026-12-22.md). "Dry" is the share of reference water deeper than 0.8 m that the terrain grid holds at or above 0 m. "Land lost" is the share of the model that leaves the land sheet where the reference is above 0.5 m, with the largest patch.

| Crop | Median error, before | After | Dry, before | After | Land lost |
| --- | --- | --- | --- | --- | --- |
| Ketchikan, 14 km | 49.44 m | 10.54 m | 86.0% | 8.9% | 0.01% (1.0 mm²) |
| Miami, 12 km | 0.18 m | 0.16 m | 13.4% | 4.4% | 0.03% (2.8 mm²) |
| San Diego, 14 km | 0.83 m | 0.83 m | 4.5% | 4.3% | 0.01% (2.0 mm²) |
| Foster City, 14 km | 0.17 m | 0.17 m | 0.0% | 0.0% | under 0.01% (2.0 mm²) |
| Astoria, 16 km | 0.82 m | 0.82 m | 2.6% | 2.6% | 0.01% (1.2 mm²) |
| New Orleans, 16 km | 1.74 m | 1.74 m | 68.9% | 68.9% | none |

- **Land stays.** The losses are slivers along the shore: a deep cell next to land pulls the sea-level contour towards the land by less than one grid cell (about 0.4 mm).
- **Other coasts hold or improve.** The other 15 coasts of the earlier sweeps lost at most 0.03% of the model as land, in patches up to 4.8 mm². Seattle's dry water fell from 9.0% to 4.5%, Boston's from 5.9% to 2.7%.
- **A tight crop works.** In a 1 km crop of the Ketchikan fjord the base terrain never drops below 3 m, so no depth was used before. All of it now comes from the survey.
- **Sheets change where the sea does.** The three sea sheets at Ketchikan now stand for 60, 120 and 180 m instead of 38, 77 and 115 m.

## How it works

- `applyPreferredTerrain` still decides by height, because terrain and map data load in parallel. It hands back the depths it leaves out, and `loadElevation` resamples them onto the elevation grid as `seaDepths` on the source.
- `applySeaDepths` in `packages/core/src/water/sea-depths.ts` puts them into the elevation inside ocean polygons at the start of generation, for layered models and engravings. It runs again on every generation, so map data that arrives with a later retry is used too.
- Without a sea outline, because map data failed or was not requested, the elevation stays as loaded.
- A fine grid is now read for tiles with ground at or below 50 m, not only 2 m. Low-lying US land away from the sea therefore costs a few small requests. If the archive is down there, no fallback warning appears.
- The source is credited as soon as it holds depths for a crop, even if the map then shows no sea there.

## Limits

- Only water mapped as ocean counts. Bays and rivers mapped as plain water keep the 2 m limit: 18% of Miami's rejected depths lie in such water, 99% of them real. Coos Bay stays 24.1% dry.
- The remaining error at Ketchikan is partly the reference, which looks smoothed there; the survey shows more relief.
- Checked with layered models only. The engravings and the studio's own display were not inspected.
