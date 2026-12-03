import { SITE_ORIGIN } from "$lib/site/seo";
export const prerender = true;

// Content signals (https://contentsignals.org/) say how crawlers may use what
// they fetch: search indexing and answering questions in AI tools are welcome,
// training models is not. They state a preference; they block nothing.
const CONTENT_SIGNAL = "Content-Signal: search=yes, ai-input=yes, ai-train=no";
const SIGNAL_NOTE = "# Content-Signal: search=yes allows search indexing and links; ai-input=yes allows using pages to answer questions in AI tools; ai-train=no asks that pages not be used to train or fine-tune AI models.";

// Only production is for crawlers. Development and Atomm builds are noindex too,
// but Google still fetched about two thousand dev pages a quarter just to read
// that; disallowing them stops the fetches without changing what is indexed.
const DISALLOW_ALL = "User-agent: *\nDisallow: /\n";

export function GET(): Response {
  const body = import.meta.env.VITE_SITE_ENV === "production"
    ? "User-agent: *\nAllow: /\n" + CONTENT_SIGNAL + "\n\nSitemap: " + SITE_ORIGIN + "/sitemap.xml\n\n" + SIGNAL_NOTE + "\n"
    : DISALLOW_ALL;
  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8" } });
}
