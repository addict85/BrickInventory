-- Every statement on price_cache, price_history and exchange_rates raised one shared row: concurrent price
-- writers waited for each other's COMMIT on its row lock. Sixteen rows, one per backend (pg_backend_pid()
-- % 16), take the contention apart; a backend only ever locks its own row, so no two bumps deadlock.
-- Readers sum the rows: the sum is as snapshot-consistent as the single value was, and starts where it stood,
-- so a stored valuation stays valid across this migration.
ALTER TABLE valuation_price_state DROP CONSTRAINT valuation_price_state_id_check;
ALTER TABLE valuation_price_state ALTER COLUMN id DROP DEFAULT;
ALTER TABLE valuation_price_state RENAME COLUMN id TO shard;
ALTER TABLE valuation_price_state ADD CONSTRAINT valuation_price_state_shard_check CHECK (shard BETWEEN 0 AND 15);
INSERT INTO valuation_price_state (shard, v) SELECT g, 0 FROM generate_series(0, 15) AS g ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION bump_valuation_price_state() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE valuation_price_state SET v = v + 1 WHERE shard = pg_backend_pid() % 16;
  RETURN NULL;
END $$;
