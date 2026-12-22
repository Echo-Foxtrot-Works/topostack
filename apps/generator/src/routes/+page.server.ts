import { EXAMPLES } from "$lib/site/examples";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = () => ({
  examples: EXAMPLES.map(({ slug, place, region }) => ({ slug, place, region })),
});
