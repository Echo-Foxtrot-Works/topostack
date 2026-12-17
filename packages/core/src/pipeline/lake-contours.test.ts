import { describe, expect, it } from "vitest";
import { createSyntheticSource, DEFAULT_PROJECT, generateGeometry, layerToSvg, type ProjectConfigV1, type WaterAreaV1 } from "../index.js";
import { engravingToSvg } from "../export/engraving-svg.js";

const size = 41;
const square = (r: number) => [{ x: -r, y: -r }, { x: r, y: -r }, { x: r, y: r }, { x: -r, y: r }, { x: -r, y: -r }];
const lake: WaterAreaV1 = {
  id: "basin", kind: "lake", hylakId: 1, surfaceElevationM: 100,
  polygon: { outer: square(40), holes: [] }, bathymetryOrigin: "sculpt",
  bathymetry: { width: size, height: size, contourBands: 4, depthsM: Float32Array.from({ length: size ** 2 },
    (_, i) => Math.max(0, 16 - Math.hypot(i % size - 20, Math.floor(i / size) - 20))) },
};
const project = { ...DEFAULT_PROJECT, widthMm: 100, heightMm: 100, showWater: true, showWaterDepth: false, optimizeMaterialUse: false };
function build(config: ProjectConfigV1, area = lake) {
  const geometry = generateGeometry(config, { ...createSyntheticSource(config, size), markings: [], waterAreas: [area],
    elevation: { width: size, height: size, values: new Float32Array(size ** 2).fill(100), min: 100, max: 100 } });
  const paths = geometry.layers.flatMap(layer => layer.markings.filter(mark => mark.id.startsWith("lake-depth-")));
  return { geometry, paths };
}

