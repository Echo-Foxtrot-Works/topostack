<script lang="ts">
  import { depthChartLakeKey } from "@topostack/core";
  import { getStudio } from "$lib/studio/studio-context";
  import { generate } from "./sculpt";
  import { sculpt, type SculptSession } from "./sculpt-session.svelte";
  import { cuts, fitDepth, terrainBias } from "./sculpt-project";
  import { library, refreshLibrary } from "./chart-library.svelte";
  import { Button } from "@loidolt/theme-svelte";
  let { s }: { s: SculptSession } = $props();
  const studio = getStudio();
  const factor = $derived(studio.project.units === "imperial" ? 0.3048 : 1);
  const unit = $derived(studio.shownElevationUnit);
  const d = $derived(s.design);
  const selected = $derived(s.anchors[s.selected[0] ?? -1]);
  const levels = $derived(cuts(studio));
  const max = $derived(s.result?.deepest ?? 0);
  const estimate = $derived(
    max && levels.length ? Math.min(levels.length, levels.filter((n) => n < max).length + 1) : 0,
  );
  let scale = $state(false);
  const shown = (m: number) => +(m / factor).toFixed(2);
  function auto() {
    const seed = (d.seed + 1) >>> 0;
    const anchors = generate(s.full, { ...d, seed }, terrainBias(s, studio));
    if (s.change({ seed, anchors })) s.selected = [];
  }
  async function save(apply: boolean) {
    s.saving = true;
    try {
      const chart = await s.record(fitDepth(s, studio));
      const ref = await studio.saveChartToLibrary(chart);
      if (apply) {
        await studio.useChartForLake(depthChartLakeKey({ id: ref.id, hylakId: s.lake.hylakId }), ref);
        const { bounds } = studio.activeSource;
        const lake = s.frame.bounds;
        if (
          studio.activeSource.sourceKind === "real" &&
          lake.east > bounds.west &&
          lake.west < bounds.east &&
          lake.north > bounds.south &&
          lake.south < bounds.north
        )
          await studio.generate();
      }
      await refreshLibrary();
      library.note =
        chart.provenance.title + (apply ? " saved and selected for this lake." : " saved as a new version.");
      await s.finish();
    } catch (e) {
      s.warning = e instanceof Error ? e.message : String(e);
    } finally {
      s.saving = false;
    }
  }
</script>

