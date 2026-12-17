-- What a CSV import run wrote, one row per booking: «Import rückgängig» takes back exactly these
-- quantities (an import tops up existing purchases of the same day, so a run is no set of rows).
-- No foreign key to the purchase: one deleted or edited since then is skipped, not blocked.
CREATE TABLE set_import_journal (
  id             BIGSERIAL PRIMARY KEY,
  user_id        INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  run_id         TEXT NOT NULL,
  set_number     TEXT NOT NULL,
  acquisition_id INTEGER NOT NULL,
  quantity       INTEGER NOT NULL CHECK (quantity > 0),
  set_created    BOOLEAN NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX set_import_journal_run ON set_import_journal (user_id, run_id);
ALTER TABLE set_import_journal ENABLE ROW LEVEL SECURITY;
CREATE POLICY row_security ON set_import_journal
  USING (user_id = ANY ((SELECT row_security_accounts())::integer[]))
  WITH CHECK (user_id = ANY ((SELECT row_security_accounts())::integer[]));
