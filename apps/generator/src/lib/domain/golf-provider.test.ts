import { beforeEach, describe, expect, it, vi } from "vitest";
import { GOLF_KINDS } from "@topostack/core";
import { GOLF_TILE_KINDS } from "@topostack/data-contracts/golf-tiles";
import { loadGolfFeatures } from "$lib/domain/golf-provider";
import { clearArchiveCache } from "$lib/domain/archive";
import { MAX_SOURCE_RINGS } from "$lib/domain/feature-budget";

/** Tiles are JSON the mocked VectorTile decodes; geometry is in tile units, y down, as the archive stores it. */
interface FixtureFeature { type: 1 | 2 | 3; properties: Record<string, unknown>; geometry: Array<Array<{ x: number; y: number }>> }

const archive = vi.hoisted(() => ({
  opened: [] as string[],
  header: { minZoom: 10, maxZoom: 10 },
  metadata: {} as Record<string, unknown>,
  tile: (() => ({})) as (z: number, x: number, y: number) => Record<string, unknown>,
}));
vi.mock("pmtiles", async (importOriginal) => ({
  ...await importOriginal<typeof import("pmtiles")>(),
  PMTiles: class {
    constructor(source: { getKey(): string }) { archive.opened.push(new URL(source.getKey(), "https://topostack.app").pathname); }
    getHeader = vi.fn(async () => archive.header);
    getMetadata = vi.fn(async () => archive.metadata);
    getZxy = vi.fn(async (z: number, x: number, y: number) => ({ data: new TextEncoder().encode(JSON.stringify(archive.tile(z, x, y))).buffer }));
  },
}));
vi.mock("@mapbox/vector-tile", async (importOriginal) => ({
  ...await importOriginal<typeof import("@mapbox/vector-tile")>(),
  VectorTile: class {
    layers: Record<string, { length: number; extent: number; feature: (index: number) => unknown }>;
    constructor(pbf: { buf: Uint8Array }) {
      const tile = JSON.parse(new TextDecoder().decode(pbf.buf)) as Record<string, FixtureFeature[]>;
      this.layers = Object.fromEntries(Object.entries(tile).map(([name, features]) => [name, {
        length: features.length,
        extent: 4096,
        feature: (index: number) => ({ ...features[index]!, id: index, extent: 4096, loadGeometry: () => features[index]!.geometry }),
      }]));
    }
  },
}));

