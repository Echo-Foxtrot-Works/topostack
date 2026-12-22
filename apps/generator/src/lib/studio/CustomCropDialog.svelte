<script lang="ts">
  import { onMount } from "svelte";
  import { Button, IconButton } from "@loidolt/theme-svelte";
  import { Eraser, Minus, Undo2, Upload, X } from "@lucide/svelte";
  import { MAX_CUSTOM_CROP_POINTS, distanceToSegment, type Point2D } from "@topostack/core";
  import { t } from "$lib/i18n/i18n.svelte";
  import { BOARD_HEIGHT, BOARD_WIDTH, cropFromDrawing, fitOnBoard } from "$lib/studio/custom-crop";
  import { getStudio } from "$lib/studio/studio-context";
  import { panelSummary } from "$lib/studio/preview-summary";
  import { pointsToPath } from "$lib/studio/svg-path";

  let { onClose }: { onClose: () => void } = $props();
  const studio = getStudio();
  const { widthMm, heightMm, customCrop } = studio.project;
  let dialog: HTMLDialogElement;
  let board: HTMLButtonElement;
  let fileInput: HTMLInputElement;
  let points = $state.raw<Point2D[]>(customCrop ? fitOnBoard(customCrop.map(({ x, y }) => ({ x: x * widthMm, y: y * heightMm }))) : []);
  let history = $state.raw<Point2D[][]>([]);
  let proportional = $state(true);
  let selected = $state(-1);
  let cursor = $state<Point2D>();
  let drag: { id: number; original: Point2D[] } | undefined;
  let busy = $state(false);
  let error = $state("");
  const result = $derived(cropFromDrawing(points, widthMm, heightMm, proportional));
  const invalid = $derived(points.length >= 3 && !result);

  onMount(() => dialog.showModal());

  function change(next: Point2D[], selection = -1) {
    history = [...history.slice(-99), points];
    points = next;
    selected = selection;
    error = "";
  }

  function undo() {
    const previous = history.at(-1);
    if (previous) {
      points = previous;
      history = history.slice(0, -1);
      selected = -1;
    }
    error = "";
  }

  function remove() {
    if (selected >= 0) change(points.filter((_, i) => i !== selected));
  }

  function add(point: Point2D) {
    if (points.length >= MAX_CUSTOM_CROP_POINTS) {
      error = t("place.cropLimit", { max: MAX_CUSTOM_CROP_POINTS });
      return;
    }
    // Click an edge to insert there. Otherwise extend the open end.
    const edge = points.length < 3 ? -1 : points.findIndex((start, i) =>
      distanceToSegment(point, start, points[(i + 1) % points.length]!) < 5);
    const index = edge < 0 ? points.length : edge + 1;
    change([...points.slice(0, index), point, ...points.slice(index)], index);
  }

  function bounded(x: number, y: number) {
    return { x: Math.max(0, Math.min(BOARD_WIDTH, x)), y: Math.max(0, Math.min(BOARD_HEIGHT, y)) };
  }

  function atPointer(event: PointerEvent) {
    const box = board.getBoundingClientRect();
    return bounded(Math.round((event.clientX - box.left) * BOARD_WIDTH / box.width), Math.round((event.clientY - box.top) * BOARD_HEIGHT / box.height));
  }

  function start(event: PointerEvent) {
    if (event.button !== 0 || !event.isPrimary || busy) return;
    cursor = undefined;
    const point = atPointer(event);
    let nearest = 11 * BOARD_WIDTH / board.getBoundingClientRect().width;
    selected = -1;
    points.forEach(({ x, y }, i) => {
      const distance = Math.hypot(point.x - x, point.y - y);
      if (distance < nearest) { nearest = distance; selected = i; }
    });
    if (selected < 0) { add(point); return; }
    error = "";
    board.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, original: points };
  }

  function move(event: PointerEvent) {
    if (drag?.id === event.pointerId) {
      const point = atPointer(event);
      points = drag.original.map((original, i) => i === selected ? point : original);
    }
  }

  function finish(event: PointerEvent, cancel = false) {
    if (drag?.id !== event.pointerId) return;
    const next = points;
    points = drag.original;
    drag = undefined;
    if (points !== next && !cancel) change(next, selected);
  }

  function keys(event: KeyboardEvent) {
    if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); remove(); return; }
    if (!event.key.startsWith("Arrow")) return;
    event.preventDefault();
    const { x, y } = cursor ?? { x: BOARD_WIDTH / 2, y: BOARD_HEIGHT / 2 };
    const step = event.shiftKey ? 1 : 10;
    cursor = bounded(x + (event.key === "ArrowRight" ? step : event.key === "ArrowLeft" ? -step : 0),
      y + (event.key === "ArrowDown" ? step : event.key === "ArrowUp" ? -step : 0));
  }

  async function importFile() {
    const file = fileInput.files?.[0];
    if (!file) return;
    fileInput.value = "";
    busy = true;
    error = "";
    try {
      const { importSvgCrop } = await import("$lib/domain/svg-icon-import");
      const drawing = fitOnBoard(await importSvgCrop(file));
      if (!cropFromDrawing(drawing, widthMm, heightMm, false)) throw new Error(t("place.cropInvalid"));
      change(drawing);
    } catch (reason) {
      error = reason instanceof Error ? reason.message : t("customdata.svgReadFailed");
    } finally { busy = false; }
  }

  function apply() {
    if (!result || busy) return;
    void studio.updateFabrication(result);
    dialog.close();
  }
