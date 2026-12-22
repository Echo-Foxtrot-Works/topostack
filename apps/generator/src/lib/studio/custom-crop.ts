import { ringBounds, validCustomCrop, type Point2D } from "@topostack/core";

export const BOARD_WIDTH = 480;
export const BOARD_HEIGHT = 320;

// Leave room to grab points on all four edges of an imported outline.
export function fitOnBoard(points: Point2D[]): Point2D[] {
  const { minX, maxX, minY, maxY } = ringBounds(points);
  const scale = Math.min((BOARD_WIDTH - 48) / (maxX - minX), (BOARD_HEIGHT - 48) / (maxY - minY));
  return points.map(({ x, y }) => ({
    x: BOARD_WIDTH / 2 + (x - (maxX + minX) / 2) * scale,
    y: BOARD_HEIGHT / 2 + (y - (maxY + minY) / 2) * scale,
  }));
}

/** Discard drawing margins. Either fit inside the chosen size or fill it exactly. */
export function cropFromDrawing(points: Point2D[], widthMm: number, heightMm: number, proportional: boolean) {
  const { minX, maxX, minY, maxY } = ringBounds(points);
  const width = maxX - minX, height = maxY - minY;
  if (!(width > 0 && height > 0)) return;
  const customCrop = points.map(({ x, y }) => ({
    x: Number(((x - minX) / width).toFixed(7)),
    y: Number(((y - minY) / height).toFixed(7)),
  }));
  if (!validCustomCrop(customCrop)) return;
  if (proportional) {
    const scale = Math.min(widthMm / width, heightMm / height);
    widthMm = Number((width * scale).toFixed(6));
    heightMm = Number((height * scale).toFixed(6));
    if (Math.min(widthMm, heightMm) < 0.01) return;
  }
  return { cropShape: "custom" as const, customCrop, widthMm, heightMm };
}
