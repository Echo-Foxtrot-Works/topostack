# CUDEM depths for Alaska, 2026-12-25

BlueTopo covers Southeast Alaska's inside waters and nothing further north, so models of other Alaskan coasts used GEBCO's 15 arc-second grid. NOAA NCEI publishes [CUDEM grids](../ocean-bathymetry.md#pacific-islands-and-alaska-noaa-cudem) for parts of the state. Unlike the Pacific islands' grids they are not above sea level but above NAVD88, so this build shifts them first.

| | |
| --- | --- |
| NOAA tiles | 66 of 114 in Alaska, 4.3 GB |
| Archive | 26 MB, 1,412 tiles, z8–12 |
| Covers | Nome, Unimak Pass, eastern and upper Cook Inlet, Dixon Entrance, the outer coast of Prince of Wales Island, western Sumner Strait |

The other 48 tiles, in Glacier Bay and Southeast Alaska's inside waters, add almost no water that BlueTopo lacks. The source ranks at priority 140, below BlueTopo, so it only fills gaps.

## How far NAVD88 is below sea level

Tide gauges that publish both levels put mean sea level 1.05 m above NAVD88 at Nome, 1.24 to 1.47 m in Cook Inlet and 1.45 to 1.50 m in Southeast Alaska.

The tiles were then compared with the soundings of NOAA's original surveys, which are above mean lower low water. The difference shows which level a grid is really on. The table gives the grid's height plus the surveyed depth, on flat ground:

| Survey | Measured | Expected on NAVD88 | Expected on mean sea level |
| --- | --- | --- | --- |
| Nome, H13696 (2023) | +0.91 m | +0.80 m | -0.25 m |
| Nome, F00664 (2015) | +0.82 m | +0.80 m | -0.25 m |
| Ninilchik, H09835 (1979) | -1.74 m | -1.89 m | -3.14 m |
| Anchor Point, H09840 (1979) | -1.61 m | -1.63 m | -2.96 m |
| Nikiski, F00764 (2018) | -1.94 m | -2.20 m | -3.44 m |
| Craig, H09309 (1972) | -0.32 m | -0.16 m | -1.63 m |

The tiles are on NAVD88, as labelled. The builder subtracts these heights of mean sea level:

| Area | Sea level above NAVD88 | Basis |
| --- | --- | --- |
| Nome | 1.1 m | One gauge, two surveys |
| Unimak Pass | 0.8 m | Four surveys and the tide range at nearby gauges; no gauge there is tied to NAVD88 |
| Cook Inlet | 1.3 m | Two gauges, seven surveys |
| Southeast Alaska | 1.5 m | Three gauges |

Each is one value for its area. The gauges and surveys within an area differ by up to about 0.2 m.

## Accuracy

Both columns are median absolute errors. GEBCO is the archive TopoStack serves. Chart soundings were raised from low water to sea level with the nearest gauge.

| Area | Soundings | GEBCO | CUDEM archive | 95th percentile, GEBCO | 95th percentile, CUDEM archive |
| --- | --- | --- | --- | --- | --- |
| Nome | 1,230 | 1.50 m | 0.85 m | 8.3 m | 1.8 m |
| Ninilchik | 499 | 4.18 m | 0.96 m | 7.7 m | 3.4 m |
| Anchor Point | 380 | 2.56 m | 1.24 m | 5.8 m | 3.4 m |
| Kasilof | 528 | 6.84 m | 0.69 m | 8.8 m | 2.5 m |
| Nikiski | 692 | 5.47 m | 1.51 m | 12.1 m | 4.7 m |
| Tyonek | 551 | 2.41 m | 0.99 m | 6.0 m | 3.5 m |
| Akun | 845 | 3.83 m | 1.50 m | 14.4 m | 5.0 m |
| Tigalda | 996 | 4.48 m | 2.40 m | 16.6 m | 8.2 m |
| Unimak | 308 | 3.23 m | 1.60 m | 14.0 m | 5.4 m |
| Dixon Entrance | 3,647 | 18.05 m | 7.00 m | 74.8 m | 27.1 m |
| Outer Prince of Wales Island | 3,887 | 8.09 m | 2.75 m | 40.4 m | 11.5 m |

Against the original surveys the archive's median error is 0.06 to 0.41 m for ten of twelve. The other two, near Craig, are 0.98 and 1.72 m, where GEBCO is 10 and 40 m off.

- The archive reads 0.3 to 3.2 m deeper than the charts but within about 0.2 m of most original surveys on average. The lean belongs to the charts, which show the shallowest soundings.
- This is not an independent test. CUDEM is built from many of the same surveys, and some of them helped set the corrections above.

## In the studio

The new archive was served from disk to a local studio at four places, with no page errors.

![Nome, Kenai, Ninilchik and Akun before and with CUDEM](data/cudem-alaska-20261225.png)

- **Nome:** GEBCO drops straight to its deepest layer at the shore. CUDEM gives a seabed that steps down over several layers.
- **Kenai and Ninilchik:** channels and ridges in Cook Inlet show up. Kenai needs one layer fewer.
- **Akun:** the seabed gains detail, some of it small pieces.
- **Outer Prince of Wales Island:** a 16 km model, checked later and not pictured, barely changes, because BlueTopo already covers most of its water.

## Limits

- Dutch Harbor, Homer, Anchorage and most of Alaska's coast have no CUDEM tiles and keep GEBCO.
- Steep fjord and shelf slopes can still be far off, most of all in Dixon Entrance.
- NOAA fills gaps between surveys by interpolation without marking them.
