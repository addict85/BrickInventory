/** One entry an import row wrote: a booking (`acquisitionId` and `quantity`), a created row, or the
 * state an overwrite replaced (`previous`). */
export interface JournalEntry {
  owner: number;
  item: Record<string, string | number>;
  acquisitionId?: number | null;
  quantity?: number | null;
  created: boolean;
  /** The row of the file, for an import that continues after an interruption (ImportRun). */
  row?: number;
  previous?: Record<string, unknown> | null;
}

/** The transaction's access as far as the journal needs it; infra names no database module. */
export interface JournalWriter {
  run(sql: string, params?: unknown[]): Promise<unknown>;
}

/** Handed down by the import job (src/collection): the areas that write the rows do not own the journal.
 * `db` is the row's transaction, so a write without its journal entry cannot remain. */
export type ImportJournal = (db: JournalWriter, e: JournalEntry) => Promise<unknown>;

/** An import whose rows add up: after an interruption it continues behind the rows its journal names, because
 * booking one of them again would double it. */
export interface ImportRun {
  journal: ImportJournal;
  /** What earlier attempts wrote: the row of the file, and whether it created its item. */
  written: ReadonlyMap<number, boolean>;
  /** Between two rows; throws when the process ends, so that the next one continues here. */
  checkpoint(): void;
}

/** The journal for one row of the run. */
export const journalForRow = (run: ImportRun | undefined, row: number): ImportJournal | undefined =>
  run && ((db, e) => run.journal(db, { ...e, row }));
