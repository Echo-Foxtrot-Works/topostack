import { AIRSPACE_STACK_FORMS, AIRSPACE_STACK_LIMITS, AIRSPACE_STACK_TINTS, LAND_CLASSES, MARKER_SYMBOLS, MAX_CUSTOM_CROP_POINTS, PAINT_REGION_KINDS } from "../types.js";
import { AIRSPACE_DEFAULT_CAP_FT, DEFAULT_AIRSPACE_STACK } from "../pipeline/airspace-settings.js";
import { MERCATOR_MAX_LATITUDE } from "./bounds.js";
import { PROJECT_REQUEST_AVIATION_KEYS, PROJECT_REQUEST_DETAIL_KEYS, PROJECT_REQUEST_LIMITS as LIMITS } from "./request.js";

/**
 * JSON Schema (2020-12, also valid OpenAPI 3.1) for `ProjectRequestV1`, built
 * from the same limits `parseProjectRequest` enforces. The parser stays the
 * authority: it also checks what a schema cannot, such as an area that,
 * fitted to the model's proportions, would leave the mapped world.
 */
type Schema = Record<string, unknown>;

const range = (limits: { min: number; max: number }, description?: string, integer = false): Schema =>
  ({ type: integer ? "integer" : "number", minimum: limits.min, maximum: limits.max, ...(description ? { description } : {}) });

const latitude: Schema = { type: "number", minimum: -MERCATOR_MAX_LATITUDE, maximum: MERCATOR_MAX_LATITUDE };
const longitude: Schema = { type: "number", minimum: -180, maximum: 180 };

export const AREA_SCHEMA: Schema = {
  description: "The ground to model. Use center + widthKm for a place and a span, or bounds to keep a whole box in view; the crop is fitted to the model's proportions.",
  oneOf: [
    {
      type: "object",
      title: "Center and width",
      required: ["center", "widthKm"],
      additionalProperties: false,
      properties: {
        center: { type: "object", required: ["lat", "lon"], additionalProperties: false, properties: { lat: latitude, lon: longitude } },
        widthKm: range(LIMITS.widthKm, "Ground distance shown from west to east, in kilometres."),
      },
    },
    {
      type: "object",
      title: "Bounding box",
      required: ["bounds"],
      additionalProperties: false,
      properties: {
        bounds: {
          type: "object",
          required: ["west", "south", "east", "north"],
          additionalProperties: false,
          description: "WGS84 degrees; south < north. West greater than east crosses the antimeridian, as in GeoJSON.",
          properties: { west: longitude, south: latitude, east: longitude, north: latitude },
        },
      },
    },
  ],
};

export const DETAILS_SCHEMA: Schema = {
  type: "object",
  additionalProperties: false,
  description: "Map details to include. Anything left out keeps the studio default: water, water depth, roads, trails, elevation labels, north arrow and scale bar on; rail (railway lines), buildings (outlines at neighbourhood scale), road labels, boundaries and coordinate grid off. Road and rail labels use the romanized name where the local one is in a script the engraving fonts lack.",
  properties: Object.fromEntries(PROJECT_REQUEST_DETAIL_KEYS.map((key) => [key, { type: "boolean" }])),
};

export const AVIATION_SCHEMA: Schema = {
  type: "object",
  additionalProperties: false,
  description: "FAA aviation detail, US and territories only; decorative, never for navigation. Every switch is off unless set: airspace (Class B, C and D boundaries), specialUse (restricted, MOA, warning and similar areas), runways, airports, navaids, obstacles (200 ft AGL and taller), labels (airport and navaid identifiers, and Class B, C and D altitudes).",
  properties: Object.fromEntries(PROJECT_REQUEST_AVIATION_KEYS.map((key) => [key, { type: "boolean" }])),
};

const AIRSPACE = DEFAULT_AIRSPACE_STACK;
const on = (enabled: boolean) => (enabled ? "on" : "off");

