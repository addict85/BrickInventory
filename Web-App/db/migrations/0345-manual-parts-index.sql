-- migrate: without-transaction
-- The statistics, the finances and the list of manual parts look for the few rows a person recorded one by one.
-- Without this they read every set part of every account each time; the index holds only those few rows.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_parts_manual ON parts (user_id, part_number, color_id)
  WHERE source = 'manual';
