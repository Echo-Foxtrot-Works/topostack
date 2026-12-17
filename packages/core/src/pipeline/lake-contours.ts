import { placeLinearLabel } from "../annotate/label-placement.js";
import { displayElevation, elevationUnit } from "../primitives/units.js";
import { contours } from "d3-contour";
import { clipPolyline, polylineLength, preparePolygons, simplify } from "../primitives/geometry2d.js";
import type { Point2D } from "../types.js";
import { contourToMm, layerForElevation } from "./contours.js";
import type { ElevationLadder, GenerationContext } from "./generation-context.js";
import type { LayerClip } from "./layer-clips.js";

/** A single exposed lake floor has no steps to convey depth. Engrave the
 * applied chart's interior isobaths on the material visible through the shore. */
export function engraveLakeContours(context: GenerationContext, ladder: ElevationLadder, clips: LayerClip[]): void {
  const { config, source, flatEngraving, usesWaterDepth } = context;
  if (!config.showWater) return;
  const grid = source.elevation;
  const labelConfig = {
    ...config,
    textStyle: {
      font: config.lakeDepthLabelFont ?? config.textStyle.font,
      sizeMm: config.lakeDepthLabelSizeMm ?? config.textStyle.sizeMm,
    },
  };
  for (const [index, area] of (source.waterAreas ?? []).entries()) {
    const chart = area.bathymetry;
    if (!area.bathymetryOrigin || !chart || chart.width !== grid.width || chart.height !== grid.height ||
        chart.depthsM.length !== grid.width * grid.height) continue;
    if (usesWaterDepth) {
      const surface = ladder.water.surfaces.find(s => s.id === area.id);
      const steps = config.manualLayers ? ladder.stack.depthLayerCount : surface
        ? layerForElevation(surface.surfaceElevationM, ladder.thresholds) - layerForElevation(surface.bedElevationM, ladder.thresholds)
        : 0;
      if (steps > 1) continue;
    }
    const bands = Math.min(100, Math.max(1, Math.round(chart.contourBands ?? 10)));
    let max = chart.contourMaxDepthM ?? 0;
    if (!max) for (const d of chart.depthsM) if (Number.isFinite(d)) max = Math.max(max, d);
    if (!(max > 0) || bands < 2) continue;
    const lake = preparePolygons([area.polygon]);
    const extract = contours().size([grid.width, grid.height]);
    const faces = flatEngraving ? clips.slice(0, 1) : clips;
    const labels = new Map<number, Map<LayerClip, Point2D[][]>>();
    let serial = 0;
    for (let band = 1; band < bands; band++) {
      const threshold = max * band / bands;
      const level = extract.contour(chart.depthsM as unknown as number[], threshold);
      for (const polygon of level.coordinates) for (const ring of polygon) {
        // d3 closes at the outside of the sample grid. Clip the line itself,
        // never the polygon, to avoid engraving crop or island boundaries.
        // At a no-data edge d3 snaps to the last finite sample. Those
        // artificial edges would burn the same line once for every band.
        const runs: Point2D[][] = [[]];
        for (const point of ring) {
          const x = point[0]!, y = point[1]!;
          const run = runs.at(-1)!;
          if (Number.isInteger(x - 0.5) && Number.isInteger(y - 0.5) &&
              chart.depthsM[(y - 0.5) * grid.width + x - 0.5] !== threshold) {
            if (run.length) runs.push([]);
          } else run.push(contourToMm([x, y], grid, config));
        }
        // Only simplify intact rings. The ring simplifier closes its input.
        if (runs.length === 1) runs[0] = simplify(runs[0]!, 0.04);
        else if (runs[0]!.length && runs.at(-1)!.length) runs[0] = runs.pop()!.concat(runs[0]!.slice(1));
        for (const line of runs) for (const path of clipPolyline(line, lake)) {
          for (const face of faces) {
            const { layer, material, covering } = face;
            for (const points of clipPolyline(path, material, flatEngraving ? undefined : covering)) {
              if (polylineLength(points) < config.minimumFeatureMm) continue;
              if (config.showLakeDepthLabels) {
                const byFace = labels.get(band) ?? new Map<LayerClip, Point2D[][]>();
                const paths = byFace.get(face) ?? [];
                paths.push(points);
                byFace.set(face, paths);
                labels.set(band, byFace);
              }
              layer.markings.push({ id: `lake-depth-${index}-${band}-${serial++}`, kind: "water", operation: "engrave", points });
            }
          }
        }
      }
    }
    // Wait for all contours so the label fitter can avoid adjacent lines.
    const positions = chart.contourLabelPositions;
    const orderedLabels = [...labels].sort(([left], [right]) => Number(Boolean(positions?.[right])) - Number(Boolean(positions?.[left])));
    for (const [band, byFace] of orderedLabels) {
      const interval = displayElevation(max / bands, config.units);
      const decimals = Math.max(1, Math.ceil(-Math.log10(interval)));
      const label = `${Number((interval * band).toFixed(decimals))} ${elevationUnit(config.units)}`;
      const preferred = positions?.[band];
      let best: { face: LayerClip; placement: NonNullable<ReturnType<typeof placeLinearLabel>>; distance: number } | undefined;
      for (const [face, paths] of byFace) {
        const { layer, covering } = face;
        const placement = placeLinearLabel(label, labelConfig, layer, paths, flatEngraving ? [] : covering.polygons, { polygon: area.polygon, prepared: lake, preferred });
        if (!placement) continue;
        const distance = preferred ? Math.hypot(placement.point.x - preferred.x, placement.point.y - preferred.y) : 0;
        if (!best || distance < best.distance) best = { face, placement, distance };
        if (!preferred) break;
      }
      if (best) {
        const { face, placement } = best;
        face.layer.markings.push({
          id: `lake-depth-label-${index}-${band}`, kind: "label", operation: "engrave",
          label, points: [placement.point], labelRotationRad: placement.rotationRad, textStyle: labelConfig.textStyle,
        });
      }
    }
  }
}
