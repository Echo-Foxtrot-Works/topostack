# Documentation index

## Design and conventions

- [Architecture and geometry conventions](architecture.md) — the one authoritative geometry flow, coordinate conventions, versioning, hidden assembly marks, launch invariants.
- [Data, attribution, and fabrication safety](data-and-fabrication.md)
- [Flat engraving workflow and SVG contract](flat-engraving.md)
- [Atomm automatic nesting validation](reports/atomm-automatic-nesting-20260924.md) — shared export layouts without additional embedded controls.
- [Atomm performance integration verification](reports/atomm-performance-integration-20260924.md) — regression results after integrating terrain performance and sheet nesting for the next Atomm review.
- [The Atomm embed](atomm-embed.md) — what the platform build shows differently (automatic terrain, Export view, no depth charts) and why.
- [Localization](localization.md) — the embed in Atomm's 18 languages: catalogs, `t()`, message format, tests and how to write copy; [the native-review checklist](localization-review.md).
- [Placement mode](placement.md) — the top-down draft layer for positioning annotations and custom graphics, and how to add a placeable.
- [Studio settings panels](studio-panels.md) — the seven rail panels, which subject each one owns, and where a new control goes.
- [Sheet nesting](nesting.md): the sparrow engine, how its WebAssembly wrapper handles coordinates and spacing, credits and citations. The original plan (shipped in 0.6.0) is [plans/sheet-nesting.md](plans/sheet-nesting.md).
- [Japan data fidelity spike](reports/japan-fidelity-spike-2026-11.md) — GSI 5 m against Mapzen at Fuji, Hakone and Kamikochi, GEBCO_2026 against Mapzen offshore, GSI's 57 lake surveys, OSM rail names, the licences, and the draft Survey Act application.
- [3D airspace implementation review](reports/airspace-review-2026-10-09.md) — corrected source, altitude, support and export defects, performance measurements, validation and release prerequisites.
- [Acrylic water inserts](water-inserts.md) — cutting each lake out of its waterline sheet, the fitted acrylic piece and its ledge, map detail on the acrylic, and its own files, nesting and guide steps.
- [Engraving fonts](fonts.md) — the font kinds, the glyph build, adding a typeface, and why glyph data is immutable.
- [Geometry generation performance](generation-performance.md) — stage timings, cache ownership, parallel layer workers, boundary indexes, and the Grand Teton stress benchmark.
- [Terrain source selection](terrain-selection.md)
- [Terrain-informed lake basins](terrain-informed-lake-basins.md)
- [Lake shoreline smoothing](lake-shoreline-smoothing.md)
- [Data layer and cache review](data-layer-review.md) — cache ownership, failure behavior, source registration.
- [Terrain system review and source expansion plan](terrain-expansion-plan.md)
- [MCP server, in-chat preview and WebMCP](mcp.md) — where the agent code lives, how the server behaves, rate limits, running it locally, and adding a tool. The public references are the site guides `/guides/mcp-server`, `/guides/agent-api` and `/guides/browser-agents`.
- [Agent API, MCP server, and in-studio agent tools](plans/agent-api.md) — the design: REST, remote MCP with an in-chat preview, WebMCP in the studio, and the server-side generation phase after them.
- [Roadmap](roadmap.md)

## Package and tool READMEs

- [Development and operations](development.md): local setup, validation, deployment and releases, the Atomm package, and data provisioning (moved out of the root README).
- [Contributing](../CONTRIBUTING.md) and the [code of conduct](../CODE_OF_CONDUCT.md).
- [Generator](../apps/generator/README.md): layers, import rules, studio panels, stylesheet layout.
- [Core](../packages/core/README.md) and [data contracts](../packages/data-contracts/README.md).
- [Nest engine](../packages/nest-wasm/README.md): the sparrow WebAssembly build, rebuilding it, and upgrading the solver.
- [Map API Worker](../workers/map-api/README.md): setup and operations.
- [Scripts](../scripts/README.md): every operational script and what runs it.
- [CLAUDE.md](../CLAUDE.md): one-page map of where a change goes and the enforced rules.

## Runbooks (operations)

