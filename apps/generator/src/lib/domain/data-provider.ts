import { resolveLakeOutlines } from "$lib/domain/lake-outlines";
import { apiBase } from "$lib/domain/api-base";
import { boundsForProject, groundWidthMFor, landClassesNeeded, OUTLINE_CHART_KEY_PREFIX, sourceRequirements, createSyntheticSource, type AirspaceVolumeV1, type LandAreaV1, type AviationStatus, type GeoBounds, type GolfFeatureV1, type MarkingFeature, type ProjectConfigV1, type SourceBundleV1, type WaterAreaV1 } from "@topostack/core";
import { MAP_DATA_ATTRIBUTION } from "$lib/domain/map-attribution";
import { loadLakeBathymetry, applySurveyProvenance, type SurveyResult } from "$lib/domain/bathymetry";
import { dataZoom } from "$lib/domain/tile-math";
import { assembleWater } from "$lib/domain/water-assembly";
import { loadElevation } from "$lib/domain/elevation-loader";
import { loadLakeAreas } from "$lib/domain/lake-area-loader";
import { loadVectorMarkings } from "$lib/domain/vector-loader";

/**
 * FAA aviation detail for the crop. The loader is imported only here, on
 * demand, so projects without aviation never download it.
 */
export async function loadAviation(bounds: GeoBounds, zoom: number, config: ProjectConfigV1, signal?: AbortSignal): Promise<Pick<SourceBundleV1, "aviationMarkings" | "aviationCycle" | "aviationAttribution"> & { aviationStatus: AviationStatus }> {
  try {
    const { loadAviationMarkings } = await import("$lib/domain/aviation-provider");
    const { markings, status, cycle, attribution } = await loadAviationMarkings(bounds, zoom, config, signal);
    return { aviationMarkings: markings, aviationStatus: status, ...(cycle ? { aviationCycle: cycle } : {}), aviationAttribution: attribution };
  } catch (error) {
    if (signal?.aborted) throw error;
    return { aviationMarkings: [], aviationStatus: "unavailable", aviationAttribution: [] };
  }
}

/**
 * Airspace sectors as volumes, for models that build airspace in acrylic.
 * Imported on demand like aviation. Outside FAA coverage the volumes are empty;
 * when loading fails they stay absent, so generation can tell "not loaded"
 * from "no airspace here".
 */
export async function loadAirspace(bounds: GeoBounds, zoom: number, config: ProjectConfigV1, signal?: AbortSignal): Promise<Pick<SourceBundleV1, "airspaceVolumes" | "airspaceStatus" | "airspaceCycle">> {
  const settings = config.airspaceStack;
  if (!settings) return {};
  try {
    const { loadAirspaceVolumes } = await import("$lib/domain/airspace-volumes");
    const { classes } = settings;
    const { volumes, status, cycle } = await loadAirspaceVolumes(bounds, zoom, config, { classes: classes.B || classes.C || classes.D, specialUse: classes.specialUse, classFilter: { B: classes.B, C: classes.C, D: classes.D } }, signal);
    return { airspaceVolumes: volumes, airspaceStatus: status, ...(cycle ? { airspaceCycle: cycle } : {}) };
  } catch (error) {
    if (signal?.aborted) throw error;
    return { airspaceStatus: "unavailable" };
  }
}

/**
 * Public land units for the land paint stencils and boundaries the project asks for.
 * Imported on demand like aviation. Outside PAD-US coverage the areas are
 * empty; when loading fails they stay absent and the status says so, which
 * blocks export.
 * @public Also passed to the refresh cache by source-preparation.ts, which App.svelte imports lazily.
 */
export async function loadLands(bounds: GeoBounds, zoom: number, config: ProjectConfigV1, signal?: AbortSignal): Promise<Pick<SourceBundleV1, "landAreas" | "landsStatus" | "landsVersion" | "landsSources" | "landsAttribution">> {
  const classes = landClassesNeeded(config);
  try {
    const { loadLandAreas } = await import("$lib/domain/lands-provider");
    const { areas, status, sources, version, attribution } = await loadLandAreas(bounds, zoom, config, classes, signal);
    return { landAreas: areas, landsStatus: status, ...(sources?.length ? { landsSources: sources } : {}), ...(version ? { landsVersion: version } : {}), landsAttribution: attribution };
  } catch (error) {
    if (signal?.aborted) throw error;
    return { landsStatus: "unavailable" };
  }
}

