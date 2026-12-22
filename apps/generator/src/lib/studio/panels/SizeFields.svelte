<script lang="ts">
  import { Circle, Pentagon, Square } from "@lucide/svelte";
  import { displayLength, MAX_PROJECT_DIMENSION_MM, type CropShape } from "@topostack/core";
  import { pointsToPath } from "$lib/studio/svg-path";
  import LengthField from "$lib/studio/StudioLengthField.svelte";
  import { SHAPE_OPTIONS } from "$lib/studio/options";
  import { getStudio } from "$lib/studio/studio-context";
  import { t } from "$lib/i18n/i18n.svelte";

  /** The piece's outline and size, shared by the Place panel and the setup guide. */
  const studio = getStudio();
  const { navigateChoice, shownLength, storedLength, updateFabrication } = studio;

  function chooseShape(shape: CropShape) {
    if (shape === "custom") {
      studio.cropEditorOpen = true;
      return;
    }
    void updateFabrication({ cropShape: shape, ...(shape === "circle" ? { heightMm: studio.project.widthMm } : {}) });
  }
</script>

<div class="ldt-toggle-group shape-switch" role="radiogroup" aria-label={t("place.cropShape")}>
  {#each SHAPE_OPTIONS as shape}
    {@const selected = studio.project.cropShape === shape}
    <button type="button" class="ldt-toggle-group__item" role="radio" aria-checked={selected} data-state={selected ? "on" : "off"} tabindex={selected ? 0 : -1} onclick={() => chooseShape(shape)} onkeydown={navigateChoice}>
      {#if shape === "rectangle"}<Square size={15} />{:else if shape === "circle"}<Circle size={15} />{:else}<Pentagon size={15} />{/if}
      {t(`place.shape.${shape}`)}
    </button>
  {/each}
</div>
{#if studio.project.cropShape === "custom" && studio.project.customCrop}
  <button type="button" class="edit-crop" aria-haspopup="dialog" onclick={() => studio.cropEditorOpen = true}>
    <svg viewBox="0 0 1 1" style:aspect-ratio={studio.project.widthMm / studio.project.heightMm} preserveAspectRatio="none" aria-hidden="true">
      <path d={pointsToPath(studio.project.customCrop) + " Z"} fill="currentColor" />
    </svg>
    {t("place.editCrop")}
  </button>
{/if}
<div class="field-stack">
  <LengthField label={t("place.width")} unit={studio.shownLengthUnit} value={shownLength(studio.project.widthMm)} min={studio.project.units === "imperial" ? 0.001 : 0.01} max={displayLength(MAX_PROJECT_DIMENSION_MM, studio.project.units)} step={studio.project.units === "imperial" ? 0.01 : 1} onCommit={(shown) => { const widthMm = storedLength(shown); if (widthMm !== studio.project.widthMm) void updateFabrication({ widthMm, ...(studio.project.cropShape === "circle" ? { heightMm: widthMm } : {}) }); }} />
  <LengthField label={t("place.height")} unit={studio.shownLengthUnit} value={shownLength(studio.project.heightMm)} min={studio.project.units === "imperial" ? 0.001 : 0.01} max={displayLength(MAX_PROJECT_DIMENSION_MM, studio.project.units)} step={studio.project.units === "imperial" ? 0.01 : 1} disabled={studio.project.cropShape === "circle"} onCommit={(shown) => { const heightMm = storedLength(shown); if (heightMm !== studio.project.heightMm) void updateFabrication({ heightMm }); }} />
</div>
