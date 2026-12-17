import { describe, expect, it, vi } from "vitest";
import { buildProjectPackage, carveWaterDepth, createSyntheticSource, DEFAULT_PROJECT, generateGeometry, type GeoBounds, type Polygon2D, type SourceBundleV1, type WaterAreaV1 } from "@topostack/core";
import { CHART_BATHYMETRY_SCHEMA, encodeChartDepths, type UserChartBathymetryV1 } from "@topostack/data-contracts/chart-bathymetry";
import { applySurveyProvenance, type SurveyResult } from "$lib/domain/bathymetry";
import { resolveLakeOutlines } from "$lib/domain/lake-outlines";
import { assembleWater } from "$lib/domain/water-assembly";
import { SourcePreparationCache, type SourceRefreshDependencies } from "$lib/studio/source-refresh";
import { artworkToLonLat } from "$lib/domain/tile-math";
import { applyUserCharts, chartsForAreas, chartSpacingM, sampleChartDepths, type LoadedUserChart } from "$lib/domain/user-bathymetry";

const bounds: GeoBounds = { west: -94.08, south: 39.91, east: -94.06, north: 39.93 };
const HASH = "a".repeat(64);

/** A chart whose depth rises west to east, so resampling errors show up as a shifted ramp. */
function rampChart(overrides: Partial<UserChartBathymetryV1> = {}, gridBounds = bounds): UserChartBathymetryV1 {
  const width = 8;
  const height = 8;
  const depths = new Float32Array(width * height);
  for (let row = 0; row < height; row += 1) for (let column = 0; column < width; column += 1) depths[row * width + column] = column;
  return {
    schema: CHART_BATHYMETRY_SCHEMA,
    id: "ramp-lake-chart",
    lake: { name: "Ramp Lake", outline: [[gridBounds.west, gridBounds.south], [gridBounds.east, gridBounds.south], [gridBounds.east, gridBounds.north], [gridBounds.west, gridBounds.south]] },
    georef: { method: "control-points", matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1], rmsM: 1 },
    units: "m",
    labels: { kind: "depth" },
    intervalM: 1,
    contours: [{ depthM: 1, line: [[gridBounds.west, gridBounds.south], [gridBounds.east, gridBounds.north]], closed: false }],
    spots: [],
    grid: { bounds: gridBounds, width, height, method: "harmonic", depthsDm: encodeChartDepths(depths) },
    provenance: { title: "Ramp Lake chart", fileSha256: HASH, tool: "chart-trace@test" },
    license: { attestation: "own-work" },
    ...overrides,
  };
}

const lake = (overrides: Partial<WaterAreaV1> = {}): WaterAreaV1 => ({
  id: "lake-1", kind: "lake", hylakId: 42,
  // Wider than the 10 mm map, so the whole grid is inside this lake and the
  // assertions below are about the chart, not about the pixel mask.
  polygon: { outer: [{ x: -6, y: -6 }, { x: 6, y: -6 }, { x: 6, y: 6 }, { x: -6, y: 6 }], holes: [] },
  ...overrides,
});

const grid = { width: 9, height: 9, values: new Float32Array(81), min: 0, max: 0 };
const surveyed = (areas: WaterAreaV1[]): SurveyResult => ({ areas, status: "available", datasetVersions: ["mn-dnr-lakes-v1"], attribution: [{ name: "Minnesota DNR", url: "https://example.test/mn", license: "State licence" }] });
const loaded = (chart: UserChartBathymetryV1, contentHash = "b".repeat(64)): LoadedUserChart => ({ chart, contentHash });

describe("sampleChartDepths", () => {
  it("keeps the chart's ramp in place across the terrain grid", () => {
    const values = sampleChartDepths(rampChart(), bounds, grid);
    // West edge reads the chart's shallow end, east edge its deep end, and the
    // middle sits between them; rows all read alike, as the chart has no slope.
    expect(values[0]!).toBeCloseTo(0, 5);
    expect(values[8]!).toBeCloseTo(7, 5);
    expect(values[4]!).toBeGreaterThan(3);
    expect(values[4]!).toBeLessThan(4);
    for (let row = 1; row < 9; row += 1) expect(values[row * 9 + 4]!).toBeCloseTo(values[4]!, 4);
  });

  it("leaves terrain outside the chart uncovered", () => {
    // The map shifted half a lake west: its eastern half reads the chart, its western half nothing.
    const shifted = { west: bounds.west - 0.01, south: bounds.south, east: bounds.east - 0.01, north: bounds.north };
    const values = sampleChartDepths(rampChart(), shifted, grid);
    expect(Number.isNaN(values[0]!)).toBe(true);
    expect(values[8]!).toBeCloseTo(3.5, 1);
  });

  it("reports the chart's ground spacing", () => {
    // 0.02 degrees of latitude over 8 rows is about 278 m.
    expect(chartSpacingM(rampChart())).toBeCloseTo(278, 0);
  });
});

