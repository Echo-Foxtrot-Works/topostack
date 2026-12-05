import rawGolfSources from "../../../../../scripts/data/golf-sources.json";
import type { GeoBounds, GolfFeatureV1, GolfKind, GolfStatus, Point2D, Polygon2D, ProjectConfigV1 } from "@topostack/core";
import { GOLF_AREA_KINDS, GOLF_LAYER, golfCovers, parseGolfArchiveMetadata, parseGolfProperties, validateGolfSources } from "@topostack/data-contracts/golf-tiles";
import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import { apiBase } from "$lib/domain/api-base";
import { cropRectangle, piecesInCrop } from "$lib/domain/area-pieces";
import { createArchive } from "$lib/domain/archive";
import { createFeatureBudget, yieldForCancellation } from "$lib/domain/feature-budget";
import { mapTiles } from "$lib/domain/tile-requests";
import { archiveTileWindow } from "$lib/domain/tile-math";
import { clipVectorTileLine } from "$lib/domain/vector-cleanup";
import { projectedPolygons } from "$lib/domain/vector-loader";

/**
 * Golf course detail from the golf archive (OpenStreetMap `golf=*`). Tiles
 * cut every area, so an area's pieces are unioned by its OSM element and
 * clipped to the crop; lines are cut to their own tile so the buffer each
 * tile repeats is drawn once, and points in a tile's buffer belong to its
 * neighbour.
 *
 * Development can point at a local archive with VITE_GOLF_ARCHIVE_URL.
 */

const GOLF_SOURCES = validateGolfSources(rawGolfSources);

/** Features kept per load; beyond this the load is partial. */
const MAX_GOLF_FEATURES = 6000;
const AREA_KINDS = new Set<string>(GOLF_AREA_KINDS);
/** Areas in the archive the model never engraves (they repeat fairway edges and roads at model scale), skipped before they count against the budget. */
const UNDRAWN_KINDS = new Set<string>(["rough", "course"]);
const BUDGET_EXCEEDED = /safe complexity limit/;

export interface GolfData {
  features: GolfFeatureV1[];
  status: GolfStatus;
  /** The archive's dataset, such as `golf-2026-12-04-v1`; absent when nothing was read. */
  dataset?: string;
}

function golfArchiveUrl(): string {
  return (import.meta.env.VITE_GOLF_ARCHIVE_URL as string | undefined) || `${apiBase()}/v1/golf.pmtiles`;
}

/** Whether a polygon's projected bounds span at least the minimum feature in some direction. */
function reachesMinimum(geometry: Point2D[][], project: (point: Point2D) => Point2D, minimumMm: number): boolean {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const ring of geometry) for (const point of ring) {
    minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y);
  }
  if (!Number.isFinite(minX)) return false;
  const a = project({ x: minX, y: minY });
  const b = project({ x: maxX, y: maxY });
  return Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) >= minimumMm;
}

type Piece = { id: string; kind: GolfKind; ref?: string; bearingDeg?: number; polygons?: Polygon2D[]; lines?: Point2D[][] };

