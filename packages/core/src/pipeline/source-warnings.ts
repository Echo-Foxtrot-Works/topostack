import { aviationRequested, aviationSymbolsFillIn } from "./aviation.js";
import { buildingOutlinesEnabled, sourceRequirements } from "./source-requirements.js";
import type { GenerationContext } from "./generation-context.js";

export function addSourceWarnings({ config, source, usesWaterDepth, warnings, aviation }: GenerationContext): void {
  const mapzenZoom = source.terrainSelection?.mapzenZoom;
  if (mapzenZoom && mapzenZoom.used < mapzenZoom.requested && source.terrainSelection?.sources.some(({ id }) => id === "mapzen")) warnings.push({
    code: "TERRAIN_COARSER_ZOOM",
    message: `Higher-detail elevation tiles were empty. This map uses original elevation tiles at zoom ${mapzenZoom.used}.`,
    messageKey: "terrainCoarserZoom",
    params: { zoom: mapzenZoom.used },
  });
  if (source.terrainSourceUnavailable) warnings.push({
    code: "TERRAIN_SOURCE_FALLBACK",
    message: "Higher-resolution terrain is unavailable for this area. The map uses the standard elevation source instead.",
    messageKey: "terrainSourceFallback",
  });
  if ((source.elevationRepairCount ?? 0) > 0) warnings.push({
    code: "ELEVATION_REPAIRED",
    message: "Isolated depth spikes in the elevation data were replaced with estimates from nearby terrain. Review the terrain before cutting.",
    messageKey: "elevationRepaired",
  });
  if (buildingOutlinesEnabled(config) && source.buildingDetail && source.buildingDetail.zoom < 14) warnings.push({
    code: "BUILDING_DETAIL_FALLBACK",
    message: "This map uses generalized building outlines. Some smaller buildings may be missing.",
    messageKey: "buildingDetailFallback",
  });
  const wantsVectorData = sourceRequirements(config).vectors;
  if (source.vectorStatus === "partial" && wantsVectorData) warnings.push({
    code: "VECTOR_DATA_PARTIAL",
    message: "The map detail feature limit was reached, so some roads, trails, water lines, or boundaries may be missing.",
    messageKey: "vectorDataPartial",
  });
  if (source.vectorStatus === "unavailable" && wantsVectorData) warnings.push({
    code: "VECTOR_DATA_UNAVAILABLE",
    message: "Map detail data is unavailable. This project cannot be exported until the map data is restored or those details are disabled.",
    messageKey: "vectorDataUnavailable",
  });
  if (config.showRail && source.railContextIncomplete) warnings.push({
    code: "RAIL_CONTEXT_INCOMPLETE",
    message: "Covered railway data is incomplete. Regenerate, narrow the map area, or turn off Railways.",
    messageKey: "railContextIncomplete",
  });
  if (aviationRequested(config)) {
    if (source.aviationStatus === "partial") warnings.push({
      code: "AVIATION_DATA_PARTIAL",
      message: "The aviation feature limit was reached, so some airspace, airports, navaids, or obstacles may be missing. Narrow the map area or turn off some aviation details.",
      messageKey: "aviationDataPartial",
    });
    if (source.aviationStatus === "unavailable") warnings.push({
      code: "AVIATION_DATA_UNAVAILABLE",
      message: "FAA aviation data is unavailable. This project cannot be exported until the data is restored or aviation details are turned off.",
      messageKey: "aviationDataUnavailable",
    });
    if (source.aviationStatus === "not-covered") warnings.push({
      code: "AVIATION_NOT_COVERED",
      message: "FAA aviation data covers only the United States and its territories, so this area has no aviation detail.",
      messageKey: "aviationNotCovered",
    });
    if (aviationSymbolsFillIn(config.lineStyle) && aviation.lines.some((line) => line.aviationClass === "airport" || line.aviationClass === "navaid" || line.aviationClass === "obstacle")) warnings.push({
      code: "AVIATION_SYMBOLS_FILLED",
      message: "Aviation symbols are less than ten aviation line widths across, so their inner detail engraves solid and airports, navaids and obstacles look alike. Enlarge the symbol size or thin the aviation line width.",
      messageKey: "aviationSymbolsFilled",
    });
  }
  if (sourceRequirements(config).lands) {
    if (source.landsStatus === "partial") warnings.push({
      code: "LANDS_DATA_PARTIAL",
      message: "The public lands feature limit was reached, so some parks, forests, or preserves may be missing. Narrow the map area or turn off some land kinds.",
      messageKey: "landsDataPartial",
    });
    if (source.landsStatus === "unavailable" || source.landsStatus === undefined) warnings.push({
      code: "LANDS_DATA_UNAVAILABLE",
      message: "Public lands data is unavailable. This project cannot be exported until the data is restored or public land paint and boundaries are turned off.",
      messageKey: "landsDataUnavailable",
    });
    if (source.landsStatus === "not-covered") warnings.push({
      code: "LANDS_NOT_COVERED",
      message: "No public land of the selected kinds was found in this area.",
      messageKey: "landsNotCovered",
    });
    if (source.landsSources?.includes("openstreetmap")) warnings.push({
      code: "LANDS_FROM_OPENSTREETMAP",
      message: "This area uses OpenStreetMap for public land. It supplies unnamed national parks, nature reserves (shown as preserves) and military land where mapped.",
      messageKey: "landsFromOpenStreetMap",
    });
  }
  if (sourceRequirements(config).golf) {
    if (source.golfStatus === "partial") warnings.push({
      code: "GOLF_DATA_PARTIAL",
      message: "The golf feature limit was reached, so some fairways, greens or bunkers may be missing. Narrow the map area.",
      messageKey: "golfDataPartial",
    });
    if (source.golfStatus === "unavailable" || source.golfStatus === undefined) warnings.push({
      code: "GOLF_DATA_UNAVAILABLE",
      message: "Golf course data is unavailable. This project cannot be exported until the data is restored or Golf courses is turned off.",
      messageKey: "golfDataUnavailable",
    });
    if (source.golfStatus === "not-covered") warnings.push({
      code: "GOLF_NOT_COVERED",
      message: "The golf course archive does not cover this area yet, so it has no golf detail.",
      messageKey: "golfNotCovered",
    });
  }
  if (source.lakeDataStatus === "unavailable" && usesWaterDepth) warnings.push({
    code: "LAKE_DATA_UNAVAILABLE",
    message: "Lake depth data is unavailable. Disable water depth or regenerate after the service is restored before exporting.",
    messageKey: "lakeDataUnavailable",
  });
  if ((source.bathymetryStatus === "unavailable" || source.bathymetryStatus === "partial") && usesWaterDepth) warnings.push({
    code: "BATHYMETRY_FALLBACK",
    message: "Some surveyed lake-floor data is unavailable. Gaps use existing terrain or modeled basins instead.",
    messageKey: "bathymetryFallback",
  });
}
