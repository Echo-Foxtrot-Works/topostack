import { describe, expect, it } from "vitest";
import { golfFeatures, golfStroke, smoothRing } from "./golf.js";
import { pointInPolygon, signedArea } from "../primitives/geometry2d.js";
import { parseProject } from "../project/parse.js";
import { buildProjectPackage, createSyntheticSource, generateGeometry, type ProjectConfigV1, type SourceBundleV1 } from "../index.js";
import { DEFAULT_PROJECT, type GolfDetailsV1, type GolfFeatureV1, type Point2D } from "../types.js";

const square = (half: number, cx = 0, cy = 0): Point2D[] => [
  { x: cx - half, y: cy - half }, { x: cx + half, y: cy - half }, { x: cx + half, y: cy + half }, { x: cx - half, y: cy + half }, { x: cx - half, y: cy - half },
];
const allOn: GolfDetailsV1 = { style: "yardage", holes: true, holeNumbers: true, pins: true, bunkerTexture: true };
const allOff: GolfDetailsV1 = { style: "yardage", holes: false, holeNumbers: false, pins: false, bunkerTexture: false };
const config = { ...DEFAULT_PROJECT, golf: allOn };
const features: GolfFeatureV1[] = [
  { id: "w1", kind: "green", polygons: [{ outer: square(3), holes: [] }] },
  { id: "w2", kind: "bunker", polygons: [{ outer: square(2, 10), holes: [] }] },
  { id: "w3", kind: "rough", polygons: [{ outer: square(20), holes: [] }] },
  { id: "w4", kind: "hole", points: [{ x: -40, y: 0 }, { x: 0, y: 0 }] },
  // Play runs east from the tee, so the number goes west of it.
  { id: "w4-number", kind: "hole-number", ref: "7", bearingDeg: 90, points: [{ x: -40, y: 0 }] },
  { id: "n5", kind: "pin", points: [{ x: 0, y: 0 }] },
];
const kindsOf = (golf: GolfDetailsV1, input = features) => golfFeatures(input, { ...config, golf }).lines.map((line) => line.golfKind);