/**
 * Golf course detail for the golf lines the project asks for. Imported on
 * demand like public lands; when loading fails the features stay absent and
 * the status says so.
 * @public Also passed to the refresh cache by source-preparation.ts, which App.svelte imports lazily.
 */
export async function loadGolf(bounds: GeoBounds, zoom: number, config: ProjectConfigV1, signal?: AbortSignal): Promise<Pick<SourceBundleV1, "golfFeatures" | "golfStatus" | "golfDataset">> {
  try {
    const { loadGolfFeatures } = await import("$lib/domain/golf-provider");
    const { features, status, dataset } = await loadGolfFeatures(bounds, zoom, config, signal);
    return { golfFeatures: features, golfStatus: status, ...(dataset ? { golfDataset: dataset } : {}) };
  } catch (error) {
    if (signal?.aborted) throw error;
    return { golfStatus: "unavailable" };
  }
}

/**
 * Add the maker's charts, using survey providers first for a depth stack.
 * Flat artwork loads the applied charts directly from this browser.
 */
export async function loadLakeDepths(bounds: GeoBounds, elevation: SourceBundleV1["elevation"], zoom: number, areas: WaterAreaV1[], signal?: AbortSignal, config?: Pick<ProjectConfigV1, "widthMm" | "heightMm" | "userDepthCharts"> & { includeSurveys?: boolean }): Promise<SurveyResult & { missingCharts?: string[] }> {
  const result: SurveyResult = config?.includeSurveys === false
    ? { areas: areas.map(area => ({ ...area, bathymetry: undefined })), status: "not-covered", datasetVersions: [], attribution: [] }
    : await loadLakeBathymetry(apiBase(), bounds, elevation, zoom, areas, signal, config);
  if (!config?.userDepthCharts || !Object.keys(config.userDepthCharts).length) return result;
  const { loadUserCharts } = await import("$lib/storage/user-charts");
  const { applyUserCharts } = await import("$lib/domain/user-bathymetry");
  const charts = await loadUserCharts(config.userDepthCharts);
  // A chart the project uses but this browser does not hold (a shared link, a
  // project opened on another machine) must be said, not silently replaced.
  const missing = areas.filter((area) => area.hylakId !== undefined && config.userDepthCharts![String(area.hylakId)] && !charts.has(String(area.hylakId))).map((area) => area.name ?? "a lake in this map");
  // A chart keyed by outline names no lake, so while it is missing there is no
  // telling which lake it was for; say so when this map has such lakes at all.
  const outlineMissing = Object.keys(config.userDepthCharts).some((key) => key.startsWith(OUTLINE_CHART_KEY_PREFIX) && !charts.has(key));
  if (outlineMissing && areas.some((area) => area.kind === "lake" && area.hylakId === undefined)) missing.push("a lake HydroLAKES does not list");
  const applied = await applyUserCharts(result, charts, bounds, elevation, signal, config);
  return missing.length ? { ...applied, missingCharts: [...new Set(missing)] } : applied;
}

export interface TerrainLoadResult {
  source: SourceBundleV1;
  /** True when elevation could not be loaded and deterministic sample terrain was substituted. */
  fallback: boolean;
  /** The underlying elevation failure behind a fallback, for the status line and warning. */
  fallbackReason?: string;
  /** Lake/ocean assembly failed after real elevation loaded; the terrain is kept without water adjustment. */
  waterWarning?: string;
  /** Lakes whose depth chart the project uses but this browser does not hold. */
  missingCharts?: string[];
}

const errorMessage = (error: unknown, fallback: string) => error instanceof Error && error.message.trim() ? error.message : fallback;

export type TerrainLoadStage = "fetching" | "preparing";

