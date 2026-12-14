// A read port may read its own table for the areas above.
export const lowRows = () => `(SELECT id FROM low_rows)`;
