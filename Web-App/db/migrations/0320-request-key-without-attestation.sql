-- A device that can prove nothing about its key (unlocked bootloader, foreign system, no attestation) may bind its
-- access all the same where the operator allows it (REQUEST_KEY_WITHOUT_ATTESTATION). The row says which kind it is,
-- so the lists can name it; every key bound before was attested.
ALTER TABLE request_keys ADD COLUMN attested boolean NOT NULL DEFAULT true;

-- The four-argument version (0223) stays for web processes of the previous version during an update.
CREATE FUNCTION sys_request_key_put(p_uid integer, p_since timestamptz, p_key text, p_deadline_secs double precision,
                                    p_attested boolean) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  DELETE FROM public.request_keys r WHERE r.user_id = p_uid AND NOT public.token_family_alive(r.user_id, r.token_family);
  INSERT INTO public.request_keys (user_id, token_family, public_key, attested)
  SELECT p_uid, p_since, p_key, p_attested
   WHERE public.token_family_alive(p_uid, p_since) AND p_since > now() - make_interval(secs => p_deadline_secs)
  ON CONFLICT (user_id, token_family) DO NOTHING;
  RETURN FOUND;
END $$;

-- Only a number, like sys_request_keys_unbound: living token families whose key nobody vouches for.
CREATE FUNCTION sys_request_keys_unattested() RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT count(*)::integer FROM public.request_keys r
   WHERE NOT r.attested AND public.token_family_alive(r.user_id, r.token_family)
$$;

-- Whoever may call the function they stand beside; app-role.sh grants the same afterwards.
DO $$
DECLARE
  r record;
BEGIN
  REVOKE ALL ON FUNCTION sys_request_key_put(integer, timestamptz, text, double precision, boolean) FROM PUBLIC;
  REVOKE ALL ON FUNCTION sys_request_keys_unattested() FROM PUBLIC;
  FOR r IN SELECT rolname FROM pg_roles
            WHERE NOT rolsuper AND rolname !~ '^pg_'
              AND has_function_privilege(oid, 'public.sys_request_keys_unbound()', 'EXECUTE') LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.sys_request_key_put(integer, timestamptz, text, double precision, boolean) TO %I', r.rolname);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.sys_request_keys_unattested() TO %I', r.rolname);
  END LOOP;
END $$;
