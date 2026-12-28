-- The price counter of the set valuation has no reader: list_changes_global names the changed sets instead,
-- since a version that is already released. Every statement writing a price still counted here.
DROP TRIGGER IF EXISTS trg_bump_valuation_price ON price_cache;
DROP TRIGGER IF EXISTS trg_bump_valuation_price ON price_history;
DROP TRIGGER IF EXISTS trg_bump_valuation_price ON exchange_rates;
DROP FUNCTION IF EXISTS bump_valuation_price_state();
DROP TABLE IF EXISTS valuation_price_state;
