/** The instructions' published read port, for the administration above. */

/** Shared instructions (src/instructions): set_number, url. */
export const sharedInstructions = () => `(SELECT set_number, url FROM shared_instructions)`;

// Tables that statements of higher areas join, as the name only: a subquery with a column list would
// collide with column grants (users; parts, minifigs and sets for the system web role). Renaming or
// splitting such a table happens here, and the importers show who reads it; columns: db/rows.ts.

/** shared_instructions (src/instructions). */
export const sharedInstructionsTable = () => 'shared_instructions';
