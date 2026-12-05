# Golf course detail spike, 2026-12-05

Can TopoStack engrave golf courses (fairways, greens, tees, bunkers, play lines, hole numbers) on a layered model or a flat engraving? This spike built a Colorado-only golf archive from OpenStreetMap, rendered it in the local studio for one crop, and measured what a worldwide archive would cost.

**Answer: yes.** OpenStreetMap carries the detail, the existing archive and draping machinery handle it, and a worldwide archive is about half a gigabyte. Neither basemap we already read can supply it, so the feature needs its own archive, in the same way public lands and aviation have theirs.

![Flat engraving detail: fairways, greens with pins, stippled bunkers, tees, dashed play lines, hole numbers](data/golf-spike-flat-detail-20261205.png)

## Test crop

Crop centre 39.0495, −104.7251 (Colorado Springs area), 600 × 450 mm across 3.3 km, about 1:4,750. The terrain spans 2,231–2,343 m, cut into 16 layers of 3 mm at 2× vertical exaggeration. One 18-hole course is fully mapped in OSM: 19 fairways (all multipolygon relations), 20 greens, 85 tee boxes, 66 bunkers, 19 pins, 19 play lines with hole numbers, cart paths, 3 water hazards and a driving range. No `leisure=golf_course` outline is mapped here, so the feature cannot depend on the course outline.

## Existing sources do not carry it

| Source | What the crop's tile holds |
| --- | --- |
| Protomaps archive (`osm/current.pmtiles`, z12 cap) | `landuse` kinds `grass` and `grassland`; no golf kinds. Too coarse for greens anyway. |
| OpenFreeMap z14 (proxied for buildings) | `landcover` `grass/grass` for greens, fairways and tees alike; `sand/sand` for bunkers; no play lines or pins. |
| Overpass API | All three public instances refused the query during the check (capacity). Not a production source. |

## Archive build

The spike's extract script (pyosmium 4.3.2, now `scripts/data-build/build-golf.py`) read `golf=*` and `leisure=golf_course` from an extract. It assembles areas from closed ways and multipolygon relations, keeps lines (`hole`, `cartpath`, `path`) and points (`pin`), and writes GeoJSON lines with `kind`, `osm` (element id, which joins an area's pieces across tiles), and `ref`/`par` on holes. tippecanoe then builds a single-layer z10–z14 archive.

Extract: Geofabrik `colorado-261204.osm.pbf` (390,245,868 bytes, MD5 a22c910c1f8e3fcddbffd1eff9360e0e).

| Measure | Colorado |
| --- | --- |
| Extract time (pyosmium, areas + filter) | 16.8 s |
| Features | 48,387 ([counts](data/golf-spike-extract-20261205.json)) |
| Courses (`leisure=golf_course`) | 268 |
| Greens / fairways / tees / bunkers | 4,657 / 4,928 / 13,063 / 10,256 |
| Play lines / pins | 3,519 / 2,497 |
| Archive z10–z14 | 7.8 MB, 1,572 tiles, largest tile 102 KB at z10 ([tiles](data/golf-spike-tiles-20261205.json)) |
| Tiling time | 4.0 s |

Worldwide (taginfo, 2026-12-05): 3.07 million `golf=*` features in the top 15 values (bunker 746k, tee 724k, green 353k, fairway 328k, hole 288k, cartpath 234k, pin 178k) and 39,691 `leisure=golf_course` elements. That is about 63× Colorado, so **a worldwide z10–z14 archive is about 0.5 GB** if tile density scales linearly. For comparison, the lands archive is 178 MB. A planet build would filter first with `osmium tags-filter` (planet node locations do not fit pyosmium's in-memory index), then run this script on the small golf-only extract.

## Rendering

Built in `packages/core/src/pipeline/golf.ts`, with labels in `golf-labels.ts`. The archive is read by `apps/generator/src/lib/domain/golf-provider.ts`.

- Golf lines are a new marking kind, `golf`, carrying a `golfKind`. Like public land boundaries, routing drapes them over every exposed layer, so an outline that crosses a contour meets at the step edge.
- **Outlines:** fairway, green (1.5× width), tee, bunker, water hazard and driving range (dashed). Rough and the course outline are left out. At this scale they repeat the fairway edge and the roads.
- **Bunker texture** (`golf.bunkerTexture`): a staggered dot grid at 4× line width, kept half a spacing clear of the edge, so sand reads apart from turf without a fill.
- **Holes** (`golf.holes`): dashed play line, a 0.5 mm pin circle, and the hole number 80% of text size, placed just behind the tee on the side away from the green. Numbers that leave the crop or overlap are skipped quietly.
- Cart paths are dotted like trails.
- **Machine SVG:** one engraving group per golf kind (`golf-green`, `golf-bunker-texture`, …), so a maker can assign speeds and power per kind.
- **Config:** an optional `golf: { holes, bunkerTexture }` block in `ProjectConfigV1`. It is absent in older projects, which keep their fingerprints.

At 1:4,750 the shapes are comfortably cuttable: greens about 5 mm, bunkers 2–3 mm, tee boxes about 2 mm. Generation at this crop took about 3.7 s end to end, including the five archive requests.

![3D stack preview with golf lines draped over the layers](data/golf-spike-stack-20261205.png)

## Problems found

1. **Hole numbers on split play lines** (fixed in the builder). A play line that crosses a tile edge arrives in pieces. The number goes at the start of whichever piece loaded first, so holes 10 and 13 printed mid-fairway. Fix in the archive: emit each hole's number as its own point at the tee, with the bearing to the next vertex.
2. **Tee clutter.** Courses map 4–6 tee boxes per hole (85 here). At 1:4,750 they read as a row of small rectangles. Option: merge a hole's tees into one outline below a size threshold, or draw tees only with `holes` on.
3. **Water hazards double up** where the pond is also `natural=water`, which the water layer already draws. Skip hazards whose outline matches a water polygon.
4. **Course outline coverage** is uneven: 268 courses in Colorado, but this one has no outline. Anything course-scoped (labels, a "fit crop to course" button) needs a fallback hull of the `golf=*` features.

## Not done in the spike

- A Features panel UI. The spike was enabled through the share link, and all 18 locales need strings.
- The Worker route `/v1/golf.pmtiles`, registration, provisioning, the export block for partial loads, the attribution line, and the agent/MCP request field.
- Paint templates for greens, fairways and bunkers, and greens as separate inlay pieces.
- A planet build.

## Reproduce

The spike's extract script has become the production builder. It is `scripts/data-build/build-golf.py`, documented in [golf.md](../golf.md). It adds hole-number points at the tee, which fixes problem 1 above. Its first release, `golf-2026-12-04-v1`, is built from the same Colorado extract (8.0 MB).