export const AIRSPACE_STACK_SCHEMA: Schema = {
  description: `Airspace in acrylic, US and territories only, layered output only; decorative, never for navigation. Class B, C and special use airspace, and optional Class D lids, are cut from acrylic and held at true height over the terrain on rods the maker cuts to length. false turns it off. An object turns it on from the defaults (${AIRSPACE.form}, ${AIRSPACE.rod.sizeMm} mm ${AIRSPACE.rod.shape} rods glued in ${AIRSPACE.rod.joint}); on a design that has it, only the fields given change. A whole Class B separates into its shelves near 10× vertical exaggeration.`,
  anyOf: [
    { const: false },
    {
      type: "object",
      additionalProperties: false,
      properties: {
        form: { enum: [...AIRSPACE_STACK_FORMS], description: "plates: a piece at each altitude where airspace starts or ends, cut to the whole airspace at that height. tiers: pieces only where each shelf starts and ends, like the chart users' guide's wedding cake; least acrylic. volumes: solid stacked sheets, which use far more acrylic. Plates and tiers differ most where special use airspace spans several levels." },
        tint: { enum: [...AIRSPACE_STACK_TINTS], description: "chart: blue and magenta acrylic after the sectional. clear: every piece from clear acrylic, with the class shown by engraving. Defaults to clear for plates and chart for tiers and volumes." },
        classes: {
          type: "object",
          additionalProperties: false,
          description: "Which airspace to build. Turning every kind off turns airspace off.",
          properties: {
            B: { type: "boolean", description: `Class B (default ${on(AIRSPACE.classes.B)}).` },
            C: { type: "boolean", description: `Class C (default ${on(AIRSPACE.classes.C)}).` },
            D: { type: "boolean", description: `Class D, as a flat lid over each tower airport (default ${on(AIRSPACE.classes.D)}).` },
            specialUse: { type: "boolean", description: `MOAs, restricted, warning and similar areas (default ${on(AIRSPACE.classes.specialUse)}).` },
          },
        },
        ceilingCapFt: range(AIRSPACE_STACK_LIMITS.ceilingCapFt, `Highest altitude built, in feet. By default the highest Class B or C ceiling in the area, or ${AIRSPACE_DEFAULT_CAP_FT.toLocaleString("en-US")} ft.`),
        thicknessMm: range(AIRSPACE_STACK_LIMITS.thicknessMm, "Acrylic thickness in millimetres; defaults to materialThicknessMm."),
        kerfMm: range(AIRSPACE_STACK_LIMITS.kerfMm, "Laser kerf for the acrylic in millimetres; defaults to the laser kerf."),
        rod: {
          type: "object",
          additionalProperties: false,
          description: "The rods that hold the pieces, standing in sockets cut into the terrain.",
          properties: {
            shape: { enum: ["round", "square"], description: `Rod section (default ${AIRSPACE.rod.shape}).` },
            sizeMm: range(AIRSPACE_STACK_LIMITS.rodSizeMm, `Rod diameter, or a square rod's width, in millimetres (default ${AIRSPACE.rod.sizeMm}).`),
            fitClearanceMm: range(AIRSPACE_STACK_LIMITS.fitClearanceMm, `Clearance around the rod in sockets and holes, in millimetres (default ${AIRSPACE.rod.fitClearanceMm}).`),
            socketDepthMm: range(AIRSPACE_STACK_LIMITS.socketDepthMm, `Depth of the sockets in the terrain, in millimetres (default ${AIRSPACE.rod.socketDepthMm}).`),
            joint: { enum: ["segments", "through"], description: `segments: short rods glued between levels. through: one rod per column, rising through holes in the pieces (default ${AIRSPACE.rod.joint}).` },
          },
        },
      },
    },
  ],
};

const LAND_KINDS_DESCRIPTION = "national-park (NPS units), national-monument, national-forest (forests and grasslands), wilderness, blm (Bureau of Land Management), wildlife-refuge, state-park, preserve (private and local conservation land), tribal, military";

