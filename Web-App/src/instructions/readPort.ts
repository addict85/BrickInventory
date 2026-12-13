/** The instructions' published read port, for the administration above. */

/** Shared instructions (src/instructions): set_number, url. */
export const sharedInstructions = () => `(SELECT set_number, url FROM shared_instructions)`;
