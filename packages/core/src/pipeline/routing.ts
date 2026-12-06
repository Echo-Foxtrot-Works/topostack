import { transportScorePaths } from "./transport-scores.js";
import { isRailClass } from "../types.js";
import { buildingOutlinesEnabled } from "./source-requirements.js";
import { layerForElevation, sampleElevation } from "./contours.js";
import { coordinateGridMarkings } from "./coordinate-grid.js";
import { fabricationLabel, longestPath, styledTransportationPaths } from "./transportation.js";
import { clipPolyline, polylineLength, pointInPreparedPolygons, type PreparedPolygons, preparePolygons } from "../primitives/geometry2d.js";
import { placeLinearLabel } from "../annotate/label-placement.js";
import { projectGeoPath } from "../annotate/markers.js";
import { offsetPolygons } from "../primitives/offset.js";
import { WATER_INSERT_SHORE_BAND_MM } from "./water-inserts.js";
import type { ElevationGrid, LayerIR, MarkingFeature, OperationPath, Point2D, Polygon2D, ProjectConfigV1, TransportationClass, WaterInsertIR } from "../types.js";
import type { GolfFill } from "./golf.js";
import { markingsWithin } from "./marking-clip.js";
import type { ElevationLadder, GenerationContext } from "./generation-context.js";
import type { LayerClip } from "./layer-clips.js";

const TRANSPORTATION_LABEL_LIMIT = 80;

function isClosedWater(feature: MarkingFeature): boolean {
  return feature.kind === "water" && feature.points.length > 3 && Math.hypot(feature.points[0]!.x - feature.points.at(-1)!.x, feature.points[0]!.y - feature.points.at(-1)!.y) <= 1e-6;
}

function splitMarking(feature: MarkingFeature, thresholds: number[], grid: ElevationGrid, config: ProjectConfigV1): Array<{ layer: number; points: Point2D[] }> {
  if (isClosedWater(feature)) {
    const elevations = feature.points.slice(0, -1).map((point) => feature.elevationM ?? sampleElevation(grid, point, config)).sort((left, right) => left - right);
    const middle = Math.floor(elevations.length / 2);
    const elevation = elevations.length % 2 === 0 ? ((elevations[middle - 1] ?? grid.min) + (elevations[middle] ?? grid.min)) / 2 : (elevations[middle] ?? grid.min);
    return [{ layer: layerForElevation(elevation, thresholds), points: feature.points }];
  }
  const result: Array<{ layer: number; points: Point2D[] }> = [];
  // A single-point feature (e.g. a point label) still belongs to a layer even
  // though it produces no drawable segment.
  const minimumRun = feature.points.length === 1 ? 1 : 2;
  let activeLayer = -1;
  let active: Point2D[] = [];
  for (const point of feature.points) {
    const elevation = feature.elevationM ?? sampleElevation(grid, point, config);
    const layer = layerForElevation(elevation, thresholds);
    if (layer !== activeLayer) {
      if (active.length >= minimumRun && activeLayer >= 0) result.push({ layer: activeLayer, points: active });
      activeLayer = layer;
      active = active.length ? [active[active.length - 1]!, point] : [point];
    } else {
      active.push(point);
    }
  }
  if (active.length >= minimumRun && activeLayer >= 0) result.push({ layer: activeLayer, points: active });
  return result;
}

interface TransportationLabelCandidate {
  layer: LayerIR;
  paths: Point2D[][];
  transportationClass: TransportationClass;
  excludedPolygons: Polygon2D[];
}

/** Every visible clipped run of each distinct road or trail name. */
export type TransportationLabelCandidates = Map<string, TransportationLabelCandidate[]>;

function transportationClassOf(feature: MarkingFeature): TransportationClass | undefined {
  return feature.transportationClass ?? (feature.kind === "trail" ? "trail" : feature.kind === "road" ? "local-road" : undefined);
}

export function markingEnabled(feature: MarkingFeature, config: ProjectConfigV1): boolean {
  const transportationClass = transportationClassOf(feature);
  return feature.id.startsWith("custom-data-line-") ||
    (transportationClass === "trail" && config.showTrails) ||
    (isRailClass(transportationClass) && config.showRail) ||
    ((transportationClass === "major-road" || transportationClass === "local-road") && config.showRoads) ||
    (feature.kind === "building" && buildingOutlinesEnabled(config)) ||
    (feature.kind === "water" && config.showWater) ||
    (feature.kind === "boundary" && config.showBoundaries) ||
    (feature.kind === "grid" && config.showCoordinateGrid) ||
    // Aviation lines are filtered by class when they are built (aviationFeatures).
    feature.kind === "aviation" ||
    // Land lines are filtered by class when they are built (landFeatures).
    feature.kind === "land" ||
    // Golf lines are filtered by option when they are built (golfFeatures).
    feature.kind === "golf" ||
    feature.kind === "contour" || feature.kind === "label" || feature.kind === "guide";
}

