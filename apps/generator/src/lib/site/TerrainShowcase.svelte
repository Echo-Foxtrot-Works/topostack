<script lang="ts">
  import { ArrowUpRight, Box, Layers, Scan } from "@lucide/svelte";
  import { basePath } from "$lib/site/paths";
  const base = basePath();
  const images = `${base}/images/home`;
</script>

<figure>
  <div class="model">
    <div class="callout" aria-hidden="true">26 layers</div>
    <img src={`${images}/relief-view.webp`} srcset={`${images}/relief-view-750.webp 750w, ${images}/relief-view.webp 1500w`}
      sizes="(max-width: 800px) 92vw, (max-width: 1400px) 52vw, 720px" width="1500" height="1080" fetchpriority="high"
      alt="Crater Lake in 26 layers of birch, with blue contours stepping down into the lake around Wizard Island." />
  </div>
  <figcaption>
    <div>
      <a href={`${base}/examples/crater-lake`}>Crater Lake, Oregon <ArrowUpRight size={15} aria-hidden="true" /></a>
      <span>USGS and modeled depths, exaggerated</span>
    </div>
    <fieldset aria-label="Crater Lake model view">
      <label><input type="radio" name="model-view" value="relief" checked /><Box size={16} aria-hidden="true" />3D</label>
      <label><input type="radio" name="model-view" value="layers" /><Layers size={16} aria-hidden="true" />Layers</label>
      <label><input type="radio" name="model-view" value="above" /><Scan size={16} aria-hidden="true" />Top</label>
    </fieldset>
  </figcaption>
</figure>

<style>
  figure { margin: 0; position: relative; min-width: 0; }
  .model { position: relative; isolation: isolate; }
  .model::before {
    content: ""; position: absolute; inset: 14% -3% -7%; z-index: -1;
    background: radial-gradient(ellipse closest-side, rgb(27 13 0 / 38%), transparent);
    transform: rotate(-14deg);
  }
  .callout {
    position: absolute; top: 15%; left: 3%; z-index: 1;
    color: var(--loidolt-text-muted); font: 11px var(--loidolt-font-mono); text-transform: uppercase; letter-spacing: .08em;
  }
  .callout::before {
    content: ""; display: block; position: absolute; left: calc(100% + 10px); top: 50%;
    width: 62px; height: 60px; border-top: 1px solid; border-right: 1px solid;
    transform-origin: top left; transform: skewX(30deg);
  }
  .callout::after {
    content: ""; position: absolute; left: calc(100% + 103px); top: calc(50% + 57px);
    width: 7px; height: 7px; border-radius: 50%; background: var(--loidolt-accent); box-shadow: 0 0 0 3px var(--loidolt-surface);
  }
  figure:has(input:checked:not([value="relief"])) .callout { display: none; }
  @media (max-width: 1060px) { .callout { display: none; } }
  img { display: block; width: 100%; height: auto; }
  img, .model::after { filter: drop-shadow(0 16px 13px rgb(19 10 0 / 22%)); }
  /* Native radios work before hydration. Only request another angle if selected. */
  figure:has([value="layers"]:checked) .model::after { background-image: url("/images/home/layers-view.webp"); }
  figure:has([value="above"]:checked) .model::after { background-image: url("/images/home/above-view.webp"); }
  figure:has(input:checked:not([value="relief"])) img { opacity: 0; }
  .model::after {
    content: ""; position: absolute; inset: 0;
    background-position: center; background-size: contain; background-repeat: no-repeat;
  }
  figcaption { display: flex; justify-content: space-between; align-items: center; gap: 14px; margin: 10px 3% 0; }
  a { display: inline-flex; align-items: center; gap: 6px; color: var(--loidolt-text); font-size: 16px; text-decoration: none; }
  a:hover, a:focus-visible { color: var(--loidolt-text-accent); }
  span { display: block; margin-top: 3px; font: 12px/1.4 var(--loidolt-font-utility); color: var(--loidolt-text-muted); }
  fieldset { margin: 0; min-width: 0; padding: 3px; display: flex; border: 1px solid var(--loidolt-border); border-radius: 100px; background: var(--loidolt-surface); }
  label {
    position: relative; display: flex; align-items: center; justify-content: center; gap: 6px;
    padding: 0 14px; min-height: 38px; border-radius: inherit; cursor: pointer;
    color: var(--loidolt-text-muted); font: 13px var(--loidolt-font-utility);
  }
  label:hover { color: var(--loidolt-text); }
  input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
  label:has(:checked) { color: var(--loidolt-background); background: var(--loidolt-text); }
  a:focus-visible, label:has(:focus-visible) { outline: 2px solid var(--loidolt-accent); outline-offset: 3px; }
  @media (max-width: 1080px) {
    label { padding-inline: 10px; }
    figcaption { margin-inline: 0; }
  }
  @media (min-width: 801px) and (max-width: 955px), (max-width: 520px) {
    figcaption { flex-direction: column-reverse; text-align: center; }
    label { padding-inline: 17px; }
  }
  @media (prefers-reduced-motion: no-preference) {
    label { transition: background-color .15s, color .15s; }
  }
  @media print {
    fieldset, .model::after { display: none; }
    figure:has(input:checked:not([value="relief"])) img { opacity: 1; }
  }
  @media (forced-colors: active) {
    input { position: static; opacity: 1; width: auto; height: auto; }
  }
</style>
