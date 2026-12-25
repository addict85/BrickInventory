-- The link re-checks the pair under the household lock: the web system role cannot read account_links, so
-- the checks before the join transaction may be stale, and two mutual joins at once would both pass them.
-- The function takes the lock itself (62 = LOCKS.HOUSEHOLD_CURRENCY), so no caller can skip it; a refusal
-- returns its reason and the caller's ROLLBACK frees the claimed code.
DROP FUNCTION sys_household_link(text, integer, integer);
CREATE FUNCTION sys_household_link(p_hash text, p_main integer, p_sub integer) RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(62, 0);
  IF NOT EXISTS (SELECT 1 FROM public.account_link_invites i
                  WHERE i.token_hash = p_hash AND i.main_user_id = p_main AND i.used_by = p_sub
                    AND i.used_at > now() - interval '1 hour') THEN
    RETURN 'no_invite';
  END IF;
  IF EXISTS (SELECT 1 FROM public.account_links l WHERE l.main_user_id = p_main AND l.sub_user_id = p_sub) THEN
    RETURN 'already_linked';
  END IF;
  IF EXISTS (SELECT 1 FROM public.account_links l WHERE l.main_user_id = p_sub AND l.sub_user_id = p_main) THEN
    RETURN 'cycle';
  END IF;
  INSERT INTO public.account_links (main_user_id, sub_user_id) VALUES (p_main, p_sub);
  DELETE FROM public.household_former_links f WHERE f.main_user_id = p_main AND f.sub_user_id = p_sub;
  RETURN 'linked';
END $$;

-- As in 0225: nobody but the system roles, until the next app-role.sh run grants it again.
DO $$
DECLARE
  r record;
BEGIN
  REVOKE ALL ON FUNCTION sys_household_link(text, integer, integer) FROM PUBLIC;
  FOR r IN SELECT ro.rolname FROM pg_roles ro
            WHERE NOT ro.rolsuper AND ro.rolname !~ '^pg_'
              AND ((ro.rolbypassrls AND has_table_privilege(ro.oid, 'public.admin_log', 'INSERT'))
                   OR shobj_description(ro.oid, 'pg_authid') IN ('BrickInventory: Web-Systemrolle',
                                                                 'BrickInventory: Jobs-Systemrolle')) LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION sys_household_link(text, integer, integer) TO %I', r.rolname);
  END LOOP;
END $$;
