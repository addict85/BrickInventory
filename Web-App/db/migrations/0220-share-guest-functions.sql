-- The guest of a share has no account, so the web system role reached shares, codes, guest sessions and image
-- grants of every account through the blanket policy `system_web`. Now it reaches them only through these
-- functions, each for one token hash, one session hash or one share, and postgres/app-role.sh takes the table
-- rights away (WEB_TABLES). Owner rights like the sign-in functions (0171) and the share log (0183).

CREATE FUNCTION share_by_token(token text) RETURNS SETOF public.shares
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ SELECT * FROM public.shares s WHERE s.token_hash = token $$;

-- Binds the share to the app key if it is not bound yet; a NULL key only reads. Returns the bound key.
CREATE FUNCTION share_claim(share integer, app_key text) RETURNS text
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  WITH b AS (UPDATE public.shares s SET bound_request_key = app_key
              WHERE s.id = share AND s.bound_request_key IS NULL AND app_key IS NOT NULL
             RETURNING s.bound_request_key)
  SELECT COALESCE((SELECT b.bound_request_key FROM b), (SELECT s.bound_request_key FROM public.shares s WHERE s.id = share))
$$;

CREATE FUNCTION share_code_put(share integer, code text, until timestamptz) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  INSERT INTO public.share_codes (share_id, code_hash, expires_at) VALUES (share, code, until)
  ON CONFLICT (share_id) DO UPDATE SET code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at, attempts = 0
$$;

-- Counts the attempt before the comparison: two requests at once both count.
CREATE FUNCTION share_code_attempt(share integer) RETURNS TABLE (code_hash text, expires_at timestamptz, attempts integer)
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  UPDATE public.share_codes c SET attempts = c.attempts + 1 WHERE c.share_id = share
  RETURNING c.code_hash, c.expires_at, c.attempts
$$;

CREATE FUNCTION share_code_drop(share integer) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ DELETE FROM public.share_codes c WHERE c.share_id = share $$;

CREATE FUNCTION share_session_open(digest text, share integer, via text, app_key text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  INSERT INTO public.share_sessions (session_hash, share_id, client, request_key) VALUES (digest, share, via, app_key)
$$;

-- With the owner's state: prove_share() refuses a deactivated owner, the guard says so first.
CREATE FUNCTION share_session_of(digest text)
  RETURNS TABLE (id integer, user_id integer, email text, invitee_name text, owner_name text, views text[],
                 show_purchase_prices boolean, language text, created_at timestamptz, expires_at timestamptz,
                 revoked_at timestamptz, last_opened_at timestamptz, client text, last_used_at timestamptz,
                 request_key text, owner_active boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT s.id, s.user_id, s.email, s.invitee_name, s.owner_name, s.views, s.show_purchase_prices, s.language,
         s.created_at, s.expires_at, s.revoked_at, s.last_opened_at, ss.client, ss.last_used_at, ss.request_key,
         u.is_active
    FROM public.share_sessions ss
    JOIN public.shares s ON s.id = ss.share_id
    JOIN public.users u ON u.id = s.user_id
   WHERE ss.session_hash = digest
$$;

CREATE FUNCTION share_session_touch(digest text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ UPDATE public.share_sessions ss SET last_used_at = now() WHERE ss.session_hash = digest $$;

CREATE FUNCTION share_session_close(digest text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ DELETE FROM public.share_sessions ss WHERE ss.session_hash = digest $$;

CREATE FUNCTION share_images_grant(share integer, images text[]) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  INSERT INTO public.share_image_grants (share_id, image_key) SELECT share, k FROM unnest(images) AS k
  ON CONFLICT DO NOTHING
$$;

CREATE FUNCTION share_image_granted(share integer, image text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ SELECT EXISTS (SELECT 1 FROM public.share_image_grants g WHERE g.share_id = share AND g.image_key = image) $$;

-- Every share of an account ends with its other accesses (admin, lock link, takeover); sessions and codes with it.
-- Returns how many were still running.
CREATE FUNCTION share_end_all(uid integer) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  running integer;
BEGIN
  WITH ended AS (UPDATE public.shares s SET revoked_at = now() WHERE s.user_id = uid AND s.revoked_at IS NULL
                 RETURNING s.expires_at > now() AS active)
  SELECT count(*) FILTER (WHERE active) INTO running FROM ended;
  DELETE FROM public.share_sessions ss USING public.shares s WHERE ss.share_id = s.id AND s.user_id = uid;
  DELETE FROM public.share_codes c USING public.shares s WHERE c.share_id = s.id AND s.user_id = uid;
  RETURN running;
END $$;

REVOKE ALL ON FUNCTION share_by_token(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION share_claim(integer, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION share_code_put(integer, text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION share_code_attempt(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION share_code_drop(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION share_session_open(text, integer, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION share_session_of(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION share_session_touch(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION share_session_close(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION share_images_grant(integer, text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION share_image_granted(integer, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION share_end_all(integer) FROM PUBLIC;

-- Until the next app-role.sh run (db-grants): the web system role, found by its comment as in 0183, and the
-- system role of a combined process (BYPASSRLS and the admin log as in 0117, which the read role lacks) get
-- the functions; the table rights and policies go with that run, so a running process never meets a gap.
DO $$
DECLARE
  r record;
  f text;
BEGIN
  FOR r IN SELECT ro.rolname FROM pg_roles ro
            WHERE NOT ro.rolsuper AND ro.rolname !~ '^pg_'
              AND ((ro.rolbypassrls AND has_table_privilege(ro.oid, 'public.admin_log', 'INSERT'))
                   OR shobj_description(ro.oid, 'pg_authid') = 'BrickInventory: Web-Systemrolle') LOOP
    FOREACH f IN ARRAY ARRAY['share_by_token(text)', 'share_claim(integer, text)',
                             'share_code_put(integer, text, timestamptz)', 'share_code_attempt(integer)',
                             'share_code_drop(integer)', 'share_session_open(text, integer, text, text)',
                             'share_session_of(text)', 'share_session_touch(text)', 'share_session_close(text)',
                             'share_images_grant(integer, text[])', 'share_image_granted(integer, text)',
                             'share_end_all(integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r.rolname);
    END LOOP;
  END LOOP;
END $$;
