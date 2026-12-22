<script lang="ts">
  import AirspaceFeature from "$lib/site/AirspaceFeature.svelte";
  import WaterFinishComparison from "$lib/site/WaterFinishComparison.svelte";
  import SiteHeader from "$lib/site/SiteHeader.svelte";
  import SiteFooter from "$lib/site/SiteFooter.svelte";
  import { basePath } from "$lib/site/paths";
  import TerrainShowcase from "$lib/site/TerrainShowcase.svelte";
  import { ArrowDown, ArrowRight, ArrowUpRight, Heart, Star } from "@lucide/svelte";
  import { donationUrl } from "$lib/site/support";
  import { REPOSITORY_URL } from "$lib/site/site";
  import { MAP_DATA_ATTRIBUTION } from "$lib/domain/map-attribution";
  import { STARTERS } from "$lib/site/starters";

  let { data } = $props();
  const base = basePath();
  const images = `${base}/images/home`;

  const atommBuild = import.meta.env.VITE_SITE_ENV === "atomm";

  const studioUrl = `${base}/studio`;
</script>

{#if atommBuild}
  {#await import("./studio/+page.svelte")}<main class="atomm-startup" role="status">Preparing terrain studio…</main>{:then studio}<studio.default />{:catch}<main class="atomm-startup" role="alert">The studio could not load. Reload to try again.</main>{/await}
{:else}
<div class="landing-page">
  <SiteHeader content="landing-content" home />

  <main id="landing-content">
    <section class="hero" aria-labelledby="landing-title">
      <div class="hero-copy">
        <p class="eyebrow">Free topographic map maker</p>
        <h1 id="landing-title">Turn real terrain into laser-cut <span>topographic maps.</span></h1>
        <p class="intro">Choose a mountain, lake or hometown. Preview it in 3D, then cut a layered relief or engrave the contours on a single sheet.</p>
        <div class="hero-actions">
          <a class="primary-link" href={studioUrl}>Start creating <ArrowRight size={18} aria-hidden="true" /></a>
          <a class="secondary-link" href="#first-project">Choose a first project <ArrowDown size={16} aria-hidden="true" /></a>
        </div>
        <p class="cta-note">No account or install required · Free SVG exports</p>
      </div>
      <TerrainShowcase />
    </section>

    <section id="first-project" class="section" aria-labelledby="first-project-title">
      <div class="section-intro">
        <div>
          <h2 id="first-project-title">Choose your first project.</h2>
          <p>Start with Crater Lake, then change the location, size or material in the studio.</p>
        </div>
        <a class="secondary-link" href="#how-it-works">See how it works <ArrowDown size={16} aria-hidden="true" /></a>
      </div>
      <div class="starter-grid">
        {#each STARTERS as starter, i (starter.id)}
          <article class="starter-card">
            <div class="starter-art">
              <span aria-hidden="true">0{i + 1}</span>
              <img src={`${images}/project-${starter.id}.webp`} loading="lazy" width="600" height="408" alt="" />
            </div>
            <h3>{starter.title}</h3>
            <p class="card-detail">{starter.size}</p>
            <p>{starter.description}</p>
            <a class="primary-link" href={`${studioUrl}?starter=${starter.id}`}>Start {starter.title.toLowerCase()} <ArrowRight size={16} aria-hidden="true" /></a>
            <a class="secondary-link" href={`${base}${starter.guide}`}>{starter.id === "lake" ? "Make a custom lake depth map" : starter.id === "engraving" ? "Create a contour map for engraving" : "How to make a layered topographic map"}</a>
          </article>
        {/each}
      </div>
    </section>

    <section id="water-finishes" class="section" aria-labelledby="water-finishes-title">
      <div class="section-heading"><p class="eyebrow">Water, made your way</p><h2 id="water-finishes-title">Two ways to finish your lake.</h2><p>Color the wooden lake bed, or add a fitted acrylic surface. Start by browsing <a href={`${base}/lakes`}>lake depth maps by region</a> or <a href={`${base}/guides/lake-depth-data`}>search for your lake</a>.</p></div>
      <WaterFinishComparison links models />
    </section>

    <section id="airspace" class="section" aria-labelledby="airspace-title">
      <AirspaceFeature />
    </section>

    <section id="examples" class="section" aria-labelledby="example-title">
      <div class="section-intro">
        <div>
          <p class="eyebrow">Project gallery</p>
          <h2 id="example-title">Explore more landscapes.</h2>
          <p>Choose a map to see its layers, material settings and downloadable project file.</p>
        </div>
        <a class="secondary-link" href={`${base}/examples`}>All map examples <ArrowRight size={16} aria-hidden="true" /></a>
      </div>
      <div class="gallery">
        {#each data.examples as example (example.slug)}
          <a href={`${base}/examples/${example.slug}`}>
            <img src={`${images}/${example.slug}.webp`} width="760" height="532" loading="lazy" decoding="async" alt="" />
            <span>{example.place} <ArrowUpRight size={16} aria-hidden="true" /></span>
            <small>{example.region}</small>
          </a>
        {/each}
      </div>
      <details class="studio-preview">
        <summary>See Crater Lake in the studio</summary>
        <figure class="studio-example">
          <picture>
            <source type="image/webp" srcset={`${base}/images/studio-crater-lake-640.webp 640w, ${base}/images/studio-crater-lake.webp 1280w`} sizes="(max-width: 720px) 100vw, 1280px" />
            <img src={`${base}/images/studio-crater-lake.png`} width="1280" height="900" loading="lazy" decoding="async" alt="TopoStack studio with freshly generated Crater Lake terrain and USGS surveyed lake-floor relief." />
          </picture>
          <figcaption>Crater Lake with USGS surveyed bathymetry where available. Depths are exaggerated. Gaps use existing terrain or modeled depths.</figcaption>
        </figure>
        <a class="secondary-link" href={`${base}/examples/crater-lake`}>Follow the Crater Lake project <ArrowRight size={16} aria-hidden="true" /></a>
      </details>
    </section>

    <section id="how-it-works" class="section process" aria-labelledby="process-title">
      <div class="section-heading">
        <p class="eyebrow">From map to material</p>
        <h2 id="process-title">Find it. Shape it. Make it.</h2>
        <p>Start with the Crater Lake preview, then make a place your own.</p>
        <figure class="section-art">
          <img src={`${images}/location.webp`} width="840" height="560" loading="lazy" decoding="async" alt="An orange pin marks the summit on a circular wooden model of Mount Fuji." />
          <figcaption>Mount Fuji · Round crop</figcaption>
        </figure>
      </div>
      <div class="process-guide">
      <ol class="steps">
        <li><span class="step-number">01</span><div><h3>Choose a place</h3><p>Search for a location or enter coordinates, then frame the area you want to capture.</p></div></li>
        <li><span class="step-number">02</span><div><h3>Make it yours</h3><p>Choose layered relief or flat engraving, set the finished size and <a href={`${base}/guides/custom-data`}>add a trail, marker or logo</a>.</p></div></li>
        <li><span class="step-number">03</span><div><h3>Generate and export</h3><p>Generate fresh terrain, review the preview, and download your files for your laser software, with an illustrated assembly guide for layered reliefs. You can also use TopoStack through Atomm.</p></div></li>
      </ol>
      <a class="primary-link process-cta" href={studioUrl}>Try the terrain studio <ArrowRight size={18} aria-hidden="true" /></a>
      </div>
    </section>

    <section id="assembly-guide" class="section guide-feature" aria-labelledby="guide-title">
      <div class="section-heading">
        <p class="eyebrow">First build? You've got this</p>
        <h2 id="guide-title">Every layered relief comes with a step-by-step assembly guide.</h2>
        <p>Cutting the layers is only half the job. Your export includes an illustrated booklet that takes you from the first sheet off the laser to the last layer glued down.</p>
        <figure class="section-art">
          <img src={`${images}/assembly.webp`} width="840" height="560" loading="lazy" decoding="async" alt="Groups of Mount Fuji layers separated vertically with the next sheet highlighted in orange." />
          <figcaption>Mount Fuji · Layer 10 of 28</figcaption>
        </figure>
      </div>
      <div>
        <ul class="steps">
          <li><span class="step-number">01</span><div><h3>A checklist for every sheet</h3><p>Tick off each file as it comes off the laser, with the layers each sheet holds.</p></div></li>
          <li><span class="step-number">02</span><div><h3>One picture per layer</h3><p>See the stack so far with the new layer highlighted, so you always know where it goes. Small pieces are circled.</p></div></li>
          <li><span class="step-number">03</span><div><h3>Only what is new at each step</h3><p>The gluing routine is explained once. Each step adds what is particular to its layer: which sheet the pieces come from, ids for pieces cut in parts, cutouts nested in other sheets, and what to paint first.</p></div></li>
          <li><span class="step-number">04</span><div><h3>Print it or keep it open</h3><p>Three steps to a Letter page, or follow along on a tablet at the bench. It works offline.</p></div></li>
        </ul>
        <a class="secondary-link process-cta" href={`${base}/guides/export-files`}>See everything in the export <ArrowRight size={16} aria-hidden="true" /></a>
      </div>
    </section>

    <section class="section details-section" aria-labelledby="details-title">
      <div class="section-heading">
        <p class="eyebrow">Behind the contours</p>
        <h2 id="details-title">Real terrain, with a little context.</h2>
        <figure class="section-art">
          <img src={`${images}/survey.webp`} width="840" height="560" loading="lazy" decoding="async" alt="A transparent contour map suspended over a model of Lake Tahoe and its stepped lake bed." />
          <figcaption>Lake Tahoe · Terrain and depth contours</figcaption>
        </figure>
      </div>
      <div class="details-copy">
        <h3>Built on shared map data</h3>
        <p>TopoStack combines Mapzen elevation tiles with Protomaps and OpenStreetMap features. HydroLAKES and GLOBathy support lake detail. Exported projects include source attribution.</p>
        <details>
          <summary>View data sources and credits</summary>
          <ul class="source-list">
            {#each MAP_DATA_ATTRIBUTION as source}
              <li><a href={source.url} target="_blank" rel="noopener noreferrer">{source.name}<span class="ldt-visually-hidden"> (opens in a new tab)</span></a><small>{source.license}</small></li>
            {/each}
          </ul>
        </details>
        <p><a class="secondary-link" href={`${base}/attribution`}>All sources, uses, and attribution <ArrowRight size={16} aria-hidden="true" /></a></p>
        <h3>Your project, in your browser</h3>
        <p>Project settings are saved in this browser. Export a project-settings JSON file to keep a backup or move your settings to another device. Place search and map data require an internet connection. <a href={`${base}/privacy`}>See what stays in your browser</a>.</p>
        <p class="data-note">Terrain and map data are intended for decorative projects, not surveying, navigation, or engineering. Review the exported artwork and your machine settings before fabrication.</p>
      </div>
    </section>

    <section id="open-source" class="section open-source" aria-labelledby="open-source-title">
      <div class="section-heading">
        <p class="eyebrow">Built in the open</p>
        <h2 id="open-source-title">Open source.<br />Built with AI.</h2>
      </div>
      <div class="source-copy">
        <p>TopoStack is my spare-time project. I’m a solo developer, and AI helps me turn ideas into working software and make the most of the time I have.</p>
        <p>The code is open source, so you can explore how it works, follow its development, and help make it better.</p>
        <p>Found a bug or have an idea? I’d love to hear it.</p>
        <div class="source-actions">
          <a class="support-link star-link" href={REPOSITORY_URL} target="_blank" rel="noopener noreferrer"><Star size={16} aria-hidden="true" /> Star TopoStack on GitHub <ArrowUpRight size={16} aria-hidden="true" /><span class="ldt-visually-hidden"> (opens in a new tab)</span></a>
          <a class="secondary-link" href={`${REPOSITORY_URL}/issues`} target="_blank" rel="noopener noreferrer">Report a bug or share an idea<span class="ldt-visually-hidden"> (opens in a new tab)</span></a>
        </div>
      </div>
    </section>

    <section class="start-panel" aria-labelledby="start-title">
      <div><p class="eyebrow">Your landscape is waiting</p><h2 id="start-title">Make something from somewhere.</h2><p>Pick a place, explore its contours, and turn it into your next project.</p></div>
      <a class="primary-link" href={studioUrl}>Start creating <ArrowRight size={18} aria-hidden="true" /></a>
    </section>

    <section class="section" aria-labelledby="questions-title">
      <div class="section-heading"><h2 id="questions-title">Before your first map</h2></div>
      <details><summary>Is TopoStack free, and do I need an account?</summary><p>TopoStack is free to use with no account required. Donations are optional, and every export is available without donating.</p></details>
      <details><summary>What files can I export?</summary><p>Layered projects include SVG cut panels, engraving companions and a printable, step-by-step assembly guide. Flat engraving produces one SVG at your chosen physical size. Both workflows support a project-settings JSON backup.</p></details>
      <details><summary>Which laser software can I use?</summary><p>Use the <a href={`${base}/guides/lightburn`}>LightBurn guide</a> or <a href={`${base}/guides/xtool-studio`}>xTool Studio guide</a> to check size, layers and operations. For other software that imports SVG files, see the <a href={`${base}/guides/export-files`}>export file guide</a>.</p></details>
      <details><summary>Can I cut the initial Crater Lake preview?</summary><p>Generate fresh terrain first. The bundled preview lets you explore the controls; fabrication export requires current real terrain and all requested map data.</p></details>
      <details><summary>Can I use TopoStack with an AI assistant?</summary><p><a href={`${base}/guides/use-with-ai-assistants`}>Plan a new map in chat</a> or <a href={`${base}/guides/browser-agents`}>use a browser agent</a> to adjust an open design. You review the preview and download the files yourself.</p></details>
      <details><summary>Where is my project saved?</summary><p>Settings are saved in this browser. Export a settings backup before clearing browser storage or moving devices. Imported and restored settings need fresh generation before fabrication export.</p></details>
    </section>

    <section class="support" aria-labelledby="support-title">
      <div><p class="eyebrow">Keep the contours coming</p><h2 id="support-title">Support TopoStack</h2><p>If TopoStack helps you make something meaningful, consider supporting its development. Donations are optional; every export is available without donating.</p></div>
      <a class="support-link" href={donationUrl} target="_blank" rel="noopener noreferrer"><Heart size={17} aria-hidden="true" /> Make a donation <ArrowUpRight size={16} aria-hidden="true" /><span class="ldt-visually-hidden"> (opens in a new tab)</span></a>
    </section>
  </main>

  <SiteFooter />
</div>

{/if}

<style>
  .atomm-startup { min-height: 100dvh; display: grid; place-content: center; background: var(--loidolt-surface); color: var(--loidolt-text); }
  .landing-page { overflow-x: clip; min-height: 100dvh; background: var(--loidolt-background); color: var(--loidolt-text); }
  .secondary-link, .primary-link, .support-link { display: inline-flex; align-items: center; justify-content: center; gap: 10px; text-decoration: none; }
  .star-link :global(svg:first-child) { transition: fill 160ms ease, color 160ms ease; }
  .star-link:hover :global(svg:first-child), .star-link:focus-visible :global(svg:first-child) { color: var(--loidolt-text-accent); fill: currentColor; }
  #first-project, #how-it-works, #assembly-guide, #water-finishes, #airspace, #examples, #open-source { scroll-margin-top: 100px; }
  .secondary-link { min-height: 48px; color: var(--loidolt-text); font-size: 13px; text-decoration: underline; text-underline-offset: 4px; }
  .process-cta { margin-top: 28px; }
  .start-panel { display: flex; align-items: center; justify-content: space-between; gap: 36px; padding: 42px 36px; margin-bottom: 24px; border: 1px solid var(--loidolt-accent); background: var(--loidolt-surface); border-radius: var(--loidolt-border-radius); }
  .start-panel h2 { margin-bottom: 12px; }
  .start-panel p:last-child { margin-bottom: 0; }
  .start-panel .primary-link { flex-shrink: 0; }
  a:focus-visible, summary:focus-visible { outline: 2px solid var(--loidolt-accent); outline-offset: 5px; }
  a:hover { color: var(--loidolt-text-accent); }
  main { width: min(1240px, 89%); margin-inline: auto; }
  .hero {
    position: relative; isolation: isolate; display: grid; grid-template-columns: 43fr 57fr;
    gap: 2%; align-items: center; padding: clamp(30px, 3vw, 52px) 0 clamp(46px, 4.6vw, 76px);
  }
  .hero::before, .hero::after {
    content: ""; position: absolute; z-index: -1; pointer-events: none; inset: 0 -16% 0 23%;
  }
  .hero::before { background: radial-gradient(ellipse closest-side, rgb(200 141 69 / 12%), transparent); }
  .hero::after {
    background: url("/images/home/contours.svg") center / cover no-repeat;
    mask-image: radial-gradient(ellipse 54% 61% at 56% 48%, #000 45%, transparent);
    opacity: .18;
  }
  .hero-copy { padding-bottom: 12px; }
  .eyebrow, .step-number { font: 11px var(--loidolt-font-mono); letter-spacing: .12em; text-transform: uppercase; color: var(--loidolt-text-accent); }
  .eyebrow { margin: 0 0 20px; }
  .hero .eyebrow { display: flex; align-items: center; gap: 12px; font-size: 12px; }
  .hero .eyebrow::before { content: ""; width: 32px; height: 2px; background: var(--loidolt-accent); }
  h1, h2, h3, p { margin-top: 0; }
  h1 { font-size: clamp(40px, 4.8vw, 66px); line-height: 1.05; letter-spacing: -.038em; margin-bottom: 24px; font-weight: 500; text-wrap: balance; }
  h1 span { color: var(--loidolt-text-accent); }
  .hero-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 24px; }
  .hero-actions .primary-link { min-height: 55px; font-size: 16px; gap: 24px; border-radius: 4px; }
  .hero-actions .secondary-link, .section-intro .secondary-link { font-size: 15px; text-decoration: none; }
  .hero-actions .secondary-link:hover, .section-intro .secondary-link:hover { text-decoration: underline; }
  .cta-note { margin: 16px 0 0; font: 13px/1.5 var(--loidolt-font-utility); }
  .studio-example { margin: 24px 0; }
  .gallery { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 36px 4%; }
  .gallery a { color: var(--loidolt-text); text-decoration: none; }
  .gallery img, .section-art img { display: block; width: 100%; height: auto; filter: drop-shadow(0 12px 8px rgb(24 12 4 / 22%)); }
  .gallery span {
    display: flex; align-items: center; justify-content: space-between; gap: 4px;
    margin-top: 12px; padding-top: 14px; border-top: 1px solid var(--loidolt-border);
    font-size: clamp(17px, 1.7vw, 22px); letter-spacing: -.025em; font-weight: 550;
  }
  .gallery small { display: block; margin-top: 5px; font: 13px/1.5 var(--loidolt-font-utility); color: var(--loidolt-text-muted); }
  .gallery a:is(:hover, :focus-visible) span { color: var(--loidolt-text-accent); border-color: currentColor; }
  .studio-preview { margin: 36px 0 0; border-bottom: none; }
  .studio-preview summary { min-height: 44px; padding-bottom: 8px; }
  .studio-example img { display: block; width: 100%; height: auto; border: 1px solid var(--loidolt-border); border-radius: var(--loidolt-border-radius); }
  p { font-size: 15px; line-height: 1.75; color: var(--loidolt-text-muted); }
  .intro { max-width: 455px; font: 17px/1.6 var(--loidolt-font-utility); text-wrap: pretty; margin-bottom: 30px; }
  .primary-link { background: var(--loidolt-accent); color: var(--loidolt-on-accent); min-height: 50px; padding: 15px 24px; border-radius: var(--loidolt-border-radius); font-size: 15px; font-weight: 600; }
  @media (hover: hover) {
    .primary-link:hover { background: var(--loidolt-accent-hover); color: var(--loidolt-on-accent); }
  }
  p a:not(.secondary-link) { color: var(--loidolt-text-accent); text-underline-offset: 3px; }
  figcaption { text-align: center; font: 11px var(--loidolt-font-utility); color: var(--loidolt-text-muted); margin-top: 20px; }
  .section { padding: 56px 0; border-top: 1px solid var(--loidolt-border); }
  .section-heading .eyebrow, .section-intro .eyebrow { margin-bottom: 14px; }
  h2 { font-size: clamp(28px, 3vw, 40px); line-height: 1.2; letter-spacing: -.035em; font-weight: 550; margin-bottom: 26px; }
  h3 { font-size: 19px; font-weight: 550; line-height: 1.3; margin-bottom: 12px; }
  .section-intro { display: flex; gap: 16px; align-items: center; justify-content: space-between; margin-bottom: 30px; }
  .section-intro h2 { margin-bottom: 10px; }
  .section-intro p { margin: 0; }
  .section-intro a { flex-shrink: 0; }
  .starter-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 20px; }
  .starter-card {
    --pad: clamp(14px, 1.9vw, 28px);
    display: flex; flex-direction: column; padding: 0 var(--pad) 10px; border: 1px solid var(--loidolt-border);
    background: var(--loidolt-surface); border-radius: 6px;
  }
  .starter-art {
    position: relative; isolation: isolate; display: grid; place-items: center; margin: 0 calc(-1 * var(--pad)) 22px;
    padding-block: 14px; border-bottom: 1px solid var(--loidolt-border);
    background: radial-gradient(ellipse at 50% 100%, rgb(192 140 88 / 10%), transparent 78%);
  }
  .starter-art::before {
    content: ""; position: absolute; inset: 0; z-index: -1; opacity: .22;
    background: radial-gradient(var(--loidolt-text-muted) .75px, transparent 1px) center / 14px 14px;
  }
  .starter-art span { position: absolute; top: 16px; left: 16px; color: var(--loidolt-text-muted); font: 12px var(--loidolt-font-mono); }
  .starter-art img { width: 78%; height: auto; filter: drop-shadow(0 10px 6px rgb(24 12 4 / 20%)); }
  .starter-card h3 { font-size: clamp(20px, 1.8vw, 25px); letter-spacing: -.025em; margin-bottom: 6px; }
  .starter-card .card-detail { font: 12px/1.5 var(--loidolt-font-mono); color: var(--loidolt-text-accent); margin-bottom: 14px; }
  .starter-card p { line-height: 1.55; margin-bottom: 24px; }
  .starter-card .primary-link {
    margin-top: auto; justify-content: space-between; background: transparent; color: var(--loidolt-text);
    border: 1px solid var(--loidolt-border-control); padding: 10px 16px; font-size: 14px;
  }
  .starter-card .primary-link:hover, .starter-card .primary-link:focus-visible { background: var(--loidolt-accent); border-color: transparent; color: var(--loidolt-on-accent); }
  .starter-card .secondary-link { text-align: center; font-size: 12px; }
  @media (prefers-reduced-motion: no-preference) {
    .starter-art img, .gallery img, .primary-link :global(svg) { transition: transform .26s ease-out; }
    .primary-link:hover :global(svg) { transform: translateX(4px); }
    .starter-card:is(:hover, :focus-within) img, .gallery a:is(:hover, :focus-visible) img { transform: translateY(-4px) scale(1.04); }
  }
  .section-art { max-width: 430px; margin: 22px auto 0; }
  .section-art figcaption { font: 12px/1.5 var(--loidolt-font-mono); margin-top: 10px; }
  @media (min-width: 801px) {
    .guide-feature .section-heading { order: 1; }
  }
  .process, .guide-feature, .details-section, .open-source { display: grid; grid-template-columns: 0.9fr 1.1fr; gap: 80px; }
  .source-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 24px; margin-top: 24px; }
  .source-actions .support-link { flex-shrink: 1; }
  .steps { list-style: none; padding: 0; margin: 0; }
  .steps li { display: flex; gap: 24px; }
  .steps li + li { margin-top: 22px; }
  .step-number { padding-top: 5px; }
  .steps p { margin-bottom: 0; }
  details { margin: 20px 0 30px; border-block: 1px solid var(--loidolt-border); }
  summary { padding: 16px 0; cursor: pointer; font-size: 13px; }
  .source-list { padding: 0 0 8px; list-style: none; }
  .source-list li { padding: 10px 0; }
  .source-list a { font-size: 13px; color: var(--loidolt-text-accent); text-underline-offset: 3px; }
  .source-list small { display: block; font-size: 12px; line-height: 1.6; color: var(--loidolt-text-muted); margin-top: 4px; }
  .data-note { border-left: 2px solid var(--loidolt-border); padding-left: 18px; margin-top: 24px; font-size: 13px; }
  .support { display: flex; align-items: center; gap: 50px; justify-content: space-between; padding: 36px; background: var(--loidolt-surface); border: 1px solid var(--loidolt-border); border-radius: var(--loidolt-border-radius); margin: 0 0 56px; }
  .support .eyebrow { margin-bottom: 12px; }
  .support h2 { margin-bottom: 14px; }
  .support p:last-child { max-width: 650px; margin: 0; }
  .support-link { flex-shrink: 0; border: 1px solid var(--loidolt-border); padding: 14px 18px; color: var(--loidolt-text); font-size: 13px; border-radius: var(--loidolt-border-radius); }
  @media (min-width: 801px) and (max-width: 1010px) {
    main { width: 92%; }
    .hero-actions { gap: 10px; }
    .hero-actions .primary-link { font-size: 14px; padding: 12px 15px; gap: 12px; min-height: 48px; }
    .hero-actions .secondary-link { font-size: 13px; }
    .intro { font-size: 16px; }
    .starter-grid { gap: 12px; }
    .starter-card .primary-link { font-size: 12px; padding-inline: 10px; }
  }
  @media (max-width: 800px) {
    main { width: min(580px, calc(100% - 40px)); }
    .hero { grid-template-columns: 1fr; gap: 14px; padding: 28px 0 38px; }
    .hero::before, .hero::after { inset: 52% -40% 4%; }
    .hero-copy { text-align: center; padding-bottom: 0; }
    .hero .eyebrow { justify-content: center; margin-bottom: 16px; font-size: 11px; }
    .hero .eyebrow::before { display: none; }
    h1 { font-size: clamp(33px, 10vw, 57px); margin-bottom: 18px; }
    .hero-actions { justify-content: center; gap: 4px 18px; }
    .hero-actions .primary-link { min-height: 48px; padding: 12px 18px; font-size: 15px; gap: 10px; }
    .hero-actions .secondary-link { font-size: 14px; gap: 5px; }
    .intro { font-size: 16px; line-height: 1.5; margin: 0 auto 20px; }
    .cta-note { margin-top: 10px; font-size: 12px; }
    .section-intro { display: block; margin-bottom: 12px; }
    .starter-card { --pad: 22px; }
    .gallery { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 26px 5%; }
    .gallery span { margin-top: 6px; padding-top: 10px; font-size: clamp(14px, 3.85vw, 18px); }
    .gallery small { font-size: 12px; }
    .starter-art img { max-width: 285px; }
    .starter-grid, .process, .guide-feature, .details-section, .open-source { grid-template-columns: 1fr; gap: 24px; }
    .section { padding: 36px 0; }
    .section-art { max-width: 340px; margin-top: 24px; }
    .support { flex-direction: column; align-items: flex-start; gap: 24px; padding: 24px; margin-bottom: 36px; }
    .start-panel { flex-direction: column; align-items: flex-start; padding: 28px 24px; gap: 24px; }
    .start-panel .primary-link { width: 100%; }
  }
  @media (max-width: 367px) {
    .gallery :global(svg) { display: none; }
    .hero-actions .primary-link { width: 100%; }
    .cta-note { margin-top: 0; }
  }
</style>
