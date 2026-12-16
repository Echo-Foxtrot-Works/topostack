import { CONTOUR_SIMPLIFICATION_TOLERANCE_MM, clipContours, contourToMm, roundContourRing } from "./contours.js";
import { engravingContourIntervalM, groundWidthMFor, planTerrainStack } from "./stack-plan.js";
import { cropElevationRange } from "../primitives/crop.js";
import { contours } from "d3-contour";
import type { MultiPolygon, Pair, Ring } from "polygon-clipping";
import { close, mercatorWorldY, signedArea, simplify, toPoint } from "../primitives/geometry2d.js";
import { MIN_LAYER_COUNT, SEA_LEVEL_M, type ElevationGrid, type LayerIR, type WaterAreaV1 } from "../types.js";
import { type CarvedWater, carveWaterDepth, clampCarveToLadder, fitLakesToLadder, fitSeaToLadder, fitTerrainToCoastline, seaFitDepthM } from "../water/water.js";
import type { ElevationLadder, GenerationContext } from "./generation-context.js";

/** Land relief below this many meters gets the LOW_RELIEF warning. */
const LOW_RELIEF_M = 20;

/**
 * Validate a grid and return it with extrema taken from its samples. Declared
 * `min`/`max` are only trusted when they agree with the data to Float32
 * precision: a provider that reports its no-data sentinel (-32768) as the
 * minimum would otherwise stretch the ladder across 33 km of empty relief.
 */
export function measuredElevationGrid(grid: ElevationGrid): ElevationGrid {
  if (grid.values.length !== grid.width * grid.height) throw new Error("Elevation grid dimensions do not match its values.");
  if (!Number.isInteger(grid.width) || !Number.isInteger(grid.height) || grid.width < 2 || grid.height < 2 || !Number.isFinite(grid.min) || !Number.isFinite(grid.max) || grid.max < grid.min) throw new Error("Elevation grid metadata is invalid.");
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const value of grid.values) {
    if (!Number.isFinite(value)) throw new Error("Elevation grid contains non-finite values.");
    if (value < min) min = value;
    if (value > max) max = value;
  }
  // Float32 storage rounds by at most one part in ~2^24; keep the caller's
  // more precise figure when it describes the same extreme.
  const agrees = (declared: number, measured: number) => Math.abs(declared - measured) <= Math.max(1e-3, Math.abs(measured) * 1e-6);
  const trustedMin = agrees(grid.min, min) ? grid.min : min;
  const trustedMax = agrees(grid.max, max) ? grid.max : max;
  return trustedMin === grid.min && trustedMax === grid.max ? grid : { ...grid, min: trustedMin, max: trustedMax };
}

/**
 * Carve modeled lake beds into the grid before anything reads it. Everything
 * downstream then produces the recess on its own: the contour rings become
 * holes, and holes are already honoured by clipping, nesting, and labelling.
 */
export function carveWater(context: GenerationContext, input: ElevationGrid): { waterAreas: WaterAreaV1[]; carved: CarvedWater } {
  const { config, source } = context;
  // A layered model's coast is its sea-level cut, so it follows the vector
  // coastline rather than wherever the DEM puts sea level. Engravings draw the
  // shore from the vector outline already and keep the DEM as supplied.
  const coastline = context.flatEngraving ? undefined : fitTerrainToCoastline(input, config, source.waterAreas ?? []);
  const grid = coastline?.grid ?? input;
  const waterAreas: WaterAreaV1[] = context.usesWaterDepth
    ? (source.waterAreas ?? []).map((area) => {
        const override = area.hylakId === undefined ? undefined : config.waterDepthOverrides[String(area.hylakId)];
        return override && override > 0 ? { ...area, maxDepthM: override, depthSource: "user" as const } : area;
      })
    : [];
  const groundWidthM = groundWidthMFor(source.bounds);
  const radians = Math.PI / 180;
  // Mercator world Y runs north-to-south over [0, 1] of a 2*pi world, so the
  // bounds' projected height is that span read back off the shared projection.
  const mercatorHeight = 2 * Math.PI * (mercatorWorldY(source.bounds.south) - mercatorWorldY(source.bounds.north));
  const groundHeightM = groundWidthM * mercatorHeight / ((source.bounds.east - source.bounds.west) * radians);
  const carved = carveWaterDepth(grid, config, waterAreas, groundWidthM, groundHeightM);
  context.warnings.push(...carved.warnings);
  return { waterAreas, carved: coastline?.tidalMask ? { ...carved, tidalMask: coastline.tidalMask } : carved };
}

