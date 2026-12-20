/** Rows of a large read in batches through a server-side cursor: the result never lies whole in memory,
 * neither in pg nor in the process. A cursor lives only inside a transaction, so the caller holds one. */
import type { DbInterface } from './types';

let cursors = 0;

/** The cursor is declared on the first pull and closed when the consumer stops, also on an early return
 * or an error, so a long transaction does not keep a portal open. */
export async function* cursorBatches<T>(
  db: DbInterface,
  sql: string,
  params: unknown[],
  size = 1000,
): AsyncGenerator<T[], void, undefined> {
  cursors = (cursors + 1) % 1_000_000;
  const name = `batch_cursor_${cursors}`;
  await db.run(`DECLARE ${name} NO SCROLL CURSOR FOR ${sql}`, params);
  try {
    for (;;) {
      const rows = await db.all<T>(`FETCH FORWARD ${size} FROM ${name}`);
      if (rows.length) yield rows;
      if (rows.length < size) return;
    }
  } finally {
    await db.run(`CLOSE ${name}`);
  }
}
