-- The parts search read three columns with ILIKE, which lowers every value anew: on a UTF-8 database that took
-- most of the time. No index helps under row security (0300), so the scan itself has to be cheap.
ALTER TABLE parts_summary ADD COLUMN search_text text GENERATED ALWAYS AS (
  lower(COALESCE(part_number, '') || E'\n' || COALESCE(part_name, '') || E'\n' || COALESCE(bl_part_number, ''))
) STORED;