export async function loadTerrain(config: ProjectConfigV1, signal?: AbortSignal, onStage?: (stage: TerrainLoadStage) => void): Promise<TerrainLoadResult> {
  signal?.throwIfAborted();
  onStage?.("fetching");
  const bounds = boundsForProject(config);
  // Compiled only into the Playwright build (vite build --mode e2e) so browser
  // generation/export stays deterministic and cannot accidentally depend on an
  // external map service. The mode guard keeps a leaked VITE_E2E env var from
  // defeating the fabrication export policy in a production build.
  // Reviewed-chart E2E tests supply local terrain and archive responses so a
  // downloaded cut exercises lake selection, resampling and water assembly.
  if (import.meta.env.VITE_E2E === "1" && (import.meta.env.DEV || import.meta.env.MODE !== "production") && !config.userDepthCharts) {
    signal?.throwIfAborted();
    onStage?.("preparing");
    const fixture = createSyntheticSource({ ...config, location: { ...config.location, bounds } }, 32);
    const aviation = sourceRequirements(config).aviation ? { aviationMarkings: e2eAviationFixture(config), aviationStatus: "available" as const, aviationCycle: "2026-01-01" } : {};
    const airspace = sourceRequirements(config).airspace ? { airspaceVolumes: e2eAirspaceFixture(fixture), airspaceStatus: "available" as const, airspaceCycle: "2026-01-01" } : {};
    const lands = sourceRequirements(config).lands ? { landAreas: e2eLandsFixture(config), landsStatus: "available" as const, landsVersion: "4.1", landsSources: ["padus" as const] } : {};
    const golf = sourceRequirements(config).golf ? { golfFeatures: e2eGolfFixture(config), golfStatus: "available" as const, golfDataset: "golf-2026-01-01-v1" } : {};
    return { fallback: false, source: { ...fixture, sourceKind: "real", datasetVersion: "topostack-browser-e2e-v1", vectorStatus: "available", ...aviation, ...airspace, ...lands, ...golf } };
  }
  const zoom = dataZoom(config.location.zoom);
  const userSignal = signal;
  const operation = new AbortController();
  signal = userSignal ? AbortSignal.any([userSignal, operation.signal]) : operation.signal;
  try {
    // Ocean polygons are how geometry separates bathymetry from land relief,
    // so depth modeling needs vectors even when shoreline scoring is hidden.
    const { lakes: usesWaterDepth, charts: usesCharts, vectors: vectorRequested, water: usesWaterAreas, aviation: aviationRequested, airspace: airspaceRequested, lands: landsRequested, golf: golfRequested } = sourceRequirements(config);
    const needsLakeDepths = usesWaterDepth || usesCharts;
    let loaded;
    try {
      // Choose elevation detail from the crop, independently of the camera zoom.
      // Coarse upstream tiles can contain shoreline spikes absent from finer
      // levels (for example Lake Granby at z10). Start at the service maximum,
      // downshift to the tile budget, then resample to the bounded project grid.
      loaded = await Promise.all([
        loadElevation(bounds, 15, signal),
        vectorRequested
          ? loadVectorMarkings(bounds, zoom, config, signal)
            .then((vectorData) => ({ ...vectorData, status: vectorData.truncated ? "partial" as const : "available" as const }))
            .catch((error) => {
              if (signal?.aborted) throw error;
              return { markings: [], inland: [], ocean: [], truncated: false, status: "unavailable" as const };
            })
          : Promise.resolve({ markings: [], inland: [], ocean: [], truncated: false, status: "not-requested" as const }),
        usesWaterAreas
          ? loadLakeAreas(bounds, zoom, config, signal)
            .then((areas) => ({ areas, status: "available" as const }))
            .catch((error) => {
              if (signal?.aborted) throw error;
              return { areas: [] as WaterAreaV1[], status: "unavailable" as const };
            })
          : Promise.resolve({ areas: [] as WaterAreaV1[], status: "not-requested" as const }),
        aviationRequested ? loadAviation(bounds, zoom, config, signal) : Promise.resolve(undefined),
        airspaceRequested ? loadAirspace(bounds, zoom, config, signal) : Promise.resolve(undefined),
        landsRequested ? loadLands(bounds, zoom, config, signal) : Promise.resolve(undefined),
        golfRequested ? loadGolf(bounds, zoom, config, signal) : Promise.resolve(undefined),
      ]);
    } catch (error) {
      if (userSignal?.aborted) throw error;
      // Elevation is the one input fabrication cannot do without. Keep the
      // editor usable with sample terrain, but say why real data is missing.
      onStage?.("preparing");
      const source = createSyntheticSource({ ...config, location: { ...config.location, bounds } });
      return {
        source: { ...source, vectorStatus: vectorRequested ? "unavailable" : "not-requested", lakeDataStatus: needsLakeDepths ? "unavailable" : "not-requested", ...(aviationRequested ? { aviationMarkings: [], aviationStatus: "unavailable" as const } : {}), ...(airspaceRequested ? { airspaceStatus: "unavailable" as const } : {}), ...(landsRequested ? { landsStatus: "unavailable" as const } : {}), ...(golfRequested ? { golfStatus: "unavailable" as const } : {}) },
        fallback: true,
        fallbackReason: errorMessage(error, "The terrain service could not be reached."),
      };
    }
    signal.throwIfAborted();
    onStage?.("preparing");
    const [{ elevation, elevationRepairCount, imagerySources, datasetVersion, terrainAttribution, terrainSourceUnavailable, terrainSelection }, vector, lakes, aviation, airspace, lands, golf] = loaded;
    const base: SourceBundleV1 = { schemaVersion: 1, elevation, elevationRepairCount, terrainSourceUnavailable, terrainSelection, markings: vector.markings, waterPatternAreas: [...vector.ocean, ...vector.inland], inlandWaterAreas: vector.inland, vectorStatus: vector.status, ...("buildingDetail" in vector ? { buildingDetail: vector.buildingDetail } : {}), ...("railContextIncomplete" in vector && vector.railContextIncomplete ? { railContextIncomplete: true } : {}), lakeDataStatus: lakes.status, ...aviation, ...airspace, ...lands, ...golf, datasetVersion, sourceKind: "real", bounds, imagerySources, resolutionM: groundWidthMFor(bounds) / elevation.width, attribution: [...MAP_DATA_ATTRIBUTION, ...terrainAttribution] };
    try {
      const areas = resolveLakeOutlines([], lakes.areas, usesWaterAreas ? vector.inland : []);
      const bathymetry = needsLakeDepths
        ? await loadLakeDepths(bounds, elevation, zoom, areas, signal, { ...config, includeSurveys: usesWaterDepth })
        : { areas, status: "not-covered" as const, datasetVersions: [], attribution: [] };
      const source = applySurveyProvenance({ ...base, lakeDataStatus: bathymetry.areas.length ? "available" : lakes.status }, bathymetry);
      return { fallback: false, source: assembleWater(source, bathymetry.areas, vector.ocean, config), ...("missingCharts" in bathymetry && bathymetry.missingCharts ? { missingCharts: bathymetry.missingCharts } : {}) };
    } catch (error) {
      if (userSignal?.aborted) throw error;
      // Water assembly is an enhancement over good elevation; never trade real
      // terrain for sample terrain because a lake outline failed to clip.
      const requested = usesWaterAreas;
      return {
        fallback: false,
        waterWarning: errorMessage(error, "Water outlines could not be assembled."),
        source: { ...base, waterAreas: vector.ocean.map((polygon, index) => ({ id: `ocean-${index}`, kind: "ocean" as const, polygon })), lakeDataStatus: requested ? "unavailable" : lakes.status, ...(needsLakeDepths ? { bathymetryStatus: "unavailable" as const } : {}) },
      };
    }
  } finally {
    operation.abort();
  }
}

