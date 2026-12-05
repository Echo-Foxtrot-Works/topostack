import { isRailClass, aviationStroke, golfStroke, landStroke, type LineStyleV1, type OperationPath } from "@topostack/core";

/** The visual class a marking is drawn with, shared by the 2D, engraving, and 3D previews. */
export type MarkingStyleKey = "score" | "major-road" | "local-road" | "trail" | "rail" | "covered-rail" | "boundary" | "grid" | "aviation" | "aviation-dashed" | "special-use" | "land" | "golf" | "building" | "engrave";

type StyledMarking = Pick<OperationPath, "operation" | "kind" | "transportationClass" | "aviationClass" | "landClass" | "golfKind">;

export function markingStyleKey(marking: StyledMarking): MarkingStyleKey {
  if (marking.operation === "score") return "score";
  if (marking.kind === "aviation" && marking.aviationClass) return marking.aviationClass === "class-d" ? "aviation-dashed" : marking.aviationClass === "special-use" ? "special-use" : "aviation";
  if (marking.transportationClass === "major-road") return "major-road";
  if (marking.transportationClass === "local-road") return "local-road";
  if (marking.transportationClass === "trail") return "trail";
  if (isRailClass(marking.transportationClass)) return marking.transportationClass;
  if (marking.kind === "boundary") return "boundary";
  if (marking.kind === "building") return "building";
  if (marking.kind === "land") return "land";
  if (marking.kind === "golf") return "golf";
  if (marking.kind === "grid") return "grid";
  return "engrave";
}

export const MARKING_COLORS: Record<MarkingStyleKey, string> = {
  score: "#365c79",
  "major-road": "#39291d",
  "local-road": "#39291d",
  trail: "#39291d",
  rail: "#39291d",
  "covered-rail": "#39291d",
  building: "#796653",
  boundary: "#6f4057",
  grid: "#34404b",
  // Muted stand-ins for the sectional's blue and magenta, dark enough to read as engraving.
  aviation: "#27415f",
  "aviation-dashed": "#27415f",
  "special-use": "#5e2f5a",
  land: "#3d5a2c",
  golf: "#2f6b3a",
  engrave: "#2b2119",
};

export function markingColor(marking: StyledMarking): string {
  return MARKING_COLORS[markingStyleKey(marking)];
}

export function markingCap(marking: Pick<OperationPath, "kind" | "transportationClass" | "golfKind">, style: LineStyleV1) {
  if (isRailClass(marking.transportationClass) || marking.kind === "grid" || marking.kind === "golf") return "round";
  return marking.kind === "road" ? style.roadCap : undefined;
}

function trailDash(style: LineStyleV1): string | undefined {
  const { trailMm, trailPattern } = style;
  if (trailPattern === "solid") return undefined;
  return trailPattern === "dotted" ? `0.01 ${Math.max(trailMm * 4, 0.7)}` : `${Math.max(trailMm * 6, 1.2)} ${Math.max(trailMm * 4, 0.8)}`;
}

/** SVG `stroke-dasharray` in millimetres, or undefined for a solid line. */
export function markingDash(marking: Pick<OperationPath, "kind" | "transportationClass" | "aviationClass" | "landClass" | "golfKind">, style: LineStyleV1): string | undefined {
  if (marking.kind === "golf" && marking.golfKind) return golfStroke(marking.golfKind, style).dash?.join(" ");
  if (marking.kind === "aviation" && marking.aviationClass) return aviationStroke(marking.aviationClass, style).dash?.join(" ");
  if (marking.kind === "land" && marking.landClass) return landStroke(marking.landClass, style).dash?.join(" ");
  if (marking.kind === "boundary") return `${Math.max(style.boundaryMm * 8, 1.6)} ${Math.max(style.boundaryMm * 5, 1)}`;
  if (marking.kind === "grid") return `0.01 ${Math.max(style.coordinateGridMm * 5, 0.9)}`;
  return marking.transportationClass === "trail" ? trailDash(style) : undefined;
}
