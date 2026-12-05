-- A set keeps the number Rebrickable lists it under; the number LEGO or Brickset printed
-- (promotional sets: 5010881-1 is Rebrickable's 6671145-1) stays findable as an alias.
-- Catalog knowledge like rb_sets: shared by every account, no row security.
CREATE TABLE set_aliases (
  alias      TEXT PRIMARY KEY CHECK (alias ~ '-[0-9]+$'),
  set_number TEXT NOT NULL CHECK (set_number ~ '-[0-9]+$' AND set_number <> alias),
  source     TEXT NOT NULL CHECK (source IN ('brickset_item', 'rebrickable_search')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_set_aliases_set_number ON set_aliases (set_number);
CREATE INDEX idx_set_aliases_alias_trgm ON set_aliases USING gin (alias gin_trgm_ops);

-- The web system role only reaches the tables 0119 named; the household's set list searches
-- the aliases through it.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT ro.rolname FROM pg_roles ro
            WHERE ro.rolbypassrls AND NOT ro.rolsuper
              AND shobj_description(ro.oid, 'pg_authid') = 'BrickInventory: Web-Systemrolle' LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.set_aliases TO %I', r.rolname);
  END LOOP;
END $$;
