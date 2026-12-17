-- The web system role read and wrote user_sessions, second_factor and second_factor_codes row by row:
-- code running in the web process could dump every session row and every factor secret with one
-- SELECT. Now it reaches them only through these functions, each for one session hash or one account,
-- and postgres/app-role.sh takes the table rights away. Owner rights like prove_account (0150).

-- Session store (src/account/session/functionStore.ts): the hash of the session id, never the id.
CREATE FUNCTION session_read(session_hash text) RETURNS json
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ SELECT s.sess FROM public.user_sessions s WHERE s.sid = session_hash AND s.expire >= now() $$;

CREATE FUNCTION session_write(session_hash text, content json, until timestamptz) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  INSERT INTO public.user_sessions (sid, sess, expire) VALUES (session_hash, content, until)
  ON CONFLICT (sid) DO UPDATE SET sess = EXCLUDED.sess, expire = EXCLUDED.expire
$$;

CREATE FUNCTION session_extend(session_hash text, until timestamptz) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ UPDATE public.user_sessions SET expire = until WHERE sid = session_hash $$;

CREATE FUNCTION session_remove(session_hash text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ DELETE FROM public.user_sessions WHERE sid = session_hash $$;

CREATE FUNCTION session_prune() RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  gone integer;
BEGIN
  DELETE FROM public.user_sessions WHERE expire < now();
  GET DIAGNOSTICS gone = ROW_COUNT;
  RETURN gone;
END $$;

-- The sessions of one account (src/account/repository/accesses.ts): list, end, cap.
CREATE FUNCTION account_sessions(uid integer)
  RETURNS TABLE (sid text, device text, signed_in_ms text, is_admin boolean, expire timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT s.sid, s.sess->>'device', s.sess->>'signedInAt', COALESCE(s.sess->>'isAdmin' = 'true', false), s.expire
    FROM public.user_sessions s WHERE s.user_id = uid AND s.expire > now() ORDER BY s.expire DESC
$$;

-- All of them, or all but `kept` (a hash; NULL keeps none).
CREATE FUNCTION account_sessions_end(uid integer, kept text) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  gone integer;
BEGIN
  DELETE FROM public.user_sessions s WHERE s.user_id = uid AND s.sid IS DISTINCT FROM kept;
  GET DIAGNOSTICS gone = ROW_COUNT;
  RETURN gone;
END $$;

-- Keeps the `keep` most recently used besides `own`.
CREATE FUNCTION account_sessions_cap(uid integer, own text, keep integer) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  gone integer;
BEGIN
  DELETE FROM public.user_sessions WHERE sid IN (
    SELECT s.sid FROM public.user_sessions s WHERE s.user_id = uid AND s.sid <> own
     ORDER BY s.expire DESC OFFSET keep);
  GET DIAGNOSTICS gone = ROW_COUNT;
  RETURN gone;
END $$;

-- Ends one session (`ended`) or every other one (`kept`) and moves what stays to `version`, so a request
-- still running in an ended session fails the version check when it writes its row back.
CREATE FUNCTION account_sessions_end_versioned(uid integer, ended text, kept text, version integer) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  gone integer;
BEGIN
  IF (ended IS NULL) = (kept IS NULL) THEN
    RAISE EXCEPTION 'exactly one of ended and kept' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.user_sessions s WHERE s.user_id = uid AND (s.sid = ended OR s.sid <> kept);
  GET DIAGNOSTICS gone = ROW_COUNT;
  IF gone > 0 OR kept IS NOT NULL THEN
    UPDATE public.user_sessions s SET sess = jsonb_set(s.sess::jsonb, '{sessionVersion}', to_jsonb(version))::json
     WHERE s.user_id = uid;
  END IF;
  RETURN gone;
END $$;

-- Second factor before sign-in and for an admin (src/factors/repository/secondFactor.ts). The secret
-- stays encrypted with the data key; only the one asked for leaves the table.
CREATE FUNCTION factor_active(uid integer) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ SELECT COALESCE((SELECT f.active FROM public.second_factor f WHERE f.user_id = uid), false) $$;

CREATE FUNCTION factors_active(uids integer[]) RETURNS SETOF integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ SELECT f.user_id FROM public.second_factor f WHERE f.active AND f.user_id = ANY (uids) $$;

CREATE FUNCTION factor_secret(uid integer) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ SELECT f.secret FROM public.second_factor f WHERE f.user_id = uid AND f.active $$;

-- The condition sits in the UPDATE: two simultaneous sign-ins with one code do not both pass.
CREATE FUNCTION factor_consume_step(uid integer, step bigint) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  UPDATE public.second_factor f SET last_step = step WHERE f.user_id = uid AND f.active AND f.last_step < step;
  RETURN FOUND;
END $$;

CREATE FUNCTION factor_consume_code(uid integer, hash text) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  UPDATE public.second_factor_codes c SET consumed_at = now()
   WHERE c.user_id = uid AND c.code_hash = hash AND c.consumed_at IS NULL
     AND EXISTS (SELECT 1 FROM public.second_factor f WHERE f.user_id = uid AND f.active);
  RETURN FOUND;
END $$;

CREATE FUNCTION factor_remove(uid integer) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  DELETE FROM public.second_factor_codes WHERE user_id = uid;
  DELETE FROM public.second_factor WHERE user_id = uid;
$$;

DO $$
DECLARE
  f text;
  r record;
  t record;
  fns text[] := ARRAY['session_read(text)', 'session_write(text, json, timestamptz)',
    'session_extend(text, timestamptz)', 'session_remove(text)', 'session_prune()', 'account_sessions(integer)',
    'account_sessions_end(integer, text)', 'account_sessions_cap(integer, text, integer)',
    'account_sessions_end_versioned(integer, text, text, integer)', 'factor_active(integer)',
    'factors_active(integer[])', 'factor_secret(integer)', 'factor_consume_step(integer, bigint)',
    'factor_consume_code(integer, text)', 'factor_remove(integer)'];
BEGIN
  FOREACH f IN ARRAY fns LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  END LOOP;
  -- Both system roles, found like in 0151, get the functions and lose the tables, as app-role.sh grants it.
  FOR r IN SELECT rolname, shobj_description(oid, 'pg_authid') = 'BrickInventory: Web-Systemrolle' AS web
             FROM pg_roles
            WHERE rolbypassrls AND NOT rolsuper AND has_table_privilege(oid, 'public.user_sessions', 'INSERT') LOOP
    FOREACH f IN ARRAY fns LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r.rolname);
    END LOOP;
    EXECUTE format('REVOKE ALL ON public.user_sessions FROM %I', r.rolname);
    IF r.web THEN
      EXECUTE format('REVOKE ALL ON public.second_factor, public.second_factor_codes FROM %I', r.rolname);
      FOR t IN SELECT d.objid::regclass AS seq FROM pg_depend d
                 JOIN pg_class q ON q.oid = d.objid AND q.relkind = 'S'
                WHERE d.classid = 'pg_class'::regclass AND d.deptype IN ('a', 'i')
                  AND d.refobjid IN ('public.second_factor'::regclass, 'public.second_factor_codes'::regclass) LOOP
        EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM %I', t.seq, r.rolname);
      END LOOP;
    END IF;
  END LOOP;
END $$;
