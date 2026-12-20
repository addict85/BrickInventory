-- The web system role reached every row of `users` through the policy `system_web USING (true)`: one
-- query read all password hashes. From now on it reaches accounts only through these functions of the
-- owner, one account, name, address or link hash per call and only the columns the caller needs;
-- postgres/app-role.sh takes the table away (WEB_TABLES) and grants every `sys_*` function to the system
-- roles. Lists across accounts check the administrator themselves (admin_proven).

-- The account a session id or bearer token proves; prove_account() records it, admin_proven() only asks.
CREATE FUNCTION account_of_secret(secret text) RETURNS integer
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  digest text := encode(sha256(convert_to(COALESCE(secret, ''), 'UTF8')), 'hex');
  found integer;
BEGIN
  IF COALESCE(secret, '') = '' THEN
    RETURN NULL;
  END IF;
  SELECT u.id INTO found
    FROM public.user_sessions s
    JOIN public.users u
      ON u.id = CASE WHEN s.sess->>'userId' ~ '^[0-9]{1,9}$' THEN (s.sess->>'userId')::integer END
   WHERE s.sid = digest AND s.expire > now() AND u.is_active
     AND u.session_version = CASE
           WHEN s.sess->>'sessionVersion' ~ '^[0-9]{1,9}$' THEN (s.sess->>'sessionVersion')::integer
           WHEN s.sess->>'sitzungsVersion' ~ '^[0-9]{1,9}$' THEN (s.sess->>'sitzungsVersion')::integer
           ELSE 0 END;
  IF found IS NULL THEN
    SELECT t.user_id INTO found
      FROM public.api_tokens t JOIN public.users u ON u.id = t.user_id
     WHERE t.token = digest AND u.is_active
       AND (t.expires_at IS NULL OR t.expires_at > now())
       AND (t.hard_expires_at IS NULL OR t.hard_expires_at > now());
  END IF;
  RETURN found;
END $$;

CREATE OR REPLACE FUNCTION prove_account(secret text) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  found integer := public.account_of_secret(secret);
BEGIN
  PERFORM public.account_proof_record(found);
  RETURN found;
END $$;

-- A role that reads `users` anyway (jobs system role, system role, owner) gains nothing from a check; the
-- web system role must show the secret of an active administrator's session or token.
CREATE FUNCTION admin_proven(proof text) RETURNS void
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF has_table_privilege(session_user, 'public.users', 'SELECT') THEN
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u
                  WHERE u.id = public.account_of_secret(proof) AND u.is_admin AND u.is_active) THEN
    RAISE EXCEPTION 'no administrator proven for this call' USING ERRCODE = '42501';
  END IF;
END $$;

