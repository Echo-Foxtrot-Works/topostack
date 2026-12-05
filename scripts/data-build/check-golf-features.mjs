/**
 * Run every feature the golf builder wrote through the browser's contract
 * parser, so the archive never carries a feature, or a property, the studio
 * would drop, and check each kind has the geometry the studio reads it as.
 *
 * Usage: node scripts/data-build/check-golf-features.mjs <golf.geojsonl>
 */
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { GOLF_AREA_KINDS, GOLF_LINE_KINDS, GOLF_POINT_KINDS, parseGolfProperties } from "@topostack/data-contracts/golf-tiles";

const path = process.argv[2];
if (!path) throw new Error("Usage: node scripts/data-build/check-golf-features.mjs <golf.geojsonl>");

const geometryFor = (kind) => GOLF_AREA_KINDS.includes(kind) ? ["Polygon", "MultiPolygon"] : GOLF_LINE_KINDS.includes(kind) ? ["LineString"] : GOLF_POINT_KINDS.includes(kind) ? ["Point"] : [];
const counts = new Map();
let rejected;
for await (const line of createInterface({ input: createReadStream(path), crlfDelay: Infinity })) {
  if (!line) continue;
  const feature = JSON.parse(line);
  const parsed = parseGolfProperties(feature.properties);
  const whole = parsed !== undefined && Object.keys(parsed).length === Object.keys(feature.properties).length;
  if (!whole || !geometryFor(parsed.kind).includes(feature.geometry?.type)) {
    rejected ??= feature.properties;
    continue;
  }
  counts.set(parsed.kind, (counts.get(parsed.kind) ?? 0) + 1);
}
if (rejected) throw new Error(`A feature breaks the golf contract, e.g. ${JSON.stringify(rejected)}`);
for (const kind of ["fairway", "green", "hole", "hole-number"]) if (!counts.get(kind)) throw new Error(`No ${kind} features: the extract holds no mapped courses.`);
console.log(`${[...counts.values()].reduce((sum, count) => sum + count, 0)} features satisfy the golf contract: ${[...counts].map(([kind, count]) => `${kind} ${count}`).join(", ")}.`);
