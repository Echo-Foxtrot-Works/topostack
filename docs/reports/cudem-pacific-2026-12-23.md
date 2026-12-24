# CUDEM depths for Guam, the Northern Marianas and American Samoa, 2026-12-23

NOAA BlueTopo has nothing for these islands, so models there used GEBCO's 15 arc-second grid. This build takes the sea depths from NOAA NCEI's CUDEM grids, like the [Hawaii archive](cudem-hawaii-2026-12-23.md). Both archives are registered for `development` only and are in the development bucket.

| | Guam and Northern Marianas | American Samoa |
| --- | --- | --- |
| NOAA tiles | 16, 1.6 GB | 14, 1.2 GB |
| Archive | 6.1 MB, 260 tiles, z8–12 | 7.7 MB, 209 tiles, z8–12 |

## Against chart soundings

Soundings come from NOAA's electronic charts at harbour and approach scale. Mean sea level was taken as 0.41 m above chart datum, from the tide stations at Apra (0.42 m), Saipan (0.39 m) and Pago Pago (0.41 m). GEBCO was read directly from its grid, without the studio's terrain cleanup.

| Area | Soundings | Median error, GEBCO | Median error, CUDEM archive | 95th percentile, GEBCO | 95th percentile, CUDEM archive |
| --- | --- | --- | --- | --- | --- |
| Apra Harbor, Guam | 4,300 | 10.48 m | 2.59 m | 121.3 m | 113.7 m |
| Hagatna, Guam | 162 | 46.18 m | 16.20 m | 160.2 m | 53.1 m |
| Saipan | 4,461 | 4.78 m | 1.69 m | 40.6 m | 17.1 m |
| Tinian | 1,104 | 8.09 m | 1.89 m | 58.0 m | 18.2 m |
| Rota | 782 | 52.26 m | 5.49 m | 159.6 m | 39.1 m |
| Pago Pago | 1,264 | 26.32 m | 5.51 m | 119.8 m | 37.5 m |
| Western Tutuila | 287 | 15.86 m | 3.59 m | 134.0 m | 81.2 m |
| Tau and Ofu | 405 | 59.63 m | 10.21 m | 194.3 m | 67.2 m |

- The islands drop off steeply, so errors are larger than in Hawaii for both sources.
- The archive reads deeper than the charts at every area. A wrong sea level reference would show as a constant offset, and there is none: on flat ground at Apra the two agree within 0.31 m, at Saipan the difference is 0.49 m above 5 m depth and up to 1.99 m below it, and at Pago Pago it runs from about 1 m to over 20 m by depth. Charts favour the shallowest soundings, which would explain part of it; the rest was not traced.
- The charts and CUDEM may share surveys, so this is not a fully independent test.

## In the studio

300 × 200 mm layered models with four sea sheets, with the archives served from disk. "Before" is the deployed dev site.

![Apra Harbor, Guam, Saipan and Pago Pago before and with CUDEM](data/cudem-pacific-20261223.png)

- **Pago Pago, 8 km:** the harbour floor and the reefs outside it take shape. The warning that the water is too deep for its sheets no longer appears.
- **Apra Harbor, 8 km, and Saipan, 18 km:** the seaward slopes change shape. The harbour floor at Apra stays flat, because each sea sheet spans far more than its depth.
- **Guam, 40 km:** little changes at this scale.

## Limits

- The tiles date from 2021 and 2022 and fill gaps between surveys by interpolation without marking them.
- There are no tiles for the strait between Rota and Tinian at 14.5–14.75° N, the islands north of Saipan, or Swains and Rose atolls. Those keep GEBCO.
- The archives stop at z12, like the other coastal archives.