</script>

<dialog bind:this={dialog} class="ldt-dialog crop-dialog" aria-labelledby="crop-title" aria-describedby="crop-hint" onclose={onClose}
  onkeydown={(event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z" && !busy) {
      event.preventDefault();
      undo();
    }
  }}>
  <header class="ldt-dialog__header">
    <h2 id="crop-title" class="ldt-dialog__title">{t("place.customCrop")}</h2>
    <IconButton label={t("place.closeDialog")} onclick={() => dialog.close()}><X size={18} /></IconButton>
  </header>
  <div class="crop-body">
    <p id="crop-hint">{t("place.cropHint")}</p>
    <div class="tools">
      <input type="file" accept=".svg,image/svg+xml" bind:this={fileInput} onchange={importFile} hidden />
      <Button disabled={busy} onclick={() => fileInput.click()}><Upload size={15} />{busy ? t("customdata.readingSvg") : t("place.importSvg")}</Button>
      <IconButton label={t("place.undo")} disabled={!history.length || busy} onclick={undo}><Undo2 size={17} /></IconButton>
      <IconButton label={t("customdata.removePoint")} disabled={selected < 0 || busy} onclick={remove}><Minus size={17} /></IconButton>
      <IconButton label={t("place.clearCrop")} disabled={!points.length || busy} onclick={() => change([])}><Eraser size={17} /></IconButton>
    </div>
    <button class="crop-board" type="button" bind:this={board} disabled={busy} aria-label={t("place.customCrop")} aria-describedby="crop-hint"
      onpointerdown={start} onpointermove={move} onpointerup={(event) => finish(event)}
      onpointercancel={(event) => finish(event, true)} onlostpointercapture={(event) => finish(event, true)}
      onkeydown={keys} onclick={(event) => { if (!event.detail) add(cursor ?? { x: BOARD_WIDTH / 2, y: BOARD_HEIGHT / 2 }); }}>
      <svg viewBox={`0 0 ${BOARD_WIDTH} ${BOARD_HEIGHT}`} aria-hidden="true" class:invalid>
        {#if points.length > 1}
          <path d={pointsToPath(points) + (points.length > 2 ? " Z" : "")} stroke="currentColor" stroke-width="2" fill="currentColor" fill-opacity="0.14" stroke-linejoin="round" />
        {/if}
        {#each points as point, i}
          <circle cx={point.x} cy={point.y} r={selected === i ? 6 : points.length > 60 ? 2 : 4} fill={selected === i ? "currentColor" : "var(--loidolt-surface)"} stroke="currentColor" stroke-width="2" />
        {/each}
        {#if cursor}<path d={`M${cursor.x - 9} ${cursor.y}h18M${cursor.x} ${cursor.y - 9}v18`} stroke="currentColor" stroke-width="2" />{/if}
      </svg>
    </button>
    {#if error || invalid}
      <p class="invalid" role="alert">{error || t("place.cropInvalid")}</p>
    {/if}
    <div class="details">
      <label><input type="checkbox" bind:checked={proportional} /> {t("place.lockAspectRatio")}</label>
      {#if result}<strong aria-live="polite">{panelSummary("place", { ...studio.project, ...result }, 0)}</strong>{/if}
    </div>
    <p class="hint">{t("place.cropSvgHint")}</p>
    <footer>
      <Button onclick={() => dialog.close()}>{t("place.cancel")}</Button>
      <Button variant="primary" disabled={!result || busy} onclick={apply}>{t("place.useCrop")}</Button>
    </footer>
  </div>
</dialog>

<style>
  .crop-dialog {
    position: fixed;
    inset: 12px;
    margin: auto;
    transform: none;
    width: min(544px, calc(100% - 24px));
    max-width: none;
    max-height: calc(100dvh - 24px);
    height: fit-content;
    padding: 0;
    overflow-y: auto;
  }
  .crop-body { display: grid; gap: 12px; padding: 14px 20px 20px; font-size: 14px; line-height: 1.45; }
  p { margin: 0; }
  .tools, .details, footer, label { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .details { justify-content: space-between; font-size: 13px; }
  .tools { gap: 4px; }
  input[type=checkbox] { accent-color: var(--loidolt-accent); }
  .tools :global(.ldt-button:not(.ldt-icon-button)) { margin-inline-end: auto; }
  footer { justify-content: flex-end; }
  .crop-board {
    width: 100%;
    padding: 0;
    border: 0;
    border-radius: 6px;
    outline: 1px solid var(--loidolt-border);
    background-color: var(--loidolt-surface);
    background-image: radial-gradient(circle, color-mix(in srgb, var(--loidolt-text) 24%, transparent) 1px, transparent 1px);
    background-size: calc(100% / 24) calc(100% / 16);
    background-position: center;
    color: var(--loidolt-accent);
    cursor: crosshair;
    touch-action: none;
  }
  .crop-board:focus-visible { outline: 2px solid var(--loidolt-accent); }
  .crop-board svg { display: block; width: 100%; overflow: visible; }
  .invalid { color: var(--loidolt-danger, #bd4829); }
  .hint { font-size: 12px; color: var(--loidolt-text-muted); }
  @media (max-width: 440px) {
    .crop-body { padding-inline: 14px; gap: 10px; }
  }
</style>
