-- Addresses and names are sealed by the app (src/infra/personalData.ts): the columns keep their names but hold
-- ciphertext, so a dump or a copy before a migration names nobody. The database cannot compute the HMAC, so
-- lookups and uniqueness go through the *_search columns the app writes next to each address; the
-- jobs service seals the rows already stored at its next start (sealPersonalData). Until then a row
-- without search value is still compared by its plaintext.

ALTER TABLE users
  ADD COLUMN email_search text CONSTRAINT users_email_search_hex CHECK (email_search ~ '^[0-9a-f]{64}$'),
  ADD COLUMN new_email_search text CONSTRAINT users_new_email_search_hex CHECK (new_email_search ~ '^[0-9a-f]{64}$'),
  ADD COLUMN email_revert_to_search text
    CONSTRAINT users_email_revert_to_search_hex CHECK (email_revert_to_search ~ '^[0-9a-f]{64}$');

-- Ciphertext is longer than the plaintext the checks measured; the app checks the lengths before sealing.
ALTER TABLE shares
  DROP CONSTRAINT shares_email_check,
  DROP CONSTRAINT shares_invitee_name_check,
  DROP CONSTRAINT shares_owner_name_check;

-- The id is part of the context the address and names are sealed with, so the app needs it before the INSERT.
CREATE FUNCTION sys_account_reserve_id() RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ SELECT nextval('public.users_id_seq'::regclass)::integer $$;

