import rawSurveyCatalog from "../../../../scripts/data/lake-bathymetry.json";
import rawTerrainCatalog from "../../../../scripts/data/terrain-sources.json";
import aviationProductionRelease from "../../../../scripts/data/faa-aviation-production-release.json";
import rawAviationSources from "../../../../scripts/data/faa-aviation-sources.json";
import rawLandsSources from "../../../../scripts/data/public-lands-sources.json";
import rawGolfSources from "../../../../scripts/data/golf-sources.json";
import { validateAviationSources } from "@topostack/data-contracts/aviation-tiles";
import { validateLandsSources } from "@topostack/data-contracts/land-tiles";
import { validateGolfSources } from "@topostack/data-contracts/golf-tiles";
import { sourceAvailableIn, validateSurveyCatalog, validateTerrainCatalog, type SurveySource } from "@topostack/data-contracts/source-catalog";
import { cachedArchiveHead, evictArchiveHead, type ResolvedArchive } from "../archive-head";
import { edgeCacheKey, matchEdge, teeToEdge } from "../edge-cache";
import { etagMatches, json } from "../http";

const MAX_ARCHIVE_RANGE_BYTES = 16 * 1024 * 1024;
// The vector archive key is overwritten in place on dataset updates, so client
// and edge caching must stay short and revalidate by etag; a long `immutable`
// TTL would let PMTiles readers mix byte ranges from different archive
// generations for the full cache lifetime.
const ARCHIVE_CACHE_SECONDS = 60 * 60;
const INVALID_RELEASE_RETRY_SECONDS = 30;
// Edge copies are keyed by object key, etag and exact range, so their bytes can
// never change; the lifetime only bounds how long a cold range occupies cache.
const ARCHIVE_EDGE_SECONDS = 24 * 60 * 60;
export const VECTOR_ARCHIVE_KEY = "osm/current.pmtiles";
export const LAKE_ARCHIVE_KEY = "lakes/current.pmtiles";
// Optional: studios request it only when a project turns aviation detail on,
// so /ready does not depend on it.
const AVIATION_ARCHIVE_KEY = "aviation/current.pmtiles";
// Optional too: requested only when a project paints or draws public lands.
const LANDS_ARCHIVE_KEY = "lands/current.pmtiles";
// Optional too: requested only when a project draws golf courses.
const GOLF_ARCHIVE_KEY = "golf/current.pmtiles";

export interface ArchiveRoute {
  key: string;
  label: string;
  /** The registered source behind a terrain or survey archive, whose availability gates the route. */
  source?: Pick<SurveySource, "availability">;
}

const terrainCatalog = validateTerrainCatalog(rawTerrainCatalog);
const bathymetryCatalog = validateSurveyCatalog(rawSurveyCatalog);

export const terrainArchives = terrainCatalog.sources.map((source) => ({ source, path: `/v1/terrain-sources/${source.id}.pmtiles`, key: `terrain-sources/${source.id}.pmtiles` }));
/** The pinned FAA build this deployment advertises; the archive metadata must match it. */
export const aviationSources = validateAviationSources(rawAviationSources);
/** Registration is deployed before its production archive is promoted. */
export function aviationRegistration(env: Env) {
  return { dataset: aviationSources.dataset, ...(env.ENVIRONMENT === "production" ? { sha256: aviationProductionRelease.sha256 } : {}) };
}

function registeredAviationRelease(resolved: ResolvedArchive, env: Env) {
  const expected = aviationRegistration(env);
  const release = resolved.release;
  if (!resolved.head || release?.dataset !== expected.dataset) return;
  if (env.ENVIRONMENT === "production" && (release.sha256 !== aviationProductionRelease.sha256
    || release.objectKey !== aviationProductionRelease.objectKey || release.etag !== aviationProductionRelease.etag
    || release.bytes !== aviationProductionRelease.bytes)) return;
  return release;
}

/** Manifest reads also refresh the range route's memo so a promotion is immediately visible. */
export async function currentAviationRelease(env: Env) {
  evictArchiveHead(AVIATION_ARCHIVE_KEY);
  try { return registeredAviationRelease(await cachedArchiveHead(env.VECTOR_DATA, AVIATION_ARCHIVE_KEY), env); }
  catch { return undefined; } // A missing or invalid optional release must not hide the other sources.
}

/** The pinned PAD-US build this deployment advertises; the archive metadata must match it. */
export const landsSources = validateLandsSources(rawLandsSources);

/** The pinned OpenStreetMap golf build this deployment advertises; the archive metadata must match it. */
export const golfSources = validateGolfSources(rawGolfSources);

export const bathymetryArchives = bathymetryCatalog.sources.map((source) => ({ source, path: `/v1/bathymetry/${source.id}.pmtiles`, key: `bathymetry/${source.id}.pmtiles` }));

