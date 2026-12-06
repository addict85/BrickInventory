-- Copies before migrations are now named pre_migration_<timestamp> (db/migrate.ts); copies from
-- before this change keep their name vor_migration_<timestamp> until they expire. A deleted
-- account has to leave both, so the function matches either prefix.
CREATE OR REPLACE FUNCTION delete_account_from_backups(uid integer) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  z record;
  n integer := 0;
  k integer;
BEGIN
  FOR z IN
    WITH fk AS (
      SELECT r.relname, a.attname FROM pg_constraint c
        JOIN pg_class r ON r.oid = c.conrelid
        JOIN pg_namespace ns ON ns.oid = r.relnamespace AND ns.nspname = 'public'
        JOIN pg_attribute a ON a.attrelid = r.oid AND a.attnum = ANY (c.conkey)
       WHERE c.contype = 'f' AND c.confrelid = 'public.users'::regclass)
    SELECT ns.nspname AS schema_name, c.relname AS table_name, a.attname AS column_name
      FROM pg_namespace ns
      JOIN pg_class c ON c.relnamespace = ns.oid AND c.relkind = 'r'
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
     WHERE ns.nspname ~ '^(pre|vor)_migration_[0-9]+$'
       AND (a.attname ~ '(^|_)user_id$' OR (c.relname = 'users' AND a.attname = 'id')
            OR (c.relname, a.attname) IN (SELECT relname, attname FROM fk))
       AND format_type(a.atttypid, a.atttypmod) IN ('integer', 'bigint')
  LOOP
    EXECUTE format('DELETE FROM %I.%I WHERE %I = $1', z.schema_name, z.table_name, z.column_name) USING uid;
    GET DIAGNOSTICS k = ROW_COUNT;
    n := n + k;
  END LOOP;
  RETURN n;
END $$;
