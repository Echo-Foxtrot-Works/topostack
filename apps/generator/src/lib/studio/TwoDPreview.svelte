<script lang="ts">
  import { t, type MessageKey } from "$lib/i18n/i18n.svelte";
  import AirspaceCutPreview from "$lib/studio/AirspaceCutPreview.svelte";
  import SvgViewport from "$lib/studio/SvgViewport.svelte";
  import { SCORE_BURN_WIDTH_MM, fittedWaterInsert, visibleMarkings, displayElevation, elevationUnit, isSeaSheet, layerElevationM, paintStencil, type GeometryIRV1, type PaintRegionKind } from "@topostack/core";
  import { Switch } from "@loidolt/theme-svelte";
  import { markingCap, markingColor, markingDash } from "$lib/studio/marking-style";
  import { PAINT_COLORS } from "$lib/studio/paint-colors";
  import { labelPaths, markingPath, pointsToPath } from "$lib/studio/svg-path";
  let { geometry, selectedLayer, selectedAirspaceLevel }: { geometry: GeometryIRV1; selectedLayer: number; selectedAirspaceLevel?: number } = $props();
  const airspaceLevel = $derived(selectedAirspaceLevel === undefined ? undefined : geometry.airspaceStack?.levels[selectedAirspaceLevel]);
  const layer = $derived(geometry.layers[selectedLayer] ?? geometry.layers[0]);
  const markings = $derived(visibleMarkings(layer?.markings ?? []));
  // Every sheet at or below the waterline sits under water, so the tint marks
  // which part of this sheet the basin covers.
  const submerged = $derived((geometry.waterSurfaces ?? []).filter((surface) => (layer?.index ?? 0) <= surface.layerIndex));
  // The stencil windows for this sheet: exposed water plus the bleed under the layer above.
  const paint = $derived((geometry.paintRegions ?? []).filter((region) => region.layerIndex === (layer?.index ?? 0)));
  // Acrylic set into this sheet's openings: drawn where it will sit, with the detail engraved on it.
  const inserts = $derived((geometry.waterInserts ?? []).filter((insert) => insert.layerIndex === (layer?.index ?? 0)).map((insert) => {
    const fitted = fittedWaterInsert(insert, geometry.waterInsertMaterial?.fitClearanceMm ?? 0);
    return { ...fitted, markings: visibleMarkings(fitted.markings) };
  }));
  // Lays the paper stencil over the sheet as it is cut: the piece less its
  // windows as one outline, so the paint shows only where the paper is gone.
  let showTemplate = $state(false);
  // Each kind is its own paper, covering every other kind's windows, so the
  // overlay lays one kind at a time; a sheet with several picks which.
  let templateKind = $state<PaintRegionKind>();
  const paintKinds = $derived([...new Set(paint.map((region) => region.kind))]);
  const shownKind = $derived(templateKind && paintKinds.includes(templateKind) ? templateKind : paintKinds[0]);
  const ringPath = (ring: { x: number; y: number }[]) => `${pointsToPath(ring)} Z`;
  const templates = $derived(paint.filter((region) => region.kind === shownKind).flatMap((region) => {
    const polygon = layer?.polygons[region.polygonIndex];
    if (!polygon) return [];
    // IR from before stencils were merged carries windows only: cut the paper here, bridges and all.
    const paper = region.paper ?? paintStencil(polygon, region.polygons, 0);
    return [{ key: `${region.kind}-${region.polygonIndex}`, sheets: paper.map((sheet) => [sheet.outer, ...sheet.holes].map(ringPath).join(" ")) }];
  }));
</script>

