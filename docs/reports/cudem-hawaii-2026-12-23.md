# CUDEM depths for Hawaii, 2026-12-23

NOAA BlueTopo has nothing for Hawaii, so models there used GEBCO's 15 arc-second grid. This build takes the sea depths from NOAA NCEI's CUDEM grids instead. The archive is registered for `development` only, and is in the development bucket.

| | |
| --- | --- |
| NOAA tiles | 133 (54 at 1/9 arc-second near shore, 79 at 1/3 arc-second offshore), 10.1 GB |
| Archive | 55 MB, 1,633 tiles, z8–12 |
| Reduced tiles kept | about 0.2 GB |

## Against chart soundings

Soundings come from NOAA's electronic charts at harbour and approach scale. They were lowered from mean sea level to chart datum by a fixed 0.25 m, the difference at Honolulu. GEBCO was read directly from its grid, without the studio's terrain cleanup.

| Area | Soundings | Median error, GEBCO | Median error, CUDEM archive | 95th percentile, GEBCO | 95th percentile, CUDEM archive |
| --- | --- | --- | --- | --- | --- |
| Honolulu | 4,345 | 3.84 m | 0.85 m | 46.4 m | 6.3 m |
| Kaneohe | 2,661 | 1.91 m | 0.75 m | 10.9 m | 3.9 m |
| Kahului | 1,439 | 3.81 m | 0.95 m | 13.2 m | 4.9 m |
| Lahaina | 4,244 | 6.70 m | 1.15 m | 22.4 m | 7.2 m |
| Kaunakakai | 175 | 9.15 m | 0.95 m | 22.4 m | 6.3 m |
| Hilo | 1,297 | 2.79 m | 0.85 m | 13.4 m | 3.9 m |
| Kawaihae | 2,142 | 20.48 m | 2.90 m | 47.5 m | 16.1 m |
| Nawiliwili | 121 | 5.59 m | 1.85 m | 55.5 m | 45.2 m |
| Hanalei | 923 | 2.74 m | 0.95 m | 19.0 m | 6.3 m |

- The largest differences at Kawaihae and Nawiliwili are at soundings dated 1993 and 2003 on steep slopes. At Kawaihae, harbour soundings dated 2022 agree within 0.65 m at the median.
- At Honolulu, interpolating the chart's own contours and soundings gave 0.90 m on soundings held out of the interpolation, against 0.64 m for the source CUDEM grid, so charts were not used as the source.
- The charts and CUDEM may share surveys, so this is not a fully independent test.

## In the studio

300 × 200 mm layered models with four sea sheets. "Before" is the deployed dev site.

![Honolulu Harbor, Lahaina and Hilo before and with CUDEM](data/cudem-hawaii-20261223.png)

- **Honolulu Harbor, 6 km:** both dredged channels and the reef steps appear; before, the harbour floor was flat.
- **Lahaina, 16 km:** the reef has much more shape, and some of it cuts as small pieces.
- **Hilo, 16 km, and Honolulu at 18 km:** little changes, because each sea sheet spans tens of metres or more.

## Limits

- CUDEM dates from 2021 and fills gaps between surveys by interpolation without marking them.
- Only the main islands from Niihau to Hawaii are covered. The northwestern islands keep GEBCO.
- The archive stops at z12, about 36 m per pixel here, like the BlueTopo archive. The source would support finer levels.