describe("golf features", () => {
  it("draws nothing for a project that never turned golf on", () => {
    expect(golfFeatures(features, DEFAULT_PROJECT)).toEqual({ lines: [], fills: [], labels: [] });
  });

  it("outlines greens and bunkers, skips rough, and numbers the hole behind its tee", () => {
    const { lines, labels } = golfFeatures(features, config);
    const kinds = lines.map((line) => line.golfKind);
    expect(kinds).toContain("green");
    expect(kinds).toContain("bunker");
    expect(kinds).not.toContain("rough");
    expect(kinds.filter((kind) => kind === "bunker-texture").length).toBeGreaterThan(0);
    expect(labels).toHaveLength(1);
    expect(labels[0]).toMatchObject({ id: "golf-w4-number", label: "7", anchor: { x: -40, y: 0 } });
    expect(labels[0]!.away.x).toBeCloseTo(-1);
    expect(labels[0]!.away.y).toBeCloseTo(0);
  });

  it("engraves greens and tees solid and cuts the cup out of the green", () => {
    const tee: GolfFeatureV1 = { id: "w6", kind: "tee", polygons: [{ outer: square(1.5, -40), holes: [] }] };
    const { lines, fills } = golfFeatures([...features, tee], config);
    expect(fills.map((fill) => fill.golfKind).sort()).toEqual(["green", "tee"]);
    const green = fills.find((fill) => fill.golfKind === "green")!;
    expect(green.polygon.holes).toHaveLength(1);
    expect(pointInPolygon({ x: 0, y: 0 }, green.polygon)).toBe(false);
    expect(pointInPolygon({ x: 2, y: 0 }, green.polygon)).toBe(true);
    // The cup is the gap in the fill, not a ring on top of it.
    expect(lines.map((line) => line.golfKind)).not.toContain("pin");
  });

  it("draws a pin that lands on no green as a ring", () => {
    const stray: GolfFeatureV1 = { id: "n9", kind: "pin", points: [{ x: 30, y: 30 }] };
    const { lines, fills } = golfFeatures([...features, stray], config);
    expect(lines.filter((line) => line.golfKind === "pin").map((line) => line.id)).toEqual(["golf-n9-0"]);
    expect(fills.find((fill) => fill.golfKind === "green")!.polygon.holes).toHaveLength(1);
  });

  it("switches play lines, hole numbers, pins and sand on their own", () => {
    expect(kindsOf({ ...allOn, holes: false })).not.toContain("hole");
    expect(golfFeatures(features, { ...config, golf: { ...allOn, holes: false } }).labels).toHaveLength(1);
    expect(golfFeatures(features, { ...config, golf: { ...allOn, holeNumbers: false } }).labels).toHaveLength(0);
    expect(kindsOf({ ...allOn, holeNumbers: false })).toContain("hole");
    expect(golfFeatures(features, { ...config, golf: { ...allOn, pins: false } }).fills.find((fill) => fill.golfKind === "green")!.polygon.holes).toHaveLength(0);
    expect(kindsOf(allOff)).not.toContain("bunker-texture");
    expect(kindsOf(allOff)).not.toContain("hole");
  });

  it("draws the clean style as smooth outlines only", () => {
    const fairway: GolfFeatureV1 = { id: "w7", kind: "fairway", polygons: [{ outer: [{ x: -30, y: -5 }, { x: 30, y: -5 }, { x: 30, y: 5 }, { x: -30, y: 5 }, { x: -30, y: -5 }], holes: [] }] };
    const water: GolfFeatureV1 = { id: "w8", kind: "water_hazard", polygons: [{ outer: square(6, 0, 40), holes: [] }] };
    const clean = { ...config, golf: { ...allOff, style: "clean" as const } };
    const { lines, fills, labels } = golfFeatures([...features, fairway, water], clean);
    expect(fills).toEqual([]);
    expect(labels).toEqual([]);
    expect([...new Set(lines.map((line) => line.golfKind))].sort()).toEqual(["bunker", "fairway", "green", "water_hazard"]);
    // Smoothing is the same in both styles.
    const green = (golf: GolfDetailsV1) => golfFeatures(features, { ...config, golf }).lines.find((line) => line.golfKind === "green")!.points;
    expect(green({ ...allOff, style: "clean" })).toEqual(green(allOff));
  });

  it("draws a clean course's pins as rings, with nothing to cut a cup into", () => {
    const { lines, fills } = golfFeatures(features, { ...config, golf: { ...allOn, style: "clean" } });
    expect(fills).toEqual([]);
    expect(lines.filter((line) => line.golfKind === "pin").map((line) => line.id)).toEqual(["golf-n5-0"]);
    expect(lines.map((line) => line.golfKind)).toContain("hole");
    expect(lines.map((line) => line.golfKind)).toContain("bunker-texture");
  });

  it("rounds an area's corners into curves", () => {
    const outline = golfFeatures(features, config).lines.find((line) => line.golfKind === "green")!.points;
    expect(outline.length).toBeGreaterThan(5);
    // No vertex is left on a sharp corner of the source square.
    expect(outline.some((point) => Math.abs(point.x) === 3 && Math.abs(point.y) === 3)).toBe(false);
    expect(outline.every((point) => Math.abs(point.x) <= 3 && Math.abs(point.y) <= 3)).toBe(true);
  });

  it("keeps the straight edge where the crop cut an area", () => {
    // A ring cut along x = 10 by the crop.
    const ring = [{ x: 0, y: -5 }, { x: 10, y: -5 }, { x: 10, y: 5 }, { x: 0, y: 5 }, { x: -3, y: 0 }, { x: 0, y: -5 }];
    const smoothed = smoothRing(ring, (point) => point.x === 10);
    const onEdge = smoothed.slice(0, -1).filter((point) => point.x === 10);
    expect(onEdge).toHaveLength(2);
    expect(onEdge.map((point) => point.y).sort((a, b) => a - b)).toEqual([-5, 5]);
    expect(smoothed[0]).toEqual(smoothed.at(-1));
  });

  it("smooths a ring the same whichever vertex it starts on and whichever way it winds", () => {
    const ring = [{ x: 0, y: 0 }, { x: 8, y: 1 }, { x: 9, y: 7 }, { x: 2, y: 9 }, { x: 0, y: 0 }];
    const key = (points: Point2D[]) => points.slice(0, -1).map((point) => `${point.x.toFixed(6)},${point.y.toFixed(6)}`).sort().join(" ");
    const shifted = [...ring.slice(2, -1), ...ring.slice(0, 2), ring[2]!];
    expect(key(smoothRing(shifted, () => false))).toBe(key(smoothRing(ring, () => false)));
    expect(key(smoothRing([...ring].reverse(), () => false))).toBe(key(smoothRing(ring, () => false)));
  });

  it("stripes fairways across their long axis, inside the fairway and clear of its bunkers", () => {
    const outer = [{ x: -30, y: -5 }, { x: 30, y: -5 }, { x: 30, y: 5 }, { x: -30, y: 5 }, { x: -30, y: -5 }];
    const fairway: GolfFeatureV1 = { id: "w7", kind: "fairway", polygons: [{ outer, holes: [square(2, 10).reverse()] }] };
    const stripes = golfFeatures([fairway], { ...config, golf: allOff }).lines.filter((line) => line.golfKind === "fairway-stripes");
    expect(stripes.length).toBeGreaterThan(10);
    for (const [start, end] of stripes.map((line) => line.points)) {
      // Across a fairway that runs east-west, so each stripe runs north-south.
      expect(Math.abs(end!.x - start!.x)).toBeLessThan(1e-6);
      expect(Math.abs(start!.y)).toBeLessThan(5);
      expect(Math.abs(end!.y)).toBeLessThan(5);
      const middle = { x: start!.x, y: (start!.y + end!.y) / 2 };
      expect(Math.abs(middle.x - 10) < 2 && Math.abs(middle.y) < 2).toBe(false);
    }
    // Every other band is left plain.
    const xs = [...new Set(stripes.map((line) => line.points[0]!.x.toFixed(3)))].map(Number).sort((a, b) => a - b);
    expect(Math.max(...xs.slice(1).map((x, index) => x - xs[index]!))).toBeGreaterThan(1);
  });

  it("draws ripples inside water hazards", () => {
    const water: GolfFeatureV1 = { id: "w8", kind: "water_hazard", polygons: [{ outer: square(6), holes: [] }] };
    const ripples = golfFeatures([water], { ...config, golf: allOff }).lines.filter((line) => line.golfKind === "water-ripples");
    expect(ripples).toHaveLength(2);
    for (const ripple of ripples) expect(ripple.points.every((point) => Math.abs(point.x) < 6 && Math.abs(point.y) < 6)).toBe(true);
  });

  it("draws a fairway hole once when it is another feature's outline, and keeps a hole that is not", () => {
    const fairway: GolfFeatureV1 = { id: "r9", kind: "fairway", polygons: [{ outer: square(30), holes: [square(2, 10), square(3, -10)] }] };
    const bunker: GolfFeatureV1 = { id: "w8", kind: "bunker", polygons: [{ outer: square(2, 10).map(({ x, y }) => ({ x: x + 0.01, y })), holes: [] }] };
    const lines = golfFeatures([fairway, bunker], { ...config, golf: allOff }).lines;
    const fairwayRings = lines.filter((line) => line.golfKind === "fairway");
    // The outer ring and the unmatched island; the bunker-shaped hole is drawn by the bunker alone.
    expect(fairwayRings).toHaveLength(2);
    expect(lines.filter((line) => line.golfKind === "bunker")).toHaveLength(1);
  });

  it("draws greens heavier than other outlines, and textures finer", () => {
    expect(golfStroke("green", DEFAULT_PROJECT.lineStyle).widthMm).toBeGreaterThan(golfStroke("fairway", DEFAULT_PROJECT.lineStyle).widthMm);
    expect(golfStroke("fairway-stripes", DEFAULT_PROJECT.lineStyle).widthMm).toBeLessThan(golfStroke("fairway", DEFAULT_PROJECT.lineStyle).widthMm);
  });

  it("reads a project saved when one switch drew play lines, pins and numbers", () => {
    expect(parseProject({ ...DEFAULT_PROJECT, golf: { holes: true, bunkerTexture: false } }).golf).toEqual({ style: "yardage", holes: true, holeNumbers: true, pins: true, bunkerTexture: false });
    expect(parseProject({ ...DEFAULT_PROJECT, golf: { holes: false, bunkerTexture: true } }).golf).toEqual({ style: "yardage", holes: false, holeNumbers: false, pins: false, bunkerTexture: true });
    expect(parseProject({ ...DEFAULT_PROJECT, golf: { style: "clean", holes: false, holeNumbers: true, pins: false, bunkerTexture: true } }).golf).toEqual({ style: "clean", holes: false, holeNumbers: true, pins: false, bunkerTexture: true });
    expect(() => parseProject({ ...DEFAULT_PROJECT, golf: { holes: true, pins: "yes" } })).toThrow(/golf.pins/);
    expect(() => parseProject({ ...DEFAULT_PROJECT, golf: { style: "rangefinder" } })).toThrow(/golf.style/);
  });

  it("uses the golf width when one is set, and the default otherwise", () => {
    expect(golfStroke("fairway", DEFAULT_PROJECT.lineStyle).widthMm).toBe(0.16);
    expect(golfStroke("fairway", { ...DEFAULT_PROJECT.lineStyle, golfMm: 0.3 }).widthMm).toBe(0.3);
  });
});

