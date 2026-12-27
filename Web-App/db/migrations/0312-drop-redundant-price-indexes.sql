-- migrate: without-transaction
-- Each of these starts with the columns of the table's unique index and is read by no query that one does not
-- answer as well; every price written paid for both, and the histories are the largest tables.
DROP INDEX CONCURRENTLY IF EXISTS idx_price_cache_lookup;
DROP INDEX CONCURRENTLY IF EXISTS idx_part_price_cache_lookup;
DROP INDEX CONCURRENTLY IF EXISTS idx_minifig_price_cache_lookup;
DROP INDEX CONCURRENTLY IF EXISTS idx_price_history_set;
DROP INDEX CONCURRENTLY IF EXISTS idx_part_price_history_lookup;
DROP INDEX CONCURRENTLY IF EXISTS idx_minifig_price_history_lookup;
