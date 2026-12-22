import { AVIATION_DATA_DETAILS, buildingOutlinesEnabled, landClassesNeeded, sourceRequirements, type Point2D, type Polygon2D, type ProjectConfigV1, type SourceBundleV1, type WaterAreaV1 } from "@topostack/core";
import type { SurveyResult } from "$lib/domain/bathymetry";
import type { VectorData } from "$lib/domain/vector-loader";
import { changedProjectKeys, projectPatch } from "$lib/studio/project-patch";

/**
 * Loaders and water helpers, passed in rather than imported, so tests pass
 * fakes without mocking modules. source-preparation.ts passes the real ones.
 */
export interface SourceRefreshDependencies {
  loadVectorMarkings: (bounds: SourceBundleV1["bounds"], zoom: number, config: ProjectConfigV1, signal?: AbortSignal) => Promise<VectorData>;
  loadLakeAreas: (bounds: SourceBundleV1["bounds"], zoom: number, config: ProjectConfigV1, signal?: AbortSignal) => Promise<WaterAreaV1[]>;
  loadSurveyedLakeDepths: (bounds: SourceBundleV1["bounds"], elevation: SourceBundleV1["elevation"], zoom: number, areas: WaterAreaV1[], signal?: AbortSignal, config?: Pick<ProjectConfigV1, "widthMm" | "heightMm" | "userDepthCharts">) => Promise<SurveyResult>;
  applySurveyProvenance: (source: SourceBundleV1, result: SurveyResult) => SourceBundleV1;
  resolveLakeOutlines: (providers: WaterAreaV1[], hydro: WaterAreaV1[], inland: Polygon2D[]) => WaterAreaV1[];
  assembleWater: (source: SourceBundleV1, lakes: WaterAreaV1[], ocean: Polygon2D[], config: ProjectConfigV1) => SourceBundleV1;
  /** Never throws: a failed load comes back as status "unavailable". */
  loadAviation: (bounds: SourceBundleV1["bounds"], zoom: number, config: ProjectConfigV1, signal?: AbortSignal) => Promise<Pick<SourceBundleV1, "aviationMarkings" | "aviationStatus" | "aviationCycle" | "aviationAttribution">>;
  /** Never throws: a failed load comes back without volumes, as status "unavailable". */
  loadAirspace: (bounds: SourceBundleV1["bounds"], zoom: number, config: ProjectConfigV1, signal?: AbortSignal) => Promise<Pick<SourceBundleV1, "airspaceVolumes" | "airspaceStatus" | "airspaceCycle">>;
  /** Never throws: a failed load comes back without areas, as status "unavailable". */
  loadLands: (bounds: SourceBundleV1["bounds"], zoom: number, config: ProjectConfigV1, signal?: AbortSignal) => Promise<Pick<SourceBundleV1, "landAreas" | "landsStatus" | "landsVersion" | "landsSources" | "landsAttribution">>;
  /** Never throws: a failed load comes back without features, as status "unavailable". */
  loadGolf: (bounds: SourceBundleV1["bounds"], zoom: number, config: ProjectConfigV1, signal?: AbortSignal) => Promise<Pick<SourceBundleV1, "golfFeatures" | "golfStatus" | "golfDataset">>;
  /** The whole zoom `loadTerrain` gives the same loaders. */
  dataZoom: (zoom: number) => number;
}

