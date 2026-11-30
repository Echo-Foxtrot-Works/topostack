import { describe, expect, it } from "vitest";
import { elevationLabelTexts } from "./pipeline/annotations.js";
import { buildProjectPackage, createSyntheticSource, DEFAULT_PROJECT, generateGeometry, isSeaSheet, planTerrainStack, type ProjectConfigV1, type SourceBundleV1, type WaterAreaV1 } from "./index.js";
import { engravingToSvg } from "./export/engraving-svg.js";
import { assemblyGuideToHtml } from "./export/assembly-guide.js";
import { carveWaterDepth } from "./water/water.js";
import { pointInRing, ringFitsInsidePolygon, rotatedPoint, segmentsIntersect } from "./primitives/geometry2d.js";
import { labelDimensions } from "./annotate/labels.js";

const bounds = { west: 0, east: 0.1, south: 0, north: 0.1 };
const base: ProjectConfigV1 = { ...DEFAULT_PROJECT, widthMm: 300, heightMm: 300, showWaterDepth: false, showWater: false, showRoads: false, showTrails: false, showNorthArrow: false, showScaleBar: false, showElevationLabels: false, showAlignmentGuides: false, optimizeMaterialUse: false, location: { ...DEFAULT_PROJECT.location, bounds } };
function source(config: ProjectConfigV1, value: (x: number, y: number) => number, size = 32): SourceBundleV1 {
  const values = Float32Array.from({ length: size * size }, (_, i) => value(i % size, Math.floor(i / size)));
  return { ...createSyntheticSource(config, size), sourceKind: "real", elevation: { width: size, height: size, values, min: Math.min(...values), max: Math.max(...values) } };
}
const ring = (points: number[][]) => points.map(([x, y]) => ({ x: x!, y: y! }));
const area = (points: Array<{ x: number; y: number }>) => Math.abs(points.reduce((sum, point, index) => { const next = points[(index + 1) % points.length]!; return sum + point.x * next.y - next.x * point.y; }, 0) / 2);

