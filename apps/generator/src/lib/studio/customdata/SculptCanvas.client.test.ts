import { mount, tick, unmount } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { previewProject, fitDepth } from "./sculpt-project";
import type { StudioContext } from "$lib/studio/studio-context";
import { DEFAULT_PROJECT, createSyntheticSource } from "@topostack/core";
import { parseUserChartBathymetry } from "@topostack/data-contracts/chart-bathymetry";
import { SculptSession, resume, sculpt } from "./sculpt-session.svelte";
import SculptCanvas from "./SculptCanvas.svelte";
import { chartsForProject, saveProjectCharts, saveUserChart, loadUserCharts } from "$lib/storage/user-charts";

const store = vi.hoisted(() => new Map<string, unknown>());
vi.mock("idb-keyval", () => ({
  get: async (k: string) => store.get(k),
  set: async (k: string, v: unknown) => store.set(k, structuredClone(v)),
  del: async (k: string) => store.delete(k),
}));
vi.mock("$lib/studio/studio-context", () => ({
  getStudio: () => ({ project: { ...DEFAULT_PROJECT, units: "imperial" }, shownElevationUnit: "ft" }),
}));

function editor() {
  return new SculptSession({
    name: "Test Lake",
    hylakId: 42,
    outline: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
  });
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  store.clear();
  document.body.replaceChildren();
  sculpt.current = undefined;
});

async function renderEditor(s: SculptSession) {
  vi.spyOn(Element.prototype, "setPointerCapture").mockImplementation(() => {});
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(800);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(600);
  const component = mount(SculptCanvas, { target: document.body, props: { s } });
  await tick();
  return { component, svg: document.querySelector("svg")! };
}

function pointer(el: Element, type: string, x: number, y: number, modifiers: MouseEventInit = {}) {
  el.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, ...modifiers }));
}

function setDepth(value: string) {
  const input = document.querySelector<HTMLInputElement>("form input")!;
  expect(document.activeElement).toBe(input);
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.form!.dispatchEvent(new Event("submit", { cancelable: true }));
}

