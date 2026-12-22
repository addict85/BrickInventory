-- migrate: without-transaction
-- The address is unique by its search value now; lower(email) over ciphertext would compare nothing.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS users_email_search ON users (email_search);
CREATE INDEX CONCURRENTLY IF NOT EXISTS users_new_email_search ON users (new_email_search) WHERE new_email_search IS NOT NULL;
DROP INDEX CONCURRENTLY IF EXISTS users_email_lower;