/** Source, custom, and graticule features with their ids made unique among repeated source ids. */
function mapFeatures(context: GenerationContext, modelGrid: ElevationGrid): Array<{ feature: MarkingFeature; featureId: string }> {
  const { config, source } = context;
  const customLineMarkings: MarkingFeature[] = config.customLines.flatMap((line, index) => projectGeoPath(line.points, source.bounds, config.widthMm, config.heightMm).map((points) => ({
    id: `custom-data-line-${index}`,
    kind: line.kind,
    operation: "engrave",
    points,
    ...(line.kind === "trail" ? { transportationClass: "trail" as const } : {}),
  })));
  const mapMarkings = [
    ...source.markings,
    ...context.aviation.lines,
    ...context.lands.lines,
    ...context.golf.lines,
    ...customLineMarkings,
    ...(config.showCoordinateGrid ? coordinateGridMarkings(config, source.bounds, modelGrid) : []),
  ];
  const sourceIdCounts = new Map<string, number>();
  mapMarkings.forEach((feature) => sourceIdCounts.set(feature.id, (sourceIdCounts.get(feature.id) ?? 0) + 1));
  const sourceIdOccurrences = new Map<string, number>();
  return mapMarkings.map((feature) => {
    const sourceOccurrence = sourceIdOccurrences.get(feature.id) ?? 0;
    sourceIdOccurrences.set(feature.id, sourceOccurrence + 1);
    return { feature, featureId: (sourceIdCounts.get(feature.id) ?? 0) > 1 ? `${feature.id}-source-${sourceOccurrence}` : feature.id };
  });
}

function addTransportationLabelCandidate(labels: TransportationLabelCandidates, label: string, candidate: TransportationLabelCandidate): void {
  const candidates = labels.get(label);
  if (candidates) candidates.push(candidate);
  else labels.set(label, [candidate]);
}

/** A flat engraving has one physical face, so every feature is clipped to the crop once. */
function routeFlatMarking(config: ProjectConfigV1, feature: MarkingFeature, featureId: string, base: LayerClip, labels: TransportationLabelCandidates, strokes?: Point2D[][]): void {
  const { layer: baseLayer, material: baseMaterial } = base;
  const transportationClass = transportationClassOf(feature);
  if (transportationClass) {
    const clipped = clipPolyline(feature.points, baseMaterial);
    styledTransportationPaths(strokes, clipped, baseMaterial).forEach((points, styleIndex) => baseLayer.markings.push({
      id: `${featureId}-flat-transport-${styleIndex}`,
      operation: "engrave",
      kind: transportationClass === "trail" ? "trail" : "road",
      transportationClass,
      points,
    }));
    const label = feature.label && config.showTransportationLabels ? fabricationLabel(feature.label, config.textStyle.font) : undefined;
    if (label && clipped.length) addTransportationLabelCandidate(labels, label, { layer: baseLayer, paths: clipped, transportationClass, excludedPolygons: [] });
    return;
  }
  if (feature.label && feature.points[0] && pointInPreparedPolygons(feature.points[0], baseMaterial)) {
    baseLayer.markings.push({ id: `${featureId}-flat-label`, operation: feature.operation, kind: feature.kind, points: [feature.points[0]], label: feature.label, textStyle: config.textStyle });
  }
  clipPolyline(feature.points, baseMaterial)
    .filter((points) => feature.kind !== "water" || polylineLength(points) >= config.minimumFeatureMm)
    .forEach((points, clipIndex) => baseLayer.markings.push({ id: `${featureId}-flat-${clipIndex}`, operation: feature.operation, kind: feature.kind, ...(feature.aviationClass ? { aviationClass: feature.aviationClass } : {}), ...(feature.landClass ? { landClass: feature.landClass } : {}), ...(feature.golfKind ? { golfKind: feature.golfKind } : {}), points }));
}

