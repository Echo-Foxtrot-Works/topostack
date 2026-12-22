/** Lightweight descriptions also used on the homepage; no studio code here. */
export const STARTERS = [
  { id: "relief", title: "Small layered relief", description: "Cut a shallow relief from thin wood sheets. Follow the assembly guide to stack and glue the layers.", size: "150 × 100 mm · 3 mm sheets", guide: "/guides/laser-cut-topographic-map" },
  { id: "engraving", title: "Flat contour engraving", description: "Engrave the shoreline and elevation contours on one sheet using a single SVG file.", size: "150 × 100 mm · one surface", guide: "/guides/topographic-map-engraving" },
  { id: "lake", title: "Surveyed lake relief", description: "Carve the lake floor into the stack. Add shades of blue to show where the water gets deeper.", size: "200 × 150 mm · 3 mm sheets", guide: "/guides/custom-lake-depth-map" },
] as const;
export type StarterId = typeof STARTERS[number]["id"];
export function starterById(id: string | null): typeof STARTERS[number] | undefined {
  return STARTERS.find((starter) => starter.id === id);
}
