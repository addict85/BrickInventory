-- The owner of a table passes row security unless it is forced. Forced, a role that owns a table by
-- accident (a restore under another name, an old installation where the runtime role still owns the
-- tables) meets the policies like every other role. The database owner (the migration role) keeps its
-- way through by an explicit policy: migrations and the SECURITY DEFINER functions it owns work across
-- accounts, and it could lift FORCE anyway; now the exception stands in pg_policies for all to see.
DO $$
DECLARE
  t record;
BEGIN
  FOR t IN SELECT c.oid::regclass AS name FROM pg_class c
            WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND c.relrowsecurity
              AND EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid) LOOP
    EXECUTE format('CREATE POLICY database_owner ON %s TO pg_database_owner USING (true) WITH CHECK (true)', t.name);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t.name);
  END LOOP;
END $$;
