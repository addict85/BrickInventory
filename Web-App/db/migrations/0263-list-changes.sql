-- The app keeps the set and minifigure lists offline and asks only for what changed since its last fetch
-- (GET /api/v2/sets/changes, /minifigs/changes). Those lists are assembled from many tables at read time, so
-- no row carries a stamp: triggers note the list KEY (set number, minifigure number) that a write touched,
-- and the feed reads those keys again through the list's own query. A transaction id, as for the parts list.

-- Writes of one account's inventory. key '*': too many keys in one statement, the account's list starts over.
CREATE TABLE list_changes (
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  area text NOT NULL CHECK (area IN ('sets', 'figs')),
  key text NOT NULL,
  changed_xid bigint NOT NULL,
  PRIMARY KEY (user_id, area, key)
);
CREATE INDEX idx_list_changes_changed ON list_changes (user_id, area, changed_xid);

ALTER TABLE list_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE list_changes FORCE ROW LEVEL SECURITY;
CREATE POLICY database_owner ON list_changes TO pg_database_owner USING (true) WITH CHECK (true);
CREATE POLICY row_security ON list_changes
  USING (user_id = ANY ((SELECT row_security_accounts())::integer[]))
  WITH CHECK (user_id = ANY ((SELECT row_security_accounts())::integer[]));

-- Catalog, prices and rates belong to no account: one row per key instead of one per holder, and the web
-- process that writes prices needs no row security to note them. key '*': every scope starts over.
CREATE TABLE list_changes_global (
  area text NOT NULL CHECK (area IN ('sets', 'figs')),
  key text NOT NULL,
  changed_xid bigint NOT NULL,
  PRIMARY KEY (area, key)
);
CREATE INDEX idx_list_changes_global_changed ON list_changes_global (area, changed_xid);

-- Every function names its search_path: the triggers also fire inside SECURITY DEFINER functions whose
-- path is pg_catalog, pg_temp only, and would not find these functions and tables there.

-- Above this many keys per statement a single '*' is cheaper for writer and reader than the keys
-- (an import, a price run, a catalog load); the client then fetches the list whole once.
CREATE FUNCTION list_changes_note(p_area text, p_users integer[], p_keys text[]) RETURNS void
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  xid bigint := pg_current_xact_id()::text::bigint;
  many boolean;
BEGIN
  IF p_users IS NULL THEN RETURN; END IF;
  many := (SELECT count(DISTINCT (c.u, c.k)) FROM unnest(p_users, p_keys) c(u, k)) > 1000;
  -- Sorted, so two writers upserting overlapping keys lock them in the same order and cannot deadlock.
  INSERT INTO list_changes (user_id, area, key, changed_xid)
  SELECT DISTINCT c.u, p_area, CASE WHEN many THEN '*' ELSE c.k END, xid
    FROM unnest(p_users, p_keys) c(u, k)
   WHERE c.u IS NOT NULL AND c.k IS NOT NULL AND c.u IN (SELECT id FROM users)
   ORDER BY 1, 3
  ON CONFLICT (user_id, area, key) DO UPDATE SET changed_xid = EXCLUDED.changed_xid;
END $$;

CREATE FUNCTION list_changes_note_global(p_area text, p_keys text[]) RETURNS void
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  xid bigint := pg_current_xact_id()::text::bigint;
BEGIN
  IF p_keys IS NULL THEN RETURN; END IF;
  IF (SELECT count(DISTINCT k) FROM unnest(p_keys) k) > 1000 THEN
    p_keys := ARRAY['*'];
  END IF;
  INSERT INTO list_changes_global (area, key, changed_xid)
  SELECT DISTINCT p_area, k, xid FROM unnest(p_keys) k WHERE k IS NOT NULL ORDER BY 2
  ON CONFLICT (area, key) DO UPDATE SET changed_xid = EXCLUDED.changed_xid;
END $$;

