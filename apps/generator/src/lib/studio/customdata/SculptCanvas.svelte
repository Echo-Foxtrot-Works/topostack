<script module lang="ts">
  function focusDepth(input: HTMLInputElement) {
    input.focus();
    input.select();
  }
</script>

<script lang="ts">
  import { onMount } from "svelte";
  import { historyShortcut } from "$lib/studio/history-keys";
  import { contours } from "d3-contour";
  import { getStudio } from "$lib/studio/studio-context";
  import { curve, type Point } from "./sculpt";
  import type { SculptSession } from "./sculpt-session.svelte";

  let { s }: { s: SculptSession } = $props();
  const studio = getStudio();
  const unit = $derived(studio.shownElevationUnit),
    factor = $derived(studio.project.units === "imperial" ? 0.3048 : 1);
  let width = $state(800),
    height = $state(600),
    zoom = $state(1),
    dx = $state(0),
    dy = $state(0);
  const w = $derived(Math.max(1, Math.min(width - 84, (height - 84) * s.frame.aspect)) * zoom),
    h = $derived(w / s.frame.aspect);
  const x = $derived((width - w) / 2 + dx),
    y = $derived((height - h) / 2 + dy);
  let svg = $state<SVGSVGElement>(null!);
  let labelDrag = $state<{
    band: number;
    pointerId: number;
    start: Point;
    origin: Point;
    position?: Point;
  }>();
  const path = (pts: Point[]) => pts.map(([u, v], i) => (i ? "L" : "M") + u * w + " " + v * h).join("");
  const shore = $derived(s.frame.rings.map((r) => path(r) + "Z").join(""));
  const bands = $derived.by(() => {
    const result = s.result;
    if (!result?.deepest) return [];
    const { grid, values, deepest } = result;
    const thresholds = Array.from({ length: s.design.bands - 1 }, (_, i) => (deepest * (i + 1)) / s.design.bands);
    return contours()
      .size([grid.width, grid.height])
      .thresholds(thresholds)(Array.from(values))
      .map((b) => {
        const rings = b.coordinates.flat().map((r) => r.map(([u, v]): Point => [u! / grid.width, v! / grid.height]));
        return { value: b.value, rings, labelRing: rings.reduce<Point[]>((longest, ring) =>
          ring.length > longest.length ? ring : longest, []) };
      });
  });
  const labels = $derived.by(() => {
    const labels: { band: number; x: number; y: number; value: string }[] = [];
    if (!s.visible.Labels) return labels;
    const positionFor = (band: number) =>
      (labelDrag?.band === band ? labelDrag.position : undefined) ?? s.design.labelPositions?.[band];
    const add = (i: number, [u, v]: Point) =>
      labels.push({ band: i + 1, x: u * w, y: v * h, value: String(+(bands[i]!.value / factor).toFixed(1)) });
    for (const [i, band] of bands.entries()) {
      const position = positionFor(i + 1);
      if (position && band.labelRing.length >= 3) add(i, position);
    }
    // Reserve the pin and its depth readout before positioning contour labels.
    const occupied = s.visible.Anchors ? s.anchors.flatMap(anchor =>
      anchor.path.map(([u, v], i) => ({
        left: u * w - 10,
        right: u * w + (i ? 10 : anchor.automatic ? 110 : 72),
        top: v * h - (i ? 10 : 22),
        bottom: v * h + 10,
      }))) : [];
    for (const [i, band] of bands.entries()) {
      const ring = band.labelRing;
      if (ring.length < 3 || positionFor(i + 1)) continue;
      for (let j = 0; j < 8; j++) {
        const p = ring[Math.floor(((i + j) % 8) * (ring.length - 1) / 8)]!;
        const px = p[0] * w;
        const py = p[1] * h;
        if (px + x < 5 || px + x > width - 35 || py + y < 15 || py + y > height - 5) continue;
        if (occupied.some(box => px + 40 > box.left && px < box.right && py + 4 > box.top && py - 13 < box.bottom)) continue;
        if (labels.some((label) => Math.abs(label.x - px) < 36 && Math.abs(label.y - py) < 15)) continue;
        add(i, p);
        break;
      }
    }
    return labels.sort((a, b) => a.band - b.band);
  });
  let line = $state<Point[]>([]),
    pending = $state<Point[]>([]),
    editing = $state(-1);
  let suggested = $state<number>();
  let depth = $state(10),
    lastMeters = $state<number>(),
    hover = $state<Point>();
  const sample = $derived(hover ? sampleAt(hover) : undefined);
  let start = $state<Point>(),
    end = $state<Point>(),
    action = $state(""),
    vertex = -1,
    index = -1;
  function pos(e: MouseEvent): Point {
    const box = svg.getBoundingClientRect();
    return [(e.clientX - box.left - x) / w, (e.clientY - box.top - y) / h];
  }
  function reset() {
    labelDrag = undefined;
    start = undefined;
    end = undefined;
    s.live = undefined;
    action = "";
    pending = [];
    line = [];
    editing = -1;
  }
  function labelPosition(p: Point, drag: NonNullable<typeof labelDrag>): Point | undefined {
    const du = p[0] - drag.start[0],
      dv = p[1] - drag.start[1];
    if (Math.hypot(du * w, dv * h) < 3) return;
    return nearestContourPoint(drag.band, [drag.origin[0] + du, drag.origin[1] + dv]);
  }
  function nearestContourPoint(band: number, [u, v]: Point): Point | undefined {
    let nearest: Point | undefined;
    let distance = Infinity;
    for (const ring of bands[band - 1]?.rings ?? []) {
      for (let j = 1; j < ring.length; j++) {
        const [a, b] = ring[j - 1]!;
        const [c, d] = ring[j]!;
        const sx = (c - a) * w,
          sy = (d - b) * h;
        const lengthSquared = sx * sx + sy * sy;
        if (!lengthSquared) continue;
        const t = Math.max(0, Math.min(1, ((u - a) * w * sx + (v - b) * h * sy) / lengthSquared));
        const candidate: Point = [a + t * (c - a), b + t * (d - b)];
        const gap = Math.hypot((candidate[0] - u) * w, (candidate[1] - v) * h);
        if (gap < distance) {
          nearest = candidate;
          distance = gap;
        }
      }
    }
    return nearest;
  }
  function placeLabel(band: number, origin: Point, point?: Point) {
    if (point && Math.hypot((point[0] - origin[0]) * w, (point[1] - origin[1]) * h) > 0.01)
      s.change({ labelPositions: { ...s.design.labelPositions, [band]: point } });
  }
  const labelDirections: Record<string, Point> = {
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
  };
  function nudgeLabel(e: KeyboardEvent, band: number) {
    const direction = labelDirections[e.key];
    if (!direction || e.altKey || e.ctrlKey || e.metaKey || labelDrag || pending.length) return;
    const label = labels.find((label) => label.band === band);
    if (!label) return;
    e.preventDefault();
    const origin: Point = [label.x / w, label.y / h];
    const point = nearestContourPoint(label.band, [(label.x + direction[0] * 12) / w, (label.y + direction[1] * 12) / h]);
    placeLabel(band, origin, point);
  }
  function ask(points: Point[], i = -1) {
    editing = i;
    pending = points;
    suggested = i < 0 ? sampleAt(points.at(-1)!) : undefined;
    depth = i >= 0
      ? s.anchors[i]!.depth / factor
      : lastMeters === undefined ? (suggested ?? 10) : lastMeters / factor;
  }
  function sampleAt(p: Point) {
    const result = s.result;
    if (!result || p[0] < 0 || p[0] >= 1 || p[1] < 0 || p[1] >= 1) return;
    const raster = s.live ? s.quick : s.full;
    if (!raster.water[raster.index(p)]) return;
    const { width, height } = result.grid;
    const value = result.values[Math.floor(p[1] * height) * width + Math.floor(p[0] * width)];
    return value !== undefined && Number.isFinite(value) ? value / factor : undefined;
  }
  function confirm() {
    if (!Number.isFinite(depth)) return;
    const anchors = [...s.design.anchors];
    const i = editing < 0 ? anchors.length : editing;
    const existing = anchors[i];
    const meters = existing && depth === existing.depth / factor ? existing.depth : depth * factor;
    anchors[i] = {
      path: $state.snapshot(pending),
      depth: meters,
      radius: existing?.radius ?? 0,
      automatic: false,
    };
    if (s.change({ anchors })) {
      lastMeters = meters;
      s.selected = [i];
      reset();
      svg.focus();
    }
  }
  const touches = new Map<number, Point>();
  const span = () => {
    const [a, b] = Array.from(touches.values());
    return a && b ? Math.hypot(b[0] - a[0], b[1] - a[1]) : 0;
  };
  function down(e: PointerEvent) {
    if (e.button > 1 || pending.length || s.saving) return;
    if (e.pointerType === "touch") {
      touches.set(e.pointerId, [e.clientX, e.clientY]);
      if (touches.size > 1) {
        labelDrag = undefined;
        start = undefined;
        s.live = undefined;
        end = undefined;
        return;
      }
    }
    if (labelDrag) return;
    svg.focus();
    const target = (e.target as SVGElement).dataset;
    const band = Number(target.band);
    if (e.button === 0 && s.mode !== "Pan" && target.band) {
      const label = labels.find((label) => label.band === band);
      if (!label) return;
      labelDrag = { band, pointerId: e.pointerId, start: pos(e), origin: [label.x / w, label.y / h] };
      svg.setPointerCapture?.(e.pointerId);
      return;
    }
    start = pos(e);
    index = Number(target.i);
    vertex = Number(target.j);
    action = e.button === 1 || s.mode === "Pan" ? "pan" : (target.kind ?? (s.mode === "Select" ? "select" : "add"));
    if (Number.isInteger(index) && action !== "pan") {
      if (e.shiftKey) {
        s.selected = s.selected.includes(index) ? s.selected.filter((i) => i !== index) : [...s.selected, index];
        start = undefined;
        return;
      }
      if (!s.selected.includes(index)) s.selected = [index];

      if (action === "insert") {
        const a = s.anchors[index]!,
          p = [...a.path];
        p.splice(vertex, 0, start);
        s.change({ anchors: s.anchors.map((a, i) => i === index ? { ...a, path: p, automatic: false } : a) });
        start = undefined;
        return;
      }
      if (e.altKey && action === "vertex" && s.anchors[index]!.path.length > 2) {
        s.change({
          anchors: s.anchors.map((a, i) =>
            i === index ? { ...a, path: a.path.filter((_, j) => j !== vertex), automatic: false } : a,
          ),
        });
        start = undefined;
        return;
      }
    }
    (e.target as SVGElement).setPointerCapture?.(e.pointerId);
  }
  function move(e: PointerEvent) {
    if (touches.has(e.pointerId)) {
      const before = span();
      touches.set(e.pointerId, [e.clientX, e.clientY]);
      if (before > 0) {
        zoomBy(span() / before);
        return;
      }
    }
    const p = pos(e);
    hover = p;
    if (labelDrag) {
      if (e.pointerId === labelDrag.pointerId) labelDrag.position = labelPosition(p, labelDrag);
      return;
    }
    dragTo(p);
  }
  function dragTo(p: Point) {
    if (!start) return;
    const u = p[0] - start[0],
      v = p[1] - start[1];
    if (action === "pan") {
      dx += u * w;
      dy += v * h;
      return;
    }
    if (!end && Math.hypot(u * w, v * h) < 3) return;
    end = p;
    if (action === "add") {
      action = "pan";
      dx += u * w;
      dy += v * h;
      return;
    }
    if (action === "select") return;
    const anchors = s.design.anchors.map((a, i) => {
      if (!s.selected.includes(i) || (action !== "move" && i !== index)) return a;
      if (action === "radius")
        return {
          ...a,
          automatic: false,
          radius: Math.min(
            2,
            Math.max(0.01, Math.hypot((p[0] - a.path[0]![0]) * w, (p[1] - a.path[0]![1]) * h) / Math.max(w, h)),
          ),
        };
      return {
        ...a,
        automatic: false,
        path: a.path.map(([a, b], j): Point =>
          action === "vertex" && j !== vertex ? [a, b] : [a + u, b + v],
        ),
      };
    });
    if (s.check(anchors)) s.live = anchors;
    else s.live = undefined;
  }
  function up(e: PointerEvent) {
    touches.delete(e.pointerId);
    if (labelDrag) {
      if (e.pointerId !== labelDrag.pointerId) return;
      const { band, origin } = labelDrag;
      const point = labelPosition(pos(e), labelDrag);
      labelDrag = undefined;
      placeLabel(band, origin, point);
      return;
    }
    if (!start) return;
    const p = pos(e);
    if (action !== "pan" && (!end || end[0] !== p[0] || end[1] !== p[1])) dragTo(p);
    if (s.live) s.change({ anchors: s.live });
    else if (action === "select") {
      const [a, b] = start;
      s.selected = s.anchors.flatMap((anchor, i) =>
        anchor.path.some(([u, v]) => (u - a) * (u - p[0]) <= 0 && (v - b) * (v - p[1]) <= 0) ? [i] : [],
      );
    } else if (action === "add") {
      s.selected = [];
      if (s.mode === "Line") {
        const prev = line.at(-1);
        if ((!prev || Math.hypot((p[0] - prev[0]) * w, (p[1] - prev[1]) * h) > 3)
          && s.check([{ path: [...line, p], depth: 0, radius: 0, automatic: false }])) line.push(p);
      } else if (s.check([{ path: [p], depth: 0, radius: 0, automatic: false }])) ask([p]);
    }
    start = undefined;
    end = undefined;
    s.live = undefined;
  }
  // Claim undo before the studio's project-level listener runs.
  onMount(() => {
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  });
  function key(e: KeyboardEvent) {
    const shortcut = historyShortcut(e);
    if (shortcut) {
      e.preventDefault();
      if (!s.saving) {
        reset();
        s.undo(shortcut === "redo");
      }
      return;
    }
    if (s.view !== "2D Contours" || s.saving) return;
    if (e.key === "Escape") {
      reset();
      s.selected = [];
      s.marker = undefined;
      s.warning = "";
      svg.focus();
      return;
    }
    const target = e.target instanceof Element ? e.target : undefined;
    const label = target?.closest("rect[data-band]");
    if (label && svg.contains(label)) {
      nudgeLabel(e, Number(label.getAttribute("data-band")));
      return;
    }
    if (target?.closest("input, textarea, select, [contenteditable], dialog") || pending.length) return;
    if (e.key === "Enter" && line.length > 1 && !target?.closest("button")) {
      e.preventDefault();
      ask(line);
    }
    if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      s.remove();
    }
  }
  function cancel() {
    reset();
    s.warning = "";
    s.marker = undefined;
  }
  function zoomBy(scale: number) {
    const next = Math.min(24, Math.max(0.5, zoom * scale));
    dx *= next / zoom;
    dy *= next / zoom;
    zoom = next;
  }
