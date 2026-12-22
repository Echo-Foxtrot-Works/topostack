import previews from "./featured-lakes.json" with { type: "json" };
import { socialCard } from "./site.ts";

// The preview, public page and sharing card use the same survey render.
export const FEATURED_LAKES = new Map(Object.entries(previews.lakes));
export function featuredLakeCard(slug: string, name: string) {
  return socialCard(`lake-${slug}`, `Depth contours and shaded terrain around ${name}. Darker blue marks deeper water.`);
}

// Published whole-lake measurements are independent of the preview's color scale.
export interface LakeDepthReference {
  fact: string;
  source: string;
  url: string;
  tip: string;
}

const minnesota = {
  source: "Minnesota DNR",
  url: "https://www.dnr.state.mn.us/faq/mnfacts/water.html",
};

export const DEPTH_REFERENCES = new Map<string, LakeDepthReference>([
  ["lake-okeechobee-palm-beach-county-florida", {
    fact: "Lake Okeechobee averages 9 ft (2.7 m) deep.",
    source: "South Florida Water Management District",
    url: "https://www.sfwmd.gov/our-work/lake-okeechobee",
    tip: "Try a little vertical exaggeration in the studio to bring out the gentle slopes of this shallow Florida lake.",
  }],
  ["crater-lake-oregon", {
    fact: "Crater Lake reaches 1,943 ft (592 m) at its deepest point.",
    source: "National Park Service",
    url: "https://www.nps.gov/places/crater-lake.htm",
    tip: "Frame the entire crater rim to show how Wizard Island rises from the lake floor in Oregon.",
  }],
  ["lake-tahoe-california-nevada", {
    fact: "Lake Tahoe has a maximum depth of 1,645 ft (501 m).",
    source: "USGS",
    url: "https://www.usgs.gov/tools/lake-tahoe-hydro-mapper",
    tip: "Use a portrait frame to fit both shores of Lake Tahoe along the California–Nevada border.",
  }],
  ["lake-superior-great-lakes-usa-canada", {
    fact: "Lake Superior reaches a maximum depth of 406 m (about 1,332 ft).",
    source: "US EPA",
    url: "https://www.epa.gov/greatlakes/physical-features-great-lakes",
    tip: "Zoom in on a single bay to keep more shoreline detail in a small laser-cut map of Lake Superior.",
  }],
  ["mille-lacs-mille-lacs-county-minnesota", {
    fact: "Mille Lacs reaches 42 ft (12.8 m) at its deepest point.",
    ...minnesota,
    tip: "Compare the spacing of the contours around Mille Lacs. Closely spaced lines mark steeper drops on the lake floor.",
  }],
  ["minnetonka-hennepin-county-minnesota", {
    fact: "Lake Minnetonka has a maximum depth of 113 ft (34.4 m).",
    ...minnesota,
    tip: "Check the narrow channels between bays in the cut preview before sizing a Lake Minnetonka project.",
  }],
]);