/** A park inside a national forest for the Playwright build, which never reaches the map API. */
function e2eLandsFixture(config: ProjectConfigV1): LandAreaV1[] {
  const square = (half: number) => [{ x: -half, y: -half }, { x: half, y: -half }, { x: half, y: half }, { x: -half, y: half }, { x: -half, y: -half }];
  const half = Math.min(config.widthMm, config.heightMm) / 2;
  return [
    { unit: "national-forest:E2E National Forest", landClass: "national-forest", name: "E2E National Forest", polygons: [{ outer: square(half), holes: [] }] },
    { unit: "national-park:E2E National Park", landClass: "national-park", name: "E2E National Park", polygons: [{ outer: square(half * 0.4), holes: [] }] },
  ];
}

/** One hole for the Playwright build: fairway, green with its pin, a tee, a bunker, the play line and its number. */
function e2eGolfFixture(config: ProjectConfigV1): GolfFeatureV1[] {
  const unit = Math.min(config.widthMm, config.heightMm) / 10;
  const box = (x: number, y: number, half: number) => [{ x: x - half, y: y - half }, { x: x + half, y: y - half }, { x: x + half, y: y + half }, { x: x - half, y: y + half }, { x: x - half, y: y - half }];
  return [
    { id: "w1", kind: "fairway", polygons: [{ outer: [{ x: -3 * unit, y: -unit }, { x: 3 * unit, y: -unit }, { x: 3 * unit, y: unit }, { x: -3 * unit, y: unit }, { x: -3 * unit, y: -unit }], holes: [] }] },
    { id: "w2", kind: "green", polygons: [{ outer: box(3.5 * unit, 0, unit * 0.6), holes: [] }] },
    { id: "w3", kind: "tee", polygons: [{ outer: box(-3.5 * unit, 0, unit * 0.3), holes: [] }] },
    { id: "w4", kind: "bunker", polygons: [{ outer: box(2 * unit, 1.5 * unit, unit * 0.4), holes: [] }] },
    { id: "w5-0", kind: "hole", points: [{ x: -3.5 * unit, y: 0 }, { x: 3.5 * unit, y: 0 }] },
    { id: "w5-number", kind: "hole-number", ref: "1", bearingDeg: 90, points: [{ x: -3.5 * unit, y: 0 }] },
    { id: "n6", kind: "pin", points: [{ x: 3.5 * unit, y: 0 }] },
  ];
}

