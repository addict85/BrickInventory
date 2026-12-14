import type { CatalogSyncContext } from './context';

const tag = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** In the format of the former table so that the UI stays the same; the names from the catalog. */
async function bricksetList(k: CatalogSyncContext) {
  const waiting = await k.externalSources.brickset.waiting();
  const names = new Map(
    (await k.imageState.setNames([...new Set(waiting.map(w => w.set_number))])).map(row => [row.set_num, row.name]),
  );
  return waiting.map(w => ({
    set_number: w.set_number,
    name: names.get(w.set_number) ?? null,
    attempts: w.attempt,
    retry_after: tag(new Date(w.due_at)),
    last_error: w.error,
    created_at: w.created,
  }));
}

export { bricksetList };