/** The Colorado Springs course from the spike: 3.3 km across, inside one zoom 10 tile. */
const crop = { west: -104.7417, east: -104.7086, south: 39.0398, north: 39.0591 };
const config = { widthMm: 600, heightMm: 450, minimumFeatureMm: 0.8 };
const Z = 10;
const tileX = (lon: number) => (lon + 180) / 360 * 2 ** Z;
const tileY = (lat: number) => (1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** Z;
const home = { x: Math.floor(tileX((crop.west + crop.east) / 2)), y: Math.floor(tileY((crop.south + crop.north) / 2)) };
/** A geographic point in the home tile's units. */
const at = (lon: number, lat: number) => ({ x: (tileX(lon) - home.x) * 4096, y: (tileY(lat) - home.y) * 4096 });
const square = (center: { x: number; y: number }, half: number) => [[
  { x: center.x - half, y: center.y - half }, { x: center.x + half, y: center.y - half }, { x: center.x + half, y: center.y + half }, { x: center.x - half, y: center.y + half }, { x: center.x - half, y: center.y - half },
]];
const middle = at((crop.west + crop.east) / 2, (crop.south + crop.north) / 2);

beforeEach(() => {
  clearArchiveCache();
  archive.opened.length = 0;
  archive.header = { minZoom: 10, maxZoom: 10 };
  archive.metadata = { topostack_dataset: "golf-2026-12-04-v1", osm_date: "2026-12-04", vector_layers: [{ id: "golf" }] };
  archive.tile = () => ({});
});

describe("golf feature loading", () => {
  it("names the same kinds as the archive contract", () => {
    expect([...GOLF_KINDS]).toEqual([...GOLF_TILE_KINDS]);
  });

  it("reads no archive outside the registered coverage", async () => {
    expect(await loadGolfFeatures({ west: 2.2, east: 2.4, south: 48.8, north: 48.9 }, 13, config)).toEqual({ features: [], status: "not-covered" });
    expect(archive.opened).toEqual([]);
  });

  it("calls a covered area without courses complete, and names the dataset", async () => {
    expect(await loadGolfFeatures(crop, 13, config)).toEqual({ features: [], status: "available", dataset: "golf-2026-12-04-v1" });
    expect(archive.opened).toEqual(["/v1/golf.pmtiles"]);
  });

  it("keeps drawn areas, skips rough and course outlines, and keeps a line that cuts a corner of the crop", async () => {
    const northWest = at(crop.west, crop.north);
    const span = at(crop.east, crop.south).x - northWest.x;
    archive.tile = (_z, x, y) => x === home.x && y === home.y ? { golf: [
      { type: 3, properties: { kind: "green", osm: "w1" }, geometry: square(middle, 8) },
      { type: 3, properties: { kind: "rough", osm: "w2" }, geometry: square(middle, 40) },
      { type: 3, properties: { kind: "course", osm: "r3", name: "Test Club" }, geometry: square(middle, 80) },
      // Both ends outside the crop, crossing its north-west corner.
      { type: 2, properties: { kind: "cartpath", osm: "w4" }, geometry: [[{ x: northWest.x - span * 0.05, y: northWest.y + span * 0.03 }, { x: northWest.x + span * 0.03, y: northWest.y - span * 0.05 }]] },
      // Entirely outside the crop.
      { type: 2, properties: { kind: "cartpath", osm: "w5" }, geometry: [[{ x: northWest.x - span * 0.3, y: northWest.y - span * 0.3 }, { x: northWest.x - span * 0.2, y: northWest.y - span * 0.3 }]] },
      { type: 1, properties: { kind: "hole-number", osm: "w6", ref: "7", bearing: 90 }, geometry: [[middle]] },
      { type: 2, properties: { kind: "clubhouse", osm: "w7" }, geometry: [[middle, { x: middle.x + 5, y: middle.y }]] },
    ] } : {};
    const { features, status } = await loadGolfFeatures(crop, 9, config);
    expect(status).toBe("available");
    expect(features.map((feature) => `${feature.kind}:${feature.id}`).sort()).toEqual(["cartpath:w4-0", "green:w1", "hole-number:w6-number"]);
    expect(features.find((feature) => feature.kind === "hole-number")).toMatchObject({ ref: "7", bearingDeg: 90 });
  });

  it("leaves points in a tile's buffer to the tile they belong to", async () => {
    archive.tile = (_z, x, y) => x === home.x && y === home.y ? { golf: [
      { type: 1, properties: { kind: "pin", osm: "n1" }, geometry: [[middle]] },
      { type: 1, properties: { kind: "pin", osm: "n2" }, geometry: [[{ x: -20, y: middle.y }]] },
    ] } : {};
    const { features } = await loadGolfFeatures(crop, 9, config);
    expect(features.map((feature) => feature.id)).toEqual(["n1"]);
  });

  it("does not count areas below the minimum feature against the budget", async () => {
    // Far more tee boxes than the ring budget, each a fraction of a millimetre on this model.
    const tees = Array.from({ length: MAX_SOURCE_RINGS + 50 }, (_, index): FixtureFeature => ({ type: 3, properties: { kind: "tee", osm: `w${index + 10}` }, geometry: square({ x: middle.x + (index % 50), y: middle.y + Math.floor(index / 50) }, 0.01) }));
    archive.tile = (_z, x, y) => x === home.x && y === home.y ? { golf: [...tees, { type: 3, properties: { kind: "green", osm: "w1" }, geometry: square(middle, 8) }] } : {};
    const { features, status } = await loadGolfFeatures(crop, 9, config);
    expect(status).toBe("available");
    expect(features.map((feature) => feature.kind)).toEqual(["green"]);
  });
});