/** A Class B ring, a runway and an airport for the Playwright build, which never reaches the map API. */
/** A small Class B over the e2e terrain: a core from the surface and a shelf around it, both clear of the ground. */
function e2eAirspaceFixture(source: SourceBundleV1): AirspaceVolumeV1[] {
  const topFt = Math.round(source.elevation.max / 0.3048);
  const square = (half: number) => [{ x: -half, y: -half }, { x: half, y: -half }, { x: half, y: half }, { x: -half, y: half }, { x: -half, y: -half }];
  return [
    { id: "e2e-core", aviationClass: "class-b", name: "E2E CLASS B", floor: { ref: "sfc", ft: 0 }, ceiling: { ref: "msl", ft: topFt + 4_000 }, polygons: [{ outer: square(30), holes: [] }] },
    { id: "e2e-shelf", aviationClass: "class-b", name: "E2E CLASS B", floor: { ref: "msl", ft: topFt + 1_500 }, ceiling: { ref: "msl", ft: topFt + 4_000 }, polygons: [{ outer: square(70), holes: [[...square(30)].reverse()] }] },
  ];
}

function e2eAviationFixture(config: ProjectConfigV1): MarkingFeature[] {
  const half = Math.min(config.widthMm, config.heightMm) * 0.3;
  return [
    { id: "e2e-class-b", kind: "aviation", operation: "engrave", aviationClass: "class-b", label: "E2E CLASS B", points: [{ x: -half, y: -half }, { x: half, y: -half }, { x: half, y: half }, { x: -half, y: half }, { x: -half, y: -half }] },
    { id: "e2e-runway", kind: "aviation", operation: "engrave", aviationClass: "runway", label: "9/27", widthM: 45, points: [{ x: -half / 2, y: 0 }, { x: half / 2, y: 0 }] },
    { id: "e2e-airport", kind: "aviation", operation: "engrave", aviationClass: "airport", aviationSymbol: "airport-pattern", aviationDetail: { towered: true, beacon: true, runways: [[{ x: -1, y: 0 }, { x: 1, y: 0 }], [{ x: -0.6, y: -0.6 }, { x: 0.6, y: 0.6 }]] }, label: "E2E", points: [{ x: 0, y: half / 2 }] },
  ];
}
