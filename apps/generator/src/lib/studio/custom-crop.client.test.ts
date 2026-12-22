import { describe, expect, it } from "vitest";
import { MAX_CUSTOM_CROP_POINTS } from "@topostack/core";
import { importSvgCrop } from "$lib/domain/svg-icon-import";
import { cropFromDrawing, fitOnBoard } from "$lib/studio/custom-crop";

const svg = (body: string) => importSvgCrop({ size: body.length, text: async () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}</svg>` });

describe("custom cut drawings", () => {
  it("uses transformed paths without expanding strokes or keeping document margins", async () => {
    const points = await svg('<g transform="translate(10 12) scale(2 1)"><path fill="none" stroke="red" stroke-width="10" d="M0 0h40l-20 40Z"/></g>');
    expect(points).toEqual([{ x: 10, y: 12 }, { x: 90, y: 12 }, { x: 50, y: 52 }]);
    const drawing = fitOnBoard(points);
    expect(cropFromDrawing(drawing, 300, 200, true)).toEqual({
      cropShape: "custom", widthMm: 300, heightMm: 150, customCrop: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0.5, y: 1 }],
    });
    expect(cropFromDrawing(drawing, 300, 200, false)).toMatchObject({ widthMm: 300, heightMm: 200 });
  });

  it("imports curves, basic shapes and explicitly closed polylines", async () => {
    const ellipse = await svg('<ellipse cx="25" cy="40" rx="10" ry="20"/>');
    expect(ellipse.length).toBeGreaterThan(30);
    expect(cropFromDrawing(fitOnBoard(ellipse), 300, 200, true)).toMatchObject({ widthMm: 100, heightMm: 200 });
    expect(await svg('<polyline points="0,0 1,0 0,1 0,0"/>')).toHaveLength(3);
    expect(await svg('<polygon points="0,0 1,0 0,1"/>')).toHaveLength(3);
  });

  it("refuses empty, open, compound, masked, self-intersecting or oversized drawings", async () => {
    for (const body of ["", '<path d="M0 0H60V80"/>', '<path d="M0 0H60V80Z M5 2H20V15Z"/>', '<circle r="1"/><circle r="2"/>', '<circle r="5" mask="url(#m)"/>']) {
      await expect(svg(body)).rejects.toThrow(/one closed/);
    }
    const crossing = await svg('<polygon points="0,0 100,100 100,0 0,100"/>');
    expect(cropFromDrawing(crossing, 300, 200, false)).toBeUndefined();
    const many = Array.from({ length: MAX_CUSTOM_CROP_POINTS + 1 }, (_, i) => `${i},${i % 2}`).join(" ");
    await expect(svg(`<polygon points="${many}"/>`)).rejects.toThrow(/at most/);
    await expect(importSvgCrop({ size: 1_000_001, text: async () => "" })).rejects.toThrow(/1 MB/);
  });
});