describe("applyUserCharts", () => {
  const dimensions = { widthMm: 10, heightMm: 10 };

  it("keeps another lake's survey outage retryable after applying a chart", async () => {
    const second = lake({ id: "other-lake", hylakId: 43 });
    const charts = new Map([["42", loaded(rampChart())]]);
    const initial = await applyUserCharts({ ...surveyed([lake(), second]), status: "unavailable" }, charts, bounds, grid, undefined, dimensions);
    expect(initial.status).toBe("partial");
    expect(initial.areas[0]?.bathymetryOrigin).toBe("chart");
    expect(initial.areas[1]?.bathymetry).toBeUndefined();
    const complete = await applyUserCharts({ ...surveyed([lake()]), status: "unavailable" }, charts, bounds, grid, undefined, dimensions);
    expect(complete.status).toBe("available");
    const recovered = { ...second, bathymetry: { width: 9, height: 9, depthsM: new Float32Array(81).fill(12), sampleSpacingM: 50 } };
    const retry = await applyUserCharts(surveyed([lake(), recovered]), charts, bounds, grid, undefined, dimensions);
    expect(retry.status).toBe("available");
    expect(retry.areas[1]?.bathymetry).toBe(recovered.bathymetry);
  });

  it("replaces a lake's provider depths and records the chart", async () => {
    const provider = new Float32Array(81).fill(99);
    const result = await applyUserCharts(surveyed([lake({ bathymetry: { width: 9, height: 9, depthsM: provider, sampleSpacingM: 50 } })]),
      new Map([["42", loaded(rampChart())]]), bounds, grid, undefined, dimensions);
    const depths = result.areas[0]!.bathymetry!.depthsM;
    expect(result.areas[0]!.bathymetryOrigin).toBe("chart");
    expect(depths[0]!).toBeCloseTo(0, 5);
    expect(depths[8]!).toBeCloseTo(7, 5);
    expect(Array.from(depths).some((depth) => depth === 99)).toBe(false);
    expect(result.datasetVersions).toEqual(["mn-dnr-lakes-v1", "userchart-bbbbbbbb"]);
    // A chart of the maker's own has nobody else to credit.
    expect(result.attribution).toHaveLength(1);
  });

  it("credits a chart traced from a published source", async () => {
    const chart = rampChart({ provenance: { title: "Lake Viking 2019", publisher: "U.S. Geological Survey", sourceUrl: "https://example.test/sheet.pdf", fileSha256: HASH, tool: "chart-trace@test" }, license: { attestation: "public-domain" } });
    const result = await applyUserCharts(surveyed([lake()]), new Map([["42", loaded(chart)]]), bounds, grid, undefined, dimensions);
    expect(result.attribution.at(-1)).toEqual({ name: "Depth chart: Lake Viking 2019", url: "https://example.test/sheet.pdf", license: "U.S. Geological Survey; public-domain" });
  });

  it("names a map-only lake by its chart, which lasts where the map's own numbering does not", async () => {
    const square = [[bounds.west, bounds.south], [bounds.east, bounds.south], [bounds.east, bounds.north], [bounds.west, bounds.north], [bounds.west, bounds.south]] as Array<[number, number]>;
    const chart = rampChart({ id: "pond-chart-0001", lake: { name: "Pond", outline: square } });
    const pond = lake({ id: "osm-lake-3", hylakId: undefined, outlineSource: "osm", polygon: { outer: [{ x: -5, y: -5 }, { x: 5, y: -5 }, { x: 5, y: 5 }, { x: -5, y: 5 }], holes: [] } });
    const result = await applyUserCharts(surveyed([pond]), new Map([["outline:pond-chart-0001", loaded(chart)]]), bounds, grid, undefined, dimensions);
    expect(result.areas[0]).toMatchObject({ id: "osm-lake-3", lakeKey: "outline:pond-chart-0001", bathymetryOrigin: "chart" });
    // HydroLAKES already names its lakes for good.
    const known = await applyUserCharts(surveyed([lake()]), new Map([["42", loaded(rampChart())]]), bounds, grid, undefined, dimensions);
    expect(known.areas[0]!.lakeKey).toBeUndefined();
  });

  it("leaves lakes without a chart, and charts for absent lakes, alone", async () => {
    const other = lake({ id: "lake-2", hylakId: 7 });
    const before = surveyed([other]);
    expect(await applyUserCharts(before, new Map([["42", loaded(rampChart())]]), bounds, grid, undefined, dimensions)).toBe(before);
    const unkeyed = surveyed([lake({ hylakId: undefined })]);
    expect(await applyUserCharts(unkeyed, new Map([["42", loaded(rampChart())]]), bounds, grid, undefined, dimensions)).toBe(unkeyed);
  });

  it("ignores a chart that does not reach this map", async () => {
    const elsewhere = rampChart({}, { west: 10, south: 50, east: 10.02, north: 50.02 });
    const before = surveyed([lake()]);
    expect(await applyUserCharts(before, new Map([["42", loaded(elsewhere)]]), bounds, grid, undefined, dimensions)).toBe(before);
  });

  it("keeps a provider's depths where the chart has none", async () => {
    // A chart covering only the map's western quarter leaves the east surveyed.
    const narrow = rampChart({}, { west: bounds.west, south: bounds.south, east: -94.075, north: bounds.north });
    const provider = new Float32Array(81).fill(99);
    const result = await applyUserCharts(surveyed([lake({ bathymetry: { width: 9, height: 9, depthsM: provider, sampleSpacingM: 50 } })]),
      new Map([["42", loaded(narrow)]]), bounds, grid, undefined, dimensions);
    const depths = result.areas[0]!.bathymetry!.depthsM;
    expect(depths[0]!).not.toBe(99);
    expect(depths[8]!).toBe(99);
  });

  it("carries a lake with no survey at all", async () => {
    const none: SurveyResult = { areas: [lake()], status: "not-covered", datasetVersions: [], attribution: [] };
    const result = await applyUserCharts(none, new Map([["42", loaded(rampChart())]]), bounds, grid, undefined, dimensions);
    expect(result.status).toBe("available");
    expect(result.areas[0]!.bathymetry!.depthsM[8]!).toBeCloseTo(7, 5);
  });

  it("keeps the sculpt band count and full grid maximum when the crop excludes the deepest sample", async () => {
    const chart = rampChart({ sculpt: { seed: 7, complexity: "Simple", slope: 1, variation: 0, bands: 4, maximum: 10, fit: 0, anchors: [] } });
    const cropped = { ...bounds, east: (bounds.west + bounds.east) / 2 };
    const result = await applyUserCharts(surveyed([lake()]), new Map([["42", loaded(chart)]]), cropped, grid, undefined, dimensions);
    const bathymetry = result.areas[0]!.bathymetry!;
    expect(bathymetry).toMatchObject({ contourBands: 4, contourMaxDepthM: 7 });
    expect(Math.max(...bathymetry.depthsM)).toBeLessThan(7);
  });

  it("projects normalized sculpt label positions through the chart bounds into the cropped artwork", async () => {
    const chart = rampChart({ sculpt: {
      seed: 7, complexity: "Simple", slope: 1, variation: 0, bands: 4, maximum: 10, fit: 0, anchors: [],
      labelPositions: { 2: [0.25, 0.3] },
    } });
    const cropped = { ...bounds, east: bounds.west + (bounds.east - bounds.west) / 2 };
    const result = await applyUserCharts(surveyed([lake()]), new Map([["42", loaded(chart)]]), cropped, grid, undefined, dimensions);
    const position = result.areas[0]!.bathymetry!.contourLabelPositions![2]!;
    expect(position.x).toBeCloseTo(0, 8);
    const [lon, lat] = artworkToLonLat(cropped, dimensions.widthMm, dimensions.heightMm)(position);
    expect(lon).toBeCloseTo(bounds.west + 0.25 * (bounds.east - bounds.west), 8);
    expect(lat).toBeCloseTo(bounds.north - 0.3 * (bounds.north - bounds.south), 8);
  });

  it("does nothing without charts", async () => {
    const before = surveyed([lake()]);
    expect(await applyUserCharts(before, new Map(), bounds, grid)).toBe(before);
  });
});

