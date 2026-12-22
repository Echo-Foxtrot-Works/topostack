# BlueTopo trial at Tampa Bay, 2026-12-22

TopoStack's models of Old Tampa Bay lacked depth contours that NOAA's CUDEM grid shows clearly; TopoStack used GEBCO (about 460 m cells). This trial builds the NOAA BlueTopo source recommended in the [coastal spike](coastal-bathymetry-spike-2026-11-25.md) for Tampa Bay only.

![Sheets of two Tampa Bay crops with GEBCO and with BlueTopo](data/bluetopo-tampa-trial-20261222.png)

## Result

Model grids compared with CUDEM, over cells CUDEM has deeper than 0.8 m:

| Crop | Source | Median error | 95th percentile | Water left at or above 0 m |
| --- | --- | --- | --- | --- |
| 10 km, Old Tampa Bay | GEBCO | 0.91 m | 3.94 m | 16.9% |
| | BlueTopo, old base rule | 0.21 m | 3.82 m | 16.3% |
| | BlueTopo, new base rule | 0.19 m | 0.65 m | 1.3% |
| 20 km crop | GEBCO | 0.94 m | 3.49 m | 12.5% |
| | BlueTopo, new base rule | 0.19 m | 1.01 m | 0.8% |

**The source alone was not enough.** Ocean grids only replaced base terrain at or below 0 m, and the Mapzen composite holds a sixth of this bay at 0–2 m (median 0.09 m). Those cells were cut as blocky holes. A grid of 50 m or finer may now replace base terrain up to 2 m. In the 10 km crop that recovers 94% of the missing water and makes about 0.6% of CUDEM's land cells eligible; the coastline fit runs afterwards. GEBCO keeps the old rule.

## Sweep of 16 US coasts

The same crop was generated with GEBCO, with BlueTopo under the old rule (base at or below 0 m), and with BlueTopo under the 2 m rule: 300 mm layered models, three sea sheets, 10–16 km wide. The reference is NOAA NCEI's `DEM_all` mosaic. "Dry" is the share of reference water deeper than 0.8 m that the terrain grid holds at or above 0 m. "Land lost" is the share of the model where the 2 m rule removes land from the land sheet and the reference is above 0.5 m, with the largest patch in mm².

![Sheets at six coasts: today, BlueTopo with the old rule, BlueTopo with the 2 m rule](data/bluetopo-coast-sweep-20261222.png)

| Coast | Median error, GEBCO (m) | BlueTopo, old rule | BlueTopo, 2 m rule | Dry, GEBCO | Dry, old rule | Dry, 2 m rule | Land lost with NOAA's fill | Land lost without fill |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| charleston | 2.99 | 1.05 | 0.31 | 27.7% | 27.6% | 5.0% | 1.98% (231) | 0.38% (31) |
| oregon-inlet | 2.09 | 0.57 | 0.55 | 2.7% | 2.5% | 0.1% | 0.04% (4) | 0.04% (4) |
| galveston | 1.51 | 0.21 | 0.18 | 9.3% | 9.1% | 0.5% | 0.07% (5) | 0.07% (5) |
| texas-city | 1.54 | 0.46 | 0.17 | 34.5% | 33.2% | 6.7% | 1.65% (340) | 0.17% (21) |
| miami | 1.70 | 0.46 | 0.18 | 37.8% | 37.4% | 13.4% | 0.32% (44) | 0.22% (8) |
| key-west | 1.31 | 0.37 | 0.36 | 11.5% | 10.9% | 1.6% | 0.11% (6) | 0.11% (6) |
| perdido | 0.66 | 0.05 | 0.05 | 2.7% | 2.6% | 1.5% | 0.04% (3) | 0.03% (2) |
| new-orleans | 2.78 | 1.78 | 1.74 | 72.5% | 71.2% | 68.9% | 0.00% (0) | 0.00% (0) |
| venice-la | 2.94 | 2.79 | 1.37 | 91.8% | 90.8% | 72.0% | 0.06% (19) | 0.05% (1) |
| norfolk | 1.81 | 0.44 | 0.25 | 16.8% | 15.3% | 5.6% | 2.02% (59) | 0.33% (19) |
| boston | 2.95 | 0.56 | 0.17 | 30.3% | 28.0% | 5.9% | 0.63% (109) | 0.16% (8) |
| foster-city | 2.36 | 0.17 | 0.17 | 0.0% | 0.0% | 0.0% | 0.39% (20) | 0.11% (11) |
| sac-delta | 1.11 | 0.98 | 0.71 | 21.8% | 20.5% | 3.8% | 0.25% (30) | 0.15% (24) |
| san-diego | 3.00 | 1.57 | 0.83 | 35.8% | 35.8% | 4.5% | 0.05% (4) | 0.02% (2) |
| san-juan | 5.86 | 1.70 | 0.84 | 17.8% | 17.8% | 4.1% | 0.07% (5) | 0.04% (4) |
| jamaica-bay | 1.87 | 0.93 | 0.27 | 36.6% | 36.4% | 2.9% | 0.05% (6) | 0.05% (6) |

- **The 2 m rule holds.** It lowers the error or leaves it unchanged on every coast, and leveed land stays land: New Orleans lost none, and Foster City, Texas City and the Sacramento Delta lost at most 0.17% of the model, in patches up to 24 mm² (about 5 × 5 mm).
- **Interpolated fill had to go.** BlueTopo fills gaps near the shore, and that fill spreads over land as a rim of false water. It caused 65–86% of the lost land at the worst coasts, so the archive now keeps survey and chart cells only. The remaining losses are mostly narrow strips along shores and creeks.
- **BlueTopo has almost nothing at New Orleans and little at Venice, Louisiana.** Those crops stay close to today's. The dry share at New Orleans also counts leveed land below datum, so it says little.
- **Miami keeps 13% dry water**, where the base terrain stands above 2 m over surveyed bay.
- **A dredged channel can take the sheets.** With the sea fitted to three sheets, the ship channel at Texas City leaves the shallow bay around it on one sheet.

## Cost

| | |
| --- | --- |
| Source tiles | 61 (343 MB with the tile scheme) |
| Archive | 2.07 MB, 87 tiles, z8–12 |
| Time | 13 s download, 12 s build |

## Limits

- The sweep covers US coasts only, because BlueTopo does. A fine grid elsewhere, such as the Netherlands, needs its own sweep.
- The reference shares some surveys with BlueTopo, so the errors show agreement with NOAA's composite, not absolute accuracy.
- BlueTopo differs from CUDEM by about 0.2 m here, so contours from the two are not identical.
- Small lone islands of one depth sheet remain in shallow water.
- The archive is not uploaded. Provision it before a deployed build registers it, or the studio reports the source as unavailable.
- Models were generated through the studio's loader and the geometry engine, not checked in the studio itself.