DROP FUNCTION sys_account_active_by_address(text);
CREATE FUNCTION sys_account_active_by_address(p_email text, p_searches text[])
  RETURNS TABLE (id integer, username text, email text, first_name text, last_name text, is_admin boolean,
                 is_active boolean, email_verified boolean, must_change_password boolean, created_at timestamptz,
                 session_version integer, registration_pending boolean, new_email text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT u.id, u.username, u.email, u.first_name, u.last_name, u.is_admin, u.is_active, u.email_verified,
         u.must_change_password, u.created_at, u.session_version, u.registration_pending, u.new_email
    FROM public.users u
   WHERE (u.email_search = ANY (p_searches) OR (u.email_search IS NULL AND lower(u.email) = lower(p_email)))
     AND u.is_active AND u.email_verified
$$;

DROP FUNCTION sys_account_by_address(text);
CREATE FUNCTION sys_account_by_address(p_email text, p_searches text[])
  RETURNS TABLE (id integer, username text, is_admin boolean, email text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT u.id, u.username, u.is_admin, u.email FROM public.users u
   WHERE u.email_search = ANY (p_searches) OR (u.email_search IS NULL AND lower(u.email) = lower(p_email))
$$;

DROP FUNCTION sys_account_name_taken(text, integer);
CREATE FUNCTION sys_account_name_taken(p_name text, p_except integer, p_searches text[]) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u
                  WHERE (lower(u.username) = lower(p_name) OR u.email_search = ANY (p_searches)
                         OR (u.email_search IS NULL AND lower(u.email) = lower(p_name)))
                    AND u.id <> p_except)
$$;

DROP FUNCTION sys_account_login_lookup(text);
CREATE FUNCTION sys_account_login_lookup(p_name text, p_searches text[]) RETURNS TABLE (identifier text, id integer)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT lower(p_name),
         (SELECT u.id FROM public.users u
           WHERE lower(u.username) = lower(p_name) OR u.email_search = ANY (p_searches)
              OR (u.email_search IS NULL AND lower(u.email) = lower(p_name))
           ORDER BY u.id LIMIT 1)
$$;

DROP FUNCTION sys_account_for_login(text);
CREATE FUNCTION sys_account_for_login(p_name text, p_searches text[])
  RETURNS TABLE (id integer, username text, email text, first_name text, last_name text, password_hash text,
                 is_admin boolean, is_active boolean, email_verified boolean, must_change_password boolean,
                 created_at timestamptz, session_version integer, registration_pending boolean, new_email text,
                 passkey_only boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT u.id, u.username, u.email, u.first_name, u.last_name, u.password_hash, u.is_admin, u.is_active,
         u.email_verified, u.must_change_password, u.created_at, u.session_version, u.registration_pending,
         u.new_email, u.passkey_only
    FROM public.users u
   WHERE lower(u.username) = lower(p_name) OR u.email_search = ANY (p_searches)
      OR (u.email_search IS NULL AND lower(u.email) = lower(p_name))
   ORDER BY u.id LIMIT 2
$$;

DROP FUNCTION sys_account_address_remember(integer, text, text, timestamptz, text, timestamptz);
CREATE FUNCTION sys_account_address_remember(p_id integer, p_email text, p_search text, p_token_hash text,
                                             p_until timestamptz, p_revert_hash text, p_revert_until timestamptz)
  RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  UPDATE public.users u SET new_email = p_email, new_email_search = p_search, new_email_token = p_token_hash,
         new_email_until = p_until, email_revert_token = p_revert_hash, email_revert_until = p_revert_until,
         email_revert_to = u.email, email_revert_to_search = u.email_search
   WHERE u.id = p_id
$$;

CREATE OR REPLACE FUNCTION sys_account_address_discard(p_id integer) RETURNS text
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  UPDATE public.users u SET new_email = NULL, new_email_search = NULL, new_email_token = NULL, new_email_until = NULL
    FROM public.users prior
   WHERE u.id = p_id AND prior.id = u.id AND prior.new_email IS NOT NULL AND NOT prior.registration_pending
  RETURNING prior.new_email
$$;

-- A sealed address is compared by its search value; a plaintext one from before the backfill by itself,
-- and against the usernames, as before.
CREATE OR REPLACE FUNCTION sys_account_address_adopt(p_id integer, p_hash text) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  fresh text;
  fresh_search text;
BEGIN
  SELECT u.new_email, u.new_email_search INTO fresh, fresh_search
    FROM public.users u WHERE u.id = p_id AND u.new_email_token = p_hash FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF EXISTS (SELECT 1 FROM public.users o
              WHERE o.id <> p_id
                AND (o.email_search = fresh_search
                     OR (fresh_search IS NULL AND (lower(o.username) = lower(fresh)
                         OR (o.email_search IS NULL AND lower(o.email) = lower(fresh)))))) THEN
    RETURN false;
  END IF;
  UPDATE public.users u SET email = u.new_email, email_search = u.new_email_search, email_verified = true,
         registration_pending = false, new_email = NULL, new_email_search = NULL, new_email_token = NULL,
         new_email_until = NULL, reset_token = NULL, reset_token_expires = NULL
   WHERE u.id = p_id;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION sys_account_address_token_discard(p_id integer, p_hash text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  UPDATE public.users u SET new_email = NULL, new_email_search = NULL, new_email_token = NULL, new_email_until = NULL
   WHERE u.id = p_id AND u.new_email_token = p_hash
$$;

-- „Das war ich nicht“: the old address comes back with its search value unless another account took it.
CREATE OR REPLACE FUNCTION sys_account_address_take_back(p_hash text) RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  UPDATE public.users u SET new_email = NULL, new_email_search = NULL, new_email_token = NULL, new_email_until = NULL,
         email = CASE WHEN c.keep THEN u.email ELSE u.email_revert_to END,
         email_search = CASE WHEN c.keep THEN u.email_search ELSE u.email_revert_to_search END,
         email_revert_token = NULL, email_revert_until = NULL, email_revert_to = NULL, email_revert_to_search = NULL
    FROM (SELECT x.id,
                 x.email_revert_to IS NULL
                 OR EXISTS (SELECT 1 FROM public.users o
                             WHERE o.id <> x.id
                               AND (o.email_search = x.email_revert_to_search
                                    OR (x.email_revert_to_search IS NULL AND o.email_search IS NULL
                                        AND lower(o.email) = lower(x.email_revert_to)))) AS keep
            FROM public.users x WHERE x.email_revert_token = p_hash AND x.email_revert_until > now()) c
   WHERE u.id = c.id
  RETURNING u.id
$$;

DROP FUNCTION sys_account_open_registrations(text);
CREATE FUNCTION sys_account_open_registrations(p_email text, p_searches text[]) RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT count(*)::integer FROM public.users u
   WHERE u.registration_pending AND u.new_email_until > now()
     AND (u.new_email_search = ANY (p_searches)
          OR (u.new_email_search IS NULL AND lower(u.new_email) = lower(p_email)))
$$;

-- A taken name or address fails with 23505; the caller answers that like a free one.
DROP FUNCTION sys_account_register(text, text, text, timestamptz, text, text, text);
CREATE FUNCTION sys_account_register(p_id integer, p_username text, p_email text, p_search text, p_token_hash text,
                                     p_until timestamptz, p_first_name text, p_last_name text, p_hash text)
  RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  INSERT INTO public.users (id, username, new_email, new_email_search, new_email_token, new_email_until, first_name,
                            last_name, password_hash, is_admin, is_active, email_verified, registration_pending)
  VALUES (p_id, p_username, p_email, p_search, p_token_hash, p_until, p_first_name, p_last_name, p_hash, false, true,
          false, true)
  RETURNING id
$$;

CREATE OR REPLACE FUNCTION sys_account_registration_release(p_id integer) RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  fresh text;
  fresh_search text;
BEGIN
  SELECT u.new_email, u.new_email_search INTO fresh, fresh_search FROM public.users u
   WHERE u.id = p_id AND u.registration_pending AND NOT u.email_verified FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'not_pending';
  END IF;
  IF fresh IS NOT NULL AND EXISTS (SELECT 1 FROM public.users o
              WHERE o.id <> p_id
                AND (o.email_search = fresh_search
                     OR (fresh_search IS NULL AND (lower(o.username) = lower(fresh)
                         OR (o.email_search IS NULL AND lower(o.email) = lower(fresh)))))) THEN
    RETURN 'taken';
  END IF;
  UPDATE public.users u SET email = COALESCE(u.new_email, u.email),
         email_search = CASE WHEN u.new_email IS NULL THEN u.email_search ELSE u.new_email_search END,
         email_verified = true, registration_pending = false, new_email = NULL, new_email_search = NULL,
         new_email_token = NULL, new_email_until = NULL
   WHERE u.id = p_id;
  RETURN 'ok';
END $$;

-- Only if exactly one open registration names the address: otherwise the link might reach a stranger.
DROP FUNCTION sys_account_address_token_renew(text, text, integer, integer);
CREATE FUNCTION sys_account_address_token_renew(p_email text, p_searches text[], p_hash text, p_valid_hours integer,
                                                p_pause_min integer)
  RETURNS TABLE (id integer, email text)
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  UPDATE public.users u SET new_email_token = p_hash, new_email_until = now() + make_interval(hours => p_valid_hours)
    FROM (SELECT min(x.id) AS id FROM public.users x
           WHERE x.registration_pending
             AND (x.new_email_search = ANY (p_searches)
                  OR (x.new_email_search IS NULL AND lower(x.new_email) = lower(p_email)))
          HAVING count(*) = 1) e
   WHERE u.id = e.id AND u.is_active
     AND (u.new_email_until IS NULL
          OR u.new_email_until < now() + make_interval(hours => p_valid_hours, mins => -p_pause_min))
  RETURNING u.id, u.new_email
$$;

-- The database cannot read a sealed address any more: every account with one, the app checks them
-- with its own rule (validate.ts) after opening them.
CREATE OR REPLACE FUNCTION sys_account_invalid_addresses() RETURNS TABLE (id integer, email text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ SELECT u.id, u.email FROM public.users u WHERE COALESCE(u.email, '') <> '' ORDER BY u.id $$;

-- The functions above are new objects: PUBLIC may execute them until revoked. Until the next app-role.sh run
-- the system roles get them here as in 0225, so an upgrade without db-grants neither opens nor loses them.
DO $$
DECLARE
  f regprocedure;
  r record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p
            WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'sys\_account\_%' LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    FOR r IN SELECT ro.rolname FROM pg_roles ro
              WHERE NOT ro.rolsuper AND ro.rolname !~ '^pg_'
                AND ((ro.rolbypassrls AND has_table_privilege(ro.oid, 'public.admin_log', 'INSERT'))
                     OR shobj_description(ro.oid, 'pg_authid') IN ('BrickInventory: Web-Systemrolle',
                                                                   'BrickInventory: Jobs-Systemrolle')) LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', f, r.rolname);
    END LOOP;
  END LOOP;
END $$;
