import { aviationRequested } from "./aviation.js";
import { landLinesRequested } from "./lands.js";
import { golfRequested } from "./golf.js";
import { BUILDING_MIN_ZOOM, LAND_CLASSES, type LandClass, type ProjectConfigV1 } from "../types.js";

/** The land classes a project needs loaded: those it paints (layered models only) and those it engraves. */
export function landClassesNeeded(config: Pick<ProjectConfigV1, "outputMode" | "paintTemplates" | "lands">): LandClass[] {
  const painted = config.outputMode === "stack" ? config.paintTemplates.filter((kind): kind is LandClass => (LAND_CLASSES as readonly string[]).includes(kind)) : [];
  return [...new Set([...painted, ...(config.lands?.boundaries ?? [])])];
}

/** Building footprints are legible at neighbourhood scale. Keep the preference when zooming out. */
export function buildingOutlinesEnabled(config: ProjectConfigV1): boolean {
  return config.showBuildings && config.location.zoom >= BUILDING_MIN_ZOOM;
}

/** Source capabilities required by both generation and fabrication exports. */
export function sourceRequirements(config: ProjectConfigV1): { vectors: boolean; lakes: boolean; charts: boolean; water: boolean; aviation: boolean; airspace: boolean; lands: boolean; golf: boolean } {
  const lakes = config.outputMode === "stack" && (config.manualLayers
    ? config.manualLayers.floor || config.manualLayers.water > 0
    : config.showWaterDepth);
  const charts = (lakes || config.showWater) && Object.keys(config.userDepthCharts ?? {}).length > 0;
  // Water outlines are wanted for drawing, for carving, or for windowing a
  // paint stencil - any of which needs the vector water layer fetched.
  const water = config.showWater || lakes || (config.outputMode === "stack" && config.paintTemplates.includes("water"));
  return {
    vectors: config.showRoads || config.showTrails || config.showRail || buildingOutlinesEnabled(config) || water || config.showBoundaries, lakes, charts, water, aviation: aviationRequested(config),
    // Airspace volumes for building airspace in acrylic, a layered-model feature.
    airspace: config.outputMode === "stack" && Boolean(config.airspaceStack),
    // Public land outlines for windowing a paint stencil (layered models) or engraving boundaries.
    lands: landClassesNeeded(config).length > 0 && (config.outputMode === "stack" || landLinesRequested(config)),
    golf: golfRequested(config),
  };
}