export function resizeSource(source: SourceBundleV1, from: ProjectConfigV1, to: ProjectConfigV1): SourceBundleV1 {
  if (from.widthMm === to.widthMm && from.heightMm === to.heightMm) return source;
  const scaleX = to.widthMm / from.widthMm;
  const scaleY = to.heightMm / from.heightMm;
  const scalePoints = (points: Point2D[]) => points.map((point) => ({ x: point.x * scaleX, y: point.y * scaleY }));
  const scaleArea = (area: WaterAreaV1) => ({ ...area, polygon: { outer: scalePoints(area.polygon.outer), holes: area.polygon.holes.map(scalePoints) } });
  return {
    ...source,
    markings: source.markings.map((marking) => ({ ...marking, points: scalePoints(marking.points) })),
    ...(source.aviationMarkings ? { aviationMarkings: source.aviationMarkings.map((marking) => ({ ...marking, points: scalePoints(marking.points) })) } : {}),
    ...(source.airspaceVolumes ? { airspaceVolumes: source.airspaceVolumes.map((volume) => ({ ...volume, polygons: volume.polygons.map((polygon) => ({ outer: scalePoints(polygon.outer), holes: polygon.holes.map(scalePoints) })) })) } : {}),
    ...(source.landAreas ? { landAreas: source.landAreas.map((area) => ({ ...area, polygons: area.polygons.map((polygon) => ({ outer: scalePoints(polygon.outer), holes: polygon.holes.map(scalePoints) })) })) } : {}),
    ...(source.golfFeatures ? { golfFeatures: source.golfFeatures.map((feature) => ({ ...feature, ...(feature.polygons ? { polygons: feature.polygons.map((polygon) => ({ outer: scalePoints(polygon.outer), holes: polygon.holes.map(scalePoints) })) } : {}), ...(feature.points ? { points: scalePoints(feature.points) } : {}) })) } : {}),
    ...(source.waterAreas ? { waterAreas: source.waterAreas.map(scaleArea) } : {}),
    ...(source.preChartLakeAreas ? { preChartLakeAreas: source.preChartLakeAreas.map(scaleArea) } : {}),
    ...(source.inlandWaterAreas ? { inlandWaterAreas: source.inlandWaterAreas.map((polygon) => ({ outer: scalePoints(polygon.outer), holes: polygon.holes.map(scalePoints) })) } : {}),
    ...(source.waterPatternAreas ? { waterPatternAreas: source.waterPatternAreas.map((polygon) => ({ outer: scalePoints(polygon.outer), holes: polygon.holes.map(scalePoints) })) } : {}),
  };
}

/**
 * Mark source layers stale when an edit enables data the source was not
 * loaded with. `patch` is the difference from the source's own project.
 */