/**
 * The floor a fitted sea reaches: the chosen number of steps below sea level,
 * or as many more as land lying below sea level needs to stay on the ladder.
 */
function seaFloorFor(landMin: number, depthLayers: number, stepM: number): number {
  return SEA_LEVEL_M - Math.max(depthLayers, Math.ceil((SEA_LEVEL_M - landMin) / stepM - 1e-9)) * stepM;
}

// Fixed cuts partition the automatic ladder. Keep the mapped shoreline as
// an extra anchor when it still fits between the user's chosen elevations.
function applyThresholds(thresholds: number[], cuts: (number | null)[], depth: number, summit: number): void {
  const anchors = [thresholds[0]!, ...cuts, summit];
  const shore = thresholds[depth]!;
  if (depth && anchors[depth] === null && cuts.every((cut, i) =>
    cut === null || (i + 1 < depth ? cut < shore : cut > shore))) anchors[depth] = shore;

  // On a different crop an absolute cut can fall outside the new relief.
  // Retain the saved cut and let the usual empty-sheet checks flag it.
  const fixed = cuts.filter(cut => cut !== null);
  anchors[0] = Math.min(anchors[0]!, ...fixed);
  anchors[thresholds.length] = Math.max(summit, ...fixed);
  let start = 0;
  for (let end = 1; end < anchors.length; end++) {
    const high = anchors[end];
    if (high == null) continue;
    const low = anchors[start]!;
    for (let i = start; i < end; i++) thresholds[i] = low + (high - low) * ((i - start) / (end - start));
    start = end;
  }
}

// A craft stack has a single shoreline even when the mapped lakes sit at
// different altitudes. Keep land elevations and fit underwater samples to a
// separate interval so depth never consumes one of the chosen land sheets.
function manualLadder(context: GenerationContext, water: CarvedWater): ElevationLadder {
  const { config, source } = context;
  const { grid, waterMask, tidalMask } = water;
  const mask = tidalMask ? waterMask.map((wet, i) => wet || tidalMask[i]!) : waterMask;
  const { landMin, landMax, min: visibleMin, max: visibleMax } = cropElevationRange(config, grid, mask);
  const stack = planTerrainStack(config, landMax - landMin, source.bounds);
  const depth = stack.depthLayerCount;
  const values = grid.values.slice();
  // Express each lake's bed relative to its own surface before aligning it
  // with the lowest land. Unsurveyed water still opens the shoreline sheet.
  water.surfaces.forEach((surface, i) => {
    for (const cell of water.surfaceCells?.[i] ?? []) {
      values[cell] = landMin + grid.values[cell]! - surface.surfaceElevationM;
    }
  });
  // Only let water inside the cut shape set the depth interval. A deep point
  // outside a circular coaster would otherwise flatten the visible basin.
  const floor = depth ? cropElevationRange(config, { ...grid, values }, mask).cuttableWaterMin : landMin;
  const depthBelowLandM = Math.max(0, landMin - floor);
  const depthStep = depth ? Math.max(0.01, depthBelowLandM) / depth : 0;
  const thresholds = Array.from({ length: stack.layerCount }, (_, i) =>
    landMin + (i - depth) * (i < depth ? depthStep : stack.metersPerLayer));
  const cuts = config.manualLayers?.thresholdsM;
  if (cuts) applyThresholds(thresholds, cuts, depth, landMax);
  const ladderBase = thresholds[0]!;
  // A shallow underwater cut must still have water samples above it. Editing
  // a land contour alone leaves the shoreline interpolation unchanged.
  const underwater = thresholds.filter(value => value < landMin);
  const shallowGap = Math.min(depthStep / 2, (landMin - (underwater.at(-1) ?? landMin)) / 2);
  for (let i = 0; i < values.length; i++) {
    if (mask[i]) values[i] = Math.max(ladderBase, Math.min(landMin - shallowGap, values[i]!));
    else values[i] = Math.max(landMin, values[i]!);
  }
  const modelGrid = { ...grid, values, min: ladderBase };
  if (!stack.metersPerLayer) context.warnings.push({ code: "LOW_RELIEF", message: "Land layers may look identical.", messageKey: "lowReliefLayers" });
  return { landMin, landMax, visibleMin, visibleMax, depthBelowLandM, stack, ladderBase, thresholds, water, modelGrid };
}