/**
 * The deployment's environment, set once per request from `env.ENVIRONMENT`.
 * It is a deployment constant, so an isolate never sees two values. Until it is
 * set the most restrictive answer applies: only sources available to all.
 */
let archiveEnvironment: string | undefined;
export function configureArchiveEnvironment(environment: string | undefined): void {
  archiveEnvironment = environment;
}

/** True when this deployment may serve an archive route. */
export function archiveServed(route: ArchiveRoute, environment: string | undefined = archiveEnvironment): boolean {
  return !route.source || sourceAvailableIn(route.source, environment);
}

/** Registered terrain archives this deployment serves and advertises. */
export function servedTerrainArchives(environment: string | undefined = archiveEnvironment): typeof terrainArchives {
  return terrainArchives.filter(({ source }) => sourceAvailableIn(source, environment));
}

/** Registered survey archives this deployment serves and advertises. */
export function servedBathymetryArchives(environment: string | undefined = archiveEnvironment): typeof bathymetryArchives {
  return bathymetryArchives.filter(({ source }) => sourceAvailableIn(source, environment));
}

/** Every public PMTiles path and the logical R2 key it resolves through. */
export const ARCHIVE_ROUTES: ReadonlyMap<string, ArchiveRoute> = new Map<string, ArchiveRoute>([
  ["/v1/osm.pmtiles", { key: VECTOR_ARCHIVE_KEY, label: "OSM" }],
  ["/v1/lakes.pmtiles", { key: LAKE_ARCHIVE_KEY, label: "Lake bathymetry" }],
  ["/v1/aviation.pmtiles", { key: AVIATION_ARCHIVE_KEY, label: "FAA aviation" }],
  ["/v1/lands.pmtiles", { key: LANDS_ARCHIVE_KEY, label: "Public lands" }],
  ["/v1/golf.pmtiles", { key: GOLF_ARCHIVE_KEY, label: "Golf courses" }],
  ...terrainArchives.map(({ path, key, source }): [string, ArchiveRoute] => [path, { key, label: "High-resolution terrain", source }]),
  ...bathymetryArchives.map(({ path, key, source }): [string, ArchiveRoute] => [path, { key, label: "Lake survey bathymetry", source }]),
]);

type ParsedRange =
  | { kind: "missing" }
  | { kind: "partial"; offset: number; length: number }
  | { kind: "malformed" }
  | { kind: "unsatisfiable" }
  | { kind: "too_large" };

// Single-range parsing only. PMTiles clients treat any 416 as "the archive
// changed" (except at offset 0, where they re-request using the size in
// Content-Range), so 416 is reserved for well-formed ranges this archive cannot
// satisfy. Syntax errors, reversed bounds and multipart requests
// (`bytes=0-1,5-6`, never sent by PMTiles) are client errors: 400.
// Full archive downloads are intentionally unavailable: PMTiles clients only
// need bounded byte ranges, and the underlying archives are multi-GB.
export function parseRangeHeader(header: string | null, size: number): ParsedRange {
  if (header === null) return { kind: "missing" };
  if (header.includes(",")) return { kind: "malformed" };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === "" && match[2] === "")) return { kind: "malformed" };
  if (match[1] !== "" && match[2] !== "" && Number(match[2]) < Number(match[1])) return { kind: "malformed" };
  if (size === 0) return { kind: "unsatisfiable" };
  let offset: number;
  let length: number;
  if (match[1] === "") {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix === 0) return { kind: "unsatisfiable" };
    length = Math.min(suffix, size);
    offset = size - length;
  } else {
    const start = Number(match[1]);
    if (!Number.isSafeInteger(start) || start >= size) return { kind: "unsatisfiable" };
    offset = start;
    if (match[2] === "") {
      length = size - start;
    } else {
      const end = Number(match[2]);
      if (!Number.isSafeInteger(end)) return { kind: "unsatisfiable" };
      length = Math.min(end, size - 1) - start + 1;
    }
  }
  return length > MAX_ARCHIVE_RANGE_BYTES ? { kind: "too_large" } : { kind: "partial", offset, length };
}

/**
 * A metadata-only request answers with size and validator alone, with no
 * conditional body read to catch an in-place overwrite, so it re-resolves from
 * R2 instead of trusting the memo, and is charged for those reads.
 *
 * A conditional request that carries a Range is not one of these: it is an
 * ordinary range read that a browser is revalidating after `max-age`. Those
 * arrive in the same hundreds-per-generation bursts as unconditional ranges, so
 * charging them would 429 a returning visitor mid-generation. Responses without
 * a conditional body read recheck the head before reporting 304 or 416.
 */
export function isArchiveMetadataRequest(request: Request): boolean {
  return request.method === "HEAD" || (request.headers.has("if-none-match") && !request.headers.has("range"));
}

