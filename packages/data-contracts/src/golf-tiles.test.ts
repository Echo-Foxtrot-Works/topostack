import { describe, expect, it } from "vitest";
import registration from "../../../scripts/data/golf-sources.json";
import { golfArchiveMetadata, golfCovers, golfTileProperties, isGolfTileKind, parseGolfArchiveMetadata, parseGolfProperties, validateGolfSources } from "./golf-tiles";

describe("golf tile properties", () => {
  it("round-trips areas, lines, pins and hole numbers", () => {
    for (const value of [
      { kind: "green", osm: "w123" },
      { kind: "fairway", osm: "r456" },
      { kind: "hole", osm: "w789" },
      { kind: "pin", osm: "n1" },
      { kind: "hole-number", osm: "w789", ref: "18", bearing: 271.5 },
      { kind: "course", osm: "r9", name: "Pine Creek Golf Club" },
    ] as const) {
      expect(parseGolfProperties(golfTileProperties(value))).toEqual(value);
    }
  });

  it("drops a name on anything but a course", () => {
    expect(parseGolfProperties({ kind: "green", osm: "w1", name: "Hole 3 green" })).toEqual({ kind: "green", osm: "w1" });
    expect(() => golfTileProperties({ kind: "green", osm: "w1", name: "x" })).toThrow("golf contract");
  });

  it.each([
    [{ kind: "clubhouse", osm: "w1" }, "an unknown kind"],
    [{ kind: "green", osm: "x1" }, "a malformed element id"],
    [{ kind: "green" }, "no element id"],
    [{ kind: "hole-number", osm: "w1", ref: "37", bearing: 10 }, "a hole past 36"],
    [{ kind: "hole-number", osm: "w1", ref: "07", bearing: 10 }, "a zero-padded hole"],
    [{ kind: "hole-number", osm: "w1", ref: "7", bearing: 360 }, "a bearing out of range"],
    [{ kind: "hole-number", osm: "w1", ref: "7" }, "no bearing"],
  ] as Array<[Record<string, unknown>, string]>)("rejects %j (%s)", (raw) => {
    expect(parseGolfProperties(raw)).toBeUndefined();
  });

  it("knows its kinds", () => {
    expect(isGolfTileKind("bunker")).toBe(true);
    expect(isGolfTileKind("lateral_water_hazard")).toBe(false);
  });
});

describe("golf archive identity", () => {
  it("round-trips and ties the dataset to its OpenStreetMap date", () => {
    const metadata = { dataset: "golf-2026-12-04-v1", osmDate: "2026-12-04" };
    expect(parseGolfArchiveMetadata(golfArchiveMetadata(metadata))).toEqual(metadata);
    expect(() => parseGolfArchiveMetadata({ topostack_dataset: "golf-2026-12-04-v1", osm_date: "2026-12-05" })).toThrow("does not match");
    expect(() => parseGolfArchiveMetadata({ topostack_dataset: "lands-2026-12-04-v1", osm_date: "2026-12-04" })).toThrow("dataset identity");
  });
});

describe("golf registration", () => {
  const sources = validateGolfSources(registration);

  it("validates the committed registration", () => {
    expect(sources.dataset).toMatch(/^golf-\d{4}-\d{2}-\d{2}-v\d+$/);
    expect(sources.extract.md5).toMatch(/^[0-9a-f]{32}$/);
    expect(sources.minZoom).toBeLessThanOrEqual(sources.maxZoom);
  });

  it("refuses an unpinned extract", () => {
    expect(() => validateGolfSources({ ...registration, extract: { ...registration.extract, md5: "" } })).toThrow("pinned");
    expect(() => validateGolfSources({ ...registration, extract: { ...registration.extract, url: "http://example.com/x.pbf" } })).toThrow("https");
  });

  it("covers a crop that touches a region and not one far away", () => {
    expect(golfCovers(sources, { west: -104.74, south: 39.04, east: -104.71, north: 39.06 })).toBe(true);
    expect(golfCovers(sources, { west: 2.2, south: 48.8, east: 2.4, north: 48.9 })).toBe(false);
  });
});
