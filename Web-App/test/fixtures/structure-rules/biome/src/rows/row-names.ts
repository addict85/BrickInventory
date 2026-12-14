import { z } from 'zod';

export const Id = z.number();
export const ids = (rows: { id: number }[]) => rows.map(z => z.id);
