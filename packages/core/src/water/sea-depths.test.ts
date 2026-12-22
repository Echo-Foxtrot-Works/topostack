import { describe, expect, it } from "vitest";
import { DEFAULT_PROJECT, createSyntheticSource, generateGeometry, type SeaDepthsV1, type SourceBundleV1, type WaterAreaV1 } from "../index.js";
import { applySeaDepths } from "./sea-depths.js";

// 11 x 11 cells over 100 mm; the sea fills the east side, columns 6 to 10.
const config = { ...DEFAULT_PROJECT, widthMm: 100, heightMm: 100 };
const size = 11;
const rect = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }, { x: x0, y: y0 }];
const area = (kind: "ocean" | "lake", x0: number, x1: number): WaterAreaV1 => ({ id: kind, kind, polygon: { outer: rect(x0, -60, x1, 60), holes: [] } });
const ocean = area("ocean", 5, 60);
const cells = (value: (column: number) => number) => Float32Array.from({ length: size * size }, (_, index) => value(index % size));
const depths = (id: string, value: (column: number) => number): SeaDepthsV1 => ({ source: { id, name: id, nativeResolutionM: 4, verticalDatum: "NAVD88" }, values: cells(value) });
const base = createSyntheticSource(config);
// A fjord: the base composite holds 30 m everywhere, over water and land alike.
const fjord = (patch: Partial<SourceBundleV1>): SourceBundleV1 => ({
  ...base, sourceKind: "real", waterAreas: [ocean],
  elevation: { width: size, height: size, values: cells((column) => 30 + column), min: 30, max: 40 },
  terrainSelection: { policy: "terrain-priority-v1", attempts: [], sources: [{ id: "mapzen", name: "Mapzen", fraction: 1, verticalDatum: "Source-dependent" }] },
  ...patch,
});
const row = (source: SourceBundleV1) => [...source.elevation.values.subarray(0, size)];

describe("sea depths", () => {
  it("replaces base terrain of any height inside mapped sea and nowhere else", () => {
    // The grid claims water from column 3 on, but misses column 8.
    const source = fjord({ seaDepths: [depths("fine", (column) => (column < 3 || column === 8 ? Number.NaN : -50))] });
    const result = applySeaDepths(source, config);
    expect(row(result)).toEqual([30, 31, 32, 33, 34, 35, -50, -50, 38, -50, -50]);
    // The loaded source is reused when settings change, so it must stay as it was.
    expect(row(source)[6]).toBe(36);
    expect(result.terrainSelection!.sources.map(({ id, fraction }) => [id, Number(fraction.toFixed(4))])).toEqual([["mapzen", 0.6364], ["fine", 0.3636]]);
  });

  it("keeps the elevation as loaded without a sea outline", () => {
    const seaDepths = [depths("fine", () => -50)];
    for (const waterAreas of [undefined, [], [area("lake", 5, 60)]]) {
      const source = fjord({ seaDepths, waterAreas });
      expect(applySeaDepths(source, config)).toBe(source);
    }
    const plain = fjord({});
    expect(applySeaDepths(plain, config)).toBe(plain);
    const elsewhere = fjord({ seaDepths: [depths("fine", (column) => (column < 5 ? -50 : Number.NaN))] });
    expect(applySeaDepths(elsewhere, config)).toBe(elsewhere);
  });

  it("prefers the best source and adds to a share it already has", () => {
    const source = fjord({ seaDepths: [depths("best", (column) => (column < 8 ? -50 : Number.NaN)), depths("next", () => -9)] });
    source.terrainSelection!.sources = [{ ...source.terrainSelection!.sources[0]!, fraction: 0.5 }, { id: "best", name: "best", fraction: 0.5, verticalDatum: "NAVD88" }];
    const result = applySeaDepths(source, config);
    expect(row(result).slice(5)).toEqual([35, -50, -50, -9, -9, -9]);
    expect(result.terrainSelection!.sources.map(({ id, fraction }) => [id, Number(fraction.toFixed(4))])).toEqual([["mapzen", 0.0455], ["best", 0.6818], ["next", 0.2727]]);
  });

  it("rejects depths that do not match the grid", () => {
    expect(() => applySeaDepths(fjord({ seaDepths: [{ ...depths("fine", () => -50), values: new Float32Array(4) }] }), config)).toThrow("do not match");
  });

  it("reaches the generated model and its recorded sources", () => {
    const project = { ...config, showWaterDepth: true };
    const seaDepths = [depths("fine", () => -50)];
    const deep = generateGeometry(project, fjord({ seaDepths }));
    expect(deep.minElevationM).toBeLessThan(-40);
    expect(deep.terrainSelection!.sources.map(({ id }) => id)).toContain("fine");
    // Map data failed to load: the same model as without the depths.
    const failed = { waterAreas: [], vectorStatus: "unavailable" as const };
    expect(generateGeometry(project, fjord({ ...failed, seaDepths })).layers).toEqual(generateGeometry(project, fjord(failed)).layers);
  });
});