const PAINT_TEMPLATES_SCHEMA: Schema = {
  type: "array",
  uniqueItems: true,
  items: { enum: [...PAINT_REGION_KINDS] },
  description: `Layered output only: a paper paint stencil per panel for each kind listed, cut to what stays visible after assembly. water, or a kind of public land: ${LAND_KINDS_DESCRIPTION}. Public land is USGS PAD-US in the United States and CPCAD in Canada (which has no national forests, BLM or military land); elsewhere only national-park, preserve and military, from OpenStreetMap where mapped. Where kinds overlap, the more specific one paints (water, then parks and monuments, ..., forest and BLM land last). Replaces the design's list; [] removes them.`,
};

const PUBLIC_LANDS_SCHEMA: Schema = {
  description: "Public land engraved as lines, in either output: PAD-US in the United States, CPCAD in Canada, OpenStreetMap national parks, nature reserves and military land elsewhere. false turns it off. On a design that has it, only the fields given change.",
  anyOf: [
    { const: false },
    {
      type: "object",
      additionalProperties: false,
      properties: {
        boundaries: { type: "array", uniqueItems: true, items: { enum: [...LAND_CLASSES] }, description: `Kinds whose boundaries are engraved, each in its own dash: ${LAND_KINDS_DESCRIPTION}. Replaces the design's list; [] turns public land lines off.` },
        names: { type: "boolean", description: "Engrave the names of the largest units where they fit inside them (default false)." },
        hatched: { type: "boolean", description: "Flat output only: short ticks just inside each boundary, so the land side reads at a glance (default false)." },
      },
    },
  ],
};

const GOLF_SCHEMA: Schema = {
  description: "Golf course detail from OpenStreetMap, engraved in either output with smooth fairway, green, tee, bunker and water hazard outlines and dotted cart paths. The yardage-book style adds solid greens and tees, mowing stripes across fairways and ripples in water hazards; the clean style is outlines only. Covers only the areas the golf archive has been built for (see check_coverage). false turns it off. On a design that has it, only the fields given change.",
  anyOf: [
    { const: false },
    {
      type: "object",
      additionalProperties: false,
      properties: {
        style: { enum: ["yardage", "clean"], description: "yardage (default): like a yardage book, with solid greens and tees, mowing stripes across fairways and ripples in water hazards. clean: smooth outlines only." },
        holes: { type: "boolean", description: "Dashed play lines from tee to green (default: on for yardage, off for clean)." },
        holeNumbers: { type: "boolean", description: "The hole number behind each tee (default: holes when given, else as for holes)." },
        pins: { type: "boolean", description: "The cup on each green (default: holes when given, else as for holes)." },
        bunkerTexture: { type: "boolean", description: "Stippled sand inside bunkers (default: on for yardage, off for clean)." },
      },
    },
  ],
};

