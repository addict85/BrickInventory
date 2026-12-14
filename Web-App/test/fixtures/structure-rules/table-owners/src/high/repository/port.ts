// The read through the owner's port passes.
import { lowRows } from '../../low/readPort';
export const viaPort = `SELECT l.id FROM ${lowRows()} l`;