describe("golf fills through generation", () => {
  const green: GolfFeatureV1 = { id: "w1", kind: "green", polygons: [{ outer: square(6, 20, 10), holes: [] }] };
  const pin: GolfFeatureV1 = { id: "n2", kind: "pin", points: [{ x: 20, y: 10 }] };
  const project = (outputMode: ProjectConfigV1["outputMode"]): ProjectConfigV1 => ({ ...DEFAULT_PROJECT, widthMm: 200, heightMm: 150, outputMode, golf: allOn });
  const source = (config: ProjectConfigV1): SourceBundleV1 => ({ ...createSyntheticSource(config, 24), sourceKind: "real", vectorStatus: "available", golfFeatures: [green, pin], golfStatus: "available", golfDataset: "golf-2026-12-04-v1" });

  it("engraves a green as one filled area with its cup on a flat engraving, on the fill layer", async () => {
    const config = project("engraving");
    const ir = generateGeometry(config, source(config));
    const fills = ir.layers.flatMap((layer) => layer.markings).filter((mark) => mark.kind === "golf" && mark.filled);
    expect(fills).toHaveLength(1);
    expect(fills[0]!.holes).toHaveLength(1);
    const svgs = await Promise.all(buildProjectPackage(ir, config).files.filter((file) => file.filename.endsWith(".svg")).map((file) => file.blob.text()));
    expect(svgs.some((svg) => /<path id="golf-w1-fill-0[^"]*" d="[^"]+" fill="#000000" stroke="none"/.test(svg))).toBe(true);
  });

  it("splits a green across the layers it shows on in a stack, each part once", () => {
    const config = project("stack");
    const ir = generateGeometry(config, source(config));
    const parts = ir.layers.flatMap((layer) => layer.markings.filter((mark) => mark.kind === "golf" && mark.filled));
    expect(parts.length).toBeGreaterThan(0);
    const area = (ring: Point2D[]) => Math.abs(signedArea(ring));
    const shown = parts.reduce((sum, mark) => sum + area(mark.points) - (mark.holes ?? []).reduce((holes, hole) => holes + area(hole), 0), 0);
    // What every layer shows adds up to the green less its cup: nothing hidden under a higher layer, nothing engraved twice.
    const fill = golfFeatures([green, pin], config).fills[0]!.polygon;
    expect(shown).toBeCloseTo(area(fill.outer) - fill.holes.reduce((sum, hole) => sum + area(hole), 0), 1);
  });
});