export function buildLadder(context: GenerationContext, unfitted: CarvedWater, waterAreas: WaterAreaV1[]): ElevationLadder {
  const { config, source, flatEngraving, warnings } = context;
  if (!flatEngraving && config.manualLayers) return manualLadder(context, unfitted);
  const hasOcean = !flatEngraving && waterAreas.some((area) => area.kind === "ocean");
  const seaLevelStart = config.startAtSeaLevel === true;
  // The sea fit runs first: it changes how far below the land the water
  // reaches, which everything after this reads. The step comes from the land
  // alone, so it can be known before the depth is.
  let carved = unfitted;
  // Starting at sea level leaves no sea depth to fit or to warn about.
  const seaDepthM = hasOcean && !seaLevelStart ? seaFitDepthM(unfitted, config) : undefined;
  let seaStepM = 0;
  let seaFloorM: number | undefined;
  if (seaDepthM !== undefined) {
    const land = cropElevationRange(config, unfitted.grid, unfitted.waterMask);
    seaStepM = planTerrainStack(config, land.landMax - land.landMin, source.bounds, 1).metersPerLayer;
    if (config.fitSeaDepth && config.waterDepthLayerLimit !== undefined && seaStepM > 0) {
      seaFloorM = seaFloorFor(land.landMin, config.waterDepthLayerLimit, seaStepM);
      carved = fitSeaToLadder(unfitted, config, seaFloorM, seaDepthM);
    }
  }
  // Size the stack from land alone. A coastal map's grid minimum is the abyssal
  // plain, and dividing the whole of that across the sheet budget is what used
  // to squeeze the land into a layer or two.
  const range = cropElevationRange(config, carved.grid, carved.waterMask);
  const { cuttableWaterMin, min: visibleMin, max: visibleMax, cuttableMin } = range;
  // Starting at sea level, the land is measured from sea level up: seafloor
  // and ground below sea level count as sea, however the DEM or the water
  // mask classed them. A crop that never dips below sea level is unchanged.
  const belowSea = seaLevelStart && Number.isFinite(visibleMin) && visibleMin < SEA_LEVEL_M;
  const landMin = belowSea ? Number.isFinite(range.landMin) ? Math.max(range.landMin, SEA_LEVEL_M) : SEA_LEVEL_M : range.landMin;
  const landMax = belowSea ? Number.isFinite(range.landMax) ? Math.max(range.landMax, landMin) : landMin : range.landMax;
  const landRelief = landMax - landMin;
  let depthBelowLandM = belowSea ? 0 : Math.max(0, landMin - (Number.isFinite(visibleMin) ? visibleMin : carved.grid.min));
  const engravedContours = flatEngraving && config.showEngravingContours;
  if (landRelief < LOW_RELIEF_M && (!flatEngraving || config.showEngravingContours)) warnings.push({ code: "LOW_RELIEF", message: flatEngraving ? "This area has very little elevation change; contour lines may be sparse." : "This area has very little elevation change; the layers may look nearly identical.", messageKey: flatEngraving ? "lowReliefContours" : "lowReliefLayers" });

  let stack = planTerrainStack(config, landRelief, source.bounds, depthBelowLandM);
  // One sheet below sea level carries the sea, so the coastline cuts at sea
  // level on the sheet above it rather than one step up the shore.
  if (belowSea && !flatEngraving && stack.metersPerLayer > 0) stack = planTerrainStack(config, landRelief, source.bounds, stack.metersPerLayer);
  // A sea no deeper than one step cuts as one flat floor. Fitting is the fix,
  // so say so instead of leaving a bay that looks like missing data.
  if (seaDepthM !== undefined && carved === unfitted && seaStepM > 0 && SEA_LEVEL_M - seaDepthM <= seaStepM && SEA_LEVEL_M - seaDepthM >= SEA_DEPTH_NOTICE_M) warnings.push({
    code: "SEA_DEPTH_FLAT",
    action: "fit-sea-depth",
    message: `The sea here is about ${Math.round(SEA_LEVEL_M - seaDepthM)} m deep and each sheet spans ${Math.round(seaStepM)} m, so its floor cuts flat. Fit sea depth spreads it across the depth sheets you choose.`,
    messageKey: "seaDepthFlat",
    params: { depth: Math.round(SEA_LEVEL_M - seaDepthM), step: Math.round(seaStepM) },
  });

  // The ladder runs at one uniform step, extended below the land minimum by the
  // depth sheets the budget allowed. When there is an ocean it is shifted so sea
  // level falls exactly on a step, which is what makes a coastline cut as a
  // clean sheet edge instead of a ragged one.
  let ladderBase = flatEngraving ? landMin : landMin - stack.depthLayerCount * stack.metersPerLayer;
  if (hasOcean && stack.metersPerLayer > 0) {
    ladderBase = SEA_LEVEL_M - Math.ceil((SEA_LEVEL_M - ladderBase) / stack.metersPerLayer) * stack.metersPerLayer;
  }
  // A fitted sea was scaled to an exact floor counted from sea level. The
  // allowance above counts from the lowest land, which on a marshy coast lies
  // a little below sea level and would add a sheet nobody asked for.
  if (seaFloorM !== undefined && carved !== unfitted) ladderBase = seaFloorM;
  // The first step can sit at or below everything deep enough to cut: the sea
  // level snap slides the ladder down, and a deep spot smaller than the cutter
  // can show still asks for a sheet. The sheet above the base would then be a
  // second uncut rectangle, so the ladder starts a step higher. Whole steps
  // keep sea level on a step.
  if (!flatEngraving && stack.metersPerLayer > 0 && Number.isFinite(cuttableMin)) {
    while (ladderBase + stack.metersPerLayer <= Math.min(cuttableMin, landMin) + 1e-9) ladderBase += stack.metersPerLayer;
  }
  if (belowSea && !flatEngraving) depthBelowLandM = Math.max(0, landMin - ladderBase);
  // Snapping to sea level slides the whole ladder down by up to a full step, so
  // the sheet count is taken from the span the ladder actually has to cover.
  // Keeping the planned count instead would drop the summit off the top. The
  // step itself is unchanged, so the planned exaggeration still describes the cut.
  // A flat engraving of flat ground has no contours to draw: every threshold
  // would coincide and repeat the crop outline, so only the base remains. The
  // same single base carries the map details when contours are turned off.
  const ladderLayerCount = flatEngraving
    ? engravedContours && landRelief > 0 ? config.engravingContourCount + 1 : 1
    : stack.metersPerLayer > 0
      ? Math.max(MIN_LAYER_COUNT, Math.ceil((landMax - ladderBase) / stack.metersPerLayer - 1e-9) + (landRelief === 0 ? 1 : 0))
      : stack.layerCount;
  const contourStepM = flatEngraving ? engravingContourIntervalM(landRelief, engravedContours ? config.engravingContourCount : 0) : stack.metersPerLayer;
  const thresholds = Array.from({ length: ladderLayerCount }, (_, index) => ladderBase + contourStepM * index);

  // Water deeper than the ladder reaches is flattened at its floor rather than
  // silently punching through the base sheet.
  const water = config.fitLakeDepth && !flatEngraving ? fitLakesToLadder(carved, config, ladderBase) : carved;
  const { grid: modelGrid, clamped } = clampCarveToLadder(water.grid, ladderBase);
  // Starting at sea level flattens the sea on purpose; only a lake cut off
  // above it is news.
  const clampedLake = !belowSea || carved.surfaces.some((surface) => surface.kind === "lake" && surface.bedElevationM < ladderBase);
  if (clamped && clampedLake && !flatEngraving && (water === carved ? cuttableWaterMin : cropElevationRange(config, water.grid, water.waterMask).cuttableWaterMin) < ladderBase) warnings.push({
    code: "WATER_DEPTH_CLAMPED",
    ...(!config.fitLakeDepth && carved.surfaces.some((surface) => surface.kind === "lake" && surface.bedElevationM < ladderBase && surface.surfaceElevationM > ladderBase) ? { action: "fit-lake-depth" as const } : {}),
    message: `Water here is deeper than the ${stack.depthLayerCount} sheet${stack.depthLayerCount === 1 ? "" : "s"} below the shoreline can hold, so its floor is flattened. Increase the depth-layer limit or turn it off for automatic coverage. Fit depth compresses lakes to the chosen allowance.`,
    messageKey: "waterDepthClamped",
    params: { count: stack.depthLayerCount },
  });
  const seaFitScale = carved === unfitted ? undefined : carved.surfaces.find((surface) => surface.kind === "ocean")?.depthFitScale;
  return { landMin, landMax, visibleMin, visibleMax, depthBelowLandM, stack, ladderBase, thresholds, ...(seaFitScale ? { seaFitScale } : {}), ...(belowSea ? { seaLevelStart: true } : {}), water, modelGrid };
}

