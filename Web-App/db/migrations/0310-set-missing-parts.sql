-- What an account lacks of one copy of an owned set, as reduced in the build list. Only the shortfall is
-- stored: the list itself comes from the catalogue, so a corrected parts list never fights stored amounts,
-- and a row the list no longer knows is merely unused. The rows hang on the set: they go to the trash,
-- to another account and away with it.
CREATE TABLE set_missing_parts (
  user_id    INTEGER NOT NULL CONSTRAINT set_missing_parts_user_id_fkey REFERENCES users (id) ON DELETE CASCADE,
  set_number TEXT NOT NULL CONSTRAINT set_missing_parts_set_number_with_version CHECK (set_number ~ '-[0-9]+$'),
  kind       TEXT NOT NULL CONSTRAINT set_missing_parts_kind CHECK (kind IN ('part', 'minifig')),
  number     TEXT NOT NULL CONSTRAINT set_missing_parts_number CHECK (length(number) BETWEEN 1 AND 64),
  color_id   INTEGER NOT NULL DEFAULT 0,
  quantity   INTEGER NOT NULL CONSTRAINT set_missing_parts_quantity CHECK (quantity BETWEEN 1 AND 100000),
  CONSTRAINT set_missing_parts_pkey PRIMARY KEY (user_id, set_number, kind, number, color_id),
  CONSTRAINT set_missing_parts_minifig_without_color CHECK (kind = 'part' OR color_id = 0),
  -- Deferred like the other rows below a set: a renumbering moves the set first, its rows afterwards.
  CONSTRAINT set_missing_parts_set_fk FOREIGN KEY (user_id, set_number) REFERENCES sets (user_id, set_number)
    ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE set_missing_parts ENABLE ROW LEVEL SECURITY;
ALTER TABLE set_missing_parts FORCE ROW LEVEL SECURITY;
CREATE POLICY database_owner ON set_missing_parts TO pg_database_owner USING (true) WITH CHECK (true);
CREATE POLICY row_security ON set_missing_parts
  USING (user_id = ANY ((SELECT row_security_accounts())::integer[]))
  WITH CHECK (user_id = ANY ((SELECT row_security_accounts())::integer[]));