<div class="chart-tools">
  <div class="row">
    <strong>{s.lake.name}</strong><button
      disabled={s.saving}
      onclick={async () => {
        s.saving = true;
        if (await s.persist() && sculpt.current === s) sculpt.current = undefined;
        s.saving = false;
      }}
    >
      Save draft & close
    </button>
  </div>
  <p class="chart-hint">
    Artistic depths · {s.mode === "Line"
      ? "Click to add vertices. Double-click to finish. Select a line to insert vertices or Alt-click a vertex to remove it."
      : "Click water to add depth. Drag to reshape. Shift-click to group."}
  </p>
  {#if s.warning}<p class="chart-error" role="alert">{s.warning}</p>{/if}
  {#if s.result?.automatic}<p class="chart-hint">Unmarked water sections use automatic depths.</p>{/if}
  {#if selected}
    <h3 class="chart-tools__heading">
      {s.selected.length > 1
        ? s.selected.length + " selected"
        : selected.path.length > 1
          ? "Depth line"
          : "Depth point"}
    </h3>
    <label>
      {s.selected.length > 1 ? "Adjust by" : "Depth"} ({unit})<input
        type="number"
        step="any"
        value={s.selected.length > 1 ? 0 : shown(selected.depth)}
        onchange={(e) => {
          const value = e.currentTarget.valueAsNumber * factor;
          s.change({ anchors: s.edited((a) => ({ depth: s.selected.length > 1 ? a.depth + value : value })) });
          e.currentTarget.value = String(s.selected.length > 1 ? 0 : shown(s.anchors[s.selected[0]!]!.depth));
        }}
      />
    </label>
    <label>
      {selected.path.length > 1 ? "Influence width" : "Influence radius"}
      {selected.radius ? Math.round(selected.radius * 100) + "%" : "· Auto"}<input
        type="range"
        min="0"
        max="2"
        step=".01"
        value={selected.radius}
        onchange={(e) => s.change({ anchors: s.edited(() => ({ radius: e.currentTarget.valueAsNumber })) })}
      />
    </label>
    <button onclick={() => s.remove()}>Delete selection</button>
  {/if}
</div>
<div class="chart-tools">
  <h3 class="chart-tools__heading">Lake floor</h3>
  <label>
    Target max ({unit})<input
      type="number"
      step="any"
      min=".1"
      value={shown(d.maximum)}
      onchange={(e) => {
        const v = e.currentTarget.valueAsNumber * factor;
        if (v >= 0.1 && v <= 1500) s.change({ maximum: v });
        else e.currentTarget.value = String(shown(d.maximum));
      }}
    />
  </label>
  <label>
    Complexity<select
      value={d.complexity}
      onchange={(e) => s.change({ complexity: e.currentTarget.value as typeof d.complexity })}
    >
      <option>Simple</option><option>Balanced</option><option>Detailed</option>
    </select>
  </label>
  <Button onclick={auto}>{d.anchors.length ? "Generate another" : "Generate starting depths"}</Button>
  {#if max}
    {#if scale}
      <button
        onclick={() => {
          if (d.maximum !== max) {
            s.change({
              anchors: d.anchors.map((a) => a.depth ? { ...a, depth: (a.depth * d.maximum) / max, automatic: false } : a),
            });
          }
          scale = false;
        }}
      >
        Scale {shown(max)} → {shown(d.maximum)}
        {unit}
      </button>
      <button onclick={() => (scale = false)}>Cancel</button>
    {:else}<button onclick={() => (scale = true)}>Scale depths</button>{/if}
  {/if}
  <label>
    Slope · {d.slope < -0.3 ? "Gradual" : d.slope > 0.3 ? "Steep" : "Balanced"}<input
      type="range"
      min="-1"
      max="1"
      step=".05"
      value={d.slope}
      onchange={(e) => s.change({ slope: e.currentTarget.valueAsNumber })}
    />
  </label>
  <label>
    Natural variation<input
      type="range"
      min="0"
      max="1"
      step=".01"
      value={d.variation}
      onchange={(e) => s.change({ variation: e.currentTarget.valueAsNumber })}
    />
  </label>
  <details>
    <summary>Display</summary>
    {#each Object.keys(s.visible) as k}
      <label>{k}<input type="checkbox" bind:checked={s.visible[k as keyof typeof s.visible]} /></label>
    {/each}
  </details>
</div>
<div class="chart-tools">
  <h3 class="chart-tools__heading">Design and project</h3>
  <label>
    Design bands<input
      type="number"
      min="1"
      max="100"
      value={d.bands}
      onchange={(e) => {
        if (e.currentTarget.validity.valid && e.currentTarget.value) s.change({ bands: e.currentTarget.valueAsNumber });
      }}
    />
  </label>
  <label>
    Interval ({unit})<input
      type="number"
      min=".01"
      step="any"
      disabled={!max}
      value={shown(max / d.bands)}
      onchange={(e) => {
        const v = e.currentTarget.valueAsNumber * factor;
        if (v > 0) s.change({ bands: Math.min(100, Math.max(1, Math.round(max / v))) });
      }}
    />
  </label>
  <label>
    Fit to layers<select value={d.fit} onchange={(e) => s.change({ fit: Number(e.currentTarget.value) })}>
      <option value="0">Off</option>{#each levels as level, i}<option title={shown(level)+" "+unit} value={i + 1}>{i + 1}</option>{/each}
    </select>
  </label>
  <p class="chart-hint">
    {#if !studio.project.showWater}
      Turn on Water outlines to see engraved depth contours.
    {:else if !levels.length || levels.length === 1}
      Flat water engraves the boundaries between design bands. Use at least two bands for an interior line.
    {:else}
      {d.bands} design bands · {d.fit || estimate} estimated project layers.
      Flat lakes show engraved contours. Check Project for actual cuts and narrow pieces.
    {/if}
  </p>
  <p class="chart-hint">Drag a label in 2D Contours to move it along its depth line. Engraved labels use the nearest position that fits on the project sheet.</p>
  {#if Object.keys(d.labelPositions ?? {}).length}
    <Button type="button" onclick={() => s.change({ labelPositions: undefined })}>Reset label positions</Button>
  {/if}
  <details>
    <summary>Project-wide cleanup</summary>
    <label>
      Smooth contours<input
        type="checkbox"
        checked={studio.project.smoothing === 1}
        onchange={(e) => void studio.updateFabrication({ smoothing: e.currentTarget.checked ? 1 : 0 })}
      />
    </label>
    <label>
      Minimum feature (mm)<input
        type="number"
        min=".2"
        max="5"
        step=".1"
        value={studio.project.minimumFeatureMm}
        onchange={(e) => {
          if (e.currentTarget.validity.valid && e.currentTarget.value)
            void studio.updateFabrication({ minimumFeatureMm: e.currentTarget.valueAsNumber });
        }}
      />
    </label>
  </details>
</div>
<div class="chart-tools">
  <label>
    Design name<input
      type="text"
      disabled={s.saving}
      maxlength="200"
      bind:value={s.name}
      oninput={() => queueMicrotask(() => s.persist())}
    />
  </label>
  <Button disabled={s.saving || !max || !s.name.trim()} onclick={() => void save(false)}>Save design</Button>
  <Button variant="primary" disabled={s.saving || !max || !s.name.trim()} onclick={() => void save(true)}>
    Save & apply
  </Button>
  <p class="chart-hint">Each save creates a new version. Apply to replace the lake’s current depths.</p>
  <button
    disabled={s.saving}
    onclick={() => {
      if (window.confirm("Discard this draft?")) void s.finish();
    }}
  >
    Discard draft
  </button>
</div>

<style>
  label,
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    font-size: 12px;
  }
  input:not([type="checkbox"]),
  select {
    width: 44%;
    min-width: 0;
  }
  details label {
    margin-top: 8px;
  }
  button,
  summary {
    font-size: 12px;
    cursor: pointer;
    color: inherit;
  }
  button {
    background: none;
    border: 1px solid var(--loidolt-border);
    border-radius: 6px;
    padding: 6px;
  }
</style>
