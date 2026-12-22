import directory from "../../../static/data/lake-depth-directory.json";
import locatorData from "$lib/site/locator-data.json";
import { FEATURED_LAKES } from "$lib/site/featured-lakes";
import previewPin from "$lib/site/lake-previews.json";
import lock from "$lib/site/lake-slugs.json";
import type { LakeDirectory } from "$lib/site/lake-directory";
import { buildLakePages } from "$lib/site/lake-pages";
import { buildLocator, type LocatorData, type LocatorMap } from "$lib/site/lake-locator";
import { LAKE_PLACE_HOME, buildLakePlaces, lakePlaceSlugs } from "$lib/site/lake-places";

// Built once per prerender from the same file the directory search downloads.
const slugs = lakePlaceSlugs(directory as LakeDirectory, lock);
const built = buildLakePages(directory as LakeDirectory, slugs);
export const { pages: LAKE_PAGES, regions: LAKE_REGIONS } = built;
/** One page per substantial named lake, keyed by path (/lake/<slug>). */
export const LAKE_PLACES = buildLakePlaces(directory as LakeDirectory, slugs, built.trails);

/** The locator map for one lake page, with the directory's other lakes as dots. */
export function lakeLocator(id: string): LocatorMap | undefined {
  const lake = (directory as LakeDirectory).lakes.find((entry) => entry.id === id);
  if (!lake) return undefined;
  const others = (directory as LakeDirectory).lakes.filter((entry) => entry.id !== id).map(({ bounds: [west, south, east, north] }) => [(west + east) / 2, (south + north) / 2] as [number, number]);
  return buildLocator(lake.bounds, locatorData as LocatorData, others);
}

export interface LakePreview {
  src: string;
  width: number;
  height: number;
  maxDepthM: number;
  contourIntervalM: number;
  surveyedShare: number;
  /** Names of the surveys the depths come from. */
  surveys: string[];
}
interface PreviewPinEntry { file: string; width: number; height: number; maxDepthM: number; contourIntervalM: number; surveyedShare: number; surveys: string[] }
const previews = (previewPin as { lakes: Record<string, PreviewPinEntry> }).lakes;
const sourceNames = new Map((directory as LakeDirectory).sources.map((source) => [source.id, source.name]));

/**
 * Keep the bundled map in sync with its legend, social card and structured data.
 * Explicit pins in tests or tools resolve independently of the default selection.
 * Pages without either show only the locator and survey facts.
 */
export function lakePreview(slug: string, pin?: Record<string, PreviewPinEntry>): LakePreview | undefined {
  const bundled = pin ? undefined : FEATURED_LAKES.get(slug);
  const entry = bundled ?? (pin ?? previews)[slug];
  if (!entry) return undefined;
  const src = bundled ? `/images/lakes/${entry.file}` : `/v1/lake-previews/${entry.file}`;
  return { src, width: entry.width, height: entry.height, maxDepthM: entry.maxDepthM,
    contourIntervalM: entry.contourIntervalM, surveyedShare: entry.surveyedShare, surveys: entry.surveys.map((id) => sourceNames.get(id) ?? id) };
}

/** What /data/lake-pages.json serves: lake id → page slug, for every lake with a page. */
export function lakePageIndex(): { schemaVersion: 1; pages: Record<string, string> } {
  return { schemaVersion: 1, pages: Object.fromEntries([...LAKE_PLACES.values()].map((place) => [place.id, place.path.slice(LAKE_PLACE_HOME.length + 1)])) };
}
