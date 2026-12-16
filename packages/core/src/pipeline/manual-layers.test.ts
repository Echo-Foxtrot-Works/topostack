import { describe, expect, it } from "vitest";
import { buildFabricationPackage, DEFAULT_PROJECT, generateGeometry, parseProject, planTerrainStack } from "../index.js";
import { bowlLake, gridSource, lakeArea } from "../test-support/sources.js";

describe("manual terrain layers", () => {
  const project = { ...DEFAULT_PROJECT, optimizeMaterialUse: false, manualLayers: { floor: false, water: 1, land: 2 } };
  const source = { ...bowlLake(project), waterAreas: [lakeArea()] };

  it.each([false, true])("cuts the chosen lake and land sheets with floor=%s", async (floor) => {
    const config = parseProject({ ...project, manualLayers: { ...project.manualLayers, floor } });
    const depth = floor ? 2 : 1;
    const result = generateGeometry(config, source);
    expect(result.layers).toHaveLength(depth + 2);
    expect(result.layers[0]!.polygons[0]!.holes).toHaveLength(0);
    expect(result.waterSurfaces[0]?.layerIndex).toBe(depth);
    const holeWidth = (index: number) => Math.max(...result.layers[index]!.polygons[0]!.holes[0]!.map(p => p.x));
    expect(holeWidth(depth)).toBeCloseTo(40, -1);
    if (floor) expect(holeWidth(1)).toBeLessThan(holeWidth(2));
    const output = buildFabricationPackage(result, config);
    expect(await output.master.blob.text()).toContain(floor ? "layer-04" : "layer-03");
    const thick = { ...config, materialThicknessMm: 6 };
    expect(planTerrainStack(thick, 800, source.bounds, 500).stackHeightMm).toBe(6 * (depth + 2));
    expect(generateGeometry(thick, source).layers).toHaveLength(depth + 2);
  });

  it("uses saved cuts for the actual outline, automatic neighbors and export", async () => {
    const config = parseProject({ ...project, manualLayers: { floor: false, water: 0, land: 5, thresholdsM: [10, null, 70, null] } });
    const grid = gridSource(config, 101, x => 50 + x * 50);
    const result = generateGeometry(config, grid);
    expect(result.layers.map(layer => layer.elevationM)).toEqual([0, 10, 40, 70, 85]);
    const edge = Math.min(...result.layers[3]!.polygons[0]!.outer.map(p => p.x));
    expect(edge).toBeCloseTo(config.widthMm * 0.2, 1);
    const output = buildFabricationPackage(result, config);
    const manifest = JSON.parse(await output.files.find(file => file.filename.endsWith("-project.json"))!.blob.text());
    expect(manifest.result.layers[3].elevationM).toBe(70);
    expect(parseProject(manifest.project).manualLayers).toEqual(config.manualLayers);
  });

  it("changes a depth cut independently of the shoreline and upper land", () => {
    const manualLayers = { ...project.manualLayers, floor: true };
    const auto = generateGeometry({ ...project, manualLayers }, source);
    const cut = (auto.layers[1]!.elevationM + auto.layers[2]!.elevationM) / 2;
    const result = generateGeometry({ ...project, manualLayers: { ...manualLayers, thresholdsM: [cut, null, null] } }, source);
    expect(result.layers[1]!.elevationM).toBe(cut);
    expect(result.layers[1]!.polygons).not.toEqual(auto.layers[1]!.polygons);
    expect(result.layers.slice(2).map(layer => layer.elevationM)).toEqual(auto.layers.slice(2).map(layer => layer.elevationM));
  });

  it("rejects unordered, malformed and mismatched cuts", () => {
    for (const thresholdsM of [[5, 5], [50, 20], [1], [null, Infinity], ["10", null], {}]) {
      expect(() => parseProject({ ...project, manualLayers: { ...project.manualLayers, thresholdsM } })).toThrow();
    }
  });

  it("fits the ocean to a circular cut and ignores deep corners outside it", () => {
    const config = { ...project, cropShape: "circle" as const, widthMm: 100, heightMm: 100,
      manualLayers: { floor: true, water: 1, land: 2 } };
    const sea = lakeArea({ kind: "ocean", polygon: { outer: [
      { x: 0, y: -60 }, { x: 60, y: -60 }, { x: 60, y: 60 }, { x: 0, y: 60 }, { x: 0, y: -60 },
    ], holes: [] } });
    const grid = gridSource(config, 96, (x, y) => x > 0.85 && y > 0.85 ? -5000 : -100 * x);
    const result = generateGeometry(config, { ...grid, waterAreas: [sea] });
    expect(result.layers).toHaveLength(4);
    expect(result.layers[0]!.elevationM).toBeGreaterThan(-110);
    const edge = (index: number) => Math.max(...result.layers[index]!.polygons[0]!.outer.map(p => p.x));
    expect(edge(1)).toBeGreaterThan(15);
    expect(edge(1)).toBeLessThan(35);
    expect(Math.abs(edge(2))).toBeLessThan(2);
  });

  it("allows all land and keeps identical sheets on flat ground", () => {
    const config = { ...project, manualLayers: { floor: false, water: 0, land: 4 } };
    expect(generateGeometry(config, gridSource(config, 32, () => 100)).layers).toHaveLength(4);
  });

  it("ignores manual counts for engraving and rejects invalid sheet counts", () => {
    expect(generateGeometry({ ...project, outputMode: "engraving", showEngravingContours: false }, source).layers).toHaveLength(1);
    for (const land of [0, -1, 1.5, 101]) expect(() => parseProject({ ...project, manualLayers: { ...project.manualLayers, land } })).toThrow();
  });
});
