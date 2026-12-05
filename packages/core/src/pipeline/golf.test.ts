import { describe, expect, it } from "vitest";
import { golfFeatures, golfStroke } from "./golf.js";
import { DEFAULT_PROJECT, type GolfFeatureV1, type Point2D } from "../types.js";

const square = (half: number, cx = 0, cy = 0): Point2D[] => [
  { x: cx - half, y: cy - half }, { x: cx + half, y: cy - half }, { x: cx + half, y: cy + half }, { x: cx - half, y: cy + half }, { x: cx - half, y: cy - half },
];
const config = { ...DEFAULT_PROJECT, golf: { holes: true, bunkerTexture: true } };
const features: GolfFeatureV1[] = [
  { id: "w1", kind: "green", polygons: [{ outer: square(3), holes: [] }] },
  { id: "w2", kind: "bunker", polygons: [{ outer: square(2, 10), holes: [] }] },
  { id: "w3", kind: "rough", polygons: [{ outer: square(20), holes: [] }] },
  { id: "w4", kind: "hole", points: [{ x: -40, y: 0 }, { x: 0, y: 0 }] },
  // Play runs east from the tee, so the number goes west of it.
  { id: "w4-number", kind: "hole-number", ref: "7", bearingDeg: 90, points: [{ x: -40, y: 0 }] },
  { id: "n5", kind: "pin", points: [{ x: 0, y: 0 }] },
];

describe("golf features", () => {
  it("draws nothing for a project that never turned golf on", () => {
    expect(golfFeatures(features, DEFAULT_PROJECT)).toEqual({ lines: [], labels: [] });
  });

  it("outlines greens and bunkers, skips rough, and numbers the hole behind its tee", () => {
    const { lines, labels } = golfFeatures(features, config);
    const kinds = lines.map((line) => line.golfKind);
    expect(kinds).toContain("green");
    expect(kinds).toContain("bunker");
    expect(kinds).not.toContain("rough");
    expect(kinds.filter((kind) => kind === "bunker-texture").length).toBeGreaterThan(0);
    expect(kinds).toContain("pin");
    expect(labels).toHaveLength(1);
    expect(labels[0]).toMatchObject({ id: "golf-w4-number", label: "7", anchor: { x: -40, y: 0 } });
    expect(labels[0]!.away.x).toBeCloseTo(-1);
    expect(labels[0]!.away.y).toBeCloseTo(0);
  });

  it("keeps stipple dots clear of the bunker edge", () => {
    const dots = golfFeatures(features, config).lines.filter((line) => line.golfKind === "bunker-texture");
    for (const [dot] of dots.map((line) => line.points)) expect(Math.abs(dot!.x - 10)).toBeLessThan(2);
  });

  it("draws a fairway hole once when it is another feature's outline, and keeps a hole that is not", () => {
    const fairway: GolfFeatureV1 = { id: "r9", kind: "fairway", polygons: [{ outer: square(30), holes: [square(2, 10), square(3, -10)] }] };
    const bunker: GolfFeatureV1 = { id: "w8", kind: "bunker", polygons: [{ outer: square(2, 10).map(({ x, y }) => ({ x: x + 0.01, y })), holes: [] }] };
    const lines = golfFeatures([fairway, bunker], { ...config, golf: { holes: false, bunkerTexture: false } }).lines;
    const fairwayRings = lines.filter((line) => line.golfKind === "fairway");
    // The outer ring and the unmatched island; the bunker-shaped hole is drawn by the bunker alone.
    expect(fairwayRings).toHaveLength(2);
    expect(lines.filter((line) => line.golfKind === "bunker")).toHaveLength(1);
  });

  it("drops play lines and pins when holes are off", () => {
    const kinds = golfFeatures(features, { ...config, golf: { holes: false, bunkerTexture: false } }).lines.map((line) => line.golfKind);
    expect(kinds).not.toContain("hole");
    expect(kinds).not.toContain("pin");
    expect(kinds).not.toContain("bunker-texture");
  });

  it("draws greens heavier than other outlines", () => {
    expect(golfStroke("green", DEFAULT_PROJECT.lineStyle).widthMm).toBeGreaterThan(golfStroke("fairway", DEFAULT_PROJECT.lineStyle).widthMm);
  });

  it("uses the golf width when one is set, and the default otherwise", () => {
    expect(golfStroke("fairway", DEFAULT_PROJECT.lineStyle).widthMm).toBe(0.16);
    expect(golfStroke("fairway", { ...DEFAULT_PROJECT.lineStyle, golfMm: 0.3 }).widthMm).toBe(0.3);
  });
});
