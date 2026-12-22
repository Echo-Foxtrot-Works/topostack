# BlueTopo for all US coasts, 2026-12-22

This build extends the [Tampa Bay trial](bluetopo-tampa-trial-2026-12-22.md) to every sea tile NOAA has published. It replaces the trial's archive.

| | |
| --- | --- |
| NOAA tiles | 9,770, about 100 GB; none failed |
| Archive | 1.39 GB, 78,129 tiles, z8–12 |
| Reduced tiles kept | about 9 GB |
| Time | about 1 hour to download and reduce, 10 minutes to assemble |

Built from the Tampa trial's pinned tiles, the rewritten builder produced a byte-identical archive. That check came before deep water was rounded to whole metres.

## Checks

The method is the trial's: 300 mm layered models with three sea sheets, compared with NOAA NCEI's `DEM_all` mosaic. "Dry" is the share of reference water deeper than 0.8 m that the terrain grid holds at or above 0 m.

The 16 coasts of the trial give the same errors and the same land as their separate regional archives. Five more crops:

| Crop | Median error, GEBCO | Median error, BlueTopo | Dry, GEBCO | Dry, BlueTopo |
| --- | --- | --- | --- | --- |
| Tampa Bay | 0.91 m | 0.19 m | 14.9% | 1.2% |
| Seattle | 16.80 m | 0.40 m | 36.2% | 9.0% |
| Astoria | 4.61 m | 0.82 m | 97.5% | 2.6% |
| Coos Bay | 3.82 m | 1.98 m | 36.9% | 24.1% |
| Ketchikan | 52.00 m | 49.44 m | 92.2% | 86.0% |

![Reference, archive and the app's terrain grid at five crops](data/bluetopo-us-coasts-20261222.png)

## The base limit

The archive is right at Ketchikan, but the app rejects most of it. A fine grid may replace base terrain only up to 2 m, and the base composite stands 5–59 m above the water in that fjord. Miami's remaining dry water has the same cause.

The limit cannot simply go up. Of the archive's cells over base terrain at 2–5 m, this share is land in the reference:

| Crop | Land |
| --- | --- |
| Ketchikan | 8% |
| Seattle | 14% |
| Miami | 17% |
| San Diego | 66% |
| Astoria | 75% |
| Foster City | 100% |

Base height does not separate the two cases. Mapped water could: inside a mapped sea polygon a surveyed depth can be trusted at any base height. That is not built.

## Limits

- Coos Bay loses 0.46% of the model as land above 0.5 m in the reference, in patches up to 133 mm². The other new crops lose 0.04% or less.
- The reference mixes heights above NAVD88 and mean high water, so part of the error on the Pacific coast is a datum difference.
- BlueTopo has almost nothing at New Orleans and little at Venice, Louisiana.
