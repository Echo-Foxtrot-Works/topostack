import { sampleIndexAt } from "../primitives/grid.js";
import type { ElevationGrid, Point2D, ProjectConfigV1, WaterAreaV1 } from "../types.js";
import { couldBeTidal, polygonCells } from "./water.js";

/** Height given to a point one cell from the shore, in metres, before the step limits it. */
const SHORE_SLOPE_M = 0.5;

type Segment = [ax: number, ay: number, bx: number, by: number];

/** The part of a segment over the grid, so an outline running far past the crop costs nothing. */
function clipToGrid([ax, ay]: [number, number], [bx, by]: [number, number], width: number, height: number): Segment | undefined {
  const dx = bx - ax, dy = by - ay;
  let from = 0, to = 1;
  for (const [step, room] of [[-dx, ax], [dx, width - 1 - ax], [-dy, ay], [dy, height - 1 - ay]] as const) {
    if (step === 0) { if (room < 0) return undefined; continue; }
    if (step < 0) from = Math.max(from, room / step); else to = Math.min(to, room / step);
  }
  return from < to ? [ax + dx * from, ay + dy * from, ax + dx * to, ay + dy * to] : undefined;
}

/**
 * Give the cells either side of the mapped coast heights in proportion to
 * their distance from it, so the sea-level contour falls on the outline itself.
 *
 * Contours are interpolated between cells. A sea cell at -5 m beside a
 * causeway cell at 1 m puts sea level most of the way to the causeway, and two
 * cells at -0.5 m and 0.5 m always put it halfway, so a straight shore steps
 * from cell to cell and a strip a cell or two wide loses half its width. Signed
 * distance is linear across a shore, which is what interpolation assumes.
 *
 * Only cells touching a shore change, and only for tracing: they stay on their
 * own side of sea level. Runs after every depth fit, which would rescale it.
 */
export function traceableCoastline(grid: ElevationGrid, config: ProjectConfigV1, areas: readonly WaterAreaV1[], stepM: number, tidalMask?: Uint8Array): ElevationGrid {
  const oceans = areas.filter((area) => area.kind === "ocean");
  if (!oceans.length || !(stepM > 0)) return grid;
  const { width, height } = grid;
  const sea = tidalMask ? Uint8Array.from(tidalMask) : new Uint8Array(width * height);
  for (const area of oceans) for (const index of polygonCells(area.polygon, grid, config)) sea[index] = 1;
  // A square of four neighbouring samples holds shore when they disagree.
  // Ground below sea level behind a dike is not shore and keeps its depth.
  const squares = new Uint8Array(width * height);
  const cells = new Uint8Array(width * height);
  for (let row = 0; row < height - 1; row += 1) for (let column = 0; column < width - 1; column += 1) {
    const index = row * width + column, corners = [index, index + 1, index + width, index + width + 1];
    const wet = corners.filter((corner) => sea[corner]).length;
    if (!wet || wet === 4) continue;
    squares[index] = 1;
    for (const corner of corners) if (sea[corner] ? grid.values[corner]! < 0 : grid.values[corner]! > 0) cells[corner] = 1;
  }
  // Outline segments by the shore squares they pass through, in cell units.
  // Seams between water areas and the crop's own edge lie in no shore square.
  const buckets = new Map<number, number[]>();
  const segments: Segment[] = [];
  const place = (point: Point2D): [number, number] => [sampleIndexAt(point.x, width, config.widthMm), sampleIndexAt(point.y, height, config.heightMm)];
  for (const area of areas) {
    if (area.kind !== "ocean" && !(tidalMask && couldBeTidal(area))) continue;
    for (const ring of [area.polygon.outer, ...area.polygon.holes]) for (let i = 0; i < ring.length; i += 1) {
      const inside = clipToGrid(place(ring[i]!), place(ring[(i + 1) % ring.length]!), width, height);
      if (!inside) continue;
      const [ax, ay, bx, by] = inside;
      const pieces = Math.max(1, Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay))));
      for (let piece = 0; piece < pieces; piece += 1) {
        const from = piece / pieces, to = (piece + 1) / pieces;
        const part: Segment = [ax + (bx - ax) * from, ay + (by - ay) * from, ax + (bx - ax) * to, ay + (by - ay) * to];
        const id = segments.push(part) - 1;
        for (let y = Math.max(0, Math.floor(Math.min(part[1], part[3]))); y <= Math.min(height - 2, Math.floor(Math.max(part[1], part[3]))); y += 1) for (let x = Math.max(0, Math.floor(Math.min(part[0], part[2]))); x <= Math.min(width - 2, Math.floor(Math.max(part[0], part[2]))); x += 1) {
          const square = y * width + x;
          if (!squares[square]) continue;
          const bucket = buckets.get(square);
          if (bucket) bucket.push(id); else buckets.set(square, [id]);
        }
      }
    }
  }
  const values = Float32Array.from(grid.values);
  const slope = Math.min(SHORE_SLOPE_M, stepM / 4);
  for (let index = 0; index < cells.length; index += 1) {
    if (!cells[index]) continue;
    const column = index % width, row = (index - column) / width;
    let nearest = Infinity;
    for (let y = Math.max(0, row - 2); y <= Math.min(height - 2, row + 1); y += 1) for (let x = Math.max(0, column - 2); x <= Math.min(width - 2, column + 1); x += 1) {
      for (const id of buckets.get(y * width + x) ?? []) {
        const [ax, ay, bx, by] = segments[id]!, dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy;
        const t = length ? Math.max(0, Math.min(1, ((column - ax) * dx + (row - ay) * dy) / length)) : 0;
        nearest = Math.min(nearest, Math.hypot(column - ax - t * dx, row - ay - t * dy));
      }
    }
    if (nearest === Infinity) continue;
    values[index] = (sea[index] ? -1 : 1) * slope * Math.max(1e-3, Math.min(2, nearest));
  }
  return { ...grid, values };
}
