-- A CSV import of parts or minifigures that a restart interrupts continues behind the rows its journal names;
-- until now it began again and added the rows before the interruption once more. Unique per run: an old
-- process that still writes a row while the new one books it loses. NULL for the imports whose rows do not add up.
ALTER TABLE import_journal ADD COLUMN row_no integer;
CREATE UNIQUE INDEX import_journal_row ON import_journal (user_id, run_id, row_no);