CREATE FUNCTION sys_account_short(p_id integer)
  RETURNS TABLE (id integer, username text, is_admin boolean, must_change_password boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ SELECT u.id, u.username, u.is_admin, u.must_change_password FROM public.users u WHERE u.id = p_id $$;

CREATE FUNCTION sys_account_full(p_id integer)
  RETURNS TABLE (id integer, username text, email text, first_name text, last_name text, is_admin boolean,
                 is_active boolean, email_verified boolean, must_change_password boolean, created_at timestamptz,
                 session_version integer, registration_pending boolean, new_email text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT u.id, u.username, u.email, u.first_name, u.last_name, u.is_admin, u.is_active, u.email_verified,
         u.must_change_password, u.created_at, u.session_version, u.registration_pending, u.new_email
    FROM public.users u WHERE u.id = p_id
$$;

-- The password reset finds the account by its confirmed address.
CREATE FUNCTION sys_account_active_by_address(p_email text)
  RETURNS TABLE (id integer, username text, email text, first_name text, last_name text, is_admin boolean,
                 is_active boolean, email_verified boolean, must_change_password boolean, created_at timestamptz,
                 session_version integer, registration_pending boolean, new_email text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT u.id, u.username, u.email, u.first_name, u.last_name, u.is_admin, u.is_active, u.email_verified,
         u.must_change_password, u.created_at, u.session_version, u.registration_pending, u.new_email
    FROM public.users u WHERE lower(u.email) = lower(p_email) AND u.is_active AND u.email_verified
$$;

CREATE FUNCTION sys_account_profile(p_id integer)
  RETURNS TABLE (id integer, username text, email text, first_name text, last_name text, email_verified boolean,
                 new_email text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT u.id, u.username, u.email, u.first_name, u.last_name, u.email_verified, u.new_email
    FROM public.users u WHERE u.id = p_id
$$;

CREATE FUNCTION sys_account_by_address(p_email text)
  RETURNS TABLE (id integer, username text, is_admin boolean, email text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ SELECT u.id, u.username, u.is_admin, u.email FROM public.users u WHERE lower(u.email) = lower(p_email) $$;

CREATE FUNCTION sys_account_exists(p_id integer) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_id) $$;

-- Name and address share one namespace: the login looks up both columns.
CREATE FUNCTION sys_account_name_taken(p_name text, p_except integer) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u
                  WHERE (lower(u.username) = lower(p_name) OR lower(u.email) = lower(p_name)) AND u.id <> p_except)
$$;

CREATE FUNCTION sys_account_login_lookup(p_name text) RETURNS TABLE (identifier text, id integer)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT lower(p_name),
         (SELECT u.id FROM public.users u WHERE lower(u.username) = lower(p_name) OR lower(u.email) = lower(p_name)
           ORDER BY u.id LIMIT 1)
$$;

-- The password hash travels to the app because argon2 runs there; one name per call, never a list, and
-- no reset or confirmation link. Two rows mean the name is ambiguous (legacy data).
CREATE FUNCTION sys_account_for_login(p_name text)
  RETURNS TABLE (id integer, username text, email text, first_name text, last_name text, password_hash text,
                 is_admin boolean, is_active boolean, email_verified boolean, must_change_password boolean,
                 created_at timestamptz, session_version integer, registration_pending boolean, new_email text,
                 passkey_only boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT u.id, u.username, u.email, u.first_name, u.last_name, u.password_hash, u.is_admin, u.is_active,
         u.email_verified, u.must_change_password, u.created_at, u.session_version, u.registration_pending,
         u.new_email, u.passkey_only
    FROM public.users u WHERE lower(u.username) = lower(p_name) OR lower(u.email) = lower(p_name)
   ORDER BY u.id LIMIT 2
$$;

CREATE FUNCTION sys_account_password_hash(p_id integer) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ SELECT u.password_hash FROM public.users u WHERE u.id = p_id $$;

-- Only the highest cost of hashes that are not argon2 yet, never a hash.
CREATE FUNCTION sys_legacy_hash_cost() RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT max(COALESCE(substring(u.password_hash from '^\$2[abxy]?\$(\d\d)\$')::integer, 12))
    FROM public.users u WHERE u.password_hash NOT LIKE '$argon2%'
$$;

CREATE FUNCTION sys_account_password_rehash(p_id integer, p_previous text, p_fresh text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ UPDATE public.users u SET password_hash = p_fresh WHERE u.id = p_id AND u.password_hash = p_previous $$;

-- A password set by someone else is known to them too: the owner replaces it; an open reset link falls.
CREATE FUNCTION sys_account_password_set(p_id integer, p_hash text) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  UPDATE public.users u SET password_hash = p_hash, must_change_password = true, reset_token = NULL,
         reset_token_expires = NULL
   WHERE u.id = p_id;
  RETURN FOUND;
END $$;

CREATE FUNCTION sys_account_password_own(p_id integer, p_hash text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  UPDATE public.users u SET password_hash = p_hash, must_change_password = false, reset_token = NULL,
         reset_token_expires = NULL
   WHERE u.id = p_id
$$;

CREATE FUNCTION sys_account_passkey_only(p_id integer) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ SELECT COALESCE((SELECT u.passkey_only FROM public.users u WHERE u.id = p_id), false) $$;

CREATE FUNCTION sys_account_passkey_only_put(p_id integer, p_on boolean) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ UPDATE public.users u SET passkey_only = p_on WHERE u.id = p_id $$;

-- NULL: account missing or locked.
CREATE FUNCTION sys_account_session_version(p_id integer) RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ SELECT CASE WHEN u.is_active THEN u.session_version END FROM public.users u WHERE u.id = p_id $$;

CREATE FUNCTION sys_account_session_version_raise(p_id integer) RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  UPDATE public.users u SET session_version = u.session_version + 1 WHERE u.id = p_id RETURNING u.session_version
$$;

CREATE FUNCTION sys_account_rename(p_id integer, p_name text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ UPDATE public.users u SET username = p_name WHERE u.id = p_id $$;

-- ── Address change and registration: each by its link hash or one account ─────────────────────────

CREATE FUNCTION sys_account_address_remember(p_id integer, p_email text, p_token_hash text, p_until timestamptz,
                                             p_revert_hash text, p_revert_until timestamptz) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  UPDATE public.users u SET new_email = p_email, new_email_token = p_token_hash, new_email_until = p_until,
         email_revert_token = p_revert_hash, email_revert_until = p_revert_until, email_revert_to = u.email
   WHERE u.id = p_id
$$;

CREATE FUNCTION sys_account_address_discard(p_id integer) RETURNS text
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  UPDATE public.users u SET new_email = NULL, new_email_token = NULL, new_email_until = NULL
    FROM public.users prior
   WHERE u.id = p_id AND prior.id = u.id AND prior.new_email IS NOT NULL AND NOT prior.registration_pending
  RETURNING prior.new_email
$$;

CREATE FUNCTION sys_account_by_address_token(p_hash text) RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ SELECT u.id FROM public.users u WHERE u.new_email_token = p_hash AND u.new_email_until > now() $$;

CREATE FUNCTION sys_account_name_for_address_token(p_hash text) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ SELECT u.username FROM public.users u WHERE u.new_email_token = p_hash AND u.new_email_until > now() $$;

-- What was free at request time may be taken by now: the address is assigned only here, under the row lock.
CREATE FUNCTION sys_account_address_adopt(p_id integer, p_hash text) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  fresh text;
BEGIN
  SELECT u.new_email INTO fresh FROM public.users u WHERE u.id = p_id AND u.new_email_token = p_hash FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF EXISTS (SELECT 1 FROM public.users o
              WHERE o.id <> p_id AND (lower(o.username) = lower(fresh) OR lower(o.email) = lower(fresh))) THEN
    RETURN false;
  END IF;
  UPDATE public.users u SET email = u.new_email, email_verified = true, registration_pending = false,
         new_email = NULL, new_email_token = NULL, new_email_until = NULL, reset_token = NULL,
         reset_token_expires = NULL
   WHERE u.id = p_id;
  RETURN true;
END $$;

CREATE FUNCTION sys_account_address_token_discard(p_id integer, p_hash text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  UPDATE public.users u SET new_email = NULL, new_email_token = NULL, new_email_until = NULL
   WHERE u.id = p_id AND u.new_email_token = p_hash
$$;

-- „Das war ich nicht“: the old address comes back unless another account took it meanwhile.
CREATE FUNCTION sys_account_address_take_back(p_hash text) RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  UPDATE public.users u SET new_email = NULL, new_email_token = NULL, new_email_until = NULL,
         email = CASE WHEN u.email_revert_to IS NULL OR EXISTS (SELECT 1 FROM public.users o WHERE o.id <> u.id
                        AND lower(o.email) = lower(u.email_revert_to)) THEN u.email ELSE u.email_revert_to END,
         email_revert_token = NULL, email_revert_until = NULL, email_revert_to = NULL
   WHERE u.email_revert_token = p_hash AND u.email_revert_until > now()
  RETURNING u.id
$$;

CREATE FUNCTION sys_account_open_registrations(p_email text) RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT count(*)::integer FROM public.users u
   WHERE u.registration_pending AND lower(u.new_email) = lower(p_email) AND u.new_email_until > now()
$$;

-- A taken name or address fails with 23505; the caller answers that like a free one.
CREATE FUNCTION sys_account_register(p_username text, p_email text, p_token_hash text, p_until timestamptz,
                                     p_first_name text, p_last_name text, p_hash text) RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  INSERT INTO public.users (username, new_email, new_email_token, new_email_until, first_name, last_name,
                            password_hash, is_admin, is_active, email_verified, registration_pending)
  VALUES (p_username, p_email, p_token_hash, p_until, p_first_name, p_last_name, p_hash, false, true, false, true)
  RETURNING id
$$;

-- Like adopting an address, but without a link (an administrator unlocks the registration).
CREATE FUNCTION sys_account_registration_release(p_id integer) RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  fresh text;
BEGIN
  SELECT u.new_email INTO fresh FROM public.users u
   WHERE u.id = p_id AND u.registration_pending AND NOT u.email_verified FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'not_pending';
  END IF;
  IF fresh IS NOT NULL AND EXISTS (SELECT 1 FROM public.users o
              WHERE o.id <> p_id AND (lower(o.username) = lower(fresh) OR lower(o.email) = lower(fresh))) THEN
    RETURN 'taken';
  END IF;
  UPDATE public.users u SET email = COALESCE(u.new_email, u.email), email_verified = true,
         registration_pending = false, new_email = NULL, new_email_token = NULL, new_email_until = NULL
   WHERE u.id = p_id;
  RETURN 'ok';
END $$;

-- Only if exactly one open registration names the address: otherwise the link might reach a stranger.
CREATE FUNCTION sys_account_address_token_renew(p_email text, p_hash text, p_valid_hours integer,
                                                p_pause_min integer)
  RETURNS TABLE (id integer, email text)
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  UPDATE public.users u SET new_email_token = p_hash, new_email_until = now() + make_interval(hours => p_valid_hours)
    FROM (SELECT min(x.id) AS id FROM public.users x
           WHERE x.registration_pending AND lower(x.new_email) = lower(p_email) HAVING count(*) = 1) e
   WHERE u.id = e.id AND u.is_active
     AND (u.new_email_until IS NULL
          OR u.new_email_until < now() + make_interval(hours => p_valid_hours, mins => -p_pause_min))
  RETURNING u.id, u.new_email
$$;

CREATE FUNCTION sys_account_reset_token_put(p_id integer, p_hash text, p_valid_min integer, p_pause_min integer)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  UPDATE public.users u SET reset_token = p_hash, reset_token_expires = now() + make_interval(mins => p_valid_min)
   WHERE u.id = p_id AND (u.reset_token_expires IS NULL
                          OR u.reset_token_expires < now() + make_interval(mins => p_valid_min - p_pause_min));
  RETURN FOUND;
END $$;

CREATE FUNCTION sys_account_by_reset_token(p_hash text) RETURNS TABLE (id integer, username text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ SELECT u.id, u.username FROM public.users u WHERE u.reset_token = p_hash AND u.reset_token_expires > now() $$;

-- Check and consume in one statement: two requests with the same link do not both set a password.
CREATE FUNCTION sys_account_reset_password(p_token_hash text, p_hash text) RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  UPDATE public.users u SET password_hash = p_hash, reset_token = NULL, reset_token_expires = NULL
   WHERE u.reset_token = p_token_hash AND u.reset_token_expires > now()
  RETURNING u.id
$$;

-- ── Start, hints and administration ────────────────────────────────────────────────────────────

CREATE FUNCTION sys_account_setup_status() RETURNS TABLE (existing boolean, start_password boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT count(*) > 0, count(*) FILTER (WHERE u.is_admin AND u.must_change_password) > 0 FROM public.users u
$$;

-- The first administrator only into an empty installation: the role cannot add another one this way.
CREATE FUNCTION sys_account_create_first_admin(p_hash text, p_start_password boolean) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  INSERT INTO public.users (username, password_hash, is_admin, is_active, email_verified, must_change_password)
  SELECT 'admin', p_hash, true, true, true, p_start_password WHERE NOT EXISTS (SELECT 1 FROM public.users)
$$;

-- Only the accounts whose address is no single plain address (validate.ts, EMAIL_RE): the start log names
-- their ids, the app checks the few rows again with its own rule.
CREATE FUNCTION sys_account_invalid_addresses() RETURNS TABLE (id integer, email text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT u.id, u.email FROM public.users u
   WHERE COALESCE(u.email, '') <> ''
     AND (length(u.email) > 254 OR u.email ~ '[[:cntrl:]]'
          OR u.email !~ '^[^[:space:]@<>",;:()[\]\\]+@[^[:space:]@<>",;:()[\]\\]+\.[^[:space:]@<>",;:()[\]\\]+$')
   ORDER BY u.id
$$;

CREATE FUNCTION sys_account_pending_without_link() RETURNS SETOF integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT u.id FROM public.users u
   WHERE u.new_email IS NOT NULL AND u.new_email_until IS NULL AND NOT u.registration_pending ORDER BY u.id
$$;

CREATE FUNCTION sys_account_active_admins() RETURNS SETOF integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ SELECT u.id FROM public.users u WHERE u.is_admin AND u.is_active AND u.email IS NOT NULL ORDER BY u.id $$;

CREATE FUNCTION sys_account_list(p_proof text)
  RETURNS TABLE (id integer, username text, is_admin boolean, is_active boolean, created_at timestamptz,
                 awaiting_confirmation boolean)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  PERFORM public.admin_proven(p_proof);
  RETURN QUERY SELECT u.id, u.username, u.is_admin, u.is_active, u.created_at,
                      (u.registration_pending AND NOT u.email_verified)
                 FROM public.users u ORDER BY u.id;
END $$;

-- An assigned password is known to the administrator: only until the first change.
CREATE FUNCTION sys_account_add(p_proof text, p_username text, p_hash text, p_admin boolean) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  fresh integer;
BEGIN
  PERFORM public.admin_proven(p_proof);
  INSERT INTO public.users (username, password_hash, is_admin, must_change_password)
  VALUES (p_username, p_hash, p_admin, true) RETURNING id INTO fresh;
  RETURN fresh;
END $$;

-- 'true'/'false': the role before; 'last_admin': the last active administrator stays; 'missing'. The
-- caller holds the advisory lock ADMIN_INVENTORY (accounts.ts), so two revocations cannot pass each other.
CREATE FUNCTION sys_account_set_admin(p_proof text, p_id integer, p_yes boolean) RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  before boolean;
BEGIN
  PERFORM public.admin_proven(p_proof);
  UPDATE public.users u SET is_admin = p_yes FROM public.users prior
   WHERE u.id = p_id AND prior.id = u.id
     AND (p_yes OR NOT (prior.is_admin AND prior.is_active)
          OR EXISTS (SELECT 1 FROM public.users v WHERE v.is_admin AND v.is_active AND v.id <> p_id))
  RETURNING prior.is_admin INTO before;
  IF FOUND THEN
    RETURN before::text;
  END IF;
  RETURN CASE WHEN EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_id) THEN 'last_admin' ELSE 'missing' END;
END $$;

CREATE FUNCTION sys_account_set_active(p_proof text, p_id integer, p_yes boolean) RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  before boolean;
BEGIN
  PERFORM public.admin_proven(p_proof);
  UPDATE public.users u SET is_active = p_yes FROM public.users prior
   WHERE u.id = p_id AND prior.id = u.id
     AND (p_yes OR NOT (prior.is_admin AND prior.is_active)
          OR EXISTS (SELECT 1 FROM public.users v WHERE v.is_admin AND v.is_active AND v.id <> p_id))
  RETURNING prior.is_active INTO before;
  IF FOUND THEN
    RETURN before::text;
  END IF;
  RETURN CASE WHEN EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_id) THEN 'last_admin' ELSE 'missing' END;
END $$;

-- A foreign account, never the own one or the last active administrator; also out of the copies before
-- migrations. 'deleted', 'last_admin' or 'missing'. The deletes of an account carry `public` in their path:
-- the triggers the cascade fires (parts and valuation counters) name their tables without a schema.
CREATE FUNCTION sys_account_delete(p_proof text, p_id integer, p_own integer) RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
  AS $$
BEGIN
  PERFORM public.admin_proven(p_proof);
  DELETE FROM public.users u WHERE u.id = p_id AND u.id IS DISTINCT FROM p_own
     AND (NOT (u.is_admin AND u.is_active)
          OR EXISTS (SELECT 1 FROM public.users v WHERE v.is_admin AND v.is_active AND v.id <> p_id));
  IF FOUND THEN
    PERFORM public.delete_account_from_backups(p_id);
    RETURN 'deleted';
  END IF;
  RETURN CASE WHEN EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_id AND u.id IS DISTINCT FROM p_own)
              THEN 'last_admin' ELSE 'missing' END;
END $$;

CREATE FUNCTION sys_account_delete_own(p_id integer) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
  AS $$
BEGIN
  DELETE FROM public.users u WHERE u.id = p_id
     AND (NOT u.is_admin OR EXISTS (SELECT 1 FROM public.users v WHERE v.is_admin AND v.is_active AND v.id <> p_id));
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  PERFORM public.delete_account_from_backups(p_id);
  RETURN true;
END $$;

-- Registrations whose address stayed unconfirmed for `p_days` days, with their copies before migrations.
CREATE FUNCTION sys_account_delete_open_registrations(p_days integer) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
  AS $$
DECLARE
  gone integer;
  n integer := 0;
BEGIN
  FOR gone IN DELETE FROM public.users u
                WHERE u.registration_pending AND NOT u.email_verified AND NOT u.is_admin
                  AND u.created_at < now() - make_interval(days => p_days)
              RETURNING u.id LOOP
    PERFORM public.delete_account_from_backups(gone);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- ── Administration log and admin takeovers ─────────────────────────────────────────────────────

-- The target's name is taken before a deletion: afterwards it can no longer be found.
CREATE FUNCTION sys_admin_log_write(p_admin integer, p_target integer, p_action text, p_details text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  INSERT INTO public.admin_log (admin_id, target_id, target_name, action, details)
  VALUES (p_admin, p_target, (SELECT u.username FROM public.users u WHERE u.id = p_target), p_action, p_details)
$$;

CREATE FUNCTION sys_admin_log_entries(p_proof text, p_count integer)
  RETURNS TABLE (id integer, occurred_at timestamptz, action text, details text, target_id integer,
                 target_name text, admin_id integer, admin_name text)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  PERFORM public.admin_proven(p_proof);
  RETURN QUERY SELECT p.id::integer, p.occurred_at, p.action::text, p.details::text, p.target_id::integer,
                      p.target_name::text, p.admin_id::integer, u.username
                 FROM public.admin_log p LEFT JOIN public.users u ON u.id = p.admin_id
                ORDER BY p.occurred_at DESC, p.id DESC LIMIT p_count;
END $$;

CREATE FUNCTION sys_takeover_schedule(p_proof text, p_target integer, p_type text, p_initiated_by integer,
                                      p_password_hash text, p_hours integer, p_cancel_hash text) RETURNS timestamptz
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  effective timestamptz;
BEGIN
  PERFORM public.admin_proven(p_proof);
  INSERT INTO public.admin_takeovers AS t (target_id, type, initiated_by, password_hash, effective_at, cancel_hash)
  VALUES (p_target, p_type, p_initiated_by, p_password_hash, now() + make_interval(hours => p_hours), p_cancel_hash)
  ON CONFLICT (target_id, type) DO UPDATE SET initiated_by = EXCLUDED.initiated_by,
     password_hash = EXCLUDED.password_hash, created_at = now(), effective_at = EXCLUDED.effective_at,
     cancel_hash = EXCLUDED.cancel_hash
  RETURNING t.effective_at INTO effective;
  RETURN effective;
END $$;

-- Whoever just lost the role still counts: otherwise one would revoke it first and take over at once.
CREATE FUNCTION sys_takeover_admin_or_recent(p_target integer, p_hours integer) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_target AND u.is_admin)
      OR EXISTS (SELECT 1 FROM public.admin_log l WHERE l.target_id = p_target AND l.action = 'admin_revoked'
                   AND l.occurred_at > now() - make_interval(hours => p_hours))
$$;

CREATE FUNCTION sys_takeovers_abort(p_target integer) RETURNS SETOF text
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ DELETE FROM public.admin_takeovers t WHERE t.target_id = p_target RETURNING t.type $$;

CREATE FUNCTION sys_takeovers_withdraw(p_target integer, p_initiated_by integer) RETURNS SETOF text
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  DELETE FROM public.admin_takeovers t WHERE t.target_id = p_target AND t.initiated_by = p_initiated_by
  RETURNING t.type
$$;

CREATE FUNCTION sys_takeover_target_by_cancel(p_hash text) RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ SELECT t.target_id FROM public.admin_takeovers t WHERE t.cancel_hash = p_hash LIMIT 1 $$;

CREATE FUNCTION sys_takeovers_announced(p_proof text)
  RETURNS TABLE (target_id integer, type text, effective_at timestamptz)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  PERFORM public.admin_proven(p_proof);
  RETURN QUERY SELECT t.target_id, t.type::text, t.effective_at FROM public.admin_takeovers t ORDER BY t.effective_at;
END $$;

REVOKE ALL ON FUNCTION account_of_secret(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_proven(text) FROM PUBLIC;
