import { clipPolyline, distanceToSegment, pointInPolygon, ringBounds, signedArea } from "../primitives/geometry2d.js";
import { offsetPolygons } from "../primitives/offset.js";
import { DEFAULT_GOLF_WIDTH_MM, type GolfFeatureV1, type GolfLineKind, type LineStyleV1, type MarkingFeature, type Point2D, type Polygon2D, type ProjectConfigV1 } from "../types.js";

/**
 * Golf courses in one of two styles. Both draw smooth outlines and dotted
 * cart paths. The yardage book adds greens and tees engraved solid with a
 * clear dot for the cup, mowing stripes across fairways and ripples inside
 * water hazards; the clean style stops at the outlines. Stippled sand, dashed
 * play lines, hole numbers and pins are switched on their own in either.
 * Like public land, everything lies on the ground wherever it is, so routing
 * drapes it over every layer.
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
 * Textures are finer than outlines so they read as tone, not shape.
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
    case "fairway-stripes":
    case "water-ripples": return { widthMm: width * 0.75 };
    default: return { widthMm: width };
  }
}

/** A solid engraved area (a green or a tee), with any cups as holes. */
export interface GolfFill {
  id: string;
  golfKind: GolfLineKind;
  polygon: Polygon2D;
}

/** Kinds engraved as outlines. Rough and the course outline mostly duplicate other edges at model scale. */
const OUTLINED = new Set<GolfLineKind>(["fairway", "green", "tee", "bunker", "water_hazard", "driving_range"]);
const FILLED = new Set<GolfLineKind>(["green", "tee"]);
/** Smallest outline drawn; anything shorter is a smudge, not a shape. */
const MIN_RING_PERIMETER_FACTOR = 3;
const PIN_RADIUS_MM = 0.5;
/** Corner-cutting passes: two turn OSM's straight runs into curves without visibly shrinking a green. */
const SMOOTHING_PASSES = 2;
/** A vertex this close to the crop edge was made by clipping, and the edge it lies on stays straight. */
const CROP_EDGE_MM = 1e-3;

export interface GolfLabelCandidate {
  id: string;
  label: string;
  /** The tee end of the play line. */
  anchor: Point2D;
  /** Unit vector pointing back from the tee, away from the hole, where the number goes. */
  away: Point2D;
}

export interface GolfMarks {
  lines: MarkingFeature[];
  fills: GolfFill[];
  labels: GolfLabelCandidate[];
}

type GolfConfig = Pick<ProjectConfigV1, "golf" | "lineStyle" | "minimumFeatureMm" | "widthMm" | "heightMm">;

