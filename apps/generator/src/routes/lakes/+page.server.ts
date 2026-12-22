import { FEATURED_LAKES } from "$lib/site/featured-lakes";
import { LAKE_PAGES, LAKE_PLACES, LAKE_REGIONS } from "$lib/site/lake-pages.server";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = () => ({
  featured: [...FEATURED_LAKES].map(([slug, preview]) => {
    const { path, name, place } = LAKE_PLACES.get(`/lake/${slug}`)!;
    return { path, name, place, file: preview.file, interval: preview.contourIntervalM };
  }),
  regions: LAKE_REGIONS.map((region) => ({ ...region, largest: LAKE_PAGES.get(region.path)!.largest })),
});
