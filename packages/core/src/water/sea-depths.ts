import type { ProjectConfigV1, SeaDepthsV1, SourceBundleV1, TerrainSelection } from "../types.js";
import { polygonCells } from "./water.js";

/**
 * Put a fine ocean grid's depths into the elevation wherever the map shows sea.
 *
 * The terrain loader accepts such depths only over low base terrain, because
 * height is all it knows. In a steep fjord the base composite stands tens of
 * metres above the water, and the same heights elsewhere are land. The sea
 * outline tells the two apart, and it is known only once the map has loaded, so
 * the loader hands over the depths it left out. Without a sea outline the
 * elevation stays as loaded.
 */
export function applySeaDepths(source: SourceBundleV1, config: ProjectConfigV1): SourceBundleV1 {
  const oceans = source.waterAreas?.filter((area) => area.kind === "ocean");
  if (!source.seaDepths?.length || !oceans?.length) return source;
  const { elevation } = source;
  const pending = new Set(oceans.flatMap((area) => [...polygonCells(area.polygon, elevation, config)]));
  const values = Float32Array.from(elevation.values);
  const applied = source.seaDepths.map((depths) => {
    if (depths.values.length !== values.length) throw new Error("Sea depths do not match the elevation grid.");
    let cells = 0;
    for (const index of pending) {
      const depth = depths.values[index]!;
      if (Number.isNaN(depth)) continue;
      values[index] = depth;
      pending.delete(index);
      cells += 1;
    }
    return { source: depths.source, fraction: cells / values.length };
  }).filter(({ fraction }) => fraction > 0);
  if (!applied.length) return source;
  // `measuredElevationGrid` re-measures the extremes from the samples.
  return { ...source, elevation: { ...elevation, values }, ...(source.terrainSelection ? { terrainSelection: withShares(source.terrainSelection, applied) } : {}) };
}

/** Move the share of samples the depths replaced from the base terrain to their sources. */
function withShares(selection: TerrainSelection, applied: Array<{ source: SeaDepthsV1["source"]; fraction: number }>): TerrainSelection {
  const sources = selection.sources.map((entry) => ({ ...entry }));
  for (const { source, fraction } of applied) {
    const base = sources.find(({ id }) => id === "mapzen");
    if (base) base.fraction = Math.max(0, base.fraction - fraction);
    const entry = sources.find(({ id }) => id === source.id);
    if (entry) entry.fraction += fraction;
    else sources.push({ ...source, fraction });
  }
  return { ...selection, sources: sources.filter(({ fraction }) => fraction > 0.000001) };
}
