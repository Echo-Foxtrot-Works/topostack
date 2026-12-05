import { distanceToSegment, pointInPolygon, ringBounds, signedArea } from "../primitives/geometry2d.js";
import { DEFAULT_GOLF_WIDTH_MM, type GolfFeatureV1, type GolfLineKind, type LineStyleV1, type MarkingFeature, type Point2D, type Polygon2D, type ProjectConfigV1 } from "../types.js";

/**
 * Golf course detail as engraved lines: fairway, green, tee and bunker
 * outlines, optional stippled sand inside bunkers, and optional dashed play
 * lines with the hole number at the tee. Like public land, the lines lie on
 * the ground wherever they are, so routing drapes them over every layer.
 */

export function golfRequested(config: Pick<ProjectConfigV1, "golf">): boolean {
  return Boolean(config.golf);
}

export interface GolfStroke {
  widthMm: number;
  /** Dash and gap lengths in millimetres; absent for a solid line. */
  dash?: number[];
}

/**
 * Outlines take the golf width; greens are heavier so they read as the
 * target, the course outline and rough are left to the terrain, and the
 * secondary lines (play lines, cart paths, driving range) are dashed.
 */
export function golfStroke(kind: GolfLineKind, style: Pick<LineStyleV1, "golfMm">): GolfStroke {
  const width = style.golfMm ?? DEFAULT_GOLF_WIDTH_MM;
  const unit = Math.max(width, 0.2);
  switch (kind) {
    case "green": return { widthMm: width * 1.5 };
    case "hole": return { widthMm: width, dash: [6 * unit, 4 * unit] };
    case "cartpath": return { widthMm: width, dash: [0.01, Math.max(width * 4, 0.7)] };
    case "driving_range": return { widthMm: width, dash: [3 * unit, 2 * unit] };
    case "course": return { widthMm: width, dash: [12 * unit, 4 * unit] };
    case "bunker-texture": return { widthMm: width };
    default: return { widthMm: width };
  }
}

/** Kinds engraved as outlines. Rough and the course outline mostly duplicate other edges at model scale. */
const OUTLINED = new Set<GolfLineKind>(["fairway", "green", "tee", "bunker", "water_hazard", "driving_range"]);
/** Smallest outline drawn; anything shorter is a smudge, not a shape. */
const MIN_RING_PERIMETER_FACTOR = 3;
const PIN_RADIUS_MM = 0.5;

export interface GolfLabelCandidate {
  id: string;
  label: string;
  /** The tee end of the play line. */
  anchor: Point2D;
  /** Unit vector pointing back from the tee, away from the hole, where the number goes. */
  away: Point2D;
}

export function golfFeatures(features: readonly GolfFeatureV1[], config: Pick<ProjectConfigV1, "golf" | "lineStyle" | "minimumFeatureMm">): { lines: MarkingFeature[]; labels: GolfLabelCandidate[] } {
  const golf = config.golf;
  if (!golf) return { lines: [], labels: [] };
  const lines: MarkingFeature[] = [];
  const labels: GolfLabelCandidate[] = [];
  const minPerimeter = config.minimumFeatureMm * MIN_RING_PERIMETER_FACTOR;
  const drawnOutline = outlineIndex(features);
  for (const feature of features) {
    let index = 0;
    const line = (points: Point2D[], golfKind: GolfLineKind = feature.kind): MarkingFeature => ({ id: `golf-${feature.id}-${index++}`, kind: "golf", operation: "engrave", golfKind, points });
    if (OUTLINED.has(feature.kind)) {
      for (const polygon of feature.polygons ?? []) {
        if (perimeter(polygon.outer) < minPerimeter) continue;
        if (perimeter(polygon.outer) >= minPerimeter) lines.push(line(closed(polygon.outer)));
        // A fairway's holes are mostly the bunkers and greens inside it, which draw their own outline.
        for (const hole of polygon.holes) if (perimeter(hole) >= minPerimeter && !drawnOutline(hole, feature.id)) lines.push(line(closed(hole)));
        if (feature.kind === "bunker" && golf.bunkerTexture) {
          for (const dot of stipple(polygon, golfStroke("bunker-texture", config.lineStyle).widthMm)) lines.push(line(dot, "bunker-texture"));
        }
      }
    } else if (feature.kind === "hole" && golf.holes && feature.points && feature.points.length >= 2) {
      lines.push(line(feature.points));
    } else if (feature.kind === "hole-number" && golf.holes && feature.ref && feature.points?.[0] && feature.bearingDeg !== undefined) {
      // Play runs along the bearing (north is up, y grows down); the number sits behind the tee.
      const radians = feature.bearingDeg * Math.PI / 180;
      labels.push({ id: `golf-${feature.id}`, label: feature.ref, anchor: feature.points[0], away: { x: -Math.sin(radians), y: Math.cos(radians) } });
    } else if (feature.kind === "cartpath" && feature.points && feature.points.length >= 2) {
      lines.push(line(feature.points));
    } else if (feature.kind === "pin" && golf.holes && feature.points?.[0]) {
      lines.push(line(circle(feature.points[0], PIN_RADIUS_MM)));
    }
  }
  return { lines, labels };
}

