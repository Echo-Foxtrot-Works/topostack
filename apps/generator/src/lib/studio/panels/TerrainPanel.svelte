<script lang="ts">
  import { ArrowUpFromLine, Mountain, PenTool, RotateCcw, Waves } from "@lucide/svelte";
  import { Field, IconButton } from "@loidolt/theme-svelte";
  import { displayElevation, MAX_VERTICAL_EXAGGERATION, MIN_VERTICAL_EXAGGERATION } from "@topostack/core";
  import NumberField from "$lib/studio/StudioNumberField.svelte";
  import LengthField from "$lib/studio/StudioLengthField.svelte";
  import Switch from "$lib/studio/StudioSwitch.svelte";
  import LineWidthField from "$lib/studio/panels/LineWidthField.svelte";
  import PanelFrame from "$lib/studio/panels/PanelFrame.svelte";
  import { getStudio } from "$lib/studio/studio-context";
  import { formatNumber, t } from "$lib/i18n/i18n.svelte";

  const studio = getStudio();
  const { shownLength, storedLength, updateFabrication, updateVerticalExaggeration } = studio;

  const manual = $derived(studio.project.manualLayers);
  const depth = $derived(manual ? manual.water + Number(manual.floor) : 0);
  function setLayers(manualLayers: typeof manual) {
    // Index custom cuts relative to the shoreline. Adding a floor or water
    // sheet moves existing land cuts up with their sheets.
    if (manualLayers?.thresholdsM && manual) {
      const nextDepth = manualLayers.water + Number(manualLayers.floor);
      const cuts = manualLayers.thresholdsM;
      const thresholdsM = Array.from({ length: nextDepth + manualLayers.land - 1 }, (_, i) => cuts[i + depth - nextDepth] ?? null);
      manualLayers = { ...manualLayers, thresholdsM: thresholdsM.some(n => n !== null) ? thresholdsM : undefined };
    }
    if (manualLayers && (manualLayers.water || manualLayers.floor) && !studio.project.showWaterDepth) {
      void studio.updateMapDetails({ manualLayers, showWaterDepth: true });
    } else {
      void updateFabrication({ manualLayers });
    }
  }

  const elevationScale = $derived(displayElevation(1, studio.project.units));
  const cuts = $derived.by(() => {
    const layers = studio.geometry.layers;
    if (!manual || layers.length !== depth + manual.land) return [];
    const fixed = manual.thresholdsM ?? [];
    return layers.slice(1).map((layer, i) => {
      const lower = fixed.slice(0, i).reverse().find(n => n !== null) ?? layers[0]!.elevationM;
      const upper = fixed.slice(i + 1).find(n => n !== null) ?? studio.geometry.maxElevationM;
      return {
        label: t("terrain.layer", { index: i + 2 }),
        value: Number(((fixed[i] ?? layer.elevationM) * elevationScale).toFixed(3)),
        min: (Math.floor(lower * elevationScale * 1000) + 1) / 1000,
        max: (Math.ceil(upper * elevationScale * 1000) - 1) / 1000,
        custom: fixed[i] != null,
      };
    });
  });

  function setCut(index: number, value: number | null) {
    if (!manual || value === cuts[index]?.value) return;
    const thresholdsM = Array.from({ length: cuts.length }, (_, i) => manual?.thresholdsM?.[i] ?? null);
    thresholdsM[index] = value === null ? null : value / elevationScale;
    setLayers({ ...manual, thresholdsM });
  }
</script>