describe("sculpt editor", () => {
  it("moves a contour label by pointer and keyboard and undoes each committed move", async () => {
    const s = editor();
    s.change({ anchors: [{ path: [[0.5, 0.5]], depth: 24, radius: 0, automatic: false }] });
    const { component, svg } = await renderEditor(s);
    try {
      const handle = svg.querySelectorAll<SVGRectElement>("rect[data-band]")[1]!;
      const band = Number(handle.dataset.band);
      const x = 400;
      const y = 300;
      const originalX = handle.getAttribute("x");
      pointer(handle, "pointerdown", x, y);
      pointer(svg, "pointermove", x + 55, y + 45);
      await tick();
      expect(handle.getAttribute("x")).not.toBe(originalX);
      expect(s.design.labelPositions?.[band]).toBeUndefined();
      expect(s.past).toHaveLength(1);

      pointer(svg, "pointercancel", x + 55, y + 45);
      await tick();
      expect(handle.getAttribute("x")).toBe(originalX);
      expect(s.past).toHaveLength(1);

      pointer(handle, "pointerdown", x, y);
      pointer(svg, "pointerup", x + 55, y + 45);
      await tick();
      const position = s.design.labelPositions?.[band];
      expect(position).toHaveLength(2);
      expect(s.past).toHaveLength(2);

      handle.focus();
      expect(document.activeElement).toBe(handle);
      handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
      await tick();
      expect(document.activeElement).toBe(handle);
      expect(s.design.labelPositions?.[band]).not.toEqual(position);
      expect(s.past).toHaveLength(3);
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", metaKey: true, cancelable: true }));
      expect(s.design.labelPositions?.[band]).toEqual(position);
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", metaKey: true, cancelable: true }));
      expect(s.design.labelPositions?.[band]).toBeUndefined();
      expect(s.design.anchors).toHaveLength(1);
    } finally {
      await unmount(component);
    }
  });

  it("places a depth, updates while dragging and undoes the entire drag", async () => {
    const s = editor();
    const { component, svg } = await renderEditor(s);
    try {
      pointer(svg, "pointerdown", 400, 300);
      pointer(svg, "pointerup", 400, 300);
      await tick();
      setDepth("80");
      await tick();
      expect(s.anchors[0]!.depth).toBeCloseTo(24.384);
      const contours = document.querySelectorAll("g[clip-path] path");
      expect(contours.length).toBe(7);
      for (const path of contours) expect(path.getAttribute("d")).not.toContain("NaN");
      const point = document.querySelector("circle[data-kind=move]")!;
      pointer(point, "pointerdown", 400, 300);
      pointer(svg, "pointermove", 425, 300);
      await tick();
      expect(s.result!.grid.width).toBe(112);
      expect(s.anchors[0]!.path[0]![0]).toBeGreaterThan(0.5);
      pointer(svg, "pointermove", 460, 300);
      pointer(svg, "pointerup", 460, 300);
      await tick();
      expect(s.result!.grid.width).toBe(320);
      expect(s.past).toHaveLength(2);
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", metaKey: true, cancelable: true }));
      expect(s.anchors[0]!.path[0]![0]).toBeCloseTo(0.5);
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, shiftKey: true, cancelable: true }));
      expect(s.anchors[0]!.path[0]![0]).toBeGreaterThan(0.6);
    } finally {
      await unmount(component);
    }
  });

  it("highlights a line conflict and accepts a corrected depth", async () => {
    const s = editor();
    s.mode = "Line";
    s.change({ anchors: [{ path: [[0.25, 0.5], [0.75, 0.5]], depth: 9.144, radius: 0, automatic: false }] });
    const { component, svg } = await renderEditor(s);
    try {
      for (const y of [200, 400]) {
        pointer(svg, "pointerdown", 400, y);
        pointer(svg, "pointerup", 400, y);
      }
      svg.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await tick();
      setDepth("20");
      expect(s.design.anchors).toHaveLength(1);
      expect(s.marker).toEqual([0.5, 0.5]);
      setDepth("30");
      expect(s.design.anchors).toHaveLength(2);
      expect(s.marker).toBeUndefined();
    } finally {
      await unmount(component);
    }
  });

  it("rejects the entire group move when the release position lands outside the lake", async () => {
    const s = editor();
    s.change({
      anchors: [
        { path: [[0.3, 0.5]], depth: 20, radius: 0, automatic: false },
        { path: [[0.7, 0.5]], depth: 20, radius: 0, automatic: false },
      ],
    });
    const { component, svg } = await renderEditor(s);
    try {
      const points = svg.querySelectorAll("circle[data-kind=move]");
      pointer(points[0]!, "pointerdown", 297, 300, { shiftKey: true });
      pointer(points[1]!, "pointerdown", 503, 300, { shiftKey: true });
      expect(s.selected).toEqual([0, 1]);
      pointer(points[0]!, "pointerdown", 297, 300);
      pointer(svg, "pointermove", 350, 300);
      expect(s.live).toHaveLength(2);
      pointer(svg, "pointerup", 480, 300);
      expect(s.live).toBeUndefined();
      expect(s.design.anchors.map((a) => a.path[0]![0])).toEqual([0.3, 0.7]);
      expect(s.warning).toMatch(/inside/i);
      expect(s.past).toHaveLength(1);
    } finally {
      await unmount(component);
    }
  });
  it("previews a fitted lake through the project geometry pipeline without changing its depths", async () => {
    const s = editor();
    s.change({ fit: 3, anchors: [{ path: [[0.5, 0.5]], depth: 24, radius: 0, automatic: false }] });
    const project = {
      ...DEFAULT_PROJECT,
      widthMm: 100,
      heightMm: 100,
      showWater: true,
      showWaterDepth: true,
      waterDepthExaggeration: 1,
    };
    const source = {
      ...createSyntheticSource(project, 41),
      bounds: s.frame.bounds,
      elevation: { width: 41, height: 41, values: new Float32Array(41 * 41).fill(100), min: 100, max: 100 },
      waterAreas: [
        {
          kind: "lake",
          hylakId: 42,
          id: "lake",
          polygon: {
            outer: [
              { x: -35, y: -35 },
              { x: 35, y: -35 },
              { x: 35, y: 35 },
              { x: -35, y: 35 },
            ],
            holes: [],
          },
        },
      ],
    };
    const studio = {
      project,
      activeSource: source,
      stackPlan: { metersPerLayer: 2, depthLayerCount: 4 },
      geometry: { layers: [] },
    } as unknown as StudioContext;
    expect(fitDepth(s, studio)).toBe(5);
    const result = await previewProject(s, studio);
    const lake = result.waterSurfaces?.find((item) => item.hylakId === 42);
    expect(lake?.depthSource).toBe("user");
    expect(lake!.surfaceElevationM - lake!.bedElevationM).toBeCloseTo(5, 1);
    expect(s.design.anchors[0]!.depth).toBe(24);
    expect(source.waterAreas[0]).not.toHaveProperty("bathymetry");
  });
  it("resumes drafts, pins old versions and restores editable project backups", async () => {
    const s = editor();
    s.change({ anchors: [{ path: [[0.45, 0.5]], depth: 24, radius: 0, automatic: false }] });
    await resume("lake-sculpt-draft:" + s.key);
    expect(sculpt.current!.design).toEqual(s.design);
    const chart = await s.record(0);
    expect(parseUserChartBathymetry(chart).sculpt).toEqual(s.design);
    const ref = await saveUserChart(chart),
      project = { userDepthCharts: { "42": ref } };
    s.change({ slope: 1 });
    const newer = await saveUserChart(await s.record(0));
    expect(newer.id).not.toBe(ref.id);
    const backup = await chartsForProject(project);
    store.clear();
    expect(await saveProjectCharts(backup, project)).toEqual({ saved: 1, skipped: 0 });
    const loaded = await loadUserCharts(project.userDepthCharts);
    expect(loaded.get("42")!.chart.sculpt!.slope).toBe(0);
    expect(loaded.get("42")!.chart.grid.depthsDm).toEqual(chart.grid.depthsDm);
  });
});
