import { close, ringBounds, segmentsIntersect, signedArea } from "./geometry2d.js";
import { MAX_CUSTOM_CROP_POINTS, type Point2D } from "../types.js";

/** The same check guards editor drafts, untrusted projects and generation.
 * Bound the vertex count before testing every pair of non-adjacent edges. */
export function validCustomCrop(points: unknown): points is Point2D[] {
  if (!Array.isArray(points) || points.length < 3 || points.length > MAX_CUSTOM_CROP_POINTS) return false;
  for (const point of points) if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return false;
  const { minX, minY, maxX, maxY } = ringBounds(points);
  if (minX !== 0 || minY !== 0 || maxX !== 1 || maxY !== 1) return false;
  const ring = close(points);
  if (ring.length === points.length || Math.abs(signedArea(ring)) < 1e-8) return false;
  for (let i = 0; i < points.length; i++) {
    const a = ring[i]!, b = ring[i + 1]!;
    if (a.x === b.x && a.y === b.y) return false;
    for (let j = i + 2; j < points.length; j++) {
      if (i === 0 && j === points.length - 1) continue;
      if (segmentsIntersect(a, b, ring[j]!, ring[j + 1]!)) return false;
    }
  }
  return true;
}