function routeStackMarking(config: ProjectConfigV1, feature: MarkingFeature, featureId: string, clips: LayerClip[], layers: LayerIR[], ladder: ElevationLadder, labels: TransportationLabelCandidates, excluded?: PreparedPolygons, strokes?: Point2D[][]): void {
  const transportationClass = transportationClassOf(feature);
  if (transportationClass) {
    const label = feature.label && config.showTransportationLabels ? fabricationLabel(feature.label, config.textStyle.font) : undefined;
    clips.forEach(({ layer, material, covering }) => {
      const clipped = clipPolyline(feature.points, material, covering);
      styledTransportationPaths(strokes, clipped, material, covering).forEach((points, styleIndex) => layer.markings.push({
        id: `${featureId}-${layer.index}-transport-${styleIndex}`,
        operation: "engrave",
        kind: transportationClass === "trail" ? "trail" : "road",
        transportationClass,
        points,
      }));
      if (label && clipped.length) addTransportationLabelCandidate(labels, label, { layer, paths: clipped, transportationClass, excludedPolygons: covering.polygons });
    });
    return;
  }
  // Terrain boundaries, grids, and open waterways follow every exposed layer.
  // Assigning them from elevations sampled only at their source vertices can
  // skip every intermediate layer when a coarse segment crosses a contour,
  // leaving the score line visibly short of the step edge. Clipping the full
  // path against each exposed layer footprint makes adjacent pieces meet at
  // the exact contour intersection, independent of source vertex spacing.
  // Aviation detail and public land lie on the ground wherever they are, so they take the same path.
  if ((feature.kind === "building" || feature.kind === "boundary" || feature.kind === "grid" || feature.kind === "aviation" || feature.kind === "land" || feature.kind === "golf" || (feature.kind === "water" && !isClosedWater(feature))) && feature.elevationM === undefined) {
    clips.forEach(({ layer, material, covering }) => {
      clipPolyline(feature.points, material, covering).forEach((points, clipIndex) => layer.markings.push({
        id: `${featureId}-${layer.index}-terrain-${clipIndex}`,
        operation: feature.operation,
        kind: feature.kind,
        ...(feature.aviationClass ? { aviationClass: feature.aviationClass } : {}),
        ...(feature.landClass ? { landClass: feature.landClass } : {}),
        ...(feature.golfKind ? { golfKind: feature.golfKind } : {}),
        points,
      }));
    });
    // Keep the existing elevation-based label behavior while the line itself
    // follows the exact layer contours. Explicit-elevation water features use
    // the legacy path below because they intentionally belong to one plane.
    if (feature.label) {
      for (const [segmentIndex, segment] of splitMarking(feature, ladder.thresholds, ladder.modelGrid, config).entries()) {
        const layer = layers[segment.layer];
        if (layer && segment.points[0] && pointInPreparedPolygons(segment.points[0], clips[segment.layer]!.material)) {
          layer.markings.push({ id: `${featureId}-${layer.index}-${segmentIndex}-label`, operation: feature.operation, kind: feature.kind, points: [segment.points[0]], label: feature.label, textStyle: config.textStyle });
        }
      }
    }
    return;
  }
  for (const [segmentIndex, segment] of splitMarking(feature, ladder.thresholds, ladder.modelGrid, config).entries()) {
    const layer = layers[segment.layer];
    if (!layer) continue;
    const material = clips[segment.layer]!.material;
    const clipped = clipPolyline(segment.points, material, excluded);
    if (feature.label && segment.points[0] && pointInPreparedPolygons(segment.points[0], material)) {
      layer.markings.push({ id: `${featureId}-${layer.index}-${segmentIndex}-label`, operation: feature.operation, kind: feature.kind, points: [segment.points[0]], label: feature.label, textStyle: config.textStyle });
    }
    clipped.filter((points) => feature.kind !== "water" || polylineLength(points) >= config.minimumFeatureMm).forEach((points, clipIndex) => layer.markings.push({
      id: `${featureId}-${layer.index}-${segmentIndex}-${clipIndex}`,
      operation: feature.operation,
      kind: feature.kind,
      points,
    }));
  }
}

/**
 * Where the shoreline score rings of lakes that became acrylic must not run:
 * over the acrylic and a hair past its edge. A ring there would follow the
 * cut that opens the lake, half on the wood and half on the insert; the
 * stretches along arms that stayed wood keep their score. The rings are the
 * lake's own outline rings (`smoothLakeShorelines` shares them), so identity
 * answers for a real source; a copied ring is matched by value.
 */