export async function pmtilesResponse(request: Request, env: Env, ctx: ExecutionContext, archive: ArchiveRoute, retried = false): Promise<Response> {
  if (!retried && isArchiveMetadataRequest(request)) evictArchiveHead(archive.key);
  let resolved;
  try {
    resolved = await cachedArchiveHead(env.VECTOR_DATA, archive.key);
  } catch (error) {
    console.error(JSON.stringify({ message: "archive_release_invalid", key: archive.key, error: error instanceof Error ? error.message : String(error) }));
    return json({ error: `${archive.label} archive is temporarily unavailable. Try again shortly.` }, {
      status: 503, headers: { "retry-after": String(INVALID_RELEASE_RETRY_SECONDS) },
    });
  }
  const head = resolved.head;
  if (archive.key === AVIATION_ARCHIVE_KEY && !registeredAviationRelease(resolved, env)) {
    return json({ error: "Registered FAA aviation data is temporarily unavailable." }, {
      status: 503, headers: { "retry-after": String(INVALID_RELEASE_RETRY_SECONDS), "cache-control": "no-store" },
    });
  }
  if (!head) return json({ error: `${archive.label} archive has not been provisioned.` }, { status: 404 });
  const headers = new Headers({
    "etag": head.httpEtag,
    "accept-ranges": "bytes",
    "content-type": "application/vnd.pmtiles",
    "cache-control": `public, max-age=${ARCHIVE_CACHE_SECONDS}`,
    "x-topostack-cache": "R2",
    "x-topostack-dataset": archive.key === AVIATION_ARCHIVE_KEY ? aviationSources.dataset : env.DATASET_VERSION,
  });
  const matches = etagMatches(request.headers.get("if-none-match"), head.httpEtag);
  const range = parseRangeHeader(request.headers.get("range"), head.size);
  if (!retried && !isArchiveMetadataRequest(request) && (matches || range.kind === "unsatisfiable")) {
    evictArchiveHead(archive.key);
    return pmtilesResponse(request, env, ctx, archive, true);
  }
  if (matches) return new Response(null, { status: 304, headers });
  if (request.method === "HEAD") {
    headers.set("content-length", String(head.size));
    return new Response(null, { headers });
  }
  if (range.kind === "missing") {
    return json({ error: "A bounded Range header is required for PMTiles archives." }, { status: 400, headers });
  }
  if (range.kind === "malformed") {
    return json({ error: "Range must be a single bytes=start-end range." }, { status: 400, headers });
  }
  // 413, not 416: PMTiles clients treat 416 as an archive change and reload.
  if (range.kind === "too_large") {
    return json({ error: `Requested range exceeds ${MAX_ARCHIVE_RANGE_BYTES} bytes.` }, { status: 413, headers });
  }
  if (range.kind === "unsatisfiable") {
    headers.set("content-range", `bytes */${head.size}`);
    return json({ error: "Requested range is not satisfiable." }, { status: 416, headers });
  }
  headers.set("content-range", `bytes ${range.offset}-${range.offset + range.length - 1}/${head.size}`);
  headers.set("content-length", String(range.length));
  // PMTiles clients reread the header, root directory and popular tiles; serving
  // those ranges from the edge cache skips a billed R2 read. The Cache API
  // cannot store 206 responses, so ranges are stored as plain 200 bodies.
  const edgeKey = edgeCacheKey(request, `archive/${encodeURIComponent(resolved.key)}/${encodeURIComponent(head.etag)}/${range.offset}-${range.length}`);
  const edge = await matchEdge(edgeKey);
  if (edge?.body && edge.headers.get("content-length") === String(range.length)) {
    headers.set("x-topostack-cache", "EDGE");
    return new Response(edge.body, { status: 206, headers });
  }
  await edge?.body?.cancel();
  const object = await env.VECTOR_DATA.get(resolved.key, {
    range: { offset: range.offset, length: range.length },
    onlyIf: { etagMatches: head.etag },
  });
  // Never combine one generation's size/range with another generation's body.
  if (!object || !("body" in object)) {
    evictArchiveHead(archive.key);
    if (!retried) return pmtilesResponse(request, env, ctx, archive, true);
    if (!object) return json({ error: `${archive.label} archive has not been provisioned.` }, { status: 404 });
    return json({ error: `${archive.label} archive is being updated. Try again shortly.` }, { status: 503, headers: { "retry-after": "1" } });
  }
  headers.set("etag", object.httpEtag);
  const body = teeToEdge(ctx, edgeKey, object.body, {
    "content-type": "application/octet-stream",
    "content-length": String(range.length),
    "cache-control": `public, max-age=${ARCHIVE_EDGE_SECONDS}`,
  });
  return new Response(body, { status: 206, headers });
}