export function markStaleSourceData(source: SourceBundleV1, patch: Partial<ProjectConfigV1>, sourceProject: ProjectConfigV1, nextProject: ProjectConfigV1): SourceBundleV1 {
  if (source.sourceKind !== "real") return source;
  let next = source;
  // Loaded vectors hold only enabled layers, and generation filters by flag, so
  // disabling a layer needs no reload unless a truncated load may now fit more.
  const reloadsLayer = (["showRoads", "showTrails", "showRail", "showBoundaries"] as const).some((key) => key in patch && (patch[key] === true || source.vectorStatus === "partial"));
  // A water paint stencil needs the outlines even with every water drawing off.
  const enablesPaintWater = "paintTemplates" in patch && sourceRequirements(nextProject).water && !sourceRequirements(sourceProject).water;
  const buildings = buildingOutlinesEnabled(nextProject);
  const hadBuildings = buildingOutlinesEnabled(sourceProject);
  // Shorelines, waterway and boundary lines, and footprints are filtered at finished size.
  const sizeFilterChanged = patch.widthMm !== undefined || patch.heightMm !== undefined || patch.minimumFeatureMm !== undefined;
  const needsWater = sourceRequirements(nextProject).water;
  // Both rail and building loaders discard features outside the actual outline.
  const cropChanged = "cropShape" in patch || "customCrop" in patch;
  const reloadBuildings = buildings ? !hadBuildings || cropChanged : hadBuildings && source.vectorStatus === "partial";
  const refilterVectors = (sizeFilterChanged && (needsWater || nextProject.showBoundaries || buildings || nextProject.showRail)) || (cropChanged && nextProject.showRail);
  const changesVectorDetails = refilterVectors || reloadBuildings || reloadsLayer || "showWater" in patch || (patch.showWaterDepth === true && !sourceProject.showWater) || enablesPaintWater;
  if (changesVectorDetails) next = { ...next, vectorStatus: "not-requested" };
  // A later edit can re-enable water while reusing this same source.
  if (sizeFilterChanged || patch.showWaterDepth === true || enablesPaintWater) next = { ...next, lakeDataStatus: "not-requested" };
  const enablesDepthByMode = nextProject.outputMode === "stack" && nextProject.showWaterDepth && sourceProject.outputMode !== "stack";
  if (enablesDepthByMode) next = { ...next, ...(!sourceProject.showWater ? { vectorStatus: "not-requested" as const } : {}), lakeDataStatus: "not-requested" };
  // Loaded aviation holds only the groups enabled then; turning another on
  // reloads, turning one off only filters. A truncated load may fit more now.
  if ("aviation" in patch && AVIATION_DATA_DETAILS.some((detail) => nextProject.aviation?.[detail] && (!sourceProject.aviation?.[detail] || source.aviationStatus === "partial"))) next = { ...next, aviationStatus: "not-requested" };
  // Enabled classes are filtered before the loader's feature limit. Enabling
  // one needs a reload; disabling one can make a partial load complete.
  if ((sizeFilterChanged || "airspaceStack" in patch) && nextProject.airspaceStack) {
    const had = source.airspaceVolumes ? sourceProject.airspaceStack?.classes : undefined;
    const needs = nextProject.airspaceStack.classes;
    const enablesClass = (Object.keys(needs) as Array<keyof typeof needs>).some((key) => needs[key] && !had?.[key]);
    const changesPartial = source.airspaceStatus === "partial" && JSON.stringify(had) !== JSON.stringify(needs);
    if (sizeFilterChanged || enablesClass || changesPartial) next = { ...next, airspaceVolumes: undefined, airspaceStatus: undefined, airspaceCycle: undefined };
  }
  // Loaded land holds only the classes painted or engraved then, filtered before
  // the unit limit. Another class reloads; a partial load may fit more now.
  if ((sizeFilterChanged || "paintTemplates" in patch || "lands" in patch || "outputMode" in patch) && sourceRequirements(nextProject).lands) {
    const had = new Set(source.landAreas ? landClassesNeeded(sourceProject) : []);
    const needs = landClassesNeeded(nextProject);
    // Dropping the final matching unit can change the source from official data to OSM.
    const removedLastMatch = source.landAreas?.length && !source.landAreas.some((area) => needs.includes(area.landClass));
    if (sizeFilterChanged || needs.some((landClass) => !had.has(landClass)) || (needs.length !== had.size && (source.landsStatus === "partial" || removedLastMatch))) {
      next = { ...next, landAreas: undefined, landsStatus: undefined, landsVersion: undefined, landsSources: undefined, landsAttribution: undefined };
    }
  }
  // Golf areas are filtered at finished size.
  if (sizeFilterChanged && source.golfFeatures) next = { ...next, golfFeatures: undefined, golfStatus: undefined, golfDataset: undefined };
  // Using or dropping a depth chart changes which depths a lake carves, so the
  // lake depths are loaded again rather than reused from before the change.
  if ("userDepthCharts" in patch) next = { ...next, bathymetryStatus: undefined };
  return next;
}

