import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { inspectPreviews } from "../lib/lake-previews.mjs";
import { writeFileAtomic, writeJsonAtomic } from "../lib/files.mjs";

// A small, reviewed selection ships with the site. Keep the bulk R2 pin separate
// so deploying these pages needs neither a bucket upload nor runtime requests.
const directory = process.argv[2];
if (!directory || process.argv.length !== 3) throw new Error("Pass a reviewed render directory.");
const { pin, objects } = await inspectPreviews(directory);
const output = new URL("../../apps/generator/static/images/lakes/", import.meta.url);
const index = new URL("../../apps/generator/src/lib/site/featured-lakes.json", import.meta.url);
const entries = Object.entries(pin.lakes);
if (pin.rendererVersion !== 5 || !entries.length || objects.reduce((n, o) => n + o.bytes.length, 0) > 1_000_000) {
  throw new Error("Expected a reviewed selection of renderer v5 previews under 1 MB. Use R2 for the full catalog.");
}
await mkdir(output, { recursive: true });
for (const [slug, entry] of entries) {
  if (!/^[a-z0-9-]+$/.test(slug) || !entry.surveys.length || !(entry.surveyedShare > 0 && entry.maxDepthM > 0)) {
    throw new Error(`Missing survey data or invalid slug for ${slug}`);
  }
  const { bytes } = objects.find((object) => object.file === entry.file);
  entry.file = slug + ".webp";
  await writeFileAtomic(fileURLToPath(new URL(entry.file, output)), bytes);
}
await writeJsonAtomic(fileURLToPath(index), pin);
