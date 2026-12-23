import { contours } from "d3-contour";
import { describe, expect, it } from "vitest";
import { DEFAULT_PROJECT, type ElevationGrid, type Point2D, type WaterAreaV1 } from "../index.js";
import { contourToMm } from "../pipeline/contours.js";
import { traceableCoastline } from "./coastline-trace.js";
import { fitTerrainToCoastline } from "./water.js";

// 101 x 101 cells over 100 mm, so one cell is one millimeter.
const config = { ...DEFAULT_PROJECT, widthMm: 100, heightMm: 100 };
const size = 101;
const gridOf = (value: (x: number, y: number) => number): ElevationGrid => {
  const values = Float32Array.from({ length: size * size }, (_, index) => value(index % size - 50, Math.floor(index / size) - 50));
  return { width: size, height: size, values, min: Math.min(...values), max: Math.max(...values) };
};
const sea = (id: string, outer: Point2D[], holes: Point2D[][] = []): WaterAreaV1 => ({ id, kind: "ocean", polygon: { outer, holes } });
const box = (x0: number, y0: number, x1: number, y1: number): Point2D[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }, { x: x0, y: y0 }];
const at = (grid: ElevationGrid, x: number, y: number) => grid.values[(y + 50) * size + x + 50]!;
const coast = (grid: ElevationGrid): Point2D[] => contours().size([size, size]).smooth(true).thresholds([0])(grid.values as unknown as number[])[0]!
  .coordinates.flat(2).map((point) => contourToMm(point as [number, number], grid, config)).filter(({ x, y }) => Math.max(Math.abs(x), Math.abs(y)) < 40);

// A causeway 1.6 mm wide climbing 0.15 mm per mm across a 5 m deep bay.
const slope = 0.15, half = 0.8;
const strip = box(-49, 0, 49, 0).slice(0, 4).map(({ x }, index) => ({ x, y: x * slope + (index < 2 ? -half : half) }));
const bay = sea("bay", box(-50, -50, 50, 50), [strip]);
const acrossStrip = ({ x, y }: Point2D) => Math.abs(y - x * slope);

describe("traceable coastline", () => {
  it("follows a sloping causeway at its full width instead of stepping between cells", () => {
    const fitted = fitTerrainToCoastline(gridOf((x, y) => (Math.abs(y - x * slope) < half ? 1 : -5)), config, [bay]).grid;
    const before = coast(fitted).map(acrossStrip), after = coast(traceableCoastline(fitted, config, [bay], 5)).map(acrossStrip);
    const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
    expect(mean(before)).toBeLessThan(half * 0.8);
    expect(mean(after)).toBeCloseTo(half, 1);
    expect(Math.min(...after)).toBeGreaterThan(half * 0.85);
    expect(Math.max(...after)).toBeLessThan(half * 1.15);
  });

  it("keeps every cell on its own side of sea level and leaves the rest alone", () => {
    const grid = gridOf((x) => (x < 5.3 ? 40 : -20));
    const traced = traceableCoastline(grid, config, [sea("sea", box(5.3, -400, 400, 400))], 5);
    expect(at(traced, 5, 0)).toBeCloseTo(0.5 * 0.3, 3);
    expect(at(traced, 6, 0)).toBeCloseTo(-0.5 * 0.7, 3);
    expect(at(traced, 4, 0)).toBe(40);
    expect(at(traced, 7, 0)).toBe(-20);
    expect(at(grid, 5, 0)).toBe(40);
    // Shore cells stay under the first land step however thin the steps are.
    expect(at(traceableCoastline(grid, config, [sea("sea", box(5.3, -400, 400, 400))], 0.2), 5, 0)).toBeLessThan(0.1);
  });

  it("does not read a seam between two sea areas as shore", () => {
    const grid = gridOf((x) => (x < 5.3 ? 3 : -20));
    const whole = traceableCoastline(grid, config, [sea("sea", box(5.3, -60, 60, 60))], 5);
    const split = traceableCoastline(grid, config, [sea("north", box(5.3, -60, 60, 0.4)), sea("south", box(5.3, 0.4, 60, 60))], 5);
    expect(at(split, 20, 0)).toBe(-20);
    expect(at(split, 5, 10)).toBe(at(whole, 5, 10));
  });

  it("traces tidal water but not a lake beside the coast", () => {
    const grid = gridOf((x, y) => (x > 5.3 || (y > -3.4 && y < 3.4 && x > -20.5) ? -2 : 3));
    const creek: WaterAreaV1 = { id: "creek", kind: "lake", outlineSource: "osm", polygon: { outer: box(-20.5, -3.4, 5.3, 3.4), holes: [] } };
    const areas = [sea("sea", box(5.3, -60, 60, 60)), creek];
    const { tidalMask } = fitTerrainToCoastline(grid, config, areas);
    expect(at(traceableCoastline(grid, config, areas, 5, tidalMask), -10, 3)).toBeCloseTo(-0.5 * 0.4, 3);
    const lake = traceableCoastline(grid, config, [areas[0]!, { ...creek, maxDepthM: 4 }], 5);
    expect(at(lake, -10, 3)).toBe(-2);
  });

  it("keeps ground below sea level behind a dike, and inland grids, as they are", () => {
    const polder = gridOf((x) => (x > 5.3 ? -10 : -4));
    const traced = traceableCoastline(polder, config, [sea("sea", box(5.3, -60, 60, 60))], 5);
    expect(at(traced, 5, 0)).toBe(-4);
    const inland = gridOf(() => 12);
    expect(traceableCoastline(inland, config, [], 5)).toBe(inland);
    expect(traceableCoastline(polder, config, [sea("sea", box(5.3, -60, 60, 60))], 0)).toBe(polder);
  });
});
