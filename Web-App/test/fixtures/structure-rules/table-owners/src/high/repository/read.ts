// A direct read of a foreign table; the comment says UPDATE low_rows and must not count.
/* DELETE FROM low_rows */
const pattern = /'"`/;
export const read = `SELECT h.id FROM high_rows h JOIN low_rows l ON l.id = h.id ${pattern.source}`;
