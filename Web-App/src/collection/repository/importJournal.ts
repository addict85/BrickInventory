import type { DbInterface } from '../../../db/database';
import { jobsTable } from '../../jobQueue/readPort';
import type { JournalEntry, JournalWriter } from '../../infra/importJournal';

export type JournalSource = 'parts_csv' | 'minifigs_csv' | 'wanted_csv' | 'alerts_csv';

export type JournalRow = {
  source: JournalSource;
  owner_id: number;
  item: Record<string, string | number>;
  acquisition_id: number | null;
  quantity: number | null;
  created: boolean;
  previous: Record<string, unknown> | null;
};

export function journalEntry(db: JournalWriter, userId: number, run: string, source: JournalSource, e: JournalEntry) {
  return db.run(
    `INSERT INTO import_journal (user_id, owner_id, run_id, source, item, acquisition_id, quantity, created, previous, row_no)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9::jsonb, $10)`,
    [
      userId,
      e.owner,
      run,
      source,
      JSON.stringify(e.item),
      e.acquisitionId ?? null,
      e.quantity ?? null,
      e.created,
      e.previous == null ? null : JSON.stringify(e.previous),
      e.row ?? null,
    ],
  );
}

/** The run's entries, oldest first; only those written after `since`. Locked, so two undos of the same run
 * cannot both take it back. */
export function journalOfRun(db: DbInterface, userId: number, run: string, since: Date) {
  return db.all<JournalRow>(
    `SELECT source, owner_id, item, acquisition_id, quantity, created, previous FROM import_journal
      WHERE user_id = $1 AND run_id = $2 AND created_at >= $3 ORDER BY id FOR UPDATE`,
    [userId, run, since],
  );
}

/** What earlier attempts of the run wrote; `row_no` is null for an entry of a version that did not count rows. */
export function rowsOfRun(db: DbInterface, userId: number, run: string) {
  return db.all<{ row_no: number | null; created: boolean }>(
    'SELECT row_no, created FROM import_journal WHERE user_id = $1 AND run_id = $2',
    [userId, run],
  );
}

/** A new run replaces the last one: only the newest import can be taken back. One that waits to continue keeps
 * its entries, or it would book its rows again. */
export function forgetOtherRuns(db: DbInterface, userId: number, run: string) {
  return db.run(
    `DELETE FROM import_journal j WHERE j.user_id = $1 AND j.run_id <> $2
        AND NOT EXISTS (SELECT 1 FROM ${jobsTable()} a
                         WHERE a.id::text = j.run_id AND a.user_id = $1 AND a.status IN ('pending', 'running'))`,
    [userId, run],
  );
}

export function forgetRun(db: DbInterface, userId: number, run: string) {
  return db.run('DELETE FROM import_journal WHERE user_id = $1 AND run_id = $2', [userId, run]);
}