/** A sea shallower than this has no floor worth showing, so the flat-sea notice stays quiet. */
const SEA_DEPTH_NOTICE_M = 2;

/** Relative area by which a sheet may fall short of the crop and still count as uncut. */
const SOLID_SHEET_TOLERANCE = 1e-6;

export function contourLayers({ config, flatEngraving, clip, warnings }: GenerationContext, ladder: ElevationLadder): LayerIR[] {
  const { modelGrid, thresholds } = ladder;
  // Grid-edge interpolation keeps threshold locations accurate; the user-facing
  // smoothing option is applied separately to the resulting geometry below.
  const contourGenerator = contours().size([modelGrid.width, modelGrid.height]).smooth(true).thresholds(thresholds.slice(1));
  const maximumCornerTrimMm = Math.max(config.widthMm / (modelGrid.width - 1), config.heightMm / (modelGrid.height - 1));
  // d3-contour only indexes the samples, so the typed grid goes in as it is
  // rather than as a copied 590k-element array (its types ask for number[]).
  const generated = contourGenerator(modelGrid.values as unknown as number[]);

  const layers: LayerIR[] = [{
    id: "layer-01",
    index: 0,
    elevationM: thresholds[0] ?? modelGrid.min,
    materialThicknessMm: config.materialThicknessMm,
    polygons: [{ outer: clip, holes: [] }],
    markings: [],
    pieces: [],
  }];

  generated.forEach((contour, generatedIndex) => {
    const raw: MultiPolygon = contour.coordinates.map((polygon) => polygon.map((ring) => {
      const mapped: Ring = ring.map((point) => {
        const point2d = contourToMm([point[0] ?? 0, point[1] ?? 0], modelGrid, config);
        return [point2d.x, point2d.y] as Pair;
      });
      const baseline = simplify(close(mapped.map(toPoint)), CONTOUR_SIMPLIFICATION_TOLERANCE_MM)
        .map(({ x, y }) => [x, y] as Pair);
      return config.smoothing > 0 ? roundContourRing(baseline, maximumCornerTrimMm) : baseline;
    }));
    const polygons = clipContours(raw, clip, config.minimumFeatureMm, 0);
    const index = generatedIndex + 1;
    layers.push({
      id: `layer-${String(index + 1).padStart(2, "0")}`,
      index,
      elevationM: thresholds[index] ?? modelGrid.max,
      materialThicknessMm: config.materialThicknessMm,
      polygons,
      markings: [],
      pieces: [],
    });
  });

  // The ladder is sized before anything is contoured, so a step can turn out
  // to hold nothing to cut: every hole it would open was under the minimum
  // feature size. The sheet above the base is then the same uncut outline as
  // the base, and cutting both only adds a blank spacer. Start the stack at
  // the highest such sheet; the steps above it are unchanged.
  if (!flatEngraving && !config.manualLayers) {
    const cropArea = Math.abs(signedArea(clip));
    const solid = (layer: LayerIR) => layer.polygons.length === 1 && layer.polygons[0]!.holes.length === 0
      && cropArea - Math.abs(signedArea(layer.polygons[0]!.outer)) <= cropArea * SOLID_SHEET_TOLERANCE;
    let dropped = 0;
    while (layers.length - dropped > MIN_LAYER_COUNT && solid(layers[dropped + 1]!)) dropped += 1;
    if (dropped) {
      layers.splice(0, dropped);
      thresholds.splice(0, dropped);
      ladder.ladderBase = thresholds[0]!;
      layers[0]!.polygons = [{ outer: clip, holes: [] }];
      layers.forEach((layer, index) => { layer.index = index; layer.id = `layer-${String(index + 1).padStart(2, "0")}`; });
    }
  }

  // The top of the stack can hold nothing printable: a circular clip keeps
  // only a sliver of an outside summit, or the highest ground is a patch
  // under the minimum feature size. Such caps are dropped with a notice, since
  // nothing rests on them. An empty sheet with material above it stays, as an
  // export-blocking error.
  // A fitted sea's sheets sit on the ladder at scaled depths; each keeps the
  // depth of water it stands for, which is what labels and readouts show.
  if (ladder.seaFitScale) for (const layer of layers) {
    if (layer.elevationM < SEA_LEVEL_M) layer.realElevationM = SEA_LEVEL_M + (layer.elevationM - SEA_LEVEL_M) / ladder.seaFitScale;
  }
  // Started at sea level, the bottom sheet is the sea itself, not seafloor.
  if (ladder.seaLevelStart && layers[0]!.elevationM < SEA_LEVEL_M) layers[0]!.realElevationM = SEA_LEVEL_M;

  let omittedCaps = 0;
  while ((flatEngraving || !config.manualLayers) && layers.length > 1 && layers.at(-1)!.polygons.length === 0) { layers.pop(); omittedCaps += 1; }
  if (omittedCaps) {
    thresholds.length = layers.length;
    const unit = flatEngraving ? "contour" : "sheet";
    const circle = config.cropShape === "circle";
    warnings.push({ code: "SMALL_FEATURES", message: `${omittedCaps} upper ${unit}${omittedCaps === 1 ? " was" : "s were"} omitted because the ${circle ? "circular " : ""}crop retained no material meeting the minimum feature size.`, messageKey: circle ? "capsOmitted" : "topSheetsOmitted", params: { count: omittedCaps, unit } });
  }

  for (const layer of layers) {
    if (!layer.polygons.length) warnings.push({ code: "EMPTY_LAYER", message: `Layer ${layer.index + 1} has no printable terrain at its elevation.`, messageKey: "emptyLayer", params: { layer: layer.index + 1 } });
  }
  return layers;
}
