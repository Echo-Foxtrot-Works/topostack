import { depthChartLakeKey, generateGeometry, latToWorldY, projectFonts } from "@topostack/core";
import type { StudioContext } from "$lib/studio/studio-context";
import { ensureFonts } from "$lib/domain/fonts";
import { applyUserCharts, chartsForAreas } from "$lib/domain/user-bathymetry";
import type { SculptSession } from "./sculpt-session.svelte";

export function cuts(studio: StudioContext) {
  const { stackPlan, geometry, project } = studio;
  const limit = project.manualLayers ? stackPlan.depthLayerCount : (project.waterDepthLayerLimit ?? 100);
  const exaggeration = project.waterDepthExaggeration;
  if (project.outputMode === "engraving" || !exaggeration || !project.showWaterDepth) return [];
  const shore = geometry.layers[stackPlan.depthLayerCount]?.elevationM;
  return Array.from({ length: Math.min(100, limit) }, (_, i) => {
    const bottom = geometry.layers[stackPlan.depthLayerCount - i - 1]?.elevationM;
    return (
      (project.manualLayers && shore !== undefined && bottom !== undefined
        ? shore - bottom
        : (i + 1) * stackPlan.metersPerLayer) / exaggeration
    );
  }).filter((n) => n > 0 && n <= 1500);
}
export function fitDepth(s: SculptSession, studio: StudioContext) {
  if (!s.design.fit || !studio.project.showWaterDepth || studio.project.outputMode === "engraving") return 0;
  const levels = cuts(studio),
    target = levels[s.design.fit - 1];
  if (!target) throw Error("Choose a layer count available in this project or turn off fitting.");
  return (target + (levels[s.design.fit - 2] ?? 0)) / 2;
}

export async function previewProject(s: SculptSession, studio: StudioContext) {
  const source = studio.activeSource,
    config = studio.project;
  if (!config.showWater) throw Error("Turn on Water outlines in the project to preview depth contours.");
  const chart = await s.record(fitDepth(s, studio));
  const key = depthChartLakeKey({ id: chart.id, hylakId: chart.lake.hylakId });
  const charts = new Map([[key, { chart, contentHash: "sculpt-preview" }]]);
  const displayed = source.waterAreas ?? [];
  // Regeneration starts with the original shore. A previous chart can cut
  // islands or split the lake, so its rendered polygons are not a safe input.
  const original = source.preChartLakeAreas ?? displayed;
  const selected = chartsForAreas(original, charts, source.bounds, config);
  const result = await applyUserCharts(
    { areas: original.filter((area) => selected.has(area.id)), status: "available", attribution: [], datasetVersions: [] },
    charts,
    source.bounds,
    source.elevation,
    undefined,
    config,
  );
  if (!result.preChartLakeAreas)
    throw Error("Generate terrain containing this lake first. Layer Stack shows a design preview without terrain.");
  const originalIds = [...selected.keys()];
  const neighbors = displayed.filter((area) => !originalIds.some((id) => area.id === id || area.id.startsWith(`${id}-chart-`)));
  await ensureFonts(projectFonts(config));
  return generateGeometry(config, { ...source, waterAreas: [...neighbors, ...result.areas] });
}

export function terrainBias(s: SculptSession, studio: StudioContext) {
  const { bounds, elevation, sourceKind } = studio.activeSource;
  if (sourceKind !== "real") return;
  const { west, south, east, north } = s.frame.bounds;
  const { width, height, values } = elevation;
  const top = latToWorldY(bounds.north, 0),
    bottom = latToWorldY(bounds.south, 0);
  const radius = Math.max(1, Math.round(((east - west) / (bounds.east - bounds.west)) * width * 0.2));
  return ([u, v]: [number, number]) => {
    const x = Math.round(((west + u * (east - west) - bounds.west) / (bounds.east - bounds.west)) * (width - 1));
    const y = Math.round(((latToWorldY(north - v * (north - south), 0) - top) / (bottom - top)) * (height - 1));
    if (x < radius || y < radius || x >= width - radius || y >= height - radius) return 1;
    const i = y * width + x;
    const rise =
      Math.max(values[i - radius]!, values[i + radius]!, values[i - radius * width]!, values[i + radius * width]!) -
      values[i]!;
    return Number.isFinite(rise) ? 1 + Math.min(0.3, Math.max(0, rise) / 100) : 1;
  };
}

// A conservative warning for whole pieces and holes. Twice area divided
// by perimeter approximates the width of a long thin strip.
export function fragileLayers(geometry: StudioContext["geometry"], minimum: number) {
  return geometry.layers.flatMap((layer) => {
    const fragile = layer.polygons.some((polygon) =>
      [polygon.outer, ...polygon.holes].some((ring) => {
        let twiceArea = 0,
          perimeter = 0;
        for (const [i, p] of ring.entries()) {
          const q = ring[(i + 1) % ring.length]!;
          twiceArea += p.x * q.y - p.y * q.x;
          perimeter += Math.hypot(p.x - q.x, p.y - q.y);
        }
        return perimeter > 0 && Math.abs(twiceArea) / perimeter < minimum;
      }),
    );
    return fragile ? [layer.index + 1] : [];
  });
}
