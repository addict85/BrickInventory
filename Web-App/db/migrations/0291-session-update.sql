-- session_write (0171) inserts or updates. A request still open when its session ends (sign-out, another
-- device ending it) wrote its row back afterwards, and the cookie applied again. Saving a session that was
-- read from the table is an UPDATE from now on: no row, nothing to save. session_write stays for new
-- sessions and for web processes of the previous version during an update.
CREATE FUNCTION session_update(session_hash text, content json, until timestamptz) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ UPDATE public.user_sessions SET sess = content, expire = until WHERE sid = session_hash $$;

-- Whoever may write sessions today; app-role.sh grants the same afterwards.
DO $$
DECLARE
  r record;
BEGIN
  REVOKE ALL ON FUNCTION session_update(text, json, timestamptz) FROM PUBLIC;
  FOR r IN SELECT rolname FROM pg_roles
            WHERE NOT rolsuper AND rolname !~ '^pg_'
              AND has_function_privilege(oid, 'public.session_write(text, json, timestamptz)', 'EXECUTE') LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.session_update(text, json, timestamptz) TO %I', r.rolname);
  END LOOP;
END $$;
