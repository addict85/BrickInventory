import type { DbInterface } from '../../../db/database';

export type JournalRow = {
  set_number: string;
  acquisition_id: number;
  quantity: number;
  set_created: boolean;
};

/** In the booking's transaction: a purchase without its journal row could not be taken back. */
export function journalBooking(
  db: DbInterface,
  userId: number,
  run: string,
  e: { setNumber: string; acquisitionId: number; quantity: number; setCreated: boolean },
) {
  return db.run(
    `INSERT INTO set_import_journal (user_id, run_id, set_number, acquisition_id, quantity, set_created)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [userId, run, e.setNumber, e.acquisitionId, e.quantity, e.setCreated],
  );
}

/** The run's bookings, oldest first; only those written after `since`. */
/** Holds the run until the end: a second undo at the same time then finds none. */
export function journalOfRun(db: DbInterface, userId: number, run: string, since: Date) {
  return db.all<JournalRow>(
    `SELECT set_number, acquisition_id, quantity, set_created FROM set_import_journal
      WHERE user_id = $1 AND run_id = $2 AND created_at >= $3 ORDER BY id FOR UPDATE`,
    [userId, run, since],
  );
}

/** Undone, or too old to undo: the rows say nothing any more. */
export function forgetJournal(db: DbInterface, userId: number, o: { run?: string; before?: Date }) {
  return db.run(
    `DELETE FROM set_import_journal
      WHERE user_id = $1 AND (run_id = $2 OR created_at < $3)`,
    [userId, o.run ?? null, o.before ?? null],
  );
}