export function insertedShorelines({ source }: GenerationContext, inserts: WaterInsertIR[]): (feature: MarkingFeature) => PreparedPolygons | undefined {
  if (!inserts.length) return () => undefined;
  const surfaceIds = new Set(inserts.map((insert) => insert.surfaceId));
  const rings = (source.waterAreas ?? []).filter((area) => surfaceIds.has(area.id)).flatMap((area) => [area.polygon.outer, ...area.polygon.holes]);
  const byIdentity = new Set<Point2D[]>(rings);
  let byValue: Set<string> | undefined;
  let band: PreparedPolygons | undefined;
  return (feature) => {
    if (!isClosedWater(feature)) return undefined;
    if (!byIdentity.has(feature.points)) {
      byValue ??= new Set(rings.map((ring) => JSON.stringify(ring)));
      if (!byValue.has(JSON.stringify(feature.points))) return undefined;
    }
    return band ??= preparePolygons(offsetPolygons(inserts.flatMap((insert) => insert.polygons), WATER_INSERT_SHORE_BAND_MM, "round"));
  };
}

/** Route every enabled map feature onto the layers it is visible on; returns transportation label candidates. */
export function routeMarkings(context: GenerationContext, clips: LayerClip[], ladder: ElevationLadder, excludedFor: (feature: MarkingFeature) => PreparedPolygons | undefined = () => undefined): TransportationLabelCandidates {
  const { config, flatEngraving } = context;
  const labels: TransportationLabelCandidates = new Map();
  const layers = clips.map(({ layer }) => layer);
  const enabled = mapFeatures(context, ladder.modelGrid).filter(({ feature }) => markingEnabled(feature, config));
  const scores = transportScorePaths(enabled.map(({ feature }) => feature), config);
  for (const { feature, featureId } of enabled) {
    // Routing every feature through every elevation band of a flat engraving
    // only explodes one road into dozens of DOM/SVG paths before reassembling it.
    if (flatEngraving) routeFlatMarking(config, feature, featureId, clips[0]!, labels, scores.get(feature));
    else routeStackMarking(config, feature, featureId, clips, layers, ladder, labels, excludedFor(feature), scores.get(feature));
  }
  routeGolfFills(context.golf.fills, flatEngraving ? clips.slice(0, 1) : clips, flatEngraving);
  return labels;
}

/**
 * Greens and tees are solid areas: each layer engraves the part of a fill on
 * its own material that the layers above leave showing, as a polygon, so the
 * fill stays closed where a step edge cuts it.
 */
function routeGolfFills(fills: readonly GolfFill[], clips: LayerClip[], flat: boolean): void {
  if (!fills.length) return;
  const marks: OperationPath[] = fills.map((fill) => ({ id: fill.id, operation: "engrave", kind: "golf", golfKind: fill.golfKind, points: fill.polygon.outer, holes: fill.polygon.holes, filled: true }));
  for (const { layer, material, covering } of clips) {
    // A flat engraving has one face; nothing stacks on it.
    const onMaterial = markingsWithin(marks, material.polygons, "inside");
    const visible = flat ? onMaterial : markingsWithin(onMaterial, covering.polygons, "outside");
    for (const mark of visible) layer.markings.push(flat ? { ...mark, id: `${mark.id}-flat` } : { ...mark, id: `${mark.id}-${layer.index}` });
  }
}

export function placeTransportationLabels(config: ProjectConfigV1, labels: TransportationLabelCandidates): number {
  let transportationLabelIndex = 0;
  const labelEntries = [...labels].map(([label, candidates]) => {
    const lengths = candidates.map((candidate) => ({ candidate, length: longestPath(candidate.paths) }));
    return { label, lengths, longest: lengths.reduce((best, { length }) => Math.max(best, length), Number.NEGATIVE_INFINITY) };
  }).sort((left, right) => right.longest - left.longest || left.label.localeCompare(right.label)).slice(0, TRANSPORTATION_LABEL_LIMIT);
  for (const { label, lengths } of labelEntries) {
    const ordered = lengths.sort((left, right) => right.length - left.length).map(({ candidate }) => candidate);
    for (const candidate of ordered) {
      const placement = placeLinearLabel(label, config, candidate.layer, candidate.paths, candidate.excludedPolygons);
      if (!placement) continue;
      candidate.layer.markings.push({
        id: `transport-label-${transportationLabelIndex++}`,
        operation: "engrave",
        kind: "label",
        transportationClass: candidate.transportationClass,
        points: [placement.point],
        label,
        labelRotationRad: placement.rotationRad,
        textStyle: config.textStyle,
      });
      break;
    }
  }
  return transportationLabelIndex;
}