-- The rows a statement touched, old and new: an update that moves a key changes both lists' rows.
CREATE FUNCTION list_changes_rows(op text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE op WHEN 'INSERT' THEN 'SELECT * FROM neu'
                 WHEN 'DELETE' THEN 'SELECT * FROM alt'
                 ELSE 'SELECT * FROM neu UNION ALL SELECT * FROM alt' END
$$;

-- An account table: TG_ARGV[0] the list, TG_ARGV[1] the key as an expression over the row `r`.
CREATE FUNCTION list_changes_account() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  users integer[];
  keys text[];
BEGIN
  EXECUTE format('SELECT array_agg(r.user_id), array_agg((%s)::text) FROM (%s) r', TG_ARGV[1], list_changes_rows(TG_OP))
     INTO users, keys;
  PERFORM list_changes_note(TG_ARGV[0], users, keys);
  RETURN NULL;
END $$;

-- A set's row or purchases: the set's tile, and the quantity and date of every minifigure that came with it.
CREATE FUNCTION list_changes_set_holding() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  users integer[];
  keys text[];
  fig_users integer[];
  fig_keys text[];
BEGIN
  EXECUTE format('SELECT array_agg(r.user_id), array_agg(r.set_number) FROM (%s) r', list_changes_rows(TG_OP))
     INTO users, keys;
  PERFORM list_changes_note('sets', users, keys);
  SELECT array_agg(m.user_id), array_agg(LOWER(TRIM(m.fig_number))) INTO fig_users, fig_keys
    FROM minifigs m JOIN unnest(users, keys) c(u, k) ON m.user_id = c.u AND m.set_number = c.k
   WHERE m.source = 'set';
  PERFORM list_changes_note('figs', fig_users, fig_keys);
  RETURN NULL;
END $$;

-- A renamed location shows in the row of every set and minifigure stored there.
CREATE FUNCTION list_changes_location() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  users integer[];
  keys text[];
BEGIN
  SELECT array_agg(s.user_id), array_agg(s.set_number) INTO users, keys
    FROM sets s JOIN neu n ON s.user_id = n.user_id AND s.storage_id = n.id
    JOIN alt o ON o.id = n.id
   WHERE o.name IS DISTINCT FROM n.name;
  PERFORM list_changes_note('sets', users, keys);
  SELECT array_agg(m.user_id), array_agg(LOWER(TRIM(m.fig_number))) INTO users, keys
    FROM minifigs m JOIN neu n ON m.user_id = n.user_id AND m.storage_id = n.id
    JOIN alt o ON o.id = n.id
   WHERE o.name IS DISTINCT FROM n.name;
  PERFORM list_changes_note('figs', users, keys);
  RETURN NULL;
END $$;

-- The account currency prices every purchase and market value of the set list.
CREATE FUNCTION list_changes_currency() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  users integer[];
BEGIN
  EXECUTE format('SELECT array_agg(r.user_id) FROM (%s) r WHERE r.key = ''currency''', list_changes_rows(TG_OP))
     INTO users;
  IF users IS NOT NULL THEN
    PERFORM list_changes_note('sets', users, array_fill('*'::text, ARRAY[cardinality(users)]));
  END IF;
  RETURN NULL;
END $$;

-- A table without an account: TG_ARGV[0] the list, TG_ARGV[1] the key as an expression over `r`.
CREATE FUNCTION list_changes_catalog() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  keys text[];
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    keys := ARRAY['*'];
  ELSE
    EXECUTE format('SELECT array_agg((%s)::text) FROM (%s) r', TG_ARGV[1], list_changes_rows(TG_OP)) INTO keys;
  END IF;
  PERFORM list_changes_note_global(TG_ARGV[0], keys);
  RETURN NULL;
END $$;

DO $$
DECLARE
  t record;
BEGIN
  FOR t IN SELECT * FROM (VALUES
      ('instructions', 'list_changes_account', 'sets', 'r.set_number'),
      ('minifigs', 'list_changes_account', 'figs', 'LOWER(TRIM(r.fig_number))'),
      ('minifig_acquisitions', 'list_changes_account', 'figs', 'LOWER(TRIM(r.fig_number))'),
      ('minifig_custom', 'list_changes_account', 'figs', 'LOWER(TRIM(r.fig_number))'),
      ('sets', 'list_changes_set_holding', NULL, NULL),
      ('set_acquisitions', 'list_changes_set_holding', NULL, NULL),
      ('user_settings', 'list_changes_currency', NULL, NULL),
      ('rb_sets', 'list_changes_catalog', 'sets', 'r.set_num'),
      ('rb_themes', 'list_changes_catalog', 'sets', '''*'''),
      ('set_catalog', 'list_changes_catalog', 'sets', 'r.set_number'),
      ('set_minifigs', 'list_changes_catalog', 'sets', 'r.set_number'),
      ('set_minifigs', 'list_changes_catalog', 'figs', 'LOWER(TRIM(r.fig_number))'),
      ('shared_instructions', 'list_changes_catalog', 'sets', 'r.set_number'),
      ('price_cache', 'list_changes_catalog', 'sets', 'r.set_number'),
      ('price_history', 'list_changes_catalog', 'sets', 'r.set_number'),
      ('exchange_rates', 'list_changes_catalog', 'sets', '''*'''),
      ('minifigs_catalog', 'list_changes_catalog', 'figs', 'LOWER(TRIM(r.fig_number))')
    ) AS v(tbl, fn, area, key) LOOP
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT ON %I REFERENCING NEW TABLE AS neu
                    FOR EACH STATEMENT EXECUTE FUNCTION %I(%L, %L)',
                   'trg_list_changes_ins_' || coalesce(t.area, 'x'), t.tbl, t.fn, t.area, t.key);
    EXECUTE format('CREATE TRIGGER %I AFTER UPDATE ON %I REFERENCING OLD TABLE AS alt NEW TABLE AS neu
                    FOR EACH STATEMENT EXECUTE FUNCTION %I(%L, %L)',
                   'trg_list_changes_upd_' || coalesce(t.area, 'x'), t.tbl, t.fn, t.area, t.key);
    EXECUTE format('CREATE TRIGGER %I AFTER DELETE ON %I REFERENCING OLD TABLE AS alt
                    FOR EACH STATEMENT EXECUTE FUNCTION %I(%L, %L)',
                   'trg_list_changes_del_' || coalesce(t.area, 'x'), t.tbl, t.fn, t.area, t.key);
    IF t.fn = 'list_changes_catalog' THEN
      EXECUTE format('CREATE TRIGGER %I AFTER TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION %I(%L, %L)',
                     'trg_list_changes_trunc_' || t.area, t.tbl, t.fn, t.area, t.key);
    END IF;
  END LOOP;
END $$;

CREATE TRIGGER trg_list_changes_location AFTER UPDATE ON storage_locations
  REFERENCING OLD TABLE AS alt NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION list_changes_location();

-- A price or catalog row written by the web process notes its key (trigger with the writer's rights): until
-- the next app-role.sh run the web system role, found by its comment as in 0212, gets what WEB_TABLES gives it.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT ro.rolname FROM pg_roles ro
            WHERE NOT ro.rolsuper AND shobj_description(ro.oid, 'pg_authid') = 'BrickInventory: Web-Systemrolle' LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.list_changes_global TO %I', r.rolname);
  END LOOP;
END $$;
