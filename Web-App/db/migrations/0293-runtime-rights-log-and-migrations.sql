-- The roles of app and jobs could change and delete schema_migrations, so injected SQL could make the next
-- update skip or repeat a migration, and erase its traces from app_logs. They read the first and append to
-- the second; old log lines go through the owner's function with a fixed age, in the hourly cleanup.
CREATE FUNCTION app_logs_cleanup() RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  gone integer;
BEGIN
  DELETE FROM public.app_logs WHERE logged_at < now() - interval '48 hours';
  GET DIAGNOSTICS gone = ROW_COUNT;
  RETURN gone;
END $$;

-- As app-role.sql grants it afterwards; the owner (migration role or superuser) keeps everything.
DO $$
DECLARE
  r record;
BEGIN
  REVOKE ALL ON FUNCTION app_logs_cleanup() FROM PUBLIC;
  FOR r IN SELECT rolname, has_function_privilege(oid, 'public.admin_log_cleanup()', 'EXECUTE') AS cleans FROM pg_roles
            WHERE NOT rolsuper AND rolname !~ '^pg_' AND rolname <> current_user
              AND (has_table_privilege(oid, 'public.app_logs', 'INSERT')
                   OR has_table_privilege(oid, 'public.schema_migrations', 'INSERT')) LOOP
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON public.schema_migrations FROM %I', r.rolname);
    EXECUTE format('REVOKE UPDATE, DELETE ON public.app_logs FROM %I', r.rolname);
    IF r.cleans THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.app_logs_cleanup() TO %I', r.rolname);
    END IF;
  END LOOP;
END $$;
