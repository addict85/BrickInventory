-- migrate: without-transaction
-- One price per item, service and UTC day. The new index stands before the old one goes, so no day can double.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS idx_price_history_source_day
  ON price_history (set_number, condition, currency_code, source, ((recorded_at AT TIME ZONE 'UTC')::date));
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS idx_part_price_history_source_day
  ON part_price_history (part_number, color_id, condition, currency_code, source, ((recorded_at AT TIME ZONE 'UTC')::date));
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS idx_minifig_price_history_source_day
  ON minifig_price_history (fig_number, condition, currency_code, source, ((recorded_at AT TIME ZONE 'UTC')::date));
DROP INDEX CONCURRENTLY IF EXISTS idx_price_history_day;
DROP INDEX CONCURRENTLY IF EXISTS idx_part_price_history_day;
DROP INDEX CONCURRENTLY IF EXISTS idx_minifig_price_history_day;
