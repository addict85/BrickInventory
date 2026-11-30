/**
 * After a bulk insert: refresh planner statistics and GIN pending lists.
 */
import { log } from '../src/infra/log';

/** VACUUM takes no parameters, the name is inserted into the SQL — hence
 * checked, even though today every caller has it from its own source. */
const NAME_ALLOWED = /^[a-z_][a-z0-9_]*$/;

/** `runFrom` must not run inside a transaction: VACUUM fails there.
 * true if the maintenance completed. */
export async function maintainTable(runFrom: (sql: string) => Promise<unknown>, table: string): Promise<boolean> {
  if (!NAME_ALLOWED.test(table)) {
    log.error(`[maintenance] "${table}" is not a plain table name — nothing done.`);
    return false;
  }
  try {
    await runFrom(`VACUUM (ANALYZE) ${table}`);
    return true;
  } catch (e) {
    log.warn(
      `[maintenance] VACUUM (ANALYZE) ${table} not possible (${(e as Error)?.message || e}) — ` +
        `searches on this table are slower until the next automatic vacuum.`,
    );
    return false;
  }
}