describe("chartsForAreas", () => {
  const dimensions = { widthMm: 100, heightMm: 100 };
  const toLonLat = artworkToLonLat(bounds, dimensions.widthMm, dimensions.heightMm);
  /** A square lake in artwork millimetres, centred on (x, y). */
  const pond = (id: string, x: number, y: number, half: number, overrides: Partial<WaterAreaV1> = {}): WaterAreaV1 => ({
    id, kind: "lake", outlineSource: "osm",
    polygon: { outer: [{ x: x - half, y: y - half }, { x: x + half, y: y - half }, { x: x + half, y: y + half }, { x: x - half, y: y + half }], holes: [] },
    ...overrides,
  });
  const charted = (area: WaterAreaV1, id = "pond-chart-0001"): LoadedUserChart => {
    const outline = area.polygon.outer.map(toLonLat);
    return { chart: rampChart({ id, lake: { name: "Pond", outline: [...outline, outline[0]!] } }), contentHash: HASH };
  };

  it("finds the lake an outline-keyed chart was traced for among lakes with no HydroLAKES id", () => {
    const west = pond("osm-lake-0", -25, 0, 10);
    const east = pond("osm-lake-1", 25, 0, 10);
    const chosen = chartsForAreas([west, east], new Map([["outline:pond-chart-0001", charted(east)]]), bounds, dimensions);
    expect([...chosen.keys()]).toEqual(["osm-lake-1"]);
  });

  it("matches separate shores of an uncataloged design and leaves other ponds alone", () => {
    const west = pond("west", -25, 0, 8), east = pond("east", 25, 0, 8);
    const design = charted(west);
    design.chart.lake.parts = [east.polygon.outer.map(toLonLat)];
    const chosen = chartsForAreas([west, pond("neighbor", 0, 0, 8), east],
      new Map([["outline:pond-chart-0001", design]]), bounds, dimensions);
    expect([...chosen.keys()]).toEqual(["west", "east"]);
  });

  it("matches a lake the map area cuts off, by the part inside the map", () => {
    // The chart covers a lake twice the map's height; the map holds its middle.
    const whole = pond("osm-lake-0", 0, 0, 90);
    const inMap = pond("osm-lake-0", 0, 0, 50, { clipped: true });
    const loaded = { chart: rampChart({ id: "big-chart-0001", lake: { name: "Big", outline: whole.polygon.outer.map((point) => [bounds.west + (bounds.east - bounds.west) * (point.x / 100 + 0.5), bounds.north - (bounds.north - bounds.south) * (point.y / 100 + 0.5)] as [number, number]) } }), contentHash: HASH };
    expect(chartsForAreas([inMap], new Map([["outline:big-chart-0001", loaded]]), bounds, dimensions).has("osm-lake-0")).toBe(true);
  });

  it("leaves a lake alone when the outlines barely overlap, and keeps HydroLAKES charts first", () => {
    const pondArea = pond("osm-lake-0", 0, 0, 10);
    const elsewhere = pond("osm-lake-9", 30, 30, 10);
    expect(chartsForAreas([pondArea], new Map([["outline:pond-chart-0001", charted(elsewhere)]]), bounds, dimensions).size).toBe(0);
    const known = pond("lake-42-0", 0, 0, 10, { hylakId: 42, outlineSource: undefined });
    const byId = charted(known, "known-chart-0001");
    const chosen = chartsForAreas([known], new Map([["42", byId], ["outline:pond-chart-0001", charted(known)]]), bounds, dimensions);
    expect(chosen.get("lake-42-0")).toBe(byId);
    // Without the map's size there is no placing an outline, so only ids match.
    expect(chartsForAreas([pondArea], new Map([["outline:pond-chart-0001", charted(pondArea)]]), bounds).size).toBe(0);
  });
});