{#if airspaceLevel}
  <AirspaceCutPreview {geometry} level={airspaceLevel} />
{:else if layer}
  <div class="two-d-stage">
    <SvgViewport widthMm={geometry.widthMm} heightMm={geometry.heightMm} label="cut" svgLabel={t("preview.cutPreviewForLayer", { number: layer.index + 1 })} controlsLabel={t("preview.cutZoomControls")} resetLabel={t("preview.resetCutView")}>
      <defs><filter id="paper-shadow"><feDropShadow dx="0" dy="2" stdDeviation="2" flood-opacity="0.2" /></filter></defs>
      <g data-preview-shadow filter="url(#paper-shadow)">
        {#each layer.polygons as polygon}
          <!-- Each ring is walked once: the fill and the stroke reuse the same path. -->
          {@const outline = `${pointsToPath(polygon.outer)} Z`}
          {@const holes = polygon.holes.map((hole) => `${pointsToPath(hole)} Z`)}
          <g>
            <path d={`${outline} ${holes.join(" ")}`} fill="#e7c391" stroke="none" fill-rule="evenodd" />
            <path d={outline} fill="none" stroke="#ca5425" stroke-width="0.45" />
            {#each holes as hole}
              <path d={hole} fill="none" stroke="#ca5425" stroke-width="0.45" />
            {/each}
          </g>
        {/each}
      </g>
      {#each submerged as surface (surface.id)}
        {#each surface.polygons as polygon}
          <path d={`${pointsToPath(polygon.outer)} Z ${polygon.holes.map((hole) => `${pointsToPath(hole)} Z`).join(" ")}`} fill="#7fb2cc" fill-opacity="0.38" stroke="none" fill-rule="evenodd" />
        {/each}
      {/each}
      {#each paint as region (`${region.kind}-${region.polygonIndex}`)}
        {#each region.polygons as polygon}
          <path data-paint-kind={region.kind} d={`${pointsToPath(polygon.outer)} Z ${polygon.holes.map((hole) => `${pointsToPath(hole)} Z`).join(" ")}`} fill={PAINT_COLORS[region.kind]} fill-opacity="0.55" stroke={PAINT_COLORS[region.kind]} stroke-width="0.3" stroke-dasharray="1 0.8" fill-rule="evenodd" />
        {/each}
      {/each}
      {#each markings as marking (marking.id)}
        <g data-marking-id={marking.id} data-marking-kind={marking.kind} data-transportation-class={marking.transportationClass}><path d={markingPath(marking)} fill-rule="evenodd" fill={marking.filled ? markingColor(marking) : "none"} stroke={marking.filled ? "none" : markingColor(marking)} stroke-width={SCORE_BURN_WIDTH_MM} stroke-dasharray={markingDash(marking, geometry.lineStyle)} stroke-linecap={markingCap(marking, geometry.lineStyle)} stroke-linejoin={marking.kind === "road" ? "round" : undefined} />{#if marking.label && marking.points[0]}{@const text = labelPaths(marking)}{#if text.fill}<path d={text.fill} fill-rule="evenodd" fill={markingColor(marking)} stroke="none" />{:else}<path d={text.stroke} fill="none" stroke={markingColor(marking)} stroke-width={SCORE_BURN_WIDTH_MM} stroke-linecap={text.round ? "round" : "butt"} stroke-linejoin={text.round ? "round" : "miter"} />{/if}{/if}</g>
      {/each}
      {#each inserts as insert (insert.id)}
        <g data-water-insert={insert.id}>
          {#each insert.polygons as polygon}
            <path d={`${pointsToPath(polygon.outer)} Z ${polygon.holes.map((hole) => `${pointsToPath(hole)} Z`).join(" ")}`} fill="#7fb2cc" fill-opacity="0.45" stroke="#1f5f7d" stroke-width="0.35" stroke-dasharray="1.2 0.8" fill-rule="evenodd" />
          {/each}
          {#each insert.markings as marking (marking.id)}
            <path data-marking-id={marking.id} d={markingPath(marking)} fill-rule="evenodd" fill={marking.filled ? markingColor(marking) : "none"} stroke={marking.filled ? "none" : markingColor(marking)} stroke-width={SCORE_BURN_WIDTH_MM} stroke-dasharray={markingDash(marking, geometry.lineStyle)} stroke-linecap={markingCap(marking, geometry.lineStyle)} />{#if marking.label && marking.points[0]}{@const text = labelPaths(marking)}{#if text.fill}<path d={text.fill} fill-rule="evenodd" fill={markingColor(marking)} stroke="none" />{:else}<path d={text.stroke} fill="none" stroke={markingColor(marking)} stroke-width={SCORE_BURN_WIDTH_MM} />{/if}{/if}
          {/each}
        </g>
      {/each}
      {#if showTemplate}
        {#each templates as template (template.key)}
          <g data-paint-template>
            {#each template.sheets as sheet}
              <path d={sheet} fill="#f6f1e6" fill-opacity="0.88" stroke="#c9302c" stroke-width="0.35" fill-rule="evenodd" />
            {/each}
          </g>
        {/each}
      {/if}
    </SvgViewport>
    <div class="axis layer-elevation">{isSeaSheet(layer) ? t("terrain.seaSheet") : t("preview.layerElevation", { value: Math.round(displayElevation(layerElevationM(layer), geometry.units)), unit: elevationUnit(geometry.units) })}</div>
    {#if (geometry.paintRegions ?? []).length}
      <div class="axis paint-template-toggle">
        <Switch checked={showTemplate} disabled={!paint.length} onCheckedChange={(checked) => { showTemplate = checked; }} aria-label={t("preview.showPaintTemplate")}>{paint.length ? t("preview.paintTemplate") : t("preview.noPaintTemplateOnLayer")}</Switch>
        {#if showTemplate && paintKinds.length > 1}
          <select aria-label={t("preview.paintTemplateKind")} value={shownKind} onchange={(event) => { templateKind = event.currentTarget.value as PaintRegionKind; }}>
            {#each paintKinds as kind (kind)}<option value={kind}>{t(`preview.paintKind.${kind}` as MessageKey)}</option>{/each}
          </select>
        {/if}
      </div>
    {/if}
  </div>
{/if}
