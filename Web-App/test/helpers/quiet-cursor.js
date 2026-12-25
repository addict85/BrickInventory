/**
 * A change cursor nothing older holds back. The horizon is cluster-wide: another suite's open transaction keeps
 * a cursor before the writes of a test, and they come again (at least once, by design). `take` reads a fresh
 * cursor until nothing comes after it; if the wait runs out, `holder` names who still holds it.
 * @param {any} db
 * @param {() => Promise<string>} take
 * @param {(cursor: string) => Promise<boolean>} isQuiet
 * @param {number} ms
 */
async function quietCursor(db, take, isQuiet, ms) {
  let cursor = await take();
  for (const until = Date.now() + ms; !(await isQuiet(cursor)); cursor = await take()) {
    if (Date.now() > until) {
      const open = await db.all(`SELECT datname, application_name, state, now() - xact_start AS open_for,
        left(query, 160) AS query FROM pg_stat_activity WHERE backend_xid IS NOT NULL ORDER BY xact_start LIMIT 3`);
      return { cursor, holder: `older transactions still open: ${JSON.stringify(open)}` };
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  return { cursor, holder: '' };
}

module.exports = { quietCursor };
