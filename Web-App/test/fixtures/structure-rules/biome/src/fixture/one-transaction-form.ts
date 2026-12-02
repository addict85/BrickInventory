declare const db: { transaction(work: unknown): Promise<void> };
declare const work: unknown;
export const run = () => db.transaction(work);
