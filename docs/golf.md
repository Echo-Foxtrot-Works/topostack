# Golf course data

The studio can engrave golf courses in two styles. Both draw smooth fairway, green, tee, bunker and water hazard outlines and dotted cart paths. The yardage book (the default) adds greens and tees engraved solid, mowing stripes across fairways and ripples inside water hazards; clean stops at the outlines. Dashed play lines, hole numbers, pins and stippled sand in bunkers each have their own switch, on by default in the yardage book and off in clean. The features come from OpenStreetMap's `golf=*` and `leisure=golf_course` tags (© OpenStreetMap contributors, ODbL), built into the project's own archive because neither basemap we read keeps them apart: Protomaps stops at zoom 12 with no golf kinds, and OpenFreeMap merges greens, fairways and tees into `grass`. The feasibility measurements are in [reports/golf-spike-2026-12-05.md](reports/golf-spike-2026-12-05.md).

Detail is as complete as each course is mapped, and decorative, not survey-grade.

## Source

The OpenStreetMap extract is pinned by URL, size and MD5 in [`scripts/data/golf-sources.json`](../scripts/data/golf-sources.json). The `dataset` there (`golf-<OSM date>-v<n>`) is the archive identity the Worker advertises and the provisioning script checks. `coverage` lists the boxes the archive was built for. The studio treats a crop outside every box as not covered and says so, and it does not read the archive there. Agents see the same answer as `golf` in check_coverage.

The first release, `golf-2026-12-04-v1`, is built from Geofabrik's Colorado extract of 2026-12-04. A worldwide build is planned. It holds about 3.07 million `golf=*` features, about 63 times Colorado, so the archive would be about 0.5 GB.

## Archive

One `golf` layer, z10–z14, in the shape [`@topostack/data-contracts/golf-tiles`](../packages/data-contracts/src/golf-tiles.ts) defines:

| Kind | Geometry | From |
| --- | --- | --- |
| `fairway`, `green`, `tee`, `bunker`, `rough`, `driving_range` | polygon | `golf=<kind>` areas (closed ways and multipolygons) |
| `water_hazard` | polygon | `golf=water_hazard` and `golf=lateral_water_hazard` |
| `course` | polygon | `leisure=golf_course`, with its `name` |
| `hole` | line | `golf=hole` |
| `cartpath` | line | `golf=cartpath` and `golf=path` |
| `pin` | point | `golf=pin` nodes |
| `hole-number` | point | the tee end of each `golf=hole` with a `ref` of 1–36, with `bearing`, the direction of play |

Every feature carries `osm` (`w123`, `r456`, `n789`). The browser joins an area's tile pieces by it. Hole numbers are their own points, so a number lands behind its tee even when the play line crosses a tile edge.

Rough and the course outline are in the archive but not engraved, because at model scale they repeat the fairway edges and the roads.

## Drawing

[`packages/core/src/pipeline/golf.ts`](../packages/core/src/pipeline/golf.ts) turns the features into marks:

- Every area outline gets two passes of Chaikin corner cutting. Where the loader cut an area at the crop, the runs between crop-edge vertices are smoothed with their ends held, so the cut stays straight. Play lines stay straight.
- In the yardage-book style, greens and tees are filled areas. Routing clips each fill to the part of every layer the layers above leave showing, so a fill stays closed where a step edge crosses it. Exports put fills on the engrave fill layer (LightBurn's Fill mode). A pin that lands well inside a green becomes a hole in the fill; any other pin is drawn as a ring.
- In the yardage-book style, fairways get mowing stripes: bands across the fairway's long axis (from the covariance of its outline), with every other band shaded by fine lines that stop short of the outline and of any bunker or green inside.
- In the yardage-book style, water hazards get two rings offset inward from the shore.
- The clean style draws none of these. Its pins are always rings.

## Building and provisioning

1. For a new extract, update `scripts/data/golf-sources.json`: the extract's URL, file, bytes and MD5 (Geofabrik publishes `<file>.md5` beside each extract), `osmDate`, `dataset` (`golf-<osmDate>-v1`; a rebuild of the same extract with a changed builder takes the next `v<n>`), and `coverage`.
2. Build with Python 3.13 and `scripts/data-build/requirements.txt` (which pins pyosmium), plus `tippecanoe` and `pmtiles` on `PATH`. The builder downloads the pinned extract into `--cache` when it is missing and checks its size and MD5:
   ```bash
   uv run --no-project --python 3.13 --with-requirements scripts/data-build/requirements.txt python scripts/data-build/build-golf.py --output .topostack/golf/golf.pmtiles
   ```
   Feature counts per kind are printed and written to `golf.sources.json` beside the archive. Every feature has passed `check-golf-features.mjs`, the browser's own parser. The Colorado build takes about 25 s.
3. Verify locally, then stage. Staging is an outward write, so it needs a person's go-ahead:
   ```bash
   node scripts/provision/provision-golf-data.mjs .topostack/golf/golf.pmtiles --verify-only --expected-sha256=<sha>
   node scripts/provision/provision-golf-data.mjs .topostack/golf/golf.pmtiles --provision --promote --expected-sha256=<sha>
   ```
4. The first release has no earlier dataset, so the order is as follows:
   - Promote it in development before the Worker change that advertises it reaches `dev`.
   - Promote it in production (`--prod`) before the release that carries that Worker reaches `main`.

   The deployment verifier fails a deploy whose Worker advertises a golf dataset the bucket does not serve.

## A planet build

pyosmium keeps node locations in memory, which a planet file does not fit. Filter first with osmium-tool, then build from the small golf-only file:

```bash
osmium tags-filter planet-latest.osm.pbf nwr/golf nwr/leisure=golf_course -o golf-planet.osm.pbf
```

Pin `golf-planet.osm.pbf` in the registration as the extract, and set `coverage` to the whole world.

## Local development

`npm run dev` reads archives from the development bucket. To try an archive that is not provisioned yet, serve it with HTTP Range and CORS, then start the studio with `VITE_GOLF_ARCHIVE_URL` set to that file's URL.