- [Data operations and measured baseline](data-layer-operations.md) — provisioning, cache lifecycle, archive pruning.
- [Surveyed lake-floor data](lake-bathymetry.md) — survey coverage and provisioning.
- [NOAA Great Lakes bathymetry](noaa-bathymetry.md)
- [NOAA lake depth integration plan](noaa-lake-integration-plan.md) — phased local runbook for adding NBS grids and ENC contours for every NOAA-covered lake.
- [Depth charts traced into bathymetry](depth-chart-tracing.md) — chart record contract, how traced charts carve, and the staged rollout. The first-release plan (shipped in 0.5.0) is [plans/depth-chart-first-release.md](plans/depth-chart-first-release.md).
- [NRCan HRDEM terrain](hrdem-terrain.md)
- [Ocean bathymetry (GEBCO)](ocean-bathymetry.md) — the global GEBCO_2026 ocean-depth archive: how the studio overlays it, how it is built, pinned and provisioned.
- [GSI terrain for Japan](gsi-terrain.md) — 5 m shards and the 10 m national archive from GSI elevation tiles, the Survey Act approval they wait on, and the resumable fetch.
- [FAA aviation data](faa-aviation.md) — airspace, airports, runways, navaids, special use airspace and obstacles: sources, archive, and the per-cycle refresh. The phased plan is [plans/aviation-layer.md](plans/aviation-layer.md).
- [Golf course data](golf.md) — the OpenStreetMap golf archive: kinds, hole numbers at the tee, coverage, and how to build and provision it.
- [Public lands data](public-lands.md) — PAD-US classes, the refuge and tribal rules, the archive, and how to build and provision it.
- [Public and protected lands](plans/public-lands.md) — plan: paint stencils and boundary lines for national parks and forests, wilderness, BLM, state parks, refuges, preserves, tribal and military land, built from PAD-US 4.1 into our own archive. The feasibility spike is [reports/public-lands-spike-2026-10-13.md](reports/public-lands-spike-2026-10-13.md).
- [Airspace in acrylic](plans/airspace-acrylic.md) — plan: Class B, C and special use airspace as translucent acrylic at true height over the stack (plates, tier pieces or solid volumes) styled after the FAA sectional, optional Class D lids, held on cut-to-length rods (glued segments or through-rods) with terrain sockets and a cut list. The feasibility spike is [reports/airspace-acrylic-spike-2026-10-09.md](reports/airspace-acrylic-spike-2026-10-09.md).
- [Curated terrain coverage](terrain-coverage.md)
- [Release acceptance and rollback](release-acceptance.md)
- [Platform acceptance record template](release-acceptance-record.md) — evidence from real Atomm, xTool Studio and a fabricated test piece.
- [Changelog and releases](changelog.md) — writing fragments, the automated release commit, tags, and the /changelog page.
- [Search and discovery operations](seo-operations.md)
- [Feedback workflow and triage](feedback.md)
- [Launch kit](launch/README.md): sequencing, per-channel rules and post drafts, creator outreach, honest media captions, UTM scheme and the weekly measurement routine.
- [Growth measurement](launch/measurement.md): read-only baseline capture, sampling, weekly scorecard and attribution release checks.
- [Launch activity](launch/activity.md): verified public posts and builds, reported activity and remaining unknowns.

Python data builders under `scripts/` use one pinned environment: `scripts/data-build/requirements.txt`.

## Reports (point-in-time, not maintained)

Dated snapshots kept for history. Do not update them; write a new one.

- [Country-by-country map data depth, 2026-11-22](reports/non-lake-country-sweep-2026-11-22.md) — production terrain, map features and coastal coverage across 250 countries and territories, with downloadable evidence and fabrication checks.
- [Launch-readiness review, 2026-09-12](reports/launch-readiness-review-2026-09-12.md)
- [Launch-readiness remediation, 2026-09-12](reports/launch-readiness-remediation-2026-09-12.md)
- [SEO discoverability audit, 2026-09-15](reports/seo-discoverability-audit-2026-09-15.md)
- [Growth baseline, 2026-10-08](reports/growth-baseline-2026-10-08.md) ([aggregate data](reports/data/growth-baseline-2026-10-08.json)) — six complete days of production traffic and use, sampling and attribution gaps.
- [Canadian terrain packaging benchmark, 2026-09-16](reports/terrain-benchmark-20260916.md) ([data](reports/data/terrain-benchmark-20260916.json))