/** Below this, two rings' bounds and areas are the same shape drawn twice (tile unions and crop clipping move vertices a little). */
const SAME_OUTLINE_MM = 0.05;
const SAME_OUTLINE_AREA = 0.02;

/**
 * Whether a hole is the outer ring of another outlined feature: OSM maps a
 * fairway's bunker as an inner ring that shares the bunker's ways, so both
 * would engrave the same path.
 */
function outlineIndex(features: readonly GolfFeatureV1[]): (hole: Point2D[], ownerId: string) => boolean {
  const outlines = features.filter((feature) => OUTLINED.has(feature.kind)).flatMap((feature) => (feature.polygons ?? []).map((polygon) => ({ id: feature.id, box: ringBounds(polygon.outer), area: Math.abs(signedArea(polygon.outer)) })));
  return (hole, ownerId) => {
    const box = ringBounds(hole);
    const area = Math.abs(signedArea(hole));
    return outlines.some((outline) => outline.id !== ownerId
      && Math.abs(outline.box.minX - box.minX) <= SAME_OUTLINE_MM && Math.abs(outline.box.maxX - box.maxX) <= SAME_OUTLINE_MM
      && Math.abs(outline.box.minY - box.minY) <= SAME_OUTLINE_MM && Math.abs(outline.box.maxY - box.maxY) <= SAME_OUTLINE_MM
      && Math.abs(outline.area - area) <= SAME_OUTLINE_AREA * Math.max(outline.area, area));
  };
}

function perimeter(ring: Point2D[]): number {
  let total = 0;
  for (let index = 1; index < ring.length; index += 1) total += Math.hypot(ring[index]!.x - ring[index - 1]!.x, ring[index]!.y - ring[index - 1]!.y);
  return total;
}

function closed(ring: Point2D[]): Point2D[] {
  const first = ring[0];
  const last = ring[ring.length - 1];
  return first && last && (first.x !== last.x || first.y !== last.y) ? [...ring, first] : ring;
}

function circle(center: Point2D, radius: number): Point2D[] {
  const steps = 12;
  return Array.from({ length: steps + 1 }, (_, step) => {
    const angle = (step / steps) * Math.PI * 2;
    return { x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius };
  });
}

/**
 * Sand as a staggered grid of dots kept clear of the bunker's edge, each a
 * near-zero segment that a round cap turns into a dot.
 */
function stipple(polygon: Polygon2D, widthMm: number): Point2D[][] {
  const spacing = Math.max(widthMm * 4, 0.7);
  const clearance = spacing / 2;
  const box = ringBounds(polygon.outer);
  const edges = [polygon.outer, ...polygon.holes].flatMap((ring) => ring.slice(1).map((point, index) => [ring[index]!, point] as const));
  const dots: Point2D[][] = [];
  const rowHeight = spacing * Math.sqrt(3) / 2;
  for (let row = 0, y = box.minY + rowHeight / 2; y < box.maxY; row += 1, y += rowHeight) {
    for (let x = box.minX + (row % 2 ? spacing / 2 : 0) + spacing / 4; x < box.maxX; x += spacing) {
      const point = { x, y };
      if (!pointInPolygon(point, polygon)) continue;
      if (edges.some(([a, b]) => distanceToSegment(point, a, b) < clearance)) continue;
      dots.push([point, { x: x + 0.01, y }]);
    }
  }
  return dots;
}
