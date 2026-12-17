import { describe, expect, it, vi } from "vitest";
import { DEFAULT_PROJECT, createSyntheticSource, type WaterAreaV1 } from "@topostack/core";
import type { StudioContext } from "$lib/studio/studio-context";
import { CustomDataActions } from "./custom-data-actions.svelte";
import { previewProject } from "./sculpt-project";
import { SculptSession } from "./sculpt-session.svelte";
import { defaults } from "./sculpt";

const storage = vi.hoisted(() => ({ loadUserChart: vi.fn() }));
vi.mock("$lib/storage/user-charts", () => storage);

function square(x: number, y: number, half: number) {
  return [
    { x: x - half, y: y - half },
    { x: x + half, y: y - half },
    { x: x + half, y: y + half },
    { x: x - half, y: y + half },
  ];
}

describe("sculpt project integration", () => {
  it("previews the original lake shore and preserves a neighboring chart", async () => {
    const session = new SculptSession(
      { name: "Lake", hylakId: 42, outline: [[0, 0], [1, 0], [1, 1], [0, 1]] },
      { ...defaults(), anchors: [{ path: [[0.5, 0.5]], depth: 24, radius: 0, automatic: false }] },
    );
    const project = { ...DEFAULT_PROJECT, widthMm: 100, heightMm: 100, showWater: true, showWaterDepth: true };
    const lake: WaterAreaV1 = { kind: "lake", hylakId: 42, id: "lake", polygon: { outer: square(0, 0, 30), holes: [] } };
    const previous: WaterAreaV1 = { ...lake, polygon: { ...lake.polygon, holes: [square(0, 0, 10)] } };
    const neighbor: WaterAreaV1 = {
      ...lake, id: "other", hylakId: 43, polygon: { outer: square(39, 39, 8), holes: [] },
      bathymetryOrigin: "chart",
      bathymetry: { width: 41, height: 41, depthsM: new Float32Array(41 * 41).fill(7) },
    };
    const source = {
      ...createSyntheticSource(project, 41),
      bounds: session.frame.bounds,
      elevation: { width: 41, height: 41, values: new Float32Array(41 * 41).fill(100), min: 100, max: 100 },
      waterAreas: [previous, neighbor],
      preChartLakeAreas: [lake, { ...neighbor, bathymetry: undefined }],
    };
    const studio = { project, activeSource: source } as StudioContext;
    const result = await previewProject(session, studio);
    expect(result.waterSurfaces?.find(({ id }) => id === "lake")?.polygons[0]?.holes).toEqual([]);
    // The fixture above clips the chart to a smaller replacement shore.
    // Include the whole design to verify every interior level on flat stock.
    const flat = await previewProject(session, {
      ...studio,
      project: { ...project, showWaterDepth: false },
      activeSource: { ...source, preChartLakeAreas: [{ ...lake, polygon: { outer: square(0, 0, 50), holes: [] } }] },
    });
    const marks = flat.layers.flatMap(layer => layer.markings.filter(mark => mark.id.startsWith("lake-depth-")));
    expect(new Set(marks.map(mark => mark.id.split("-")[3])).size).toBe(session.design.bands - 1);
    expect(marks.every(mark => mark.operation === "engrave")).toBe(true);
    const other = result.waterSurfaces?.find(({ id }) => id === "other");
    expect(other?.bathymetryOrigin).toBe("chart");
    expect(other!.surfaceElevationM - other!.bedElevationM).toBeCloseTo(7 * project.waterDepthExaggeration);
  });

  it("reports an oversized project before applying the sculpt", async () => {
    const reference = { id: "sculpted-lake", contentHash: "b".repeat(64) };
    storage.loadUserChart.mockResolvedValueOnce({ chart: { id: reference.id, sculpt: defaults(), grid: { depthsDm: "a".repeat(24_000_000) } } });
    const updateFabrication = vi.fn();
    const actions = new CustomDataActions({
      project: () => DEFAULT_PROJECT,
      replaceProject: vi.fn(),
      recordHistory: vi.fn(),
      updateFabrication,
      setStatus: vi.fn(),
    });
    await expect(actions.useChartForLake("42", reference)).rejects.toThrow("24 MB");
    expect(updateFabrication).not.toHaveBeenCalled();
  });
});
