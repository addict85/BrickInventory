-- Resending an invitation replaces the link and ends every session of the old one. A confirmation that had
-- already read the share by the old link opened its session after that. The session now opens under the
-- share's row lock and only for the link the guest used, while the share still runs.
-- The four-argument version stays for web processes of the previous version during an update.
CREATE FUNCTION share_session_open(digest text, share integer, via text, app_key text, token text) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  PERFORM 1 FROM public.shares s
    WHERE s.id = share AND s.token_hash = token AND s.revoked_at IS NULL AND s.expires_at > now() FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  INSERT INTO public.share_sessions (session_hash, share_id, client, request_key) VALUES (digest, share, via, app_key);
  RETURN true;
END $$;

-- Whoever may open one today; app-role.sh grants the same afterwards.
DO $$
DECLARE
  r record;
BEGIN
  REVOKE ALL ON FUNCTION share_session_open(text, integer, text, text, text) FROM PUBLIC;
  FOR r IN SELECT rolname FROM pg_roles
            WHERE NOT rolsuper AND rolname !~ '^pg_'
              AND has_function_privilege(oid, 'public.share_session_open(text, integer, text, text)', 'EXECUTE') LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.share_session_open(text, integer, text, text, text) TO %I', r.rolname);
  END LOOP;
END $$;