const SETTINGS_PROPERTIES: Record<string, Schema> = {
  placeLabel: { type: "string", maxLength: LIMITS.placeLabelLength, description: "Human-readable place name, e.g. from search_places." },
  name: { type: "string", maxLength: LIMITS.nameLength, description: "Project name; defaults to the first part of placeLabel." },
  widthMm: range(LIMITS.sizeMm, "Finished model width in millimetres (default 300)."),
  heightMm: range(LIMITS.sizeMm, "Finished model height in millimetres (default 200)."),
  shape: { enum: ["rectangle", "circle", "custom"], description: "Outline of the model (default rectangle). A custom shape requires customCrop." },
  customCrop: {
    type: "array", minItems: 3, maxItems: MAX_CUSTOM_CROP_POINTS,
    description: "Only with shape custom. One non-crossing outline spanning 0 to 1 on both axes, from the top left. Do not repeat the first point.",
    items: { type: "object", required: ["x", "y"], additionalProperties: false, properties: { x: range({ min: 0, max: 1 }), y: range({ min: 0, max: 1 }) } },
  },
  units: { enum: ["metric", "imperial"], description: "Units for engraved labels and the scale bar (default metric)." },
  output: { enum: ["layered", "flat"], description: "layered: a stack of laser-cut sheets forming a 3D relief (default). flat: contour lines engraved on a single sheet." },
  materialThicknessMm: range(LIMITS.materialThicknessMm, "Sheet thickness in millimetres (default 3). Thicker material gives fewer, coarser layers."),
  verticalExaggeration: range(LIMITS.verticalExaggeration, "How much to stretch the terrain vertically (default 2). The layer count follows from scale, relief, exaggeration and thickness."),
  contourCount: { anyOf: [{ const: 0 }, range(LIMITS.contourCount, undefined, true)], description: "Flat output only: number of engraved contour lines (default 12); 0 for none, leaving only roads, water and labels." },
  seaDepthLayers: { anyOf: [{ const: 0 }, range(LIMITS.seaDepthLayers, undefined, true)], description: "Layered output only, for a model that includes sea: scale the sea so its depth fills this many sheets below sea level, and add no more depth sheets than that. Use it (3 is a good start) when a shallow bay would otherwise cut as one flat floor; it also flattens a very deep sea into few sheets. Depths are no longer to the land's scale. 0 turns it off (default)." },
  details: DETAILS_SCHEMA,
  aviation: AVIATION_SCHEMA,
  airspaceStack: AIRSPACE_STACK_SCHEMA,
  paintTemplates: PAINT_TEMPLATES_SCHEMA,
  publicLands: PUBLIC_LANDS_SCHEMA,
  golf: GOLF_SCHEMA,
  title: { type: "string", maxLength: LIMITS.titleLines * (LIMITS.titleLineLength + 1), description: `Optional engraved title: up to ${LIMITS.titleLines} lines separated by \\n, ${LIMITS.titleLineLength} characters each.` },
  laser: {
    type: "object",
    additionalProperties: false,
    description: "Laser settings. A work area smaller than the model splits each sheet into pieces that fit the bed.",
    properties: {
      kerfMm: range(LIMITS.kerfMm, "Laser kerf in millimetres (default 0.15)."),
      workAreaWidthMm: { anyOf: [{ const: 0 }, range(LIMITS.workAreaMm)], description: "Laser bed width in millimetres; 0 for unlimited (default)." },
      workAreaHeightMm: { anyOf: [{ const: 0 }, range(LIMITS.workAreaMm)], description: "Laser bed height in millimetres; 0 for unlimited (default)." },
    },
  },
  markers: {
    type: "array",
    maxItems: LIMITS.markers,
    description: "Points of interest engraved on the model.",
    items: {
      type: "object",
      required: ["lat", "lon"],
      additionalProperties: false,
      properties: {
        lat: latitude,
        lon: longitude,
        symbol: { enum: [...MARKER_SYMBOLS], description: "Marker shape (default pin)." },
        name: { type: "string", maxLength: LIMITS.markerNameLength },
      },
    },
  },
};

const CROP_REQUIREMENT = {
  if: { properties: { shape: { const: "custom" } }, required: ["shape"] },
  then: { properties: { customCrop: true }, required: ["customCrop"] },
  else: { properties: { customCrop: false } },
};

/** A complete request for a new design. */
export const PROJECT_REQUEST_SCHEMA: Schema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://topostack.app/schemas/project-request-v1.json",
  title: "TopoStack project request v1",
  type: "object",
  required: ["requestVersion", "area"],
  additionalProperties: false,
  properties: {
    requestVersion: { const: 1 },
    area: AREA_SCHEMA,
    ...SETTINGS_PROPERTIES,
  },
  ...CROP_REQUIREMENT,
};

/** A change to an open design: any settings, and optionally a new area. */
export const PROJECT_REQUEST_PATCH_SCHEMA: Schema = {
  type: "object",
  additionalProperties: false,
  properties: {
    area: AREA_SCHEMA,
    ...SETTINGS_PROPERTIES,
  },
  ...CROP_REQUIREMENT,
};
