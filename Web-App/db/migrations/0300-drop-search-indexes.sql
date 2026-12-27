-- migrate: without-transaction
-- ILIKE is not leakproof, so under row security the planner may not hand it to an index: the app's role never
-- used these, no system role searches these tables, and every write paid for them.
DROP INDEX CONCURRENTLY IF EXISTS idx_psum_name_trgm;
DROP INDEX CONCURRENTLY IF EXISTS idx_psum_number_trgm;
DROP INDEX CONCURRENTLY IF EXISTS idx_psum_blnumber_trgm;
DROP INDEX CONCURRENTLY IF EXISTS idx_parts_number_trgm;
