import { fabricationLabel } from "./transportation.js";
import { pointInRing } from "../primitives/geometry2d.js";
import { labelInkExtent } from "../annotate/labels.js";
import type { GenerationContext } from "./generation-context.js";
import type { LayerClip } from "./layer-clips.js";
import { annotationPlacer } from "./annotations.js";

/** Hole numbers are secondary to place names, so they print smaller than the project's text. */
const HOLE_NUMBER_SCALE = 0.8;

/**
 * Hole numbers just behind each tee, on the side away from the green, so the
 * number never sits on the play line. A number is skipped (quietly) when it
 * would leave the crop or overlap another one.
 */
export function placeGolfLabels(context: GenerationContext, clips: LayerClip[]): void {
  const { config, clip, golf } = context;
  if (!golf.labels.length) return;
  const placer = annotationPlacer(context, clips);
  const textStyle = { ...config.textStyle, sizeMm: config.textStyle.sizeMm * HOLE_NUMBER_SCALE };
  type Box = { left: number; top: number; right: number; bottom: number };
  const occupied: Box[] = [];
  const overlaps = (box: Box) => occupied.some((other) => box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top);
  const inset = config.lineStyle.annotationMm / 2;
  const inside = (box: Box) => [[box.left - inset, box.top - inset], [box.right + inset, box.top - inset], [box.right + inset, box.bottom + inset], [box.left - inset, box.bottom + inset]].every(([x, y]) => pointInRing({ x: x!, y: y! }, clip));
  for (const candidate of golf.labels) {
    const label = fabricationLabel(candidate.label, textStyle.font);
    if (!label) continue;
    const ink = labelInkExtent(label, textStyle);
    const width = ink.maxX - ink.minX;
    const height = ink.maxY - ink.minY;
    // Far enough back that the box's nearest corner clears the tee.
    const distance = Math.hypot(width / 2, height / 2) + inset * 2;
    const center = { x: candidate.anchor.x + candidate.away.x * distance, y: candidate.anchor.y + candidate.away.y * distance };
    const box = { left: center.x - width / 2, top: center.y - height / 2, right: center.x + width / 2, bottom: center.y + height / 2 };
    if (!inside(box) || overlaps(box)) continue;
    occupied.push(box);
    placer.push([{ id: candidate.id, operation: "engrave", kind: "label", golfKind: "hole", points: [{ x: box.left - ink.minX, y: box.top - ink.minY }], label, textStyle }], true);
  }
}