<!-- The relief itself: how many layers or contour lines, and how they are shaped. -->
<PanelFrame id="terrain" title={studio.project.outputMode === "engraving" ? t("terrain.contourDesign") : t("terrain.terrainLayers")}>
<div class="detail-group terrain-group">
  {#if studio.project.outputMode === "engraving"}
    <div class="toggle-stack">
      <Switch checked={studio.project.showEngravingContours} onCheckedChange={(showEngravingContours) => void updateFabrication({ showEngravingContours })} aria-label={t("terrain.contourLines")}><span class="toggle-label"><PenTool size={16} />{t("terrain.contourLines")}</span></Switch>
    </div>
    {#if studio.project.showEngravingContours}
    <div class="range-field">
      <span class="range-field__label"><b>{t("terrain.contourDensity")}</b></span>
      <div class="range-field__row">
        <input type="range" aria-label={t("terrain.contourDensitySlider")} min="4" max="40" step="1" value={studio.project.engravingContourCount} oninput={(event) => void updateFabrication({ engravingContourCount: Number(event.currentTarget.value) })} />
        <span class="number-input number-input--compact"><NumberField label={t("terrain.contourDensity")} value={studio.project.engravingContourCount} min={4} max={40} step={1} onValueChange={(value) => value !== studio.project.engravingContourCount && void updateFabrication({ engravingContourCount: value })} /><em>{t("terrain.linesUnit")}</em></span>
      </div>
      <small><span>{t("terrain.densitySparse", { count: 4 })}</span><span>{t("terrain.densityDetailed", { count: 40 })}</span></small>
    </div>
    <div class="field-stack">
      <Field label={t("terrain.indexContour")} class="field-row">{#snippet children({ id })}<span class="number-input"><NumberField {id} label={t("terrain.indexContourInterval")} value={studio.project.engravingIndexInterval} min={2} max={10} step={1} onValueChange={(value) => value !== studio.project.engravingIndexInterval && void updateFabrication({ engravingIndexInterval: value })} /><em>{t("terrain.everyUnit")}</em></span>{/snippet}</Field>
    </div>
    <div class="relief-summary">
      <PenTool size={20} />
      <span>
        <strong>{t("terrain.engravingSummary", { count: studio.project.engravingContourCount })}</strong>
        <small>{t("terrain.engravingSummaryDetail", { distance: Math.round(displayElevation(studio.contourInterval, studio.project.units)), unit: studio.shownElevationUnit, interval: studio.project.engravingIndexInterval })}</small>
      </span>
    </div>
    {:else}
    <div class="relief-summary">
      <PenTool size={20} />
      <span>
        <strong>{t("terrain.noContourLines")}</strong>
        <small>{t("terrain.noContourLinesDetail")}</small>
      </span>
    </div>
    {/if}
  {:else}
  <div class="toggle-stack">
    <Switch checked={!!manual} onCheckedChange={(on) => setLayers(on ? { floor: false, water: 1, land: 2 } : undefined)} aria-label={t("terrain.manual")}><span class="toggle-label">{t("terrain.manual")}</span></Switch>
  </div>
  {#if manual}
    {@const current = manual}
    <div class="field-stack">
      <Field label={t("terrain.total")} class="field-row">{#snippet children({ id })}
        <span class="number-input"><NumberField {id} label={t("terrain.total")} value={depth + current.land} min={Math.max(2, depth + 1)} max={100} onValueChange={(n) => setLayers({ ...current, land: Math.round(n) - depth })} /></span>
      {/snippet}</Field>
      <Switch checked={current.floor} disabled={current.floor ? current.land + current.water < 2 : depth + current.land >= 100} onCheckedChange={(floor) => setLayers({ ...current, floor })} aria-label={t("terrain.floor")}><span class="toggle-label">{t("terrain.floor")}</span></Switch>
      <Field label={t("terrain.waterLayers")} class="field-row">{#snippet children({ id })}
        <span class="number-input"><NumberField {id} label={t("terrain.waterLayers")} value={current.water} min={Math.max(0, 2 - current.land - Number(current.floor))} max={100 - current.land - Number(current.floor)} onValueChange={(n) => setLayers({ ...current, water: Math.round(n) })} /></span>
      {/snippet}</Field>
      <Field label={t("terrain.landLayers")} class="field-row">{#snippet children({ id })}
        <span class="number-input"><NumberField {id} label={t("terrain.landLayers")} value={current.land} min={Math.max(1, 2 - depth)} max={100 - depth} onValueChange={(n) => setLayers({ ...current, land: Math.round(n) })} /></span>
      {/snippet}</Field>
      <small class="depth-note">{t("terrain.manualNote")}</small>
      {#if cuts.length}
        <p class="subgroup-heading">{t("terrain.thresholds")}</p>
        <small class="depth-note">{t("terrain.thresholdNote")}</small>
        {#each cuts as cut, i (i)}
          <Field label={cut.label} class="field-row">{#snippet children({ id })}
            <span class="cut-control">
              <span class="number-input"><NumberField {id} label={cut.label} value={cut.value} min={cut.min} max={cut.max} disabled={cut.min > cut.max} onValueChange={(value) => setCut(i, value)} /><em>{studio.shownElevationUnit}</em></span>
              <IconButton label={`${t("app.reset")} · ${cut.label}`} disabled={!cut.custom} onclick={() => setCut(i, null)}><RotateCcw size={14} /></IconButton>
            </span>
          {/snippet}</Field>
        {/each}
      {/if}
    </div>
  {:else}
  <div class="range-field">
    <span class="range-field__label vertical-exaggeration-heading"><b>{t("terrain.verticalExaggeration")}</b><span class="terrain-data-badge">{t("terrain.updatesAutomatically")}</span></span>
    <div class="range-field__row">
      <input type="range" aria-label={t("terrain.verticalExaggerationSlider")} min={MIN_VERTICAL_EXAGGERATION} max={MAX_VERTICAL_EXAGGERATION} step="0.1" value={studio.project.verticalExaggeration} oninput={(event) => updateVerticalExaggeration(Number(event.currentTarget.value))} />
      <span class="number-input number-input--compact"><NumberField label={t("terrain.verticalExaggeration")} value={studio.project.verticalExaggeration} min={MIN_VERTICAL_EXAGGERATION} max={MAX_VERTICAL_EXAGGERATION} step={0.1} oninput={(event) => event.currentTarget.value !== "" && updateVerticalExaggeration(event.currentTarget.valueAsNumber)} onValueChange={updateVerticalExaggeration} /><em>×</em></span>
    </div>
    <small><span>{t("terrain.exaggerationValue", { value: MIN_VERTICAL_EXAGGERATION })}</span><span>{t("terrain.exaggerationValue", { value: MAX_VERTICAL_EXAGGERATION })}</span></small>
  </div>
  {/if}
  <div class="field-stack">
    <LengthField label={t("terrain.material")} fieldLabel={t("terrain.materialThickness")} unit={studio.shownLengthUnit} value={shownLength(studio.project.materialThicknessMm)} min={shownLength(0.5)} max={shownLength(25)} step={studio.project.units === "imperial" ? 0.01 : 0.1} onCommit={(shown) => { const materialThicknessMm = storedLength(shown); if (materialThicknessMm !== studio.project.materialThicknessMm) void updateFabrication({ materialThicknessMm }); }} />
  </div>
  <div class="relief-summary">
    <Mountain size={20} />
    <span>
      <strong>{t("terrain.reliefSummary", { relief: Math.round(displayElevation(studio.geometry.maxElevationM - studio.geometry.minElevationM, studio.project.units)), elevationUnit: studio.shownElevationUnit, layers: studio.stackLayerCount, height: shownLength(studio.stackLayerCount * studio.project.materialThicknessMm), lengthUnit: studio.shownLengthUnit })}</strong>
      {#if !manual?.thresholdsM}
      <small>{studio.stackPlan.horizontalScale > 0 ? t("terrain.reliefDetailWithScale", { exaggeration: formatNumber(studio.stackPlan.verticalExaggeration, { minimumFractionDigits: 1, maximumFractionDigits: 1 }), scale: Math.round(1 / studio.stackPlan.horizontalScale), perLayer: Math.round(displayElevation(studio.stackPlan.metersPerLayer, studio.project.units)), unit: studio.shownElevationUnit }) : t("terrain.reliefDetail", { exaggeration: formatNumber(studio.stackPlan.verticalExaggeration, { minimumFractionDigits: 1, maximumFractionDigits: 1 }), perLayer: Math.round(displayElevation(studio.stackPlan.metersPerLayer, studio.project.units)), unit: studio.shownElevationUnit })}</small>
      {/if}
      {#if !manual && Math.abs(studio.stackPlan.verticalExaggeration - studio.project.verticalExaggeration) > 0.05}
        <small>{t("terrain.exaggerationRounding")}</small>
      {/if}
    </span>
  </div>
  {/if}
  <!-- Offered where something lies below sea level: an island in deep sea otherwise spends most of its sheets on seafloor. -->
  {#if (!manual || studio.project.outputMode === "engraving") && (studio.project.outputMode !== "engraving" || studio.project.showEngravingContours) && (studio.project.startAtSeaLevel || studio.geometry.minElevationM < 0)}
    <div class="toggle-stack">
      <Switch checked={studio.project.startAtSeaLevel === true} onCheckedChange={(on) => void updateFabrication({ startAtSeaLevel: on || undefined })} aria-label={t("terrain.startAtSeaLevel")}><span class="toggle-label"><ArrowUpFromLine size={16} />{t("terrain.startAtSeaLevel")}</span></Switch>
      <small class="depth-note">{studio.project.outputMode === "engraving" ? t("terrain.startAtSeaLevelEngravingNote") : t("terrain.startAtSeaLevelNote")}</small>
    </div>
  {/if}
</div>
{#if studio.project.outputMode !== "engraving" || studio.project.showEngravingContours}
<div class="detail-group">
  <p class="subgroup-heading">{t("terrain.contourShape")}</p>
  <div class="toggle-stack">
    <Switch checked={studio.project.smoothing === 1} onCheckedChange={(smooth) => void updateFabrication({ smoothing: smooth ? 1 : 0 })} aria-label={t("terrain.smoothContours")}><span class="toggle-label"><Waves size={16} />{t("terrain.smoothContours")}</span></Switch>
  </div>
  {#if studio.project.outputMode === "engraving"}
    <div class="field-stack">
      <LineWidthField label={t("terrain.minorContours")} fieldLabel={t("terrain.minorContourWidth")} key="contourMm" />
      <LineWidthField label={t("terrain.indexContours")} fieldLabel={t("terrain.indexContourWidth")} key="indexContourMm" />
    </div>
  {/if}
</div>
{/if}
</PanelFrame>

<style>
  .cut-control {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--panel-space-1);
  }
</style>
