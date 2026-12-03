import { afterEach, describe, expect, it, vi } from "vitest";
import { LAKE_PAGES, LAKE_PLACES } from "$lib/site/lake-pages.server";
import { listedInSitemap } from "$lib/site/lake-places";
import { SITE_ORIGIN } from "$lib/site/seo";
import { SITEMAPS, lakeSitemapEntries, pageSitemapEntries, sitemapIndexResponse, sitemapResponse } from "$lib/site/sitemap.server";

const locs = (xml: string): string[] => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]!);

describe("sitemaps", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("splits generated lake pages from every other page", () => {
    const lakes = lakeSitemapEntries().map((entry) => entry.path);
    const listed = [...LAKE_PLACES.values()].filter(listedInSitemap).map((page) => page.path);
    expect(lakes.toSorted()).toEqual([...LAKE_PAGES.keys(), ...listed].sort());
    expect(lakes.every((path) => path.startsWith("/lakes/") || path.startsWith("/lake/"))).toBe(true);
    const pages = pageSitemapEntries().map((entry) => entry.path);
    expect(pages).toContain("/lakes");
    expect(pages.filter((path) => lakes.includes(path))).toEqual([]);
  });

  it("lists the larger lakes and every surveyed grid, leaving the smaller ones to their region lists", () => {
    const lakes = new Set(lakeSitemapEntries().map((entry) => entry.path));
    const places = [...LAKE_PLACES.values()];
    const unlisted = places.filter((page) => !lakes.has(page.path));
    expect(places.filter((page) => page.kind === "grid").every((page) => lakes.has(page.path))).toBe(true);
    expect(unlisted.length).toBeGreaterThan(0);
    expect(unlisted.every((page) => page.kind === "contours" && page.extentKm.width * page.extentKm.height < 15)).toBe(true);
    // Lakes Search Console showed earning impressions stay listed.
    for (const slug of ["pigeon-lake-ontario", "grand-river-section-ontario", "boshkung-lake-ontario"]) expect(lakes.has("/lake/" + slug)).toBe(true);
    for (const page of unlisted) expect(LAKE_PAGES.has(page.trail.at(-2)!.path)).toBe(true);
  });

  it("indexes both child sitemaps with their newest content date in production", async () => {
    vi.stubEnv("VITE_SITE_ENV", "production");
    const index = await sitemapIndexResponse().text();
    expect(index).toContain("<sitemapindex");
    expect(locs(index)).toEqual(SITEMAPS.map((path) => SITE_ORIGIN + path));
    const newestLake = lakeSitemapEntries().map((entry) => entry.updated).sort().at(-1);
    expect(index).toContain(`<loc>${SITE_ORIGIN}/sitemap-lakes.xml</loc><lastmod>${newestLake}</lastmod>`);
    const lakes = await sitemapResponse("/sitemap-lakes.xml").text();
    expect(locs(lakes)).toEqual(lakeSitemapEntries().map((entry) => SITE_ORIGIN + entry.path));
  });

  it("publishes empty sitemaps outside production", async () => {
    vi.stubEnv("VITE_SITE_ENV", "development");
    expect(locs(await sitemapIndexResponse().text())).toEqual([]);
    for (const path of SITEMAPS) expect(locs(await sitemapResponse(path).text())).toEqual([]);
  });
});
