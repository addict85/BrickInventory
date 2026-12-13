/** The images' published read port, for the administration above: what failed and what is still
 * wanted, as subqueries with fixed columns. */

/** Images known to be missing (src/images): cache_key, checked_at, reason. */
export const imageMisses = () => `(SELECT cache_key, checked_at, reason FROM image_misses)`;

/** Images still wanted (src/images): url, set_number. */
export const imageDemand = () => `(SELECT url, set_number FROM image_wanted)`;

// Tables that statements of higher areas join, as the name only: a subquery with a column list would
// collide with column grants (users; parts, minifigs and sets for the system web role). Renaming or
// splitting such a table happens here, and the importers show who reads it; columns: db/rows.ts.

/** image_misses (src/images). */
export const imageMissesTable = () => 'image_misses';