describe("fabrication geometry regressions", () => {
  it.each(["boundary", "grid"] as const)("preserves a sparse %s across all exposed layers", (kind) => {
    const config = { ...base, showBoundaries: true, showCoordinateGrid: kind === "grid" };
    const data = source(config, (x) => x / 31 * 500);
    data.markings = [{ id: "crossing", kind, operation: "engrave", points: [{ x: -149, y: 0 }, { x: 149, y: 0 }] }];
    const result = generateGeometry(config, data);
    const paths = result.layers.flatMap((layer) => layer.markings.filter((marking) => marking.id.startsWith("crossing-") && marking.points.length > 1));
    expect(paths.length).toBeGreaterThan(3);
    const length = paths.reduce((sum, path) => sum + path.points.slice(1).reduce((subtotal, point, i) => subtotal + Math.hypot(point.x - path.points[i]!.x, point.y - path.points[i]!.y), 0), 0);
    expect(length).toBeCloseTo(298, 3);
  });

  it.each(["stack", "engraving"] as const)("ignores extrema outside a circular %s crop", (outputMode) => {
    const config = { ...base, cropShape: "circle" as const, outputMode };
    const data = source(config, (x, y) => x < 3 && y < 3 ? 1000 : x / 31 * 10);
    const result = generateGeometry(config, data);
    expect(result.landReliefM).toBeLessThanOrEqual(10);
    expect(result.layers.every((layer) => layer.polygons.length > 0)).toBe(true);
    expect(() => buildProjectPackage(result, config)).not.toThrow();
  });

  it("retains interpolated terrain at a circular crop edge without using excluded peaks", () => {
    const config = { ...base, cropShape: "circle" as const };
    const result = generateGeometry(config, source(config, (x, y) => x < 5 && y < 5 ? 1000 : x / 31 * 10));
    expect(result.landReliefM).toBeGreaterThan(10);
    expect(result.landReliefM).toBeLessThan(250);
    expect(result.layers.every((layer) => layer.polygons.length > 0)).toBe(true);
  });

  it("preserves a lake's geographic depth field when the output is stretched", () => {
    const data = source(base, () => 100, 51);
    const lake: WaterAreaV1 = { id: "lake", kind: "lake", polygon: { outer: ring([[-75,-90],[75,-90],[75,90],[-75,90],[-75,-90]]), holes: [] }, maxDepthM: 80, lmaxM: 2800, clipped: true };
    const normal = carveWaterDepth(data.elevation, base, [lake], 10000, 10000);
    const stretched = carveWaterDepth(data.elevation, { ...base, heightMm: 150 }, [{ ...lake, polygon: { ...lake.polygon, outer: lake.polygon.outer.map((point) => ({ ...point, y: point.y / 2 })) } }], 10000, 10000);
    expect(normal.grid.min).toBeLessThan(100);
    expect(stretched.grid.values).toEqual(normal.grid.values);
  });

  it("rejects a label crossing a narrow concavity between its corners and midpoints", () => {
    const footprint = ring([[-5,-5],[5,-5],[5,5],[-5,5],[-5,-5]]);
    const polygon = { outer: ring([[-10,-10],[-3,-10],[-3,0],[-2,0],[-2,-10],[10,-10],[10,10],[-10,10],[-10,-10]]), holes: [] };
    expect(ringFitsInsidePolygon(footprint, polygon, 0)).toBe(false);
    expect(ringFitsInsidePolygon(footprint, { outer: ring([[-10,-10],[10,-10],[10,10],[-10,10],[-10,-10]]), holes: [] }, 0)).toBe(true);
  });

  /** Contour sub-paths from a flat engraving whose every vertex hugs the circular crop edge. */
  function boundaryStubs(svg: string, radius: number): number {
    const group = (id: string) => svg.match(new RegExp(`<g id="${id}"[^>]*>(.*?)</g>`))?.[1] ?? "";
    const contours = group("ENGRAVE-contours-minor") + group("ENGRAVE-contours-index");
    let stubs = 0;
    for (const [, data] of contours.matchAll(/ d="([^"]+)"/g)) {
      for (const subpath of data!.split("M").filter(Boolean)) {
        const points = [...subpath.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((match) => ({ x: Number(match[1]), y: Number(match[2]) }));
        // Straight contours legitimately span the crop as one chord, so test
        // segment midpoints as well as vertices.
        const samples = points.flatMap((point, index) => index === 0 ? [point] : [{ x: (point.x + points[index - 1]!.x) / 2, y: (point.y + points[index - 1]!.y) / 2 }, point]);
        if (points.length > 1 && samples.every((point) => Math.hypot(point.x, point.y) > radius - 0.5)) stubs += 1;
      }
    }
    return stubs;
  }

  it.each([[300, 300], [300, 200], [200, 300]])("does not engrave the circular crop edge as contour stubs at %ix%i mm", (widthMm, heightMm) => {
    const config = { ...base, cropShape: "circle" as const, outputMode: "engraving" as const, widthMm, heightMm, engravingContourCount: 12 };
    // A tilted plane: every contour is a straight line clipped by the circle, so
    // each filled polygon carries long arcs of the crop boundary.
    const result = generateGeometry(config, source(config, (x, y) => x * 20 + y * 7, 48));
    const radius = Math.min(widthMm, heightMm) / 2;
    const svg = engravingToSvg(result, config);
    expect(svg).toContain(`<circle id="engraving-border" cx="0" cy="0" r="${radius}" fill="none" stroke="#2366FF"/>`);
    expect(svg).toContain("ENGRAVE-contours-minor");
    expect(boundaryStubs(svg, radius)).toBe(0);
  });

  it("keeps flat-engraving elevation labels clear of map details and of each other", () => {
    const config = { ...base, outputMode: "engraving" as const, showElevationLabels: true, showRoads: true, engravingContourCount: 10, engravingIndexInterval: 2, elevationLabelPosition: { x: 0, y: 0 } };
    const data = source(config, (x, y) => x * 20 + y * 7, 48);
    const footprint = (marking: { points: Array<{ x: number; y: number }>; label?: string; labelRotationRad?: number }) => {
      const origin = marking.points[0]!;
      const { width, height } = labelDimensions(marking.label!, config.textStyle);
      const corners = [{ x: origin.x, y: origin.y }, { x: origin.x + width, y: origin.y }, { x: origin.x + width, y: origin.y + height }, { x: origin.x, y: origin.y + height }]
        .map((point) => rotatedPoint(point, origin, marking.labelRotationRad ?? 0));
      return [...corners, corners[0]!];
    };
    const elevationLabels = (result: ReturnType<typeof generateGeometry>) => result.layers.flatMap((layer) => layer.markings).filter((marking) => marking.id.startsWith("elevation-"));
    const unobstructed = elevationLabels(generateGeometry(config, data));
    expect(unobstructed.length).toBeGreaterThan(1);
    // Run a road straight through every label that was placed without obstacles.
    data.markings = unobstructed.map((marking, index) => {
      const ring = footprint(marking);
      return { id: `through-${index}`, kind: "road" as const, operation: "engrave" as const, transportationClass: "local-road" as const, points: [ring[0]!, ring[2]!] };
    });
    const result = generateGeometry(config, data);
    const roads = result.layers[0]!.markings.filter((marking) => marking.kind === "road");
    expect(roads.length).toBeGreaterThan(0);
    const labels = elevationLabels(result);
    for (const label of labels) {
      const ring = footprint(label);
      for (const road of roads) {
        const crosses = road.points.some((point) => pointInRing(point, ring)) ||
          road.points.slice(1).some((point, index) => ring.slice(1).some((corner, edge) => segmentsIntersect(road.points[index]!, point, ring[edge]!, corner)));
        expect(crosses, `${label.id} crosses ${road.id}`).toBe(false);
      }
    }
    for (const [index, left] of labels.entries()) {
      for (const right of labels.slice(index + 1)) {
        const a = footprint(left);
        const b = footprint(right);
        expect(a.some((point) => pointInRing(point, b)) || b.some((point) => pointInRing(point, a)), `${left.id} overlaps ${right.id}`).toBe(false);
      }
    }
  });

  it("sizes the stack from measured elevations rather than a grid's declared no-data extremes", () => {
    const config = { ...base, showElevationLabels: true };
    const honest = source(config, (x, y) => 800 + x * 9 + y * 4);
    const sentinel = { ...honest, elevation: { ...honest.elevation, min: -32768, max: 9000 } };
    const expected = generateGeometry(config, honest);
    const result = generateGeometry(config, sentinel);
    expect(result.layers).toHaveLength(expected.layers.length);
    expect(result.landReliefM).toBe(expected.landReliefM);
    expect(result.minElevationM).toBe(expected.minElevationM);
    expect(result.maxElevationM).toBe(expected.maxElevationM);
    expect(result.layers.map((layer) => layer.elevationM)).toEqual(expected.layers.map((layer) => layer.elevationM));
  });

  it("reports the exaggeration actually cut when the sea-level snap shifts the ladder", () => {
    const config = { ...base, materialThicknessMm: 2, showWaterDepth: true };
    const data = source(config, (x) => x < 10 ? -30 : 40 + x * 25);
    data.waterAreas = [{ id: "sea", kind: "ocean", polygon: { outer: ring([[-150,-150],[-55,-150],[-55,150],[-150,150],[-150,-150]]), holes: [] } }];
    const result = generateGeometry(config, data);
    const plan = planTerrainStack(config, result.landReliefM, bounds, result.waterDepthBelowLandM);
    // The snap slides the ladder down, but the step it leaves under the sea
    // floor is not cut as a second solid base: only the base lies below -30 m.
    expect(result.layers.length).toBe(plan.layerCount);
    expect(result.layers[0]!.elevationM).toBeLessThanOrEqual(-30);
    expect(result.layers[1]!.elevationM).toBeGreaterThan(-30);
    expect(result.layers.some((layer) => layer.elevationM === 0)).toBe(true);
    // ...but every sheet still spans the planned interval, so the vertical
    // scale of the cut stack - and therefore its exaggeration - is unchanged.
    const stepM = result.layers[1]!.elevationM - result.layers[0]!.elevationM;
    expect(result.horizontalScale).toBeGreaterThan(0);
    expect(result.verticalExaggeration).toBeCloseTo(config.materialThicknessMm / (stepM * result.horizontalScale! * 1000), 9);
  });

  it("fits a shallow sea to the chosen depth sheets without moving the land", async () => {
    const config = { ...base, materialThicknessMm: 2, showWaterDepth: true };
    // A bay that deepens from 1 m at the shore to 12 m, beside land rising to 300 m.
    const data = source(config, (x) => x < 16 ? -1 - (15 - x) * 11 / 15 : 5 + (x - 16) * 295 / 15);
    data.waterAreas = [{ id: "sea", kind: "ocean", polygon: { outer: ring([[-150,-150],[5,-150],[5,150],[-150,150],[-150,-150]]), holes: [] } }];
    const plain = generateGeometry(config, data);
    const stepM = plain.layers[1]!.elevationM - plain.layers[0]!.elevationM;
    expect(stepM).toBeGreaterThan(12);
    // Unfitted, the whole bay sits inside one step and cuts as a flat floor.
    expect(plain.layers.filter((layer) => layer.elevationM < 0).length).toBe(1);
    const notice = plain.warnings.find((warning) => warning.code === "SEA_DEPTH_FLAT");
    expect(notice).toMatchObject({ action: "fit-sea-depth", messageKey: "seaDepthFlat" });

    const fitted = generateGeometry({ ...config, waterDepthLayerLimit: 3, fitSeaDepth: true }, data);
    expect(fitted.warnings.some((warning) => warning.code === "SEA_DEPTH_FLAT" || warning.code === "WATER_DEPTH_CLAMPED")).toBe(false);
    const below = fitted.layers.filter((layer) => layer.elevationM < 0);
    expect(below.map((layer) => layer.elevationM / stepM)).toEqual([-3, -2, -1].map((value) => expect.closeTo(value, 9)));
    // Each depth sheet above the base opens a different part of the bay.
    const holeArea = (layer: typeof fitted.layers[number]) => 300 * 300 - layer.polygons.reduce((sum, polygon) => sum + area(polygon.outer) - polygon.holes.reduce((inner, hole) => inner + area(hole), 0), 0);
    const opened = fitted.layers.filter((layer) => layer.elevationM <= 0).slice(1).map(holeArea);
    expect(opened.length).toBe(3);
    for (let index = 1; index < opened.length; index += 1) expect(opened[index]!).toBeGreaterThan(opened[index - 1]! + 1000);
    // The land is cut exactly as before, on the same steps.
    const land = (result: typeof fitted) => result.layers.filter((layer) => layer.elevationM > 0);
    expect(land(fitted).length).toBe(land(plain).length);
    land(fitted).forEach((layer, index) => {
      expect(layer.elevationM).toBeCloseTo(land(plain)[index]!.elevationM, 6);
      expect(holeArea(layer)).toBeCloseTo(holeArea(land(plain)[index]!), 6);
    });
    expect(fitted.verticalExaggeration).toBe(plain.verticalExaggeration);
    const sea = fitted.waterSurfaces.find((surface) => surface.kind === "ocean")!;
    expect(sea.depthFitScale).toBeGreaterThan(3);
    expect(sea.bedElevationM).toBeCloseTo(-3 * stepM, 9);
    // Depth sheets are labelled with the water they stand for, not their place on the stretched ladder.
    expect(below.map((layer) => layer.realElevationM! * sea.depthFitScale!)).toEqual(below.map((layer) => expect.closeTo(layer.elevationM, 9)));
    expect(below[0]!.realElevationM).toBeGreaterThan(-12.5);
    expect(below[0]!.realElevationM).toBeLessThan(-10);
    expect(fitted.minElevationM).toBeCloseTo(below[0]!.realElevationM!, 3);
    expect(land(fitted).some((layer) => layer.realElevationM !== undefined)).toBe(false);
    expect(plain.layers.some((layer) => layer.realElevationM !== undefined)).toBe(false);
    expect(elevationLabelTexts(below[0]!, "metric")[0]).toBe(`${Math.round(below[0]!.realElevationM!)} m`);
    const readme = await buildProjectPackage(fitted, { ...config, waterDepthLayerLimit: 3, fitSeaDepth: true }).files.find((file) => file.filename === "README.txt")!.blob.text();
    expect(readme).toMatch(/Sea: fitted to \d+\.\d% of requested depth/);
    // Marsh a little below sea level does not add a depth sheet to the count asked for.
    const marsh = source(config, (x) => x < 16 ? -1 - (15 - x) * 11 / 15 : x < 18 ? -2 : 5 + (x - 16) * 295 / 15);
    marsh.waterAreas = data.waterAreas;
    const marshy = generateGeometry({ ...config, waterDepthLayerLimit: 3, fitSeaDepth: true }, marsh);
    expect(marshy.layers.filter((layer) => layer.elevationM < 0).length).toBe(3);
    expect(marshy.layers.some((layer) => layer.elevationM === 0)).toBe(true);
    // Without a limit there is no sheet count to fit to, so the switch alone changes nothing.
    expect(generateGeometry({ ...config, fitSeaDepth: true }, data).layers.map((layer) => layer.elevationM)).toEqual(plain.layers.map((layer) => layer.elevationM));
  });

  it("starts the stack at sea level so an island keeps only what stands above the water", async () => {
    // An island in deep sea: seafloor at -1500 m, rising to a 300 m summit in the middle.
    const island = (x: number, y: number) => { const r = Math.hypot(x - 15.5, y - 15.5); return r < 8 ? 300 - r * 37 : -1500 + Math.max(0, 16 - r) * 180; };
    const sea: WaterAreaV1 = { id: "sea", kind: "ocean", polygon: { outer: ring([[-150,-150],[150,-150],[150,150],[-150,150],[-150,-150]]), holes: [ring([[-70,-70],[70,-70],[70,70],[-70,70],[-70,-70]])] } };
    for (const showWaterDepth of [false, true]) {
      const config = { ...base, showWaterDepth };
      const data = source(config, island);
      data.waterAreas = [sea];
      const plain = generateGeometry(config, data);
      // Without the setting most of the stack is seafloor.
      expect(plain.layers.filter((layer) => layer.elevationM < 0).length).toBeGreaterThan(plain.layers.filter((layer) => layer.elevationM >= 0).length);

      const started = generateGeometry({ ...config, startAtSeaLevel: true }, data);
      const stepM = started.layers[2]!.elevationM - started.layers[1]!.elevationM;
      // One sea sheet, then the coastline cut exactly at sea level, then land steps.
      expect(started.layers[0]!.elevationM).toBeCloseTo(-stepM, 6);
      expect(started.layers[1]!.elevationM).toBeCloseTo(0, 6);
      expect(started.layers.filter((layer) => layer.elevationM < 0).length).toBe(1);
      expect(started.layers[1]!.polygons.length).toBeGreaterThan(0);
      expect(started.layers.at(-1)!.elevationM).toBeLessThan(300);
      // The sea sheet stands for the sea: readouts and the plan say sea level, and it
      // carries no elevation label to repeat the coastline's 0 m.
      expect(started.layers[0]!.realElevationM).toBe(0);
      expect(isSeaSheet(started.layers[0])).toBe(true);
      expect(started.layers.slice(1).some((layer) => isSeaSheet(layer))).toBe(false);
      expect(elevationLabelTexts(started.layers[0]!, "metric")).toEqual([]);
      expect(elevationLabelTexts(started.layers[1]!, "metric")[0]).toBe("0 m");
      expect(started.minElevationM).toBe(0);
      // Relief is measured from sea level, not from the seafloor.
      expect(Math.abs(started.landReliefM - started.maxElevationM)).toBeLessThan(1);
      expect(planTerrainStack({ ...config, startAtSeaLevel: true }, started.landReliefM, started.bounds, started.waterDepthBelowLandM).layerCount).toBe(started.layers.length);
      expect(started.warnings.some((warning) => warning.code === "WATER_DEPTH_CLAMPED" || warning.code === "SEA_DEPTH_FLAT")).toBe(false);
      expect(started.layers.length).toBeLessThan(plain.layers.length);
    }
    // With labels on, the sea sheet is skipped quietly and the coastline sheet is labelled.
    const labelled = { ...base, showElevationLabels: true, startAtSeaLevel: true };
    const islandData = source(labelled, island);
    islandData.waterAreas = [sea];
    const withLabels = generateGeometry(labelled, islandData);
    expect(withLabels.layers[0]!.markings.some((marking) => marking.id === "elevation-0")).toBe(false);
    expect(withLabels.warnings.find((warning) => warning.code === "LABEL_OMITTED")?.params?.layers ?? []).not.toContain("1");
    expect(assemblyGuideToHtml(withLabels, labelled, [])).toContain("Sea, and anything below sea level");
    // Flat engravings draw contours from sea level up instead of across the seafloor.
    const engraving = { ...base, outputMode: "engraving" as const, startAtSeaLevel: true };
    const engraved = generateGeometry(engraving, source(engraving, island));
    expect(engraved.layers[0]!.elevationM).toBe(0);
    expect(engraved.layers.every((layer) => layer.elevationM >= 0)).toBe(true);
    // A crop that never dips below sea level is cut exactly as without the setting.
    const inland = (x: number) => 800 + x * 20;
    const high = generateGeometry(base, source(base, inland));
    expect(generateGeometry({ ...base, startAtSeaLevel: true }, source(base, inland)).layers.map((layer) => layer.elevationM)).toEqual(high.layers.map((layer) => layer.elevationM));
  });

  it("compresses a deep sea into the chosen depth sheets", () => {
    const config = { ...base, materialThicknessMm: 2, showWaterDepth: true, waterDepthLayerLimit: 2 };
    const data = source(config, (x) => x < 16 ? -20 - (15 - x) * 60 : 5 + (x - 16) * 4);
    data.waterAreas = [{ id: "sea", kind: "ocean", polygon: { outer: ring([[-150,-150],[5,-150],[5,150],[-150,150],[-150,-150]]), holes: [] } }];
    const clipped = generateGeometry(config, data);
    expect(clipped.warnings.some((warning) => warning.code === "WATER_DEPTH_CLAMPED")).toBe(true);
    const fitted = generateGeometry({ ...config, fitSeaDepth: true }, data);
    expect(fitted.warnings.some((warning) => warning.code === "WATER_DEPTH_CLAMPED")).toBe(false);
    expect(fitted.layers.map((layer) => layer.elevationM)).toEqual(clipped.layers.map((layer) => layer.elevationM));
    expect(fitted.waterSurfaces.find((surface) => surface.kind === "ocean")!.depthFitScale).toBeLessThan(1);
  });

  it("says in the README that roads over water are on the water sheet, only when there are both", async () => {
    const config = { ...base, showWaterDepth: true, showRoads: true };
    const data = source(config, (x) => x < 10 ? -30 : 40 + x * 25);
    data.waterAreas = [{ id: "sea", kind: "ocean", polygon: { outer: ring([[-150,-150],[-55,-150],[-55,150],[-150,150],[-150,-150]]), holes: [] } }];
    data.waterPatternAreas = data.waterAreas.map((area) => area.polygon);
    const bridge = { id: "bridge", kind: "road" as const, operation: "engrave" as const, transportationClass: "major-road" as const, points: ring([[-140, 0], [100, 0]]) };
    const readme = async (markings: typeof data.markings) => {
      const result = generateGeometry(config, { ...data, markings });
      return buildProjectPackage(result, config).files.find((file) => file.filename === "README.txt")!.blob.text();
    };
    expect(await readme([bridge])).toContain("is on the water sheet, not the land sheet above it");
    expect(await readme([])).not.toContain("water sheet");
  });

  it("states the horizontal scale in the README, including for IR recorded before it was stored", async () => {
    const result = generateGeometry(base, source(base, (x, y) => 400 + x * 12 + y * 5));
    const readme = async (ir: typeof result) => buildProjectPackage(ir, base).files.find((file) => file.filename === "README.txt")!.blob.text();
    const { horizontalScale: _stored, ...legacy } = result;
    const current = await readme(result);
    expect(current).toMatch(/horizontal scale 1:[\d,]+\)/);
    expect(await readme(legacy)).toBe(current);
    // The scale belongs to the bounds, so flat terrain (no relief to plan a stack from) still states it.
    const flat = generateGeometry(base, source(base, () => 400));
    const { horizontalScale: _flatStored, ...flatLegacy } = flat;
    expect(planTerrainStack(base, 0, bounds).horizontalScale).toBe(0);
    for (const ir of [flat, flatLegacy]) expect(await readme(ir)).toContain(`horizontal scale 1:${Math.round(1 / flat.horizontalScale!).toLocaleString("en-US")})`);
    expect(flat.horizontalScale).toBeGreaterThan(0);
  });

  it("closes both README texts with the TopoStack credit", async () => {
    const readme = async (config: typeof base) => buildProjectPackage(generateGeometry(config, source(config, (x, y) => 400 + x * 12 + y * 5)), config).files.find((file) => file.filename === "README.txt")!.blob.text();
    for (const config of [base, { ...base, outputMode: "engraving" as const }]) {
      const text = await readme(config);
      expect(text.endsWith("\n\nMade with TopoStack · https://topostack.app\n")).toBe(true);
      expect(text.match(/Made with TopoStack/g)).toHaveLength(1);
    }
  });

  it("omits annotations that cannot fit a valid small output", () => {
    const config = { ...base, widthMm: 10, heightMm: 10, outputMode: "engraving" as const, northArrowSizeMm: 12, showNorthArrow: true, showScaleBar: true };
    const result = generateGeometry(config, source(config, (x) => x));
    expect(result.layers.flatMap((layer) => layer.markings).filter((marking) => /^(north|scale)-/.test(marking.id))).toHaveLength(0);
    // The north arrow and the scale bar; an empty top contour is reported separately.
    expect(result.warnings.filter((warning) => warning.message.includes("was omitted") && warning.messageKey !== "topSheetsOmitted")).toHaveLength(2);
  });
});