export async function refreshRequiredMapData(source: SourceBundleV1, config: ProjectConfigV1, signal: AbortSignal, deps: SourceRefreshDependencies): Promise<SourceBundleV1> {
  if (source.sourceKind !== "real") return source;
  const { loadVectorMarkings, loadLakeAreas, loadSurveyedLakeDepths, applySurveyProvenance, resolveLakeOutlines, assembleWater } = deps;
  const zoom = deps.dataZoom(config.location.zoom);
  const { lakes: usesWaterDepth, vectors: needsVectors, water: usesWaterAreas, aviation: needsAviation, airspace: needsAirspace, lands: needsLands, golf: needsGolf } = sourceRequirements(config);
  let next = source;
  let inland = source.inlandWaterAreas ?? [];
  let ocean = (source.waterAreas ?? []).filter((area) => area.kind === "ocean").map((area) => area.polygon);
  const preparedLakes = (source.waterAreas ?? []).filter((area) => area.kind === "lake");
  // Older stored sources only have the chart-edited polygons. Reload their
  // original outlines before resolving the shore or applying another chart.
  const needsOriginalLakes = !source.preChartLakeAreas && preparedLakes.some((area) => area.bathymetryOrigin === "chart");
  let lakes = source.preChartLakeAreas ?? (needsOriginalLakes ? [] : preparedLakes);
  if (needsOriginalLakes) next = { ...next, lakeDataStatus: "not-requested", bathymetryStatus: undefined };

  if (needsVectors && (source.vectorStatus !== "available" || (buildingOutlinesEnabled(config) && !source.buildingDetail?.release) || (config.showRail && source.railContextIncomplete))) {
    try {
      const vector = await loadVectorMarkings(source.bounds, zoom, config, signal);
      ocean = vector.ocean;
      inland = vector.inland;
      next = {
        ...next,
        markings: vector.markings,
        waterPatternAreas: [...vector.ocean, ...vector.inland],
        inlandWaterAreas: vector.inland,
        railContextIncomplete: vector.railContextIncomplete,
        buildingDetail: vector.buildingDetail,
        vectorStatus: vector.truncated ? "partial" : "available",
      };
    } catch (error) {
      if (signal.aborted) throw error;
      // A retry solely for missing station evidence still has a usable copy
      // of the selected tiles. Keep its other layers if the retry is offline.
      if (source.vectorStatus !== "available") {
        ocean = [];
        inland = [];
        next = {
          ...next,
          markings: next.markings.filter((marking) => marking.kind !== "building" && marking.kind !== "road" && marking.kind !== "trail" && marking.kind !== "water" && marking.kind !== "boundary"),
          waterPatternAreas: [],
          inlandWaterAreas: [],
          vectorStatus: "unavailable",
        };
      }
    }
  }

  if (needsAviation && (source.aviationStatus === undefined || source.aviationStatus === "not-requested" || source.aviationStatus === "unavailable" || source.aviationStatus === "partial")) {
    const aviation = await deps.loadAviation(source.bounds, zoom, config, signal);
    signal.throwIfAborted();
    next = { ...next, ...aviation };
  }

  // An empty list outside FAA coverage is complete. Retry a missing or incomplete load.
  if (needsAirspace && (!source.airspaceVolumes || source.airspaceStatus === "partial" || source.airspaceStatus === "unavailable")) {
    const airspace = await deps.loadAirspace(source.bounds, zoom, config, signal);
    signal.throwIfAborted();
    next = { ...next, ...airspace };
  }

  // Empty areas outside PAD-US are also complete.
  if (needsLands && (!source.landAreas || source.landsStatus === "partial" || source.landsStatus === "unavailable")) {
    const lands = await deps.loadLands(source.bounds, zoom, config, signal);
    signal.throwIfAborted();
    next = { ...next, ...lands };
  }

  // Empty features away from any course are also complete.
  if (needsGolf && (!source.golfFeatures || source.golfStatus === "partial" || source.golfStatus === "unavailable")) {
    const golf = await deps.loadGolf(source.bounds, zoom, config, signal);
    signal.throwIfAborted();
    next = { ...next, ...golf };
  }

  if (usesWaterAreas && next.lakeDataStatus !== "available") {
    try {
      lakes = await loadLakeAreas(source.bounds, zoom, config, signal);
      next = { ...next, lakeDataStatus: "available", bathymetryStatus: undefined };
    } catch (error) {
      if (signal.aborted) throw error;
      lakes = [];
      next = { ...next, lakeDataStatus: "unavailable", bathymetryStatus: undefined };
    }
  }

  if (usesWaterAreas) {
    // Re-resolve from the provider and HydroLAKES outlines against the current
    // inland water; OSM-derived outlines from the last pass are rebuilt, not kept.
    const resolved = resolveLakeOutlines([], lakes.filter((lake) => lake.outlineSource !== "osm"), inland);
    // A lake keeps its id when it takes a more detailed shore, but survey
    // depths were masked to the old one.
    const reshaped = (area: WaterAreaV1) => {
      const before = lakes.find((lake) => lake.id === area.id)?.polygon;
      return !before || (before !== area.polygon && JSON.stringify(before) !== JSON.stringify(area.polygon));
    };
    if (resolved.length !== lakes.length || resolved.some(reshaped)) next = { ...next, bathymetryStatus: undefined };
    if (resolved.length && next.lakeDataStatus !== "available") next = { ...next, lakeDataStatus: "available" };
    lakes = resolved.map((area) => ({ ...area, bathymetry: lakes.find((lake) => lake.id === area.id)?.bathymetry }));
  }

  if (usesWaterDepth && (next.bathymetryStatus === undefined || next.bathymetryStatus === "unavailable" || next.bathymetryStatus === "partial")) {
    const bathymetry = await loadSurveyedLakeDepths(source.bounds, source.elevation, zoom, lakes, signal, config);
    lakes = bathymetry.areas;
    next = applySurveyProvenance(next, bathymetry);
  } else if (!usesWaterDepth) {
    next = applySurveyProvenance(next, { areas: lakes, status: "not-covered", datasetVersions: [], attribution: [] });
  } else if (source.preChartLakeAreas) {
    // The base shore and the selected charts still match the prepared depths.
    lakes = preparedLakes;
  }
  return assembleWater(next, lakes, ocean, config);
}

