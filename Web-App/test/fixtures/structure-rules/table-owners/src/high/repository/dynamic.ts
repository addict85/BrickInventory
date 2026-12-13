// A write whose table comes from a variable.
export const dynamic = (table: string) => `INSERT INTO ${table} (id) VALUES (1)`;