export function golfFeatures(features: readonly GolfFeatureV1[], config: GolfConfig): GolfMarks {
  const golf = config.golf;
  if (!golf) return { lines: [], fills: [], labels: [] };
  const lines: MarkingFeature[] = [];
  const fills: GolfFill[] = [];
  const labels: GolfLabelCandidate[] = [];
  const minPerimeter = config.minimumFeatureMm * MIN_RING_PERIMETER_FACTOR;
  const drawnOutline = outlineIndex(features);
  const onCropEdge = cropEdge(config);
  const smooth = (polygon: Polygon2D): Polygon2D => ({ outer: smoothRing(polygon.outer, onCropEdge), holes: polygon.holes.map((hole) => smoothRing(hole, onCropEdge)) });
  const width = config.lineStyle.golfMm ?? DEFAULT_GOLF_WIDTH_MM;
  const yardage = golf.style !== "clean";
  // Cups are cut out of the solid green they sit on; any other pin is drawn as a ring.
  const pins = golf.pins ? features.filter((feature) => feature.kind === "pin" && feature.points?.[0]).map((feature) => ({ id: feature.id, center: feature.points![0]!, used: false })) : [];
  for (const feature of features) {
    let index = 0;
    const line = (points: Point2D[], golfKind: GolfLineKind = feature.kind): MarkingFeature => ({ id: `golf-${feature.id}-${index++}`, kind: "golf", operation: "engrave", golfKind, points });
    if (OUTLINED.has(feature.kind)) {
      for (const [polygonIndex, raw] of (feature.polygons ?? []).entries()) {
        if (perimeter(raw.outer) < minPerimeter) continue;
        const polygon = smooth(raw);
        lines.push(line(closed(polygon.outer)));
        // A fairway's holes are mostly the bunkers and greens inside it, which draw their own outline.
        polygon.holes.forEach((hole, holeIndex) => {
          if (perimeter(hole) >= minPerimeter && !drawnOutline(raw.holes[holeIndex]!, feature.id)) lines.push(line(closed(hole)));
        });
        if (yardage && FILLED.has(feature.kind)) {
          const cups = feature.kind === "green" ? pins.filter((pin) => !pin.used && cupFits(pin.center, polygon)).map((pin) => {
            pin.used = true;
            return circle(pin.center, PIN_RADIUS_MM).reverse();
          }) : [];
          fills.push({ id: `golf-${feature.id}-fill-${polygonIndex}`, golfKind: feature.kind, polygon: { outer: closed(polygon.outer), holes: [...polygon.holes.map(closed), ...cups] } });
        }
        if (yardage && feature.kind === "fairway") for (const stripe of mowingStripes(polygon, width)) lines.push(line(stripe, "fairway-stripes"));
        if (yardage && feature.kind === "water_hazard") for (const ripple of ripples(polygon, width)) lines.push(line(ripple, "water-ripples"));
        if (feature.kind === "bunker" && golf.bunkerTexture) {
          for (const dot of stipple(polygon, golfStroke("bunker-texture", config.lineStyle).widthMm)) lines.push(line(dot, "bunker-texture"));
        }
      }
    } else if (feature.kind === "hole" && golf.holes && feature.points && feature.points.length >= 2) {
      // Play lines stay straight, as a yardage book draws them.
      lines.push(line(feature.points));
    } else if (feature.kind === "hole-number" && golf.holeNumbers && feature.ref && feature.points?.[0] && feature.bearingDeg !== undefined) {
      // Play runs along the bearing (north is up, y grows down); the number sits behind the tee.
      const radians = feature.bearingDeg * Math.PI / 180;
      labels.push({ id: `golf-${feature.id}`, label: feature.ref, anchor: feature.points[0], away: { x: -Math.sin(radians), y: Math.cos(radians) } });
    } else if (feature.kind === "cartpath" && feature.points && feature.points.length >= 2) {
      lines.push(line(smoothLine(feature.points)));
    }
  }
  for (const pin of pins) if (!pin.used) lines.push({ id: `golf-${pin.id}-0`, kind: "golf", operation: "engrave", golfKind: "pin", points: circle(pin.center, PIN_RADIUS_MM) });
  return { lines, fills, labels };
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

/** The loader clips areas to the crop rectangle; vertices on its edge came from that cut. */
function cropEdge(config: Pick<ProjectConfigV1, "widthMm" | "heightMm">): (point: Point2D) => boolean {
  const halfWidth = config.widthMm / 2;
  const halfHeight = config.heightMm / 2;
  return (point) => Math.abs(Math.abs(point.x) - halfWidth) <= CROP_EDGE_MM || Math.abs(Math.abs(point.y) - halfHeight) <= CROP_EDGE_MM;
}

/**
 * Chaikin corner cutting. A ring is smoothed all the way round unless the
 * crop cut it: then each run between crop-edge vertices is smoothed with its
 * ends held, so the cut stays on the crop edge. The result does not depend
 * on where a ring starts or which way it winds, so a fairway's hole and the
 * bunker it outlines stay one path.
 */
export function smoothRing(ring: Point2D[], fixed: (point: Point2D) => boolean, passes = SMOOTHING_PASSES): Point2D[] {
  const open = closed(ring).slice(0, -1);
  if (open.length < 3) return closed(ring);
  const pinned = open.flatMap((point, index) => fixed(point) ? [index] : []);
  if (!pinned.length) {
    let points = open;
    for (let pass = 0; pass < passes; pass += 1) points = points.flatMap((point, index) => cut(point, points[(index + 1) % points.length]!));
    return closed(points);
  }
  const start = pinned[0]!;
  const rotated = [...open.slice(start), ...open.slice(0, start), open[start]!];
  const result: Point2D[] = [];
  let runStart = 0;
  for (let index = 1; index < rotated.length; index += 1) {
    if (index < rotated.length - 1 && !fixed(rotated[index]!)) continue;
    const run = smoothLine(rotated.slice(runStart, index + 1), passes);
    result.push(...(result.length ? run.slice(1) : run));
    runStart = index;
  }
  return closed(result);
}

/** Chaikin corner cutting along an open line, holding both ends. */
function smoothLine(points: Point2D[], passes = SMOOTHING_PASSES): Point2D[] {
  if (points.length < 3) return points;
  let line = points;
  for (let pass = 0; pass < passes; pass += 1) {
    const next = [line[0]!];
    for (let index = 0; index < line.length - 1; index += 1) next.push(...cut(line[index]!, line[index + 1]!));
    next.push(line.at(-1)!);
    line = next;
  }
  return line;
}

function cut(from: Point2D, to: Point2D): [Point2D, Point2D] {
  return [
    { x: from.x * 0.75 + to.x * 0.25, y: from.y * 0.75 + to.y * 0.25 },
    { x: from.x * 0.25 + to.x * 0.75, y: from.y * 0.25 + to.y * 0.75 },
  ];
}

/** A cup is cut only where the whole dot lands on the green, clear of its edge. */
function cupFits(center: Point2D, polygon: Polygon2D): boolean {
  if (!pointInPolygon(center, polygon)) return false;
  return [polygon.outer, ...polygon.holes].every((ring) => ring.slice(1).every((point, index) => distanceToSegment(center, ring[index]!, point) > PIN_RADIUS_MM * 2));
}

/**
 * Mowing stripes: bands across the fairway's long axis, every other band
 * shaded with fine lines along it, as a yardage book tints the cut grass.
 * The lines stop short of the outline so the edge stays crisp.
 */
function mowingStripes(polygon: Polygon2D, widthMm: number): Point2D[][] {
  const band = Math.max(1.5, widthMm * 14);
  const spacing = Math.max(widthMm * 2.5, 0.4);
  const clearance = Math.max(widthMm * 2, 0.3);
  const { center, along } = principalAxis(polygon.outer);
  const across = { x: -along.y, y: along.x };
  let low = Infinity;
  let high = -Infinity;
  let reach = 0;
  for (const point of polygon.outer) {
    const offset = { x: point.x - center.x, y: point.y - center.y };
    const t = offset.x * along.x + offset.y * along.y;
    low = Math.min(low, t);
    high = Math.max(high, t);
    reach = Math.max(reach, Math.abs(offset.x * across.x + offset.y * across.y));
  }
  const stripes: Point2D[][] = [];
  // Bands are counted from the centre so the pattern does not shift with the crop.
  for (let bandIndex = Math.floor(low / band); bandIndex * band < high; bandIndex += 1) {
    if (bandIndex % 2 !== 0) continue;
    for (let t = bandIndex * band + spacing / 2; t < (bandIndex + 1) * band; t += spacing) {
      if (t < low || t > high) continue;
      const base = { x: center.x + along.x * t, y: center.y + along.y * t };
      const span = [{ x: base.x - across.x * (reach + 1), y: base.y - across.y * (reach + 1) }, { x: base.x + across.x * (reach + 1), y: base.y + across.y * (reach + 1) }];
      for (const piece of clipPolyline(span, [polygon])) {
        const trimmed = trim(piece, clearance);
        if (trimmed) stripes.push(trimmed);
      }
    }
  }
  return stripes;
}

/** The ring's centroid and its long axis (unit vector), from the covariance of its vertices. */
function principalAxis(ring: Point2D[]): { center: Point2D; along: Point2D } {
  const points = closed(ring).slice(0, -1);
  const center = { x: points.reduce((sum, point) => sum + point.x, 0) / points.length, y: points.reduce((sum, point) => sum + point.y, 0) / points.length };
  let xx = 0;
  let xy = 0;
  let yy = 0;
  for (const point of points) {
    const dx = point.x - center.x;
    const dy = point.y - center.y;
    xx += dx * dx;
    xy += dx * dy;
    yy += dy * dy;
  }
  const angle = 0.5 * Math.atan2(2 * xy, xx - yy);
  return { center, along: { x: Math.cos(angle), y: Math.sin(angle) } };
}

/** A straight piece shortened by `by` at each end, or nothing when too little is left. */
function trim(piece: Point2D[], by: number): Point2D[] | undefined {
  const start = piece[0]!;
  const end = piece.at(-1)!;
  const length = Math.hypot(end.x - start.x, end.y - start.y);
  if (length <= by * 3) return undefined;
  const ux = (end.x - start.x) / length;
  const uy = (end.y - start.y) / length;
  return [{ x: start.x + ux * by, y: start.y + uy * by }, { x: end.x - ux * by, y: end.y - uy * by }];
}

/** Water as two rings following the shore inside it, like the ripples a chart draws. */
function ripples(polygon: Polygon2D, widthMm: number): Point2D[][] {
  const spacing = Math.max(widthMm * 5, 0.8);
  return [1, 2].flatMap((step) => offsetPolygons([polygon], -spacing * step, "round").flatMap((ring) => [ring.outer, ...ring.holes].map(closed)));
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