/** Only the settings that change what `refreshRequiredMapData` loads or assembles. */
function preparationKey(config: ProjectConfigV1): string {
  return JSON.stringify([sourceRequirements(config), config.showWater, config.showRoads, config.showTrails, config.showRail, buildingOutlinesEnabled(config), config.showBoundaries, config.aviation ?? null, config.airspaceStack?.classes ?? null, config.minimumFeatureMm, config.cropShape, config.customCrop, config.widthMm, config.heightMm, config.location.zoom, config.userDepthCharts ?? null]);
}

/**
 * Remembers the last prepared source. Text size, thickness, and similar edits
 * reuse it instead of re-running lake resolution and polygon clipping, and the
 * stable object identity lets the geometry worker skip re-cloning the source.
 */
export class SourcePreparationCache {
  constructor(private readonly deps: SourceRefreshDependencies) {}

  private entry: { input: SourceBundleV1; inputSignature: string; output: SourceBundleV1; key: string } | undefined;

  async prepare(active: SourceBundleV1, sourceProject: ProjectConfigV1, previewProject: ProjectConfigV1, nextProject: ProjectConfigV1, signal: AbortSignal): Promise<SourceBundleV1> {
    const patch = projectPatch(sourceProject, previewProject);
    const key = preparationKey(nextProject);
    // Everything besides `key` that shapes the output for a given input object.
    const inputSignature = JSON.stringify([sourceProject.widthMm, sourceProject.heightMm, sourceProject.minimumFeatureMm, sourceProject.cropShape, sourceProject.customCrop, buildingOutlinesEnabled(sourceProject), sourceProject.showWater, sourceProject.outputMode, ...changedProjectKeys(sourceProject, previewProject).filter((name) => name.startsWith("show") || name === "paintTemplates" || name === "aviation" || name === "airspaceStack" || name === "userDepthCharts").sort(), patch.showWaterDepth ?? null, sourceProject.aviation ?? null, sourceProject.airspaceStack?.classes ?? null]);
    const entry = this.entry;
    if (entry && entry.key === key) {
      if (entry.input === active && entry.inputSignature === inputSignature) return entry.output;
      // A committed prepared source is its own fixed point unless the edit asks for data it lacks.
      if (entry.output === active && markStaleSourceData(active, patch, sourceProject, nextProject) === active) return entry.output;
    }
    const resized = resizeSource(active, sourceProject, previewProject);
    const output = await refreshRequiredMapData(markStaleSourceData(resized, patch, sourceProject, nextProject), nextProject, signal, this.deps);
    if (!signal.aborted) this.entry = { input: active, inputSignature, output, key };
    return output;
  }

  clear(): void { this.entry = undefined; }
}
