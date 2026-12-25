-- What a CSV import of parts, minifigures, wishlist or price alerts wrote, one row per touched entry:
-- «Rückgängig» takes back exactly these bookings and puts an overwritten alert back as it was.
-- `user_id` started the run, `owner_id` holds the row: a sub-account for the wishlist, which the import
-- reached through the household check, so row security on `user_id` covers it. No foreign key to the
-- purchase: one deleted or edited since then is skipped, not blocked.
CREATE TABLE import_journal (
  id             BIGSERIAL PRIMARY KEY,
  user_id        INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  owner_id       INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  run_id         TEXT NOT NULL,
  source         TEXT NOT NULL CONSTRAINT import_journal_source
                   CHECK (source IN ('parts_csv', 'minifigs_csv', 'wanted_csv', 'alerts_csv')),
  item           JSONB NOT NULL,
  acquisition_id INTEGER,
  quantity       INTEGER CONSTRAINT import_journal_quantity CHECK (quantity > 0),
  created        BOOLEAN NOT NULL,
  previous       JSONB,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX import_journal_run ON import_journal (user_id, run_id);
-- Deleting an account cascades over owner_id too: without an index every deletion would read the journal.
CREATE INDEX import_journal_owner ON import_journal (owner_id);
ALTER TABLE import_journal ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_journal FORCE ROW LEVEL SECURITY;
CREATE POLICY database_owner ON import_journal TO pg_database_owner USING (true) WITH CHECK (true);
CREATE POLICY row_security ON import_journal
  USING (user_id = ANY ((SELECT row_security_accounts())::integer[]))
  WITH CHECK (user_id = ANY ((SELECT row_security_accounts())::integer[]));
