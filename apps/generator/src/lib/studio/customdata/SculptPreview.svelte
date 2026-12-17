<script lang="ts">
  import { getStudio } from "$lib/studio/studio-context";
  import type { SculptSession } from "./sculpt-session.svelte";
  import { previewProject, fragileLayers } from "./sculpt-project";
  import { representativeChartGeometry } from "./chart-stack";
  import ChartDem3D from "./ChartDem3D.svelte";
  import ThreePreview from "$lib/studio/ThreePreview.svelte";
  let { s }: { s: SculptSession } = $props();
  const studio = getStudio();
  let exploded = $state(0.2);
  function onUnavailable() {
    s.view = "2D Contours";
    s.warning = "3D preview is unavailable on this device.";
  }
  const project = $derived(s.view === "Project" && s.result ? previewProject(s, studio) : undefined);
</script>

{#if s.result}
  {#if s.view !== "3D Lake Floor"}
    <label>
      Explode <input type="range" min="0" max="1" step=".01" bind:value={exploded} />{s.view === "Project"
        ? "Project cuts · current terrain"
        : "Design preview · representative stock"}
    </label>
  {/if}
  <div class="preview">
    {#if s.view === "3D Lake Floor"}
      {#key s.result.grid}<ChartDem3D grid={s.result.grid} {onUnavailable} />{/key}
    {:else if project}
      {#await project}<p>Generating project cuts…</p>
      {:then geometry}
        {@const fragile = fragileLayers(geometry, studio.project.minimumFeatureMm)}
        <ThreePreview {geometry} {exploded} {onUnavailable} rememberCamera={false} />
        {#if geometry.warnings.length || fragile.length}<aside>
            {#if fragile.length}Check narrow pieces or holes on sheets {fragile.join(", ")}.
            {/if}{geometry.warnings.map((w) => w.message).join(" ")}
          </aside>{/if}
      {:catch error}<p>{error.message}</p>{/await}
    {:else}
      <ThreePreview
        geometry={representativeChartGeometry(s.result.grid, s.design.bands)}
        {exploded}
        {onUnavailable}
        rememberCamera={false}
      />
    {/if}
  </div>
{/if}

<style>
  .preview {
    position: relative;
    flex: 1;
    min-height: 0;
  }
  label,
  p,
  aside {
    padding: 8px;
    font-size: 12px;
  }
  aside {
    position: absolute;
    bottom: 0;
    max-height: 25%;
    overflow: auto;
    background: var(--loidolt-bg, white);
  }
</style>