</script>

<div class="editor">
  <div class="bar">
    {#each ["2D Contours", "3D Lake Floor", "Layer Stack", "Project"] as view}
      <button
        aria-pressed={s.view === view}
        disabled={!s.result && view !== "2D Contours"}
        onclick={() => {
          reset();
          s.view = view as typeof s.view;
        }}
      >
        {view}
      </button>
    {/each}
  </div>
  {#if s.view === "2D Contours"}
    <div class="stage" bind:clientWidth={width} bind:clientHeight={height}>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <svg
        bind:this={svg}
        tabindex="0"
        role="application"
        aria-label="Lake depth editor"
        onpointerdown={down}
        onpointermove={move}
        onpointerleave={() => (hover = undefined)}
        onpointerup={up}
        onpointercancel={(e) => {
          touches.delete(e.pointerId);
          cancel();
        }}
        onlostpointercapture={(e) => {
          if (labelDrag?.pointerId === e.pointerId) labelDrag = undefined;
        }}
        ondblclick={(e) => {
          if (s.mode === "Pan" || s.saving || pending.length) return;
          const { kind, i, band } = (e.target as SVGElement).dataset;
          if (band) return;
          if (s.mode === "Line" && line.length > 1) ask(line);
          else if (kind === "move" || kind === "vertex") ask(s.anchors[Number(i)]!.path, Number(i));
        }}
        onwheel={(e) => {
          e.preventDefault();
          zoomBy(Math.exp(-e.deltaY * 0.002));
        }}
      >
        <g transform={`translate(${x} ${y})`}>
          <defs><clipPath id="sculpt-water"><path d={shore} clip-rule="evenodd" /></clipPath></defs>
          <path
            d={shore}
            fill={s.visible.Shading ? "#c6e8f5" : "#f3fafc"}
            fill-rule="evenodd"
            stroke="#377898"
            stroke-width="1.6"
          />
          <g clip-path="url(#sculpt-water)" pointer-events="none">
            {#each bands as band, i}
              <path
                d={band.rings.map((r) => path(r) + "Z").join("")}
                fill-rule="evenodd"
                fill={s.visible.Shading
                  ? `hsl(${199 + (i / bands.length) * 12} 59% ${79 - (53 * (i + 1)) / bands.length}%)`
                  : "none"}
                stroke={s.visible.Contours ? "#235575" : "none"}
                stroke-width=".85"
              />
            {/each}
            {#each labels as label (label.band)}
              <g class:dragging={labelDrag?.band === label.band}>
                <!-- svelte-ignore a11y_no_noninteractive_tabindex (Each contour label is an arrow-key editing target.) -->
                <rect role="group" tabindex="0" aria-label={`${label.value} ${unit} contour label. Use the arrow keys to move it.`}
                  aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight"
                  data-band={label.band} pointer-events="all"
                  x={label.x - 4} y={label.y - 13} width={label.value.length * 7 + 8} height="18" rx="3" fill="transparent">
                  <title>Drag {label.value} {unit} along its contour</title>
                </rect>
                <text x={label.x} y={label.y}>{label.value}</text>
              </g>
            {/each}
          </g>
          {#if s.visible.Anchors}
            {#each s.result?.automaticCenters ?? [] as center}
              <text x={center[0] * w} y={center[1] * h} text-anchor="middle">Auto</text>
            {/each}
            {#each s.anchors as anchor, i}
              {@const selected = s.selected.includes(i)}
              {@const p = anchor.path[0]!}
              {@const radius = (anchor.radius || 0.25) * Math.max(w, h)}
              {#if selected && anchor.path.length === 1 && s.visible.Influence}
                <circle
                  cx={p[0] * w}
                  cy={p[1] * h}
                  r={radius}
                  stroke="#935420"
                  stroke-dasharray="4 4"
                  fill="none"
                  pointer-events="none"
                />
                <circle
                  data-kind="radius"
                  data-i={i}
                  cx={p[0] * w + radius}
                  cy={p[1] * h}
                  r="6"
                  fill="#ffbc66"
                  stroke="#774016"
                />
              {/if}
              {#if anchor.path.length > 1}
                <path
                  d={path(curve(anchor.path))}
                  fill="none"
                  stroke={selected ? "#ff9e48" : "#fff"}
                  stroke-width="4"
                  data-kind="move"
                  data-i={i}
                />
              {/if}
              {#each anchor.path as q, j}
                <circle
                  data-kind={anchor.path.length > 1 ? "vertex" : "move"}
                  data-i={i}
                  data-j={j}
                  cx={q[0] * w}
                  cy={q[1] * h}
                  r={selected ? 7 : 5}
                  stroke="white"
                  stroke-width="2"
                  fill={selected ? "#bd5200" : anchor.automatic ? "#497d7b" : "#102f46"}
                />
                {#if selected && j > 0}
                  {@const prev = anchor.path[j - 1]!}
                  <circle
                    data-kind="insert"
                    data-i={i}
                    data-j={j}
                    cx={((prev[0] + q[0]) * w) / 2}
                    cy={((prev[1] + q[1]) * h) / 2}
                    r="4"
                    fill="white"
                    stroke="#17334d"
                  />
                {/if}
              {/each}
              <text x={p[0] * w + 10} y={p[1] * h - 7}>
                {+(anchor.depth / factor).toFixed(2)}
                {unit}{anchor.automatic ? " · auto" : ""}
              </text>
            {/each}
          {/if}
          {#if line.length}<path
              d={path(curve([...line, ...(hover && !pending.length ? [hover] : [])]))}
              fill="none"
              stroke="#d76611"
              stroke-width="3"
              pointer-events="none"
            />{/if}
          {#if editing < 0 && pending.length === 1}
            <circle cx={pending[0]![0] * w} cy={pending[0]![1] * h} r="6"
              fill="#bd5200" stroke="white" stroke-width="2" pointer-events="none" />
          {/if}
          {#if s.marker}<circle
              cx={s.marker[0] * w}
              cy={s.marker[1] * h}
              r="10"
              fill="none"
              stroke="#d33"
              stroke-width="3"
            />{/if}
          {#if start && end && action === "select"}<rect
              x={Math.min(start[0], end[0]) * w}
              y={Math.min(start[1], end[1]) * h}
              width={Math.abs(start[0] - end[0]) * w}
              height={Math.abs(start[1] - end[1]) * h}
              fill="#2884ca22"
              stroke="#2884ca"
            />{/if}
        </g>
      </svg>
      {#if pending.length}
        {@const p = pending.at(-1)!}
        <form
          style:left={Math.max(0, Math.min(width - 230, x + p[0] * w + 10)) + "px"}
          style:top={Math.max(0, Math.min(height - 110, y + p[1] * h)) + "px"}
          onsubmit={(e) => {
            e.preventDefault();
            confirm();
          }}
        >
          <label>
            Depth ({unit}) <input type="number" required min="0" step="any" bind:value={depth} use:focusDepth />
          </label>
          {#if suggested !== undefined}<button type="button" onclick={() => (depth = +suggested!.toFixed(2))}>
              Use {suggested.toFixed(1)}
            </button>{/if}
          <button>Set depth</button><button type="button" onclick={cancel}>Cancel</button>
        </form>
      {/if}
      <div class="zoom">
        <button onclick={() => zoomBy(0.8)}>−</button><button
          onclick={() => {
            zoom = 1;
            dx = dy = 0;
          }}
        >
          Fit view
        </button><button onclick={() => zoomBy(1.25)}>+</button>
      </div>
      {#if sample !== undefined}<output>{sample.toFixed(1)} {unit}</output>{/if}
    </div>
    <div class="bar">
      {#each ["Point", "Line", "Select", "Pan"] as mode}
        <button
          aria-pressed={s.mode === mode}
          onclick={() => {
            reset();
            s.mode = mode as typeof s.mode;
          }}
        >
          {mode}
        </button>
      {/each}
      {#if line.length > 1}<button onclick={() => ask(line)}>Finish line</button>{/if}
      <button
        disabled={!s.past.length}
        onclick={() => {
          reset();
          s.undo();
        }}
      >
        Undo
      </button>
      <button
        disabled={!s.future.length}
        onclick={() => {
          reset();
          s.undo(true);
        }}
      >
        Redo
      </button>
    </div>
  {:else}
    {#await import("./SculptPreview.svelte") then preview}
      <preview.default {s} />
    {:catch error}<p>{error.message}</p>{/await}
  {/if}
</div>

<style>
  .editor,
  .stage {
    position: relative;
    min-height: 0;
    flex: 1;
    overflow: hidden;
  }
  .editor {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
  }
  .stage {
    background: #ebece8;
  }
  svg {
    position: absolute;
    width: 100%;
    height: 100%;
    touch-action: none;
    cursor: crosshair;
  }
  [data-kind],
  [data-band] {
    cursor: grab;
  }
  .dragging [data-band] {
    cursor: grabbing;
  }
  [data-band]:focus-visible {
    stroke: #235575;
    stroke-width: 1.5;
  }
  text {
    font: 600 11px system-ui;
    fill: #143852;
    paint-order: stroke;
    stroke: #fff;
    stroke-width: 3px;
    pointer-events: none;
  }
  .bar,
  .zoom,
  form {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 6px;
    flex-wrap: wrap;
  }
  .bar {
    justify-content: center;
  }
  form,
  .zoom,
  output {
    position: absolute;
    background: var(--loidolt-surface, #fff);
    color: var(--loidolt-text, #163249);
    border-radius: 8px;
    box-shadow: 0 2px 12px #102b4026;
    font-size: 12px;
  }
  form {
    max-width: 228px;
    padding: 10px;
  }
  input {
    width: 90px;
  }
  output {
    left: 12px;
    bottom: 12px;
    padding: 6px;
    pointer-events: none;
  }
  .zoom {
    right: 12px;
    bottom: 12px;
  }
  button {
    font: inherit;
    font-size: 12px;
    color: inherit;
    background: transparent;
    border: 1px solid var(--loidolt-border);
    border-radius: 6px;
    padding: 5px 9px;
    cursor: pointer;
  }
  button[aria-pressed="true"],
  button:hover {
    background: #1b5473;
    color: white;
  }
  button:disabled {
    opacity: 0.45;
    cursor: default;
  }
</style>
