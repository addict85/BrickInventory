/** One entry an import row wrote: a booking (`acquisitionId` and `quantity`), a created row, or the
 * state an overwrite replaced (`previous`). */
export interface JournalEntry {
  owner: number;
  item: Record<string, string | number>;
  acquisitionId?: number | null;
  quantity?: number | null;
  created: boolean;
  previous?: Record<string, unknown> | null;
}

/** The transaction's access as far as the journal needs it; infra names no database module. */
export interface JournalWriter {
  run(sql: string, params?: unknown[]): Promise<unknown>;
}

/** Handed down by the import job (src/collection): the areas that write the rows do not own the journal.
 * `db` is the row's transaction, so a write without its journal entry cannot remain. */
export type ImportJournal = (db: JournalWriter, e: JournalEntry) => Promise<unknown>;