export async function loadGolfFeatures(bounds: GeoBounds, requestedZoom: number, config: Pick<ProjectConfigV1, "widthMm" | "heightMm" | "minimumFeatureMm">, signal?: AbortSignal): Promise<GolfData> {
  signal?.throwIfAborted();
  if (!golfCovers(GOLF_SOURCES, bounds)) return { features: [], status: "not-covered" };
  const archive = createArchive(golfArchiveUrl(), signal);
  const [header, metadata] = await Promise.all([archive.getHeader(), archive.getMetadata()]);
  const { dataset } = parseGolfArchiveMetadata(metadata);
  signal?.throwIfAborted();
  const { window, projectPoint } = archiveTileWindow(header, bounds, Math.min(Math.round(requestedZoom) + 1, header.maxZoom), config);
  const consumeGeometry = createFeatureBudget();
  let truncated = false;
  const perTile = await mapTiles(window.tiles, async (tile, signal) => {
    const pieces: Piece[] = [];
    if (truncated) return pieces;
    const response = await archive.getZxy(tile.z, tile.x, tile.y, signal);
    if (!response) return pieces;
    const layer = new VectorTile(new PbfReader(new Uint8Array(response.data))).layers[GOLF_LAYER];
    if (!layer) return pieces;
    const project = (point: Point2D) => projectPoint(tile, layer.extent, point);
    const ownPoint = (point: Point2D | undefined): point is Point2D => Boolean(point && point.x >= 0 && point.y >= 0 && point.x < layer.extent && point.y < layer.extent);
    for (let featureIndex = 0; featureIndex < layer.length; featureIndex += 1) {
      if (featureIndex % 64 === 0) await yieldForCancellation(signal);
      const feature = layer.feature(featureIndex);
      const properties = parseGolfProperties(feature.properties);
      if (!properties || UNDRAWN_KINDS.has(properties.kind)) continue;
      const geometry = feature.loadGeometry();
      // An area smaller than the minimum feature at this scale never reaches the model (a tee on a city-wide map), so it costs no budget either.
      if (feature.type === 3 && AREA_KINDS.has(properties.kind) && !reachesMinimum(geometry, (point) => project(point), config.minimumFeatureMm)) continue;
      try {
        consumeGeometry(geometry, feature.type === 3);
      } catch (error) {
        if (!(error instanceof Error && BUDGET_EXCEEDED.test(error.message))) throw error;
        truncated = true;
        return pieces;
      }
      const { kind, osm: id } = properties;
      if (AREA_KINDS.has(kind)) {
        if (feature.type !== 3) continue;
        const polygons = projectedPolygons(geometry, project);
        if (polygons.length) pieces.push({ id, kind, polygons });
      } else if (kind === "pin" || kind === "hole-number") {
        const point = geometry[0]?.[0];
        if (feature.type === 1 && ownPoint(point)) {
          pieces.push({ id: kind === "hole-number" ? `${id}-number` : id, kind, lines: [[project(point)]], ...(properties.ref ? { ref: properties.ref, bearingDeg: properties.bearing } : {}) });
        }
      } else if (feature.type === 2) {
        const lines = geometry.flatMap((line) => clipVectorTileLine(line, layer.extent)).map((line) => line.map(project));
        if (lines.length) pieces.push({ id, kind, lines });
      }
    }
    return pieces;
  }, signal);
  await yieldForCancellation(signal);
  const byId = new Map<string, Piece>();
  for (const piece of perTile.flat()) {
    const entry = byId.get(piece.id);
    if (!entry) byId.set(piece.id, { ...piece, ...(piece.polygons ? { polygons: [...piece.polygons] } : {}), ...(piece.lines ? { lines: [...piece.lines] } : {}) });
    else {
      if (piece.polygons) (entry.polygons ??= []).push(...piece.polygons);
      if (piece.lines) (entry.lines ??= []).push(...piece.lines);
    }
  }
  const crop = cropRectangle(config.widthMm, config.heightMm);
  const halfWidth = config.widthMm / 2;
  const halfHeight = config.heightMm / 2;
  const inCrop = (point: Point2D) => Math.abs(point.x) <= halfWidth && Math.abs(point.y) <= halfHeight;
  // A line can cross the crop with every vertex outside it (a corner cut); core clips it to the crop.
  const reachesCrop = (line: Point2D[]) => {
    const xs = line.map((point) => point.x);
    const ys = line.map((point) => point.y);
    return Math.min(...xs) <= halfWidth && Math.max(...xs) >= -halfWidth && Math.min(...ys) <= halfHeight && Math.max(...ys) >= -halfHeight;
  };
  const features: GolfFeatureV1[] = [];
  let index = 0;
  for (const piece of byId.values()) {
    if (index++ % 32 === 0) await yieldForCancellation(signal);
    if (piece.polygons) {
      const result = piecesInCrop(piece.polygons, crop, config.minimumFeatureMm);
      truncated ||= result.partial;
      if (result.polygons.length) features.push({ id: piece.id, kind: piece.kind, polygons: result.polygons });
    } else if (piece.kind === "pin" || piece.kind === "hole-number") {
      const point = piece.lines?.[0]?.[0];
      if (point && inCrop(point)) features.push({ id: piece.id, kind: piece.kind, points: [point], ...(piece.ref ? { ref: piece.ref, bearingDeg: piece.bearingDeg } : {}) });
    } else {
      (piece.lines ?? []).forEach((line, lineIndex) => {
        if (reachesCrop(line)) features.push({ id: `${piece.id}-${lineIndex}`, kind: piece.kind, points: line });
      });
    }
  }
  signal?.throwIfAborted();
  // Inside the archive's coverage an area without courses is complete, not uncovered.
  return { features: features.slice(0, MAX_GOLF_FEATURES), status: truncated || features.length > MAX_GOLF_FEATURES ? "partial" : "available", dataset };
}
