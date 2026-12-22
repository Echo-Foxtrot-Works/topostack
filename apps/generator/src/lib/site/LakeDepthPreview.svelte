<script lang="ts">
  import { basePath } from "$lib/site/paths";
  import type { LakePreview } from "$lib/site/lake-pages.server";
  const base = basePath();

  let { preview, name }: { preview: LakePreview; name: string } = $props();

  const metres = (value: number): string => value >= 10 ? Math.round(value).toLocaleString("en-US") : value.toFixed(1).replace(/\.0$/, "");
  const covered = $derived(Math.round(preview.surveyedShare * 100));
</script>

<figure class="depth">
  <a href={`${base}${preview.src}`}>
    <img src={`${base}${preview.src}`} width={preview.width} height={preview.height} fetchpriority="high"
      alt={`Full-size depth map of ${name} showing shaded terrain, blue water and contours every ${metres(preview.contourIntervalM)} m.`} />
  </a>
  <figcaption>
    <span class="legend" aria-hidden="true">0 <span class="ramp"></span> {metres(preview.maxDepthM)} m+</span>
    Contours are {metres(preview.contourIntervalM)} m apart in depth. Dark blue starts at about {metres(preview.maxDepthM)} m and includes deeper water.
    Survey data covers about {covered}% of the lake pixels. Hatching marks modeled depths.
    The color scale ends at the 99.5th percentile of the preview depths. Actual maximum depth and current water levels can differ.
    Sources include {preview.surveys.join(", ") || "the survey listed below"} and Mapzen terrain. For decorative use only.
  </figcaption>
</figure>

<style>
  .depth { margin: 24px 0 8px; }
  a { display: block; background: var(--loidolt-surface); }
  .depth img { display: block; width: auto; max-width: 100%; max-height: 65vh; height: auto; margin-inline: auto; border: 1px solid var(--loidolt-border); border-radius: var(--loidolt-border-radius); }
  figcaption { font-size: 13px; line-height: 1.6; color: var(--loidolt-text-muted); margin-top: 10px; }
  .legend { display: inline-flex; align-items: center; gap: 6px; margin-right: 10px; font-size: 11px; white-space: nowrap; }
  /* The renderer's ramp (lake-preview/render.ts): pale, mid and deep blue on a square-root depth scale. */
  .ramp { display: inline-block; width: 96px; height: 8px; border-radius: 2px; background: linear-gradient(to right, rgb(205 232 240), rgb(88 160 200) 25%, rgb(22 62 105)); }
</style>
