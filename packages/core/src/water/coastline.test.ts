import { describe, expect, it } from "vitest";
import { DEFAULT_PROJECT, createSyntheticSource, generateGeometry, type ElevationGrid, type Polygon2D, type WaterAreaV1 } from "../index.js";
import { COASTLINE_MARGIN_M, TIDAL_WATER_MAX_M, fitSeaToLadder, fitTerrainToCoastline, type CarvedWater } from "./water.js";

// 11 x 11 cells over 100 mm: cell x = (column / 10 - 0.5) * 100, so column 0 sits at -50 mm.
const config = { ...DEFAULT_PROJECT, widthMm: 100, heightMm: 100 };
const size = 11;
const rect = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }, { x: x0, y: y0 }];
// The sea fills the map's east side, from x = 5 mm (between columns 5 and 6).
const ocean: WaterAreaV1 = { id: "sea", kind: "ocean", polygon: { outer: rect(5, -60, 60, 60), holes: [] } };
const gridOf = (value: (column: number, row: number) => number): ElevationGrid => {
  const values = Float32Array.from({ length: size * size }, (_, index) => value(index % size, Math.floor(index / size)));
  return { width: size, height: size, values, min: Math.min(...values), max: Math.max(...values) };
};
const at = (grid: ElevationGrid, column: number, row: number) => grid.values[row * size + column]!;

