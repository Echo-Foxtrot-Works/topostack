import { isMercatorBoundsTuple } from "./geo-bounds.ts";

/**
 * The golf PMTiles archive: one `golf` layer built from OpenStreetMap's
 * `golf=*` and `leisure=golf_course` tags. Areas (fairways, greens, bunkers…)
 * are polygons, play lines and cart paths are lines, and pins and hole
 * numbers are points. The offline builder writes exactly this shape and the
 * browser decodes it back through the same parser, so an unknown kind is
 * dropped at the boundary instead of reaching geometry.
 *
 * Tiles cut areas and lines; the browser joins an element's pieces by `osm`.
 * A hole's number is its own point at the tee, with the bearing of play, so
 * the number lands behind the tee even when the play line crosses a tile.
 */

export const GOLF_LAYER = "golf";

/** Every kind a golf feature can carry. */
export const GOLF_TILE_KINDS = [
  "course", "fairway", "rough", "green", "tee", "bunker", "water_hazard", "driving_range",
  "hole", "cartpath", "pin", "hole-number",
] as const;
export type GolfTileKind = (typeof GOLF_TILE_KINDS)[number];

export const GOLF_AREA_KINDS = ["course", "fairway", "rough", "green", "tee", "bunker", "water_hazard", "driving_range"] as const satisfies readonly GolfTileKind[];
export const GOLF_LINE_KINDS = ["hole", "cartpath"] as const satisfies readonly GolfTileKind[];
export const GOLF_POINT_KINDS = ["pin", "hole-number"] as const satisfies readonly GolfTileKind[];

export interface GolfProperties {
  kind: GolfTileKind;
  /** The OSM element, such as `w123` or `r456`; joins one element's tile pieces. */
  osm: string;
  /** Hole numbers only: the number printed, 1–36. */
  ref?: string;
  /** Hole numbers only: direction of play from the tee, degrees clockwise from north. */
  bearing?: number;
  /** Courses only. */
  name?: string;
}

type Raw = Record<string, unknown>;

const OSM_ID = /^[nwr][1-9]\d{0,14}$/;
const HOLE_REF = /^(?:[1-9]|[12]\d|3[0-6])$/;

export function isGolfTileKind(value: unknown): value is GolfTileKind {
  return typeof value === "string" && (GOLF_TILE_KINDS as readonly string[]).includes(value);
}

/** Typed properties for one tile feature, or undefined when it does not satisfy the contract. */
export function parseGolfProperties(raw: unknown): GolfProperties | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const record = raw as Raw;
  const kind = record.kind;
  const osm = record.osm;
  if (!isGolfTileKind(kind) || typeof osm !== "string" || !OSM_ID.test(osm)) return undefined;
  if (kind === "hole-number") {
    const { ref, bearing } = record;
    if (typeof ref !== "string" || !HOLE_REF.test(ref) || typeof bearing !== "number" || !Number.isFinite(bearing) || bearing < 0 || bearing >= 360) return undefined;
    return { kind, osm, ref, bearing };
  }
  const name = kind === "course" && typeof record.name === "string" && record.name.trim() && record.name.trim().length <= 160 ? record.name.trim() : undefined;
  return { kind, osm, ...(name ? { name } : {}) };
}

/** The exact properties the builder writes for a feature; throws when the value would not parse back whole. */
export function golfTileProperties(value: GolfProperties): Record<string, string | number> {
  const properties = Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as Record<string, string | number>;
  const parsed = parseGolfProperties(properties);
  if (!parsed || Object.keys(parsed).length !== Object.keys(properties).length) throw new Error("Feature does not satisfy the golf contract.");
  return properties;
}

