import { describe, expect, it } from "vitest";
import { DEFAULT_PROJECT, MAX_CUSTOM_CROP_POINTS, cropBoundary, generateGeometry, layerToSvg, openContourPath, parseProject, polylineLength, projectFingerprint, validCustomCrop, type ProjectConfigV1 } from "../index.js";
import { engravingToSvg } from "../export/engraving-svg.js";
import { gridSource, parsePathPoints } from "../test-support/sources.js";
import { signedArea } from "./geometry2d.js";

const outline = [
  { x: 0, y: 0 }, { x: 0.25, y: 0 }, { x: 0.25, y: 0.75 }, { x: 0.75, y: 0.75 },
  { x: 0.75, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 },
];
const project: ProjectConfigV1 = {
  ...DEFAULT_PROJECT, cropShape: "custom", customCrop: outline, widthMm: 200, heightMm: 100,
  laserKerfMm: 0, showWaterDepth: false, showBoundaries: true, optimizeMaterialUse: false,
};

describe("custom crop", () => {
  it("rejects invalid project outlines instead of silently changing the cut", () => {
    for (const customCrop of [
      undefined, null, {}, [null, null, null], outline.slice(0, 2), [...outline, outline[0]],
      [...outline, { x: NaN, y: 0 }], [...outline, { x: -1, y: 0.5 }], outline.slice(0, 4),
      [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 1, y: 0 }, { x: 0.2, y: 1 }],
      [{ x: 0, y: 0 }, { x: 0.5, y: 0.5 }, { x: 1, y: 1 }],
      Array(MAX_CUSTOM_CROP_POINTS + 1).fill(outline[0]),
    ]) {
      expect(validCustomCrop(customCrop)).toBe(false);
      expect(() => parseProject({ ...project, customCrop })).toThrow(/custom crop/i);
    }
  });

  it("round-trips as a bounded copy, responds to resizing and fingerprints each edit", () => {
    const parsed = parseProject(JSON.parse(JSON.stringify(project)));
    expect(parsed.customCrop).toEqual(outline);
    expect(parsed.customCrop).not.toBe(outline);
    const ring = cropBoundary({ ...parsed, widthMm: 400, customCrop: [...outline].reverse() });
    expect(ring[0]).toEqual(ring.at(-1));
    expect(signedArea(ring)).toBe(25000);
    expect(projectFingerprint(project)).not.toEqual(projectFingerprint({ ...project, customCrop: [outline[0]!, { x: 0.3, y: 0 }, ...outline.slice(2)] }));
  });

  it.each(["stack", "engraving"] as const)("clips relief, contours and markings around a notch in %s mode", (outputMode) => {
    const config = { ...project, outputMode };
    const data = gridSource(config, 49, (x, y) => Math.abs(x) < 0.4 && y < 0.4 ? 9000 : 300 + y * 200);
    data.markings = [{ id: "across", kind: "boundary", operation: "engrave", points: [{ x: -120, y: 0 }, { x: 120, y: 0 }] }];
    const ir = generateGeometry(config, data);
    expect(ir.maxElevationM).toBeCloseTo(500);
    expect(ir.landReliefM).toBeCloseTo(400);
    expect(ir.layers[0]!.polygons[0]!.outer).toEqual(cropBoundary(config));
    const paths = ir.layers.flatMap(layer => layer.markings.filter(mark => mark.id.startsWith("across")));
    // A stroke can be split between several exposed sheets.
    expect(paths.reduce((length, path) => length + polylineLength(path.points), 0)).toBeCloseTo(100);
    expect(paths.every(path => path.points.every(point => point.x <= -50) || path.points.every(point => point.x >= 50))).toBe(true);
    for (const layer of ir.layers) {
      for (const polygon of layer.polygons) {
        expect(polygon.outer.every(({ x, y }) => Math.abs(x) >= 50 - 1e-6 || y >= 25 - 1e-6)).toBe(true);
      }
    }
    if (outputMode === "stack") {
      const svg = layerToSvg(ir, ir.layers[0]!);
      expect(parsePathPoints(svg.match(/id="layer-01-cut-1-offset-1" d="([^"]+)"/)![1]!)).toEqual(cropBoundary(config));
    } else {
      const svg = engravingToSvg(ir, config);
      expect(parsePathPoints(svg.match(/id="engraving-border" d="([^"]+)"/)![1]!)).toEqual(cropBoundary(config));
      expect(engravingToSvg(ir, { ...config, showEngravingBorder: false })).not.toContain('id="engraving-border"');
    }
  });

  it("drops clipped edges but keeps a contour joining two different sides", () => {
    const diamond: ProjectConfigV1 = { ...project, customCrop: [{ x: 0, y: 0.5 }, { x: 0.5, y: 0 }, { x: 1, y: 0.5 }, { x: 0.5, y: 1 }] };
    expect(openContourPath(cropBoundary(diamond), diamond)).toBe("");
    expect(openContourPath([{ x: -100, y: 0 }, { x: -50, y: -25 }, { x: 50, y: -25 }, { x: 100, y: 0 }], diamond)).toBe("M-50 -25L50 -25");
  });
});