describe("coastline fit", () => {
  it("sinks mapped sea the DEM has as land and raises reclaimed land connected to it", () => {
    // A coarse DEM: its shore lies two cells east of the vector one, and the
    // land next to the shore (columns 3-5) is a flat, dated 0 m.
    const dem = gridOf((column) => (column >= 8 ? -20 : column >= 6 ? 3 : column >= 3 ? 0 : 40));
    const { grid, loweredCells, raisedCells } = fitTerrainToCoastline(dem, config, [ocean]);
    expect(at(grid, 6, 4)).toBe(-COASTLINE_MARGIN_M);
    expect(at(grid, 7, 4)).toBe(-COASTLINE_MARGIN_M);
    expect(at(grid, 9, 4)).toBe(-20);
    expect(at(grid, 5, 4)).toBe(COASTLINE_MARGIN_M);
    expect(at(grid, 3, 4)).toBe(COASTLINE_MARGIN_M);
    expect(at(grid, 1, 4)).toBe(40);
    expect(loweredCells).toBe(2 * size);
    expect(raisedCells).toBe(3 * size);
    expect(grid.min).toBe(-20);
  });

  it("keeps a polder behind a dike and leaves lakes and inland grids alone", () => {
    // Column 5 is a dike; columns 2-4 a polder at -4 m behind it; a lake sits inside the polder.
    const dem = gridOf((column) => (column >= 6 ? -10 : column === 5 ? 6 : column >= 2 ? -4 : 10));
    const lake: WaterAreaV1 = { id: "lake", kind: "lake", polygon: { outer: rect(-32, -12, -18, 12), holes: [] } };
    const { grid, raisedCells } = fitTerrainToCoastline(dem, config, [ocean, lake]);
    expect(raisedCells).toBe(0);
    expect(at(grid, 3, 5)).toBe(-4);
    expect(at(grid, 5, 5)).toBe(6);
    const inland = gridOf(() => 0);
    expect(fitTerrainToCoastline(inland, config, [lake]).grid).toBe(inland);
  });

  it("joins depthless mapped water to the sea up to the tidal limit", () => {
    // A channel mapped as plain water runs west from the sea along rows 4-6.
    // The DEM shows its mouth as a metre of land, a sill at column 3 rises
    // past the tidal limit, and the channel beyond the sill is low again.
    const channel: WaterAreaV1 = { id: "osm-lake-0", kind: "lake", outlineSource: "osm", polygon: { outer: rect(-45, -15, 5, 15), holes: [] } };
    const dem = gridOf((column, row) => (column >= 6 ? -20 : row < 4 || row > 6 ? 10 : column === 3 ? TIDAL_WATER_MAX_M + 1 : column === 4 ? 1.5 : 1));
    const { grid, tidalMask } = fitTerrainToCoastline(dem, config, [ocean, channel]);
    expect(at(grid, 5, 5)).toBe(-COASTLINE_MARGIN_M);
    expect(at(grid, 4, 5)).toBe(-COASTLINE_MARGIN_M);
    expect(at(grid, 3, 5)).toBe(TIDAL_WATER_MAX_M + 1);
    expect(at(grid, 2, 5)).toBe(1);
    expect(tidalMask?.[5 * size + 5]).toBe(1);
    expect(tidalMask?.[5 * size + 2]).toBe(0);
    expect(tidalMask?.[5 * size + 8]).toBe(0);

    // Ground below sea level beside the channel is a polder, not reclaimed sea:
    // a dike (column 6 and up, outside the channel's rows) holds back the sea.
    const polder = gridOf((column, row) => (row < 4 || row > 6 ? (column >= 6 ? 5 : -3) : column >= 6 ? -20 : 1));
    const fitted = fitTerrainToCoastline(polder, config, [{ ...ocean, polygon: { outer: rect(5, -15, 60, 15), holes: [] } }, channel]);
    expect(at(fitted.grid, 3, 5)).toBe(-COASTLINE_MARGIN_M);
    expect(at(fitted.grid, 3, 1)).toBe(-3);

    // Water with depth data is a lake whatever it touches, and so is water
    // that does not reach the sea.
    for (const lake of [{ ...channel, maxDepthM: 4 }, { ...channel, outlineSource: undefined }, { ...channel, polygon: { outer: rect(-45, -15, -5, 15), holes: [] } }]) {
      const kept = fitTerrainToCoastline(dem, config, [ocean, lake]);
      expect(kept.tidalMask).toBeUndefined();
      expect(at(kept.grid, 4, 5)).toBe(1.5);
    }
  });

  it("deepens tidal water with the sea when the sea depth is fitted", () => {
    const values = Float32Array.from([-10, -4, -0.5, 1]);
    const carved: CarvedWater = {
      grid: { width: 2, height: 2, values, min: -10, max: 1 },
      surfaces: [{ id: "sea", kind: "ocean", polygons: [], surfaceElevationM: 0, bedElevationM: -10, layerIndex: 0, depthSource: "surveyed" }],
      surfaceCells: [Int32Array.from([0, 1])],
      tidalMask: Uint8Array.from([0, 0, 1, 1]),
      warnings: [],
      waterMask: Uint8Array.from([1, 1, 1, 1]),
    };
    // Ten metres of sea stretched to thirty: every depth triples.
    const fitted = fitSeaToLadder(carved, config, -30, -10);
    expect(Array.from(fitted.grid.values)).toEqual([expect.closeTo(-30, 3), -12, -1.5, 1]);
    expect(fitted.tidalMask).toBe(carved.tidalMask);
  });

  it("cuts a canal the DEM shows as land below sea level", () => {
    const source = createSyntheticSource({ ...config, outputMode: "stack" });
    const width = 64, height = 64;
    // Land rising west from the sea at x = +20 mm, with a canal the DEM puts at +1 m.
    const canal: WaterAreaV1 = { id: "osm-lake-0", kind: "lake", outlineSource: "osm", polygon: { outer: rect(-30, -4, 25, 4), holes: [] } };
    const values = Float32Array.from({ length: width * height }, (_, index) => {
      const x = ((index % width) / (width - 1) - 0.5) * 100, y = (Math.floor(index / width) / (height - 1) - 0.5) * 100;
      return x > 20 ? -30 : Math.abs(y) < 4 && x > -30 ? 1 : 2 + (20 - x);
    });
    const elevation = { width, height, values, min: -30, max: 72 };
    const sea: WaterAreaV1 = { id: "sea", kind: "ocean", polygon: { outer: rect(20, -60, 60, 60), holes: [] } };
    const result = generateGeometry({ ...config, outputMode: "stack" as const, showWaterDepth: true }, { ...source, elevation, waterAreas: [sea, canal] });
    const seaLevel = result.layers.find((layer) => Math.abs(layer.elevationM) < 1e-6)!;
    // The sea-level sheet is land; the canal through it is a cut, not a ridge.
    const inside = (point: { x: number; y: number }, ring: { x: number; y: number }[]) => {
      let hit = false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[i]!, b = ring[j]!;
        if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) hit = !hit;
      }
      return hit;
    };
    const covers = (point: { x: number; y: number }) => seaLevel.polygons.some((polygon) => inside(point, polygon.outer) && !polygon.holes.some((hole) => inside(point, hole)));
    expect(covers({ x: 0, y: 20 })).toBe(true);
    expect(covers({ x: 0, y: 0 })).toBe(false);
  });

  it("shows tidal water as sea in the previews and the water stencil", () => {
    const source = createSyntheticSource({ ...config, outputMode: "stack" });
    const width = 64, height = 64;
    const canal: WaterAreaV1 = { id: "osm-lake-0", kind: "lake", outlineSource: "osm", polygon: { outer: rect(-30, -4, 25, 4), holes: [] } };
    const values = Float32Array.from({ length: width * height }, (_, index) => {
      const x = ((index % width) / (width - 1) - 0.5) * 100, y = (Math.floor(index / width) / (height - 1) - 0.5) * 100;
      return x > 20 ? -30 : Math.abs(y) < 4 && x > -30 ? 1 : 2 + (20 - x);
    });
    const elevation = { width, height, values, min: -30, max: 72 };
    const sea: WaterAreaV1 = { id: "sea", kind: "ocean", polygon: { outer: rect(20, -60, 60, 60), holes: [] } };
    const result = generateGeometry({ ...config, outputMode: "stack" as const, showWaterDepth: true, paintTemplates: ["water"] }, { ...source, elevation, waterAreas: [sea, canal] });
    const inside = (point: { x: number; y: number }, ring: { x: number; y: number }[]) => {
      let hit = false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[i]!, b = ring[j]!;
        if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) hit = !hit;
      }
      return hit;
    };
    const covers = (polygons: Polygon2D[], point: { x: number; y: number }) => polygons.some((polygon) => inside(point, polygon.outer) && !polygon.holes.some((hole) => inside(point, hole)));
    const seaSurface = result.waterSurfaces.find((surface) => surface.kind === "ocean")!;
    // The canal is part of the sea's surface; the land beside it is not.
    expect(covers(seaSurface.polygons, { x: 0, y: 0 })).toBe(true);
    expect(covers(seaSurface.polygons, { x: 0, y: 20 })).toBe(false);
    expect(seaSurface.polygons).toHaveLength(1);
    const stencil = (result.paintRegions ?? []).filter((region) => region.kind === "water").flatMap((region) => region.polygons);
    expect(covers(stencil, { x: 0, y: 0 })).toBe(true);
    expect(covers(stencil, { x: 0, y: 20 })).toBe(false);
  });

  it("cuts a layered model's coast on the vector shore", () => {
    const source = createSyntheticSource({ ...config, outputMode: "stack" });
    const width = 64, height = 64;
    // Land rises inland from a DEM shore at x = +15 mm; the vector sea starts at x = 0.
    const values = Float32Array.from({ length: width * height }, (_, index) => {
      const x = ((index % width) / (width - 1) - 0.5) * 100;
      return x > 15 ? -30 : 15 - x;
    });
    const elevation = { width, height, values, min: -30, max: 65 };
    const sea: WaterAreaV1 = { id: "sea", kind: "ocean", polygon: { outer: rect(0, -60, 60, 60), holes: [] } };
    const project = { ...config, outputMode: "stack" as const, showWaterDepth: true };
    const eastEdge = (waterAreas: WaterAreaV1[]) => {
      const result = generateGeometry(project, { ...source, elevation, waterAreas });
      // Sea level is a step whenever there is an ocean; that sheet's east edge is the coast.
      const seaLevel = result.layers.find((layer) => Math.abs(layer.elevationM) < 1e-6)!;
      return Math.max(...seaLevel.polygons.flatMap((polygon) => polygon.outer.map((point) => point.x)).filter((x) => x < 49.9));
    };
    // Unfitted, the sheet would end where the DEM crosses sea level, at +15 mm.
    // Fitted, it ends on the vector shore at 0 mm, within one cell (100 / 63 mm).
    expect(Math.abs(eastEdge([sea]))).toBeLessThan(100 / 63);
  });
});