it("preserves chart islands as terrain polygon holes even when the provider omitted them", async () => {
  const chart = rampChart();
  chart.lake.islands = [[[-94.074,39.916],[-94.066,39.916],[-94.066,39.924],[-94.074,39.924]]];
  const sampled = sampleChartDepths(chart, bounds, grid);
  expect(Number.isNaN(sampled[40]!)).toBe(true);
  const result = await applyUserCharts(surveyed([lake()]), new Map([["42",loaded(chart)]]), bounds, grid, undefined, {widthMm:10,heightMm:10});
  expect(result.areas[0]!.polygon.holes).toHaveLength(1);
  expect(result.areas[0]!.polygon.holes[0]!.length).toBeGreaterThanOrEqual(4);
});

it("keeps reviewed land through shoreline assembly and restores the original basin and credits after chart removal", async () => {
  const project = { ...DEFAULT_PROJECT, widthMm: 100, heightMm: 100, showWaterDepth: true, showWater: true, waterDepthExaggeration: 1 };
  const chart = rampChart();
  chart.provenance.sourceUrl = "https://example.test/chart";
  const toLonLat = artworkToLonLat(bounds, project.widthMm, project.heightMm);
  const island = [{ x: -7, y: -7 }, { x: 7, y: -7 }, { x: 7, y: 7 }, { x: -7, y: 7 }];
  chart.lake.islands = [island.map(toLonLat)];
  chart.grid.depthsDm = encodeChartDepths(new Float32Array(64).fill(25));
  const chartedProject = { ...project, userDepthCharts: { "42": { id: chart.id, contentHash: HASH } } };
  const circle = (count: number): Polygon2D => ({
    outer: Array.from({ length: count }, (_, index) => {
      const angle = 2 * Math.PI * index / count;
      return { x: 36 * Math.cos(angle), y: 36 * Math.sin(angle) };
    }), holes: [],
  });
  const hydro = lake({ polygon: circle(24), maxDepthM: 30 });
  const osm = circle(80);
  const vector = { markings: [], inland: [osm], ocean: [{ outer: island, holes: [] }], truncated: false };
  const elevation = { width: 41, height: 41, min: 100, max: 100, values: new Float32Array(41 ** 2).fill(100) };
  const empty: SourceBundleV1 = { ...createSyntheticSource(project, 41), bounds, elevation, sourceKind: "real", lakeDataStatus: "not-requested", vectorStatus: "not-requested", markings: [], waterAreas: [] };
  const deps: SourceRefreshDependencies = {
    loadVectorMarkings: async () => vector,
    loadLakeAreas: vi.fn(async () => [hydro]),
    loadLakeDepths: async (bounds, elevation, _zoom, areas, signal, config) =>
      applyUserCharts({ areas, status: "not-covered", datasetVersions: [], attribution: [] },
        config?.userDepthCharts ? new Map([["42", loaded(chart, HASH)]]) : new Map(), bounds, elevation, signal, config),
    resolveLakeOutlines, assembleWater, applySurveyProvenance,
    loadAirspace: async () => ({}), loadLands: async () => ({}), loadGolf: async () => ({}),
    loadAviation: async () => ({ aviationStatus: "not-requested" }), dataZoom: Math.round,
  };
  const cache = new SourcePreparationCache(deps);
  const signal = new AbortController().signal;
  const carve = (source: SourceBundleV1) => carveWaterDepth(elevation, project, source.waterAreas!, 1000);
  const center = 20 * 41 + 20;
  const charted = await cache.prepare(empty, project, chartedProject, chartedProject, signal);
  expect(charted.preChartLakeAreas?.[0]?.polygon).toBe(osm);
  const shore = charted.waterAreas![0]!.polygon;
  expect(shore.holes).toHaveLength(1);
  expect(charted.waterPatternAreas).toEqual([shore]);
  expect(charted.markings).toContainEqual(expect.objectContaining({ points: shore.holes[0] }));
  expect(carve(charted).grid.values[center]).toBe(100);
  expect(carve(charted).grid.values[center + 6]).toBe(75);
  expect(charted.datasetVersion).toContain("userchart-aaaaaaaa");
  expect(charted.attribution).toContainEqual(expect.objectContaining({ url: chart.provenance.sourceUrl }));

  // A fresh cache on reopening must retain the reviewed result even when it
  // resolves the stored source's original shores again.
  const reopened = await new SourcePreparationCache(deps).prepare(charted, chartedProject, chartedProject, chartedProject, signal);
  expect(reopened.waterAreas).toEqual(charted.waterAreas);
  const retried = await cache.prepare({ ...charted, bathymetryStatus: "partial" }, chartedProject, chartedProject, chartedProject, signal);
  expect(retried.waterAreas).toEqual(charted.waterAreas);
  expect(retried.datasetVersion).toBe(charted.datasetVersion);
  expect(retried.attribution).toEqual(charted.attribution);
  const refreshed = await cache.prepare(charted, chartedProject, project, project, signal);
  expect(deps.loadLakeAreas).toHaveBeenCalledTimes(1);
  const fresh = await cache.prepare(empty, project, project, project, signal);
  expect(refreshed.waterAreas).toEqual(fresh.waterAreas);
  expect(carve(refreshed).grid.values).toEqual(carve(fresh).grid.values);
  expect(carve(refreshed).grid.values[center]).toBe(70);
  expect(refreshed.waterAreas?.[0]?.bathymetryOrigin).toBeUndefined();
  expect(refreshed.datasetVersion).toBe(fresh.datasetVersion);
  expect(refreshed.attribution).toEqual(fresh.attribution);
  const file = buildProjectPackage(generateGeometry(project, refreshed), project).files.find(file => file.filename.endsWith("-project.json"))!;
  expect(await file.blob.text()).not.toMatch(/userchart-aaaaaaaa|Ramp Lake chart/);

  // Sources saved before pre-chart outlines were retained can recover on refresh.
  const legacy = await cache.prepare({ ...charted, preChartLakeAreas: undefined }, chartedProject, project, project, signal);
  expect(legacy.waterAreas).toEqual(fresh.waterAreas);
});
