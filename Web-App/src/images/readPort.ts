/** The images' published read port, for the administration above: what failed and what is still
 * wanted, as subqueries with fixed columns. */

/** Images known to be missing (src/images): cache_key, checked_at, reason. */
export const imageMisses = () => `(SELECT cache_key, checked_at, reason FROM image_misses)`;

/** Images still wanted (src/images): url, set_number. */
export const imageDemand = () => `(SELECT url, set_number FROM image_wanted)`;
