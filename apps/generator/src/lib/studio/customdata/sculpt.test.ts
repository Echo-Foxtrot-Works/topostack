import { describe, expect, it } from "vitest";
import { conflict, defaults, frame, generate, raster, surface, type Anchor, type Point } from "./sculpt";

const outline: Point[] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];
const box = frame({ outline });
const anchor = (depth: number, ...path: Point[]): Anchor => ({ depth, path, radius: 0, automatic: false });
describe("sculpted bathymetry", () => {
  it("holds a depth, blends a second basin and respects a shallow ridge", () => {
    const r = raster(box, 101);
    const a = anchor(24, [0.25, 0.5]),
      b = anchor(24, [0.75, 0.5]);
    const model = (anchors: Anchor[]) => surface(r, { ...defaults(), anchors, variation: 0 });
    const first = model([a]),
      two = model([a, b]),
      ridge = model([a, b, anchor(3, [0.5, 0.1], [0.5, 0.9])]);
    expect(first.values[5075]).toBeCloseTo(24);
    expect(first.values[5050]).toBeLessThan(0.2);
    expect(two.values[5100]).toBeGreaterThan(3);
    expect(ridge.values[5100]).toBeCloseTo(3);
    expect(ridge.values[5075]).toBeCloseTo(24);
    expect(ridge.values[5125]).toBeCloseTo(24);
  });
  it("keeps islands dry and takes the water route around them", () => {
    const island = frame({
      outline,
      islands: [
        [
          [0.45, 0.1],
          [0.55, 0.1],
          [0.55, 0.9],
          [0.45, 0.9],
        ],
      ],
    });
    const r = raster(island, 101);
    const model = surface(r, { ...defaults(), anchors: [anchor(10, [0.4, 0.5])] });
    expect(model.values[5100]).toBeNaN();
    expect(r.distance([r.index([0.4, 0.5])])[r.index([0.6, 0.5])]).toBeGreaterThan(80);
    const marker = conflict(island, [anchor(1, [0.4, 0.5], [0.6, 0.5])])?.point;
    expect(marker?.[0]).toBeCloseTo(0.45);
    expect(marker?.[1]).toBeCloseTo(0.5);
    expect(conflict(island, [anchor(1, [0.5, 0.5])])).toBeDefined();
  });
  it("rejects contradictory intersections but allows equal depths", () => {
    const a = anchor(3, [0.1, 0.1], [0.9, 0.9]);
    expect(conflict(box, [a, anchor(0, [0.9, 0.1], [0.1, 0.9])])?.point).toEqual([0.5, 0.5]);
    expect(conflict(box, [a, anchor(3, [0.9, 0.1], [0.1, 0.9])])).toBeUndefined();
    expect(conflict(box, [a, anchor(10, [0.5, 0.5])])).toBeDefined();
    const overlap = conflict(box, [anchor(3, [0.2, 0.5], [0.6, 0.5]), anchor(9, [0.8, 0.5], [0.4, 0.5])]);
    expect(overlap?.point).toEqual([0.4, 0.5]);
    expect(conflict(box, [anchor(3, [0.5, 0.5]), anchor(9, [0.500000001, 0.5])])).toBeUndefined();
  });
  it("does not snap an anchor across a land strip between wet sample centers", () => {
    const divided = frame({
      outline: [[0, 0], [0.493, 0], [0.493, 1], [0, 1]],
      parts: [[[0.494, 0], [1, 0], [1, 1], [0.494, 1]]],
    });
    const r = raster(divided, 100);
    const left = r.index([0.485, 0.505]),
      right = r.index([0.495, 0.505]);
    expect(r.water[left]).toBe(1);
    expect(r.water[right]).toBe(1);
    expect(r.distance([left])[right]).toBe(Infinity);
    const model = (depth: number) =>
      surface(r, { ...defaults(), anchors: [anchor(depth, [0.4929, 0.505])] });
    expect(model(40).values[5048]).toBeCloseTo(40);
    expect(model(40).values[5049]).toBeCloseTo(model(5).values[5049]!);
  });
  it("does not transfer depths across disconnected sections", () => {
    const island = frame({
      outline: [
        [0, 0],
        [0.4, 0],
        [0.4, 1],
        [0, 1],
      ],
      parts: [
        [
          [0.6, 0],
          [1, 0],
          [1, 1],
          [0.6, 1],
        ],
      ],
    });
    const r = raster(island, 101);
    const model = (depth: number) => surface(r, { ...defaults(), anchors: [anchor(depth, [0.2, 0.5])] });
    expect(model(40).automatic).toBe(true);
    expect(model(40).automaticCenters).toHaveLength(1);
    expect(model(40).automaticCenters[0]![0]).toBeGreaterThan(.6);
    expect(model(40).values[5130]).toBeCloseTo(model(5).values[5130]!);
    expect(surface(r, { ...defaults(), anchors: [anchor(10, [0.2, 0.5]), anchor(2, [0.8, 0.5])] }).automatic).toBe(
      false,
    );
  });
  it("regenerates deterministically while preserving manual anchors", () => {
    const r = raster(box, 80),
      d = { ...defaults(), anchors: [anchor(0, [0.2, 0.2])] };
    const auto = generate(r, d);
    expect(auto.length).toBeGreaterThan(1);
    expect(generate(r, { ...d, anchors: auto })).toEqual(auto);
    expect(generate(r, { ...d, anchors: auto, seed: 55 })[0]).toEqual(d.anchors[0]);
  });
  it("keeps natural variation fixed when the generation seed changes", () => {
    const r = raster(box, 81);
    const design = { ...defaults(), anchors: [anchor(24, [0.3, 0.5])] };
    expect(surface(r, design).grid.depthsDm).toEqual(surface(r, { ...design, seed: 90 }).grid.depthsDm);
  });
});
