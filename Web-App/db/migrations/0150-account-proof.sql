-- Row security followed app.account, which any role sets with set_config(): code in the web process
-- could read every account in turn. Now the database establishes the account itself: prove_account()
-- checks the plaintext of a session id or token like the app, assert_account() names an account and
-- is granted to the jobs role alone (postgres/app-role.sh). row_security_account() reads nothing else.

-- The account lives in a temporary table of the function owner that empties at COMMIT: the runtime
-- roles can neither write it nor (without TEMPORARY) create one of the same name first, and the owner
-- check refuses such a table anyway.
CREATE FUNCTION account_proof_record(account integer) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  t regclass := to_regclass('pg_temp.account_proof');
BEGIN
  IF t IS NULL THEN
    CREATE TEMPORARY TABLE account_proof (account integer NOT NULL) ON COMMIT DELETE ROWS;
  ELSIF (SELECT pg_get_userbyid(c.relowner) FROM pg_class c WHERE c.oid = t) <> current_user THEN
    RAISE EXCEPTION 'pg_temp.account_proof does not belong to %', current_user USING ERRCODE = '42501';
  END IF;
  DELETE FROM pg_temp.account_proof;
  IF account IS NOT NULL THEN
    INSERT INTO pg_temp.account_proof (account) VALUES (account);
  END IF;
END $$;
REVOKE ALL ON FUNCTION account_proof_record(integer) FROM PUBLIC;

-- The same rules as the app: a session counts while it has not expired, its account is active and
-- its session version is the account's (src/account/http/sessionCheck.ts); a token while neither of
-- its deadlines has passed and its account is active (validToken). The table holds the SHA-256 only.
CREATE FUNCTION prove_account(secret text) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  digest text := encode(sha256(convert_to(COALESCE(secret, ''), 'UTF8')), 'hex');
  found integer;
BEGIN
  IF COALESCE(secret, '') <> '' THEN
    SELECT u.id INTO found
      FROM public.user_sessions s
      JOIN public.users u
        ON u.id = CASE WHEN s.sess->>'userId' ~ '^[0-9]{1,9}$' THEN (s.sess->>'userId')::integer END
     WHERE s.sid = digest AND s.expire > now() AND u.is_active
       AND u.session_version = CASE WHEN s.sess->>'sitzungsVersion' ~ '^[0-9]{1,9}$'
                                    THEN (s.sess->>'sitzungsVersion')::integer ELSE 0 END;
    IF found IS NULL THEN
      SELECT t.user_id INTO found
        FROM public.api_tokens t JOIN public.users u ON u.id = t.user_id
       WHERE t.token = digest AND u.is_active
         AND (t.expires_at IS NULL OR t.expires_at > now())
         AND (t.hard_expires_at IS NULL OR t.hard_expires_at > now());
    END IF;
  END IF;
  PERFORM public.account_proof_record(found);
  RETURN found;
END $$;

-- Jobs run for an account without its secret; only the jobs role may say so.
CREATE FUNCTION assert_account(uid integer) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  PERFORM public.account_proof_record(uid);
  RETURN uid;
END $$;
REVOKE ALL ON FUNCTION assert_account(integer) FROM PUBLIC;
-- An installation updated by migrations alone grants it before the next app-role.sh run; the jobs
-- role is found by its comment and its CONNECT on this database, as 0119 finds the web system role.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT ro.rolname FROM pg_roles ro
            WHERE NOT ro.rolsuper AND NOT ro.rolbypassrls
              AND shobj_description(ro.oid, 'pg_authid') = 'BrickInventory: Jobs-Rolle'
              AND EXISTS (SELECT 1 FROM pg_database d, aclexplode(d.datacl) a
                           WHERE d.datname = current_database() AND a.grantee = ro.oid
                             AND a.privilege_type = 'CONNECT') LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.assert_account(integer) TO %I', r.rolname);
  END LOOP;
END $$;

-- A temporary table of a runtime role with the same name is no proof: it reads as no account.
CREATE OR REPLACE FUNCTION row_security_account() RETURNS integer
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  t regclass := to_regclass('pg_temp.account_proof');
  found integer;
BEGIN
  IF t IS NULL OR (SELECT pg_get_userbyid(c.relowner) FROM pg_class c WHERE c.oid = t) <> current_user THEN
    RETURN NULL;
  END IF;
  SELECT p.account INTO found FROM pg_temp.account_proof p;
  RETURN found;
END $$;

CREATE OR REPLACE FUNCTION row_security_accounts() RETURNS integer[]
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT CASE WHEN k.id IS NULL THEN '{}'::integer[]
              ELSE k.id || ARRAY(SELECT l.sub_user_id FROM public.account_links l WHERE l.main_user_id = k.id) END
    FROM (SELECT public.row_security_account() AS id) k
$$;
