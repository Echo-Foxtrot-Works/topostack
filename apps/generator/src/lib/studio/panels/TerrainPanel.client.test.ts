import { mount, tick, unmount } from "svelte";
import { expect, it, vi } from "vitest";
import { DEFAULT_PROJECT, type ProjectConfigV1 } from "@topostack/core";
import type { StudioContext } from "$lib/studio/studio-context";
import TerrainPanel from "$lib/studio/panels/TerrainPanel.svelte";
import WithStudio from "$lib/studio/testing/WithStudio.svelte";

it("starts with three sheets and adds the floor without losing land", async () => {
  const updateFabrication = vi.fn(async (_patch: Partial<ProjectConfigV1>) => {});
  const target = document.createElement("div");
  document.body.append(target);
  const studio = {
    project: DEFAULT_PROJECT, geometry: { minElevationM: 0, maxElevationM: 100, layers: [{ elevationM: 0 }, { elevationM: 25 }, { elevationM: 60 }] },
    stackPlan: { verticalExaggeration: 2, metersPerLayer: 50 }, stackLayerCount: 2,
    shownLength: (n: number) => n, panelSummary: () => "", updateFabrication,
  } as unknown as StudioContext;
  const render = () => mount(WithStudio, { target, props: { studio, component: TerrainPanel } });
  let component = render();
  try {
    await tick();
    target.querySelector<HTMLButtonElement>('[aria-label="Set layers manually"]')!.click();
    const manualLayers = { floor: false, water: 1, land: 2 };
    expect(updateFabrication).toHaveBeenCalledWith({ manualLayers });
    await unmount(component);
    Object.assign(studio, { project: { ...DEFAULT_PROJECT, manualLayers } });
    component = render();
    await tick();
    target.querySelector<HTMLButtonElement>('[aria-label="Sea or lake floor"]')!.click();
    expect(updateFabrication).toHaveBeenLastCalledWith({ manualLayers: { ...manualLayers, floor: true } });
    const top = target.querySelector<HTMLInputElement>('input[aria-label="Layer 3"]')!;
    expect(top.valueAsNumber).toBe(60);
    top.value = "75";
    top.dispatchEvent(new Event("change", { bubbles: true }));
    expect(updateFabrication).toHaveBeenLastCalledWith({ manualLayers: { ...manualLayers, thresholdsM: [null, 75] } });
    await unmount(component);
    const saved = { ...manualLayers, thresholdsM: [null, 75] };
    Object.assign(studio, { project: { ...DEFAULT_PROJECT, units: "imperial", manualLayers: saved } });
    component = render();
    await tick();
    const feet = target.querySelector<HTMLInputElement>('input[aria-label="Layer 3"]')!;
    expect(feet.valueAsNumber).toBeCloseTo(246.063, 3);
    feet.value = "200";
    feet.dispatchEvent(new Event("change", { bubbles: true }));
    expect(updateFabrication.mock.calls.at(-1)![0].manualLayers!.thresholdsM![1]).toBeCloseTo(60.96);
    target.querySelector<HTMLButtonElement>('[aria-label="Sea or lake floor"]')!.click();
    expect(updateFabrication).toHaveBeenLastCalledWith({ manualLayers: { ...saved, floor: true, thresholdsM: [null, null, 75] } });
    target.querySelector<HTMLButtonElement>('[aria-label="Reset · Layer 3"]')!.click();
    expect(updateFabrication).toHaveBeenLastCalledWith({ manualLayers: { ...manualLayers, thresholdsM: undefined } });
  } finally {
    await unmount(component);
    target.remove();
  }
});
