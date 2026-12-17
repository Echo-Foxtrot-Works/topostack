import { del, get, set } from "idb-keyval";
import {
  CHART_BATHYMETRY_SCHEMA,
  encodeChartDepths,
  type LakeSculpt,
  type UserChartBathymetryV1,
} from "@topostack/data-contracts/chart-bathymetry";
import type { ChartableLake } from "$lib/domain/lake-lookup";
import { loadUserChart } from "$lib/storage/user-charts";
import { conflict, defaults, frame, raster, surface, type Anchor, type Point } from "./sculpt";

export type Shore = Pick<ChartableLake, "outline" | "parts" | "islands" | "name" | "hylakId">;
type Draft = { lake: Shore; name: string; design: LakeSculpt; key: string };
const prefix = "lake-sculpt-draft:";
export const sculpt = $state<{ current?: SculptSession; error: string }>({ error: "" });

export class SculptSession {
  readonly lake: Shore;
  readonly key: string;
  readonly frame;
  readonly full;
  readonly quick;
  name = $state("");
  design = $state.raw<LakeSculpt>(defaults());
  live = $state.raw<Anchor[]>();
  selected = $state<number[]>([]);
  past = $state.raw<LakeSculpt[]>([]);
  future = $state.raw<LakeSculpt[]>([]);
  warning = $state("");
  saving = $state(false);
  marker = $state<Point>();
  mode = $state<"Point" | "Line" | "Pan" | "Select">("Point");
  view = $state<"2D Contours" | "3D Lake Floor" | "Layer Stack" | "Project">("2D Contours");
  visible = $state({ Shading: true, Contours: true, Labels: true, Anchors: true, Influence: true });
  anchors = $derived(this.live ?? this.design.anchors);
  result = $derived.by(() =>
    this.anchors.length
      ? surface(this.live ? this.quick : this.full, { ...this.design, anchors: this.anchors })
      : undefined,
  );
  constructor(lake: Shore, design = defaults(), name = lake.name, key = crypto.randomUUID() as string) {
    this.lake = lake;
    this.design = design;
    this.name = name;
    this.key = key;
    this.frame = frame(lake);
    this.full = raster(this.frame, 320);
    this.quick = raster(this.frame, 112);
  }
  async persist() {
    const draft: Draft = { lake: this.lake, name: this.name, design: this.design, key: this.key };
    try {
      await set(prefix + this.key, $state.snapshot(draft));
      return true;
    } catch {
      this.warning = "Unable to save the local draft. Check browser storage before closing.";
      return false;
    }
  }
  check(anchors: Anchor[]) {
    if (
      anchors.length > 256 ||
      anchors.some((a) => a.path.length > 2048) ||
      anchors.reduce((n, a) => n + a.path.length, 0) > 4096
    ) {
      this.warning = "This design can hold 256 anchors and 4,096 vertices, with up to 2,048 vertices per line.";
      return false;
    }
    const issue = conflict(this.frame, anchors);
    this.marker = issue?.point;
    this.warning = issue?.message ?? "";
    if (anchors.some((a) => !Number.isFinite(a.depth) || a.depth < 0 || a.depth > 1500))
      this.warning = "Depth must be between 0 and 1,500 meters.";
    return !this.warning;
  }
  change(patch: Partial<LakeSculpt>) {
    if (this.saving) return false;
    if (patch.anchors && !this.check(patch.anchors)) return false;
    this.past = [...this.past.slice(-79), this.design];
    this.future = [];
    this.design = { ...this.design, ...patch };
    if (!this.design.anchors.length) this.view = "2D Contours";
    void this.persist();
    return true;
  }
  undo(redo = false) {
    if (this.saving) return;
    const from = redo ? this.future : this.past,
      to = redo ? this.past : this.future;
    if (!from.length) return;
    const previous = from.at(-1)!;
    const next = [...to, this.design];
    this.past = redo ? next : from.slice(0, -1);
    this.future = redo ? from.slice(0, -1) : next;
    this.design = previous;
    if (!previous.anchors.length) this.view = "2D Contours";
    this.selected = [];
    this.live = undefined;
    this.warning = "";
    this.marker = undefined;
    void this.persist();
  }
  edited(fn: (a: Anchor, i: number) => Partial<Anchor>) {
    return this.design.anchors.map((a, i) => (this.selected.includes(i) ? { ...a, ...fn(a, i), automatic: false } : a));
  }
  remove() {
    if (this.selected.length && this.change({ anchors: this.anchors.filter((_, i) => !this.selected.includes(i)) }))
      this.selected = [];
  }
  async record(fitDepth: number): Promise<UserChartBathymetryV1> {
    const { design, lake, name, result } = this;
    if (!result || this.live || !name.trim() || !result.deepest)
      throw Error("Name your design and add a positive depth.");
    const grid = { ...result.grid };
    if (design.fit && fitDepth > 0)
      grid.depthsDm = encodeChartDepths(result.values.map((v) => (v * fitDepth) / result.deepest));
    const { west, east, south, north } = grid.bounds;
    const matrix = [(east - west) / grid.width, 0, west, 0, (south - north) / grid.height, north, 0, 0, 1];
    const outline = [...lake.outline],
      first = outline[0]!,
      last = outline.at(-1)!;
    if (first[0] !== last[0] || first[1] !== last[1]) outline.push(first);
    const bytes = new TextEncoder().encode(JSON.stringify([lake.outline, lake.islands, lake.parts, design]));
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const fileSha256 = Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, "0")).join("");
    return {
      schema: CHART_BATHYMETRY_SCHEMA,
      id: crypto.randomUUID(),
      sculpt: design,
      lake: { name: lake.name, hylakId: lake.hylakId, outline, parts: lake.parts, islands: lake.islands },
      units: "m",
      labels: { kind: "depth" },
      georef: { method: "snap", matrix, rmsM: 0 },
      contours: [],
      spots: [],
      grid,
      license: { attestation: "personal-use" },
      provenance: { title: name.trim(), fileSha256, tool: "sculpt-v1" },
    };
  }
  async finish() {
    await del(prefix + this.key);
    if (sculpt.current === this) sculpt.current = undefined;
  }
}

export async function resume(key: string) {
  try {
    const item = await get<Draft>(key);
    if (!item) {
      sculpt.error = "This draft is no longer available.";
      return;
    }
    sculpt.current = new SculptSession(item.lake, item.design, item.name, item.key);
    sculpt.error = "";
  } catch {
    sculpt.error = "Could not reopen this draft. Check that browser storage is available.";
  }
}
export async function reopen(id: string, copy = false) {
  const record = (await loadUserChart(id))?.chart;
  if (!record?.sculpt) {
    sculpt.error = "Could not open this design.";
    return;
  }
  sculpt.current = new SculptSession(
    { ...record.lake, name: record.lake.name ?? "Lake" },
    record.sculpt,
    record.provenance.title + (copy ? " copy" : ""),
  );
  sculpt.error = "";
}
export async function drafts() {
  const { keys } = await import("idb-keyval");
  const list = await keys();
  return Promise.all(
    list
      .filter((k): k is string => typeof k === "string" && k.startsWith(prefix))
      .map(async (key) => ({ key, name: (await get<Draft>(key))?.name })),
  );
}