describe("engraved lake contours", () => {
  it.each([undefined, { floor: false, water: 1, land: 2 }, { floor: true, water: 0, land: 2 }])("engraves one exposed sheet with %j", manualLayers => {
    const { geometry, paths } = build({ ...project, manualLayers });
    expect(paths).toHaveLength(3);
    expect(paths.every(p => p.operation === "engrave" && p.kind === "water")).toBe(true);
    const sheets = geometry.layers.filter(layer => layer.markings.some(mark => paths.includes(mark)));
    expect(sheets).toHaveLength(1);
    expect(layerToSvg(geometry, sheets[0]!)).toContain("ENGRAVE-water");
  });
  it("optionally engraves depths in project units on the exposed water sheet", () => {
    const config = { ...project, showLakeDepthLabels: true, manualLayers: { floor: false, water: 1, land: 2 } };
    const { geometry, paths } = build(config);
    const labels = paths.filter(mark => mark.label);
    expect(labels.map(mark => mark.label)).toEqual(["4 m", "8 m", "12 m"]);
    expect(labels.every(mark => mark.operation === "engrave" && mark.kind === "label")).toBe(true);
    expect(layerToSvg(geometry, geometry.layers[0]!)).toContain("lake-depth-label-");
    const imperial = build({ ...config, units: "imperial" });
    expect(imperial.paths.filter(mark => mark.label).map(mark => mark.label)).toContain("13.1 ft");
    expect(build({ ...config, showWater: false }).paths).toHaveLength(0);
    expect(build({ ...config, manualLayers: { floor: true, water: 2, land: 2 } }).paths).toHaveLength(0);
  });
  it("moves an engraved label near its saved position without changing the contours", () => {
    const config = { ...project, showLakeDepthLabels: true };
    const { paths: original } = build(config);
    const depths = lake.bathymetry!;
    const make = (x: number, y: number) => build(config, {
      ...lake, bathymetry: { ...depths, contourLabelPositions: { 1: { x, y } } },
    }).paths;
    const right = make(30, 0);
    const left = make(-30, 0);
    const depthFour = (paths: typeof original) => paths.find(mark => mark.label === "4 m")!.points[0]!;
    expect(depthFour(right).x).toBeGreaterThan(20);
    expect(depthFour(left).x).toBeLessThan(-20);
    expect(right.filter(mark => !mark.label)).toEqual(original.filter(mark => !mark.label));
    expect(left.filter(mark => !mark.label)).toEqual(original.filter(mark => !mark.label));
  });
  it("uses the full depth range on a flat plate even when the deepest point is cropped out", () => {
    const config = { ...project, outputMode: "engraving" as const, showLakeDepthLabels: true };
    const { geometry, paths } = build(config, { ...lake, bathymetry: { ...lake.bathymetry!, contourMaxDepthM: 32 } });
    expect(paths.filter(mark => mark.label).map(mark => mark.label)).toEqual(["8 m"]);
    expect(engravingToSvg(geometry, config)).toContain("lake-depth-label-");
  });
  it("fits and engraves depth labels with the separate size override", () => {
    const config = { ...project, showLakeDepthLabels: true, textStyle: { ...project.textStyle, sizeMm: 10 } };
    const inherited = build(config).paths;
    const custom = build({ ...config, lakeDepthLabelSizeMm: 2 }).paths;
    expect(inherited.every(mark => !mark.label)).toBe(true);
    expect(custom.filter(mark => mark.label).map(mark => mark.textStyle)).toEqual(
      Array(3).fill({ ...config.textStyle, sizeMm: 2 }),
    );
    expect(custom.filter(mark => !mark.label)).toEqual(inherited);
  });
  it("fits and exports depth labels with their own font", () => {
    const config = { ...project, showLakeDepthLabels: true };
    const inherited = build(config);
    const custom = build({ ...config, lakeDepthLabelFont: "rounded" });
    expect(custom.paths.some(mark => mark.label)).toBe(true);
    expect(custom.paths.filter(mark => mark.label).every(mark =>
      mark.textStyle?.font === "rounded" && mark.textStyle.sizeMm === config.textStyle.sizeMm,
    )).toBe(true);
    expect(custom.paths.filter(mark => !mark.label)).toEqual(inherited.paths.filter(mark => !mark.label));
    const svg = ({ geometry }: typeof custom) => {
      const sheet = geometry.layers.find(layer => layer.markings.some(mark => mark.id.startsWith("lake-depth-label-")));
      return layerToSvg(geometry, sheet!);
    };
    expect(svg(custom)).toContain("lake-depth-label-");
    expect(svg(custom)).not.toBe(svg(inherited));
  });
  it("leaves contours intact when the type is too large to fit", () => {
    const config = { ...project, showLakeDepthLabels: true, textStyle: { ...project.textStyle, sizeMm: 10 } };
    expect(build(config).paths).toEqual(build(project).paths);
  });
  it("never repeats the edge of missing chart coverage as a contour", () => {
    const depthsM = Float32Array.from(lake.bathymetry!.depthsM, d => d > 3 ? 16 : NaN);
    expect(build(project, { ...lake, bathymetry: { ...lake.bathymetry!, depthsM } }).paths).toHaveLength(0);
  });
  it("keeps cut basins, hidden water and uncharted lakes free of added marks", () => {
    expect(build({ ...project, manualLayers: { floor: true, water: 2, land: 2 } }).paths).toHaveLength(0);
    expect(build({ ...project, showWater: false }).paths).toHaveLength(0);
    expect(build(project, { ...lake, bathymetryOrigin: undefined }).paths).toHaveLength(0);
  });
  it("uses the original chart range and clips out islands in a flat engraving", () => {
    const config = { ...project, outputMode: "engraving" as const };
    const { geometry, paths } = build(config, { ...lake, polygon: { outer: square(40), holes: [square(16)] },
      bathymetry: { ...lake.bathymetry!, contourMaxDepthM: 32 } });
    expect(paths.length).toBeGreaterThan(0);
    expect(paths.every(path => path.points.every(p => Math.max(Math.abs(p.x), Math.abs(p.y)) >= 15.99))).toBe(true);
    expect(engravingToSvg(geometry, config)).toContain("ENGRAVE-water");
  });
});