- [Depth chart readiness review, 2026-09-23](reports/depth-chart-readiness-2026-09-23.md)
- [Broad chart tracing accuracy, 2026-09-23](reports/chart-tracing-accuracy-2026-09-23.md) — why unattended raster tracing was rejected.
- [Real depth-chart stress test, 2026-09-23](reports/real-depth-chart-stress-2026-09-23.md)
- [Explicit contour topology validation, 2026-09-23](reports/chart-topology-2026-09-23.md)
- [Reviewed depth charts: first release candidate, 2026-09-23](reports/chart-first-release-2026-09-23.md)
- [Lakes NOAA nautical charts can supply depths for, 2026-09-24](reports/noaa-chart-lake-coverage-2026-09-24.md) ([data](reports/data/noaa-chart-lakes-20260924.json)) — every US lake with charted contours or soundings, tiered by detail, for plan phase 4.
- [NOAA lake depth coverage, 2026-09-24](reports/noaa-lake-coverage-2026-09-24.md) ([data](reports/data/noaa-lake-coverage-20260924.json), [NBS inventory](reports/data/nbs-inventory-hydrolakes-20260924.json)) — every lake NOAA grids or charts can supply depths for, and what is not yet integrated.

- [Grand Teton generation benchmark, 2026-09-24](reports/generation-benchmark-20260924.md) ([data](reports/data/generation-benchmark-20260924.json))
- [Parallel generation benchmark, 2026-09-24](reports/generation-parallel-benchmark-20260924.md) ([data](reports/data/generation-parallel-benchmark-20260924.json))

- [Atomm 0.5.1 compatibility review, 2026-09-24](reports/atomm-0.5.1-audit/README.md) and its [follow-up fixes](reports/atomm-0.5.1-audit/FIXES.md).
- [Atomm alignment investigation, 2026-09-29](reports/atomm-alignment-20260929/README.md) — reproduced 0.7.0 sidebar offsets and candidate correction.
- [Atomm 0.7.1 validation, 2026-09-29](reports/atomm-071-validation/README.md) — release checks and alignment measurements from the exact patch ZIP.
- [Atomm 0.12.0 review preparation, 2026-11-18](reports/atomm-0.12.0-review/README.md) — what standalone changes since 0.7.1 could reach the embed, the Open in Studio acrylic fix, and the frame audit.
- [Export fidelity review, 2026-11-22](reports/export-fidelity-review-2026-11-22.md) — measured terrain and chart errors, sheet nesting, project round-trips, and preview differences in fabrication files.
- [Coastal bathymetry spike, 2026-11-25](reports/coastal-bathymetry-spike-2026-11-25.md) ([data](reports/data/coastal-bathymetry-spike-2026-11-25.json), [scripts](reports/data/coastal-bathymetry-spike-scripts/)) — NOAA BlueTopo against CUDEM as a US coastal depth source above GEBCO, measured at eleven crops; recommends BlueTopo and a depth interval independent of the land step.
- [CUDEM depths for Hawaii, 2026-12-23](reports/cudem-hawaii-2026-12-23.md) — NOAA CUDEM against GEBCO at nine areas on five islands, and before-and-after studio models.
- [CUDEM depths for Guam, the Northern Marianas and American Samoa, 2026-12-23](reports/cudem-pacific-2026-12-23.md) — the same comparison at eight areas, with a check of the sea level reference.
- [CUDEM depths for Alaska, 2026-12-25](reports/cudem-alaska-2026-12-25.md) — how far NAVD88 sits below sea level in Alaska, the correction, and the archive against chart soundings and original surveys.
- [BlueTopo for all US coasts, 2026-12-22](reports/bluetopo-us-coasts-2026-12-22.md) — the nationwide archive's size and coverage, checks at 21 crops, and why the 2 m base limit stays.
- [BlueTopo trial at Tampa Bay, 2026-12-22](reports/bluetopo-tampa-trial-2026-12-22.md) — BlueTopo built for Tampa Bay, compared with GEBCO, plus a sweep of 16 US coasts.
- [Ocean depths inside the map's sea outline, 2026-12-22](reports/sea-outline-depths-2026-12-22.md) — a fine ocean grid replaces base terrain of any height where the map shows sea, measured at 21 US coasts.
- [Golf course detail spike, 2026-12-05](reports/golf-spike-2026-12-05.md) ([extract](reports/data/golf-spike-extract-20261205.json), [tiles](reports/data/golf-spike-tiles-20261205.json)) — OSM `golf=*` built into a Colorado z10–z14 archive (7.8 MB; about 0.5 GB worldwide) and engraved in the studio: outlines, stippled bunkers, play lines and hole numbers, with the problems a real build must fix.

Airspace data acceptance and physical assembly fixtures: [airspace-validation.md](airspace-validation.md).
