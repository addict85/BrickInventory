-- The valuation of every set of a scope, persisted (src/finances/calculation/valuationState.ts): the gallery
-- sorts by value in SQL and /pnl reads it instead of recomputing the whole collection per request. It is
-- valid while the two counters below match what it was built from.

-- Prices and exchange rates are shared by every account: one counter, raised per statement.
CREATE TABLE valuation_price_state (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  v bigint NOT NULL DEFAULT 0
);
INSERT INTO valuation_price_state (id, v) VALUES (1, 0) ON CONFLICT DO NOTHING;

CREATE FUNCTION bump_valuation_price_state() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE valuation_price_state SET v = v + 1 WHERE id = 1;
  RETURN NULL;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['price_cache', 'price_history', 'exchange_rates'] LOOP
    EXECUTE format('CREATE TRIGGER trg_bump_valuation_price AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON %I
                    FOR EACH STATEMENT EXECUTE FUNCTION bump_valuation_price_state()', t);
  END LOOP;
END $$;

-- An account's sets and purchases: unlike parts_version_user every column counts (price, condition,
-- currency, estimate all change the value).
CREATE TABLE valuation_version_user (
  user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  v bigint NOT NULL DEFAULT 0
);

CREATE FUNCTION bump_valuation_version_ins() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO valuation_version_user (user_id, v)
  SELECT DISTINCT user_id, 1 FROM neu WHERE user_id IS NOT NULL AND user_id IN (SELECT id FROM users)
  ON CONFLICT (user_id) DO UPDATE SET v = valuation_version_user.v + 1;
  RETURN NULL;
END $$;

CREATE FUNCTION bump_valuation_version_del() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO valuation_version_user (user_id, v)
  SELECT DISTINCT user_id, 1 FROM alt WHERE user_id IS NOT NULL AND user_id IN (SELECT id FROM users)
  ON CONFLICT (user_id) DO UPDATE SET v = valuation_version_user.v + 1;
  RETURN NULL;
END $$;

CREATE FUNCTION bump_valuation_version_upd() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO valuation_version_user (user_id, v)
  SELECT DISTINCT user_id, 1 FROM (SELECT user_id FROM alt UNION SELECT user_id FROM neu) x
   WHERE user_id IS NOT NULL AND user_id IN (SELECT id FROM users)
  ON CONFLICT (user_id) DO UPDATE SET v = valuation_version_user.v + 1;
  RETURN NULL;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sets', 'set_acquisitions'] LOOP
    EXECUTE format('CREATE TRIGGER trg_bump_valuation_version_ins AFTER INSERT ON %I
                    REFERENCING NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION bump_valuation_version_ins()', t);
    EXECUTE format('CREATE TRIGGER trg_bump_valuation_version_upd AFTER UPDATE ON %I
                    REFERENCING OLD TABLE AS alt NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION bump_valuation_version_upd()', t);
    EXECUTE format('CREATE TRIGGER trg_bump_valuation_version_del AFTER DELETE ON %I
                    REFERENCING OLD TABLE AS alt FOR EACH STATEMENT EXECUTE FUNCTION bump_valuation_version_del()', t);
  END LOOP;
END $$;

-- One valuation per viewer (whose currency applies) and scope (the accounts and the currency).
CREATE TABLE set_valuation_state (
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope text NOT NULL,
  built_from text NOT NULL,
  built_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, scope)
);

-- Tile numbers as columns (ORDER BY and keyset), the rest of the set's valuation for /pnl as JSON.
CREATE TABLE set_valuation (
  user_id integer NOT NULL,
  scope text NOT NULL,
  set_number text NOT NULL,
  tile_price numeric,
  tile_pnl_pct numeric,
  tile_source text,
  tile_value_total numeric,
  valued jsonb NOT NULL,
  PRIMARY KEY (user_id, scope, set_number),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id, scope) REFERENCES set_valuation_state (user_id, scope) ON DELETE CASCADE
);
CREATE INDEX idx_set_valuation_value ON set_valuation (user_id, scope, tile_value_total);
CREATE INDEX idx_set_valuation_pnl ON set_valuation (user_id, scope, tile_pnl_pct);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['valuation_version_user', 'set_valuation_state', 'set_valuation'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY database_owner ON %I TO pg_database_owner USING (true) WITH CHECK (true)', t);
    EXECUTE format('CREATE POLICY row_security ON %I
                    USING (user_id = ANY ((SELECT row_security_accounts())::integer[]))
                    WITH CHECK (user_id = ANY ((SELECT row_security_accounts())::integer[]))', t);
  END LOOP;
END $$;

-- A price written by the web process bumps the counter (trigger with the writer's rights): until the next
-- app-role.sh run the web system role, found by its comment as in 0145, gets what WEB_TABLES gives it there.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT ro.rolname FROM pg_roles ro
            WHERE NOT ro.rolsuper AND shobj_description(ro.oid, 'pg_authid') = 'BrickInventory: Web-Systemrolle' LOOP
    EXECUTE format('GRANT SELECT, UPDATE ON public.valuation_price_state TO %I', r.rolname);
  END LOOP;
END $$;