export interface GolfArchiveMetadata {
  /** Versioned archive identity dated by the OpenStreetMap extract, e.g. `golf-2026-12-04-v1`. */
  dataset: string;
  /** Date of the OpenStreetMap data the archive was built from. */
  osmDate: string;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATASET = /^golf-\d{4}-\d{2}-\d{2}-v[1-9]\d*$/;

/** PMTiles JSON metadata written by the builder, prefixed like the other TopoStack archives. */
export function parseGolfArchiveMetadata(value: unknown): GolfArchiveMetadata {
  if (!value || typeof value !== "object") throw new Error("Golf archive metadata is missing.");
  const raw = value as Raw;
  const dataset = raw.topostack_dataset;
  if (typeof dataset !== "string" || !DATASET.test(dataset)) throw new Error("Golf archive has an invalid dataset identity.");
  const osmDate = raw.osm_date;
  if (typeof osmDate !== "string" || !ISO_DATE.test(osmDate) || !Number.isFinite(Date.parse(osmDate))) throw new Error("Golf archive metadata requires osm_date.");
  if (!dataset.startsWith(`golf-${osmDate}-`)) throw new Error("Golf archive dataset does not match its OpenStreetMap date.");
  return { dataset, osmDate };
}

export function golfArchiveMetadata(value: GolfArchiveMetadata): Record<string, string> {
  const metadata = { topostack_dataset: value.dataset, osm_date: value.osmDate };
  parseGolfArchiveMetadata(metadata);
  return metadata;
}

export interface GolfCoverageRegion {
  id: string;
  bounds: [number, number, number, number];
}

/** The OpenStreetMap extract an archive is built from, pinned by size and digest. */
export interface GolfExtract {
  url: string;
  file: string;
  bytes: number;
  md5: string;
}

/** The pinned build registration in `scripts/data/golf-sources.json`. */
export interface GolfSources extends GolfArchiveMetadata {
  name: string;
  url: string;
  license: string;
  minZoom: number;
  maxZoom: number;
  extract: GolfExtract;
  /** Where the archive has data; a crop outside every box is not covered. */
  coverage: GolfCoverageRegion[];
}

const text = (raw: Raw, key: string, max: number): string | undefined => {
  const value = raw[key];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= max ? trimmed : undefined;
};

export function validateGolfSources(value: unknown): GolfSources {
  if (!value || typeof value !== "object") throw new Error("Golf sources must be an object.");
  const raw = value as Raw;
  const metadata = parseGolfArchiveMetadata({ topostack_dataset: raw.dataset, osm_date: raw.osmDate });
  const required = (record: Raw, key: string, label = key): string => {
    const entry = text(record, key, 400);
    if (!entry) throw new Error(`Golf sources require ${label}.`);
    return entry;
  };
  const url = required(raw, "url");
  if (new URL(url).protocol !== "https:") throw new Error("Golf source URL must use https.");
  const zoom = (key: string): number => {
    const entry = raw[key];
    if (typeof entry !== "number" || !Number.isInteger(entry) || entry < 0 || entry > 15) throw new Error(`Invalid golf ${key}.`);
    return entry;
  };
  const minZoom = zoom("minZoom");
  const maxZoom = zoom("maxZoom");
  if (minZoom > maxZoom) throw new Error("Golf minZoom exceeds maxZoom.");
  const extractRaw = (raw.extract && typeof raw.extract === "object" ? raw.extract : {}) as Raw;
  const extract: GolfExtract = {
    url: required(extractRaw, "url", "extract.url"),
    file: required(extractRaw, "file", "extract.file"),
    bytes: typeof extractRaw.bytes === "number" && Number.isInteger(extractRaw.bytes) && extractRaw.bytes > 0 ? extractRaw.bytes : NaN,
    md5: typeof extractRaw.md5 === "string" && /^[0-9a-f]{32}$/.test(extractRaw.md5) ? extractRaw.md5 : "",
  };
  if (new URL(extract.url).protocol !== "https:" || !Number.isFinite(extract.bytes) || !extract.md5) throw new Error("Golf sources require an https extract pinned by bytes and md5.");
  if (!Array.isArray(raw.coverage) || !raw.coverage.length) throw new Error("Golf sources require coverage regions.");
  const ids = new Set<string>();
  const coverage = raw.coverage.map((item: unknown): GolfCoverageRegion => {
    const region = (item && typeof item === "object" ? item : {}) as Raw;
    const id = text(region, "id", 64);
    const bounds = region.bounds;
    if (!id || ids.has(id) || !isMercatorBoundsTuple(bounds)) throw new Error(`Invalid golf coverage region: ${id ?? "unnamed"}`);
    ids.add(id);
    return { id, bounds: [...bounds] };
  });
  return { ...metadata, name: required(raw, "name"), url, license: required(raw, "license"), minZoom, maxZoom, extract, coverage };
}

/** True when a crop (west, south, east, north) touches the archive's coverage. */
export function golfCovers(sources: Pick<GolfSources, "coverage">, bounds: { west: number; south: number; east: number; north: number }): boolean {
  // Studio crops keep longitudes unwrapped when they cross the date line.
  return sources.coverage.some(({ bounds: [west, south, east, north] }) => bounds.south < north && bounds.north > south
    && [0, -360, 360].some((shift) => bounds.west < east + shift && bounds.east > west + shift));
}
