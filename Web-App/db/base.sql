-- Schema of a NEW installation: image of all migrations that existed at
-- its creation. db/database.ts loads it into an empty database,
-- after that only the younger migrations run. Do not edit by hand —
-- regenerate with `npm run build && npm run schema:snapshot`.
-- Generated with pg_dump 18.
SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

CREATE FUNCTION public.account_currency(uid integer) RETURNS text
    LANGUAGE sql STABLE
    AS $$
  SELECT COALESCE(
    (SELECT NULLIF(value, '') FROM user_settings WHERE user_id = uid AND key = 'currency'),
    (SELECT NULLIF(value, '') FROM global_settings WHERE key = 'default_currency'),
    'CHF')
$$;

CREATE FUNCTION public.account_proof_record(account integer) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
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
  IF to_regclass('pg_temp.share_proof') IS NOT NULL THEN
    PERFORM public.share_proof_record(NULL, NULL, NULL);
  END IF;
  IF account IS NOT NULL THEN
    INSERT INTO pg_temp.account_proof (account) VALUES (account);
  END IF;
END $$;

CREATE FUNCTION public.accounts_with_set(sn text) RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$ SELECT count(DISTINCT user_id)::integer FROM public.sets WHERE set_number = sn $$;

CREATE FUNCTION public.acquisition_currency() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.currency IS NULL THEN
    NEW.currency := account_currency(NEW.user_id);
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.acquisition_day() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF (TG_OP = 'INSERT' AND NEW.day IS NULL)
     OR (TG_OP = 'UPDATE' AND NEW.created_at IS DISTINCT FROM OLD.created_at
         AND NEW.day IS NOT DISTINCT FROM OLD.day) THEN
    NEW.day := (NEW.created_at AT TIME ZONE
                COALESCE((SELECT NULLIF(value, '') FROM global_settings WHERE key = 'erfassung_zeitzone'), 'UTC'))::date;
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.admin_log_cleanup() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  alt integer;
  namen integer;
BEGIN
  DELETE FROM public.admin_log WHERE occurred_at < now() - interval '365 days';
  GET DIAGNOSTICS alt = ROW_COUNT;
  UPDATE public.admin_log p SET target_name = NULL
   WHERE target_name IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p.target_id);
  GET DIAGNOSTICS namen = ROW_COUNT;
  RETURN alt + namen;
END $$;

CREATE FUNCTION public.assert_account(uid integer) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN
  PERFORM public.account_proof_record(uid);
  RETURN uid;
END $$;

CREATE FUNCTION public.bump_parts_version_acquisition_upd() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  INSERT INTO parts_version_user (user_id, v)
  SELECT DISTINCT user_id, 1 FROM (
    SELECT a.user_id FROM alt a JOIN neu n ON n.id = a.id
     WHERE (a.quantity, a.user_id, a.set_number) IS DISTINCT FROM (n.quantity, n.user_id, n.set_number)
    UNION
    SELECT n.user_id FROM alt a JOIN neu n ON n.id = a.id
     WHERE (a.quantity, a.user_id, a.set_number) IS DISTINCT FROM (n.quantity, n.user_id, n.set_number)
  ) x WHERE user_id IN (SELECT id FROM users)
  ON CONFLICT (user_id) DO UPDATE SET v = parts_version_user.v + 1;
  RETURN NULL;
END $$;

CREATE FUNCTION public.bump_parts_version_del() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  INSERT INTO parts_version_user (user_id, v)
  SELECT DISTINCT user_id, 1 FROM alt WHERE user_id IS NOT NULL AND user_id IN (SELECT id FROM users)
  ON CONFLICT (user_id) DO UPDATE SET v = parts_version_user.v + 1;
  RETURN NULL;
END $$;

CREATE FUNCTION public.bump_parts_version_ins() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  INSERT INTO parts_version_user (user_id, v)
  SELECT DISTINCT user_id, 1 FROM neu WHERE user_id IS NOT NULL AND user_id IN (SELECT id FROM users)
  ON CONFLICT (user_id) DO UPDATE SET v = parts_version_user.v + 1;
  RETURN NULL;
END $$;

CREATE FUNCTION public.bump_parts_version_storage_upd() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  INSERT INTO parts_version_user (user_id, v)
  SELECT DISTINCT n.user_id, 1 FROM alt a JOIN neu n ON n.id = a.id
   WHERE a.name IS DISTINCT FROM n.name AND n.user_id IN (SELECT id FROM users)
  ON CONFLICT (user_id) DO UPDATE SET v = parts_version_user.v + 1;
  RETURN NULL;
END $$;

CREATE FUNCTION public.bump_parts_version_upd() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  INSERT INTO parts_version_user (user_id, v)
  SELECT DISTINCT user_id, 1 FROM (
    SELECT user_id FROM alt UNION SELECT user_id FROM neu
  ) x WHERE user_id IS NOT NULL AND user_id IN (SELECT id FROM users)
  ON CONFLICT (user_id) DO UPDATE SET v = parts_version_user.v + 1;
  RETURN NULL;
END $$;

CREATE FUNCTION public.confirm_known_device(session_hash text, device_secret text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  device text;
  uid integer;
  known boolean;
BEGIN
  IF COALESCE(device_secret, '') = '' THEN
    RETURN false;
  END IF;
  device := encode(sha256(convert_to(device_secret, 'UTF8')), 'hex');
  SELECT public.sign_in_session_account(s.sess) INTO uid
    FROM public.user_sessions s WHERE s.sid = session_hash AND s.expire > now();
  IF uid IS NULL THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(83, uid);
  UPDATE public.known_devices SET last_seen = now() WHERE user_id = uid AND device_hash = device;
  known := FOUND;
  IF NOT known AND public.sign_in_first_device(uid, session_hash) THEN
    INSERT INTO public.known_devices (user_id, device_hash) VALUES (uid, device);
    known := true;
  END IF;
  IF known THEN
    UPDATE public.sign_in_notices SET suppressed_at = now()
     WHERE user_id = uid AND kind = 'session' AND access_hash = session_hash
       AND suppressed_at IS NULL AND sent_at IS NULL;
  ELSIF EXISTS (SELECT 1 FROM public.sign_in_notices n
                 WHERE n.user_id = uid AND n.kind = 'session' AND n.access_hash = session_hash
                   AND n.suppressed_at IS NULL AND n.sent_at IS NULL) THEN
    INSERT INTO public.known_devices (user_id, device_hash) VALUES (uid, device) ON CONFLICT DO NOTHING;
  END IF;
  RETURN known;
END $$;

CREATE FUNCTION public.delete_account_from_backups(uid integer) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $_$
DECLARE
  z record;
  n integer := 0;
  k integer;
BEGIN
  FOR z IN
    WITH fk AS (
      SELECT r.relname, a.attname FROM pg_constraint c
        JOIN pg_class r ON r.oid = c.conrelid
        JOIN pg_namespace ns ON ns.oid = r.relnamespace AND ns.nspname = 'public'
        JOIN pg_attribute a ON a.attrelid = r.oid AND a.attnum = ANY (c.conkey)
       WHERE c.contype = 'f' AND c.confrelid = 'public.users'::regclass)
    SELECT ns.nspname AS schema_name, c.relname AS table_name, a.attname AS column_name
      FROM pg_namespace ns
      JOIN pg_class c ON c.relnamespace = ns.oid AND c.relkind = 'r'
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
     WHERE ns.nspname ~ '^(pre|vor)_migration_[0-9]+$'
       AND (a.attname ~ '(^|_)user_id$' OR (c.relname = 'users' AND a.attname = 'id')
            OR (c.relname, a.attname) IN (SELECT relname, attname FROM fk))
       AND format_type(a.atttypid, a.atttypmod) IN ('integer', 'bigint')
  LOOP
    EXECUTE format('DELETE FROM %I.%I WHERE %I = $1', z.schema_name, z.table_name, z.column_name) USING uid;
    GET DIAGNOSTICS k = ROW_COUNT;
    n := n + k;
  END LOOP;
  RETURN n;
END $_$;

CREATE FUNCTION public.entry_version_on_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.version = OLD.version THEN
    NEW.version := nextval('entry_version_seq');
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.forget_known_devices(uid integer) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  DELETE FROM public.known_devices WHERE user_id = uid AND device_hash IS NOT NULL;
  INSERT INTO public.known_devices (user_id, device_hash)
  SELECT u.id, NULL FROM public.users u WHERE u.id = uid ON CONFLICT DO NOTHING;
$$;

CREATE FUNCTION public.image_master(pfad text) RETURNS text
    LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
    AS $_$ SELECT regexp_replace(regexp_replace(pfad, '^.*/', ''), '\.[^.]*$', '') $_$;

CREATE FUNCTION public.in_currency(betrag numeric, von text, nach text, t date) RETURNS numeric
    LANGUAGE sql STABLE
    AS $$
  SELECT CASE WHEN betrag IS NULL THEN NULL
              WHEN upper(von) = upper(nach) THEN betrag
              ELSE round(betrag / rate_per_eur(von, t) * rate_per_eur(nach, t), 4) END
$$;

CREATE FUNCTION public.job_exclusive_claim() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM job_exclusive_locks e WHERE e.type = NEW.type) THEN RETURN NEW; END IF;
  -- Another row is holding this type right now: don't wait, just skip it.
  IF NOT pg_try_advisory_xact_lock(59, hashtext(NEW.type)) THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM jobs l
              WHERE l.type = NEW.type AND l.status = 'running' AND l.deadline_at >= NOW() AND l.id <> NEW.id) THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.minifig_entry_version_from_acquisition() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    UPDATE minifigs SET version = nextval('entry_version_seq')
     WHERE user_id = OLD.user_id AND fig_number = OLD.fig_number AND source = 'manual';
  END IF;
  IF TG_OP <> 'DELETE' THEN
    UPDATE minifigs SET version = nextval('entry_version_seq')
     WHERE user_id = NEW.user_id AND fig_number = NEW.fig_number AND source = 'manual';
  END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION public.part_entry_version_from_acquisition() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    UPDATE parts SET version = nextval('entry_version_seq')
     WHERE user_id = OLD.user_id AND part_number = OLD.part_number AND color_id = OLD.color_id
       AND source = 'manual';
  END IF;
  IF TG_OP <> 'DELETE' THEN
    UPDATE parts SET version = nextval('entry_version_seq')
     WHERE user_id = NEW.user_id AND part_number = NEW.part_number AND color_id = NEW.color_id
       AND source = 'manual';
  END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION public.part_number_from_bl(p_user integer, p_number text) RETURNS text
    LANGUAGE sql STABLE
    AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM rb_parts WHERE part_num = p_number)
      OR EXISTS (SELECT 1 FROM part_catalog WHERE part_number = p_number AND part_name IS NOT NULL)
    THEN p_number
    ELSE COALESCE(
      (SELECT min(rb_id) FROM bl_mapping_custom
        WHERE user_id = p_user AND type = 'part' AND bl_id = p_number HAVING count(DISTINCT rb_id) = 1),
      (SELECT min(rb_id) FROM bl_mapping
        WHERE type = 'part' AND bl_id = p_number HAVING count(DISTINCT rb_id) = 1),
      p_number)
  END
$$;

CREATE FUNCTION public.prove_account(secret text) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $_$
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
  END IF;
  PERFORM public.account_proof_record(found);
  RETURN found;
END $_$;

CREATE FUNCTION public.prove_share(secret text) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  digest text := encode(sha256(convert_to(COALESCE(secret, ''), 'UTF8')), 'hex');
  owner integer;
  share integer;
  views text[];
BEGIN
  PERFORM public.account_proof_record(NULL);
  IF COALESCE(secret, '') <> '' THEN
    SELECT sh.user_id, sh.id, sh.views INTO owner, share, views
      FROM public.share_sessions s
      JOIN public.shares sh ON sh.id = s.share_id
      JOIN public.users u ON u.id = sh.user_id
     WHERE s.session_hash = digest AND s.last_used_at > now() - interval '30 days'
       AND sh.revoked_at IS NULL AND sh.expires_at > now() AND u.is_active;
  END IF;
  PERFORM public.share_proof_record(owner, share, views);
  RETURN owner;
END $$;

CREATE FUNCTION public.rate_per_eur(w text, t date) RETURNS numeric
    LANGUAGE sql STABLE
    AS $$
  SELECT CASE WHEN upper(w) = 'EUR' THEN 1::numeric
              ELSE (SELECT k.per_eur FROM exchange_rates k
                     WHERE k.currency = upper(w) AND k.day <= t
                     ORDER BY k.day DESC LIMIT 1) END
$$;

CREATE FUNCTION public.remember_parts_catalog_both() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_TABLE_NAME IN ('bl_mapping', 'bl_mapping_custom') THEN
    INSERT INTO parts_catalog_pending (number)
    SELECT DISTINCT x FROM (SELECT type, rb_id, bl_id FROM alt UNION ALL SELECT type, rb_id, bl_id FROM neu) z,
           LATERAL (VALUES (z.rb_id), (z.bl_id)) v(x)
     WHERE z.type = 'part' AND x IS NOT NULL;
  ELSE
    INSERT INTO parts_catalog_pending (number)
    SELECT DISTINCT part_number FROM (SELECT part_number FROM alt UNION ALL SELECT part_number FROM neu) z;
  END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION public.remember_parts_catalog_new() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_TABLE_NAME IN ('bl_mapping', 'bl_mapping_custom') THEN
    INSERT INTO parts_catalog_pending (number)
    SELECT DISTINCT x FROM neu, LATERAL (VALUES (neu.rb_id), (neu.bl_id)) v(x)
     WHERE neu.type = 'part' AND x IS NOT NULL;
  ELSE
    INSERT INTO parts_catalog_pending (number) SELECT DISTINCT part_number FROM neu;
  END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION public.remember_parts_catalog_old() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_TABLE_NAME IN ('bl_mapping', 'bl_mapping_custom') THEN
    INSERT INTO parts_catalog_pending (number)
    SELECT DISTINCT x FROM alt, LATERAL (VALUES (alt.rb_id), (alt.bl_id)) v(x)
     WHERE alt.type = 'part' AND x IS NOT NULL;
  ELSE
    INSERT INTO parts_catalog_pending (number) SELECT DISTINCT part_number FROM alt;
  END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION public.row_security_account() RETURNS integer
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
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

CREATE FUNCTION public.row_security_accounts() RETURNS integer[]
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  SELECT CASE WHEN k.id IS NULL THEN '{}'::integer[]
              ELSE k.id || ARRAY(SELECT l.sub_user_id FROM public.account_links l WHERE l.main_user_id = k.id) END
    FROM (SELECT public.row_security_account() AS id) k
$$;

CREATE FUNCTION public.row_security_share() RETURNS integer
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  t regclass := to_regclass('pg_temp.share_proof');
  found integer;
BEGIN
  IF t IS NULL OR (SELECT pg_get_userbyid(c.relowner) FROM pg_class c WHERE c.oid = t) <> current_user THEN
    RETURN NULL;
  END IF;
  SELECT p.share INTO found FROM pg_temp.share_proof p;
  RETURN found;
END $$;

CREATE FUNCTION public.row_security_share_owner(wanted text[]) RETURNS integer
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  t regclass := to_regclass('pg_temp.share_proof');
  found integer;
BEGIN
  IF t IS NULL OR (SELECT pg_get_userbyid(c.relowner) FROM pg_class c WHERE c.oid = t) <> current_user THEN
    RETURN NULL;
  END IF;
  SELECT p.owner INTO found FROM pg_temp.share_proof p WHERE p.views && wanted;
  RETURN found;
END $$;

CREATE FUNCTION public.set_num_normalize() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.set_num := set_number_with_version(NEW.set_num);
  RETURN NEW;
END $$;

CREATE FUNCTION public.set_number_normalize() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.set_number := set_number_with_version(NEW.set_number);
  RETURN NEW;
END $$;

CREATE FUNCTION public.set_number_with_version(n text) RETURNS text
    LANGUAGE sql IMMUTABLE
    AS $_$ SELECT CASE WHEN n IS NULL OR n ~ '-[0-9]+$' THEN n ELSE n || '-1' END $_$;

CREATE FUNCTION public.share_proof_record(owner integer, share integer, views text[]) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  t regclass := to_regclass('pg_temp.share_proof');
BEGIN
  IF t IS NULL THEN
    CREATE TEMPORARY TABLE share_proof (owner integer NOT NULL, share integer NOT NULL, views text[] NOT NULL)
      ON COMMIT DELETE ROWS;
  ELSIF (SELECT pg_get_userbyid(c.relowner) FROM pg_class c WHERE c.oid = t) <> current_user THEN
    RAISE EXCEPTION 'pg_temp.share_proof does not belong to %', current_user USING ERRCODE = '42501';
  END IF;
  DELETE FROM pg_temp.share_proof;
  IF owner IS NOT NULL THEN
    INSERT INTO pg_temp.share_proof (owner, share, views) VALUES (owner, share, views);
  END IF;
END $$;

CREATE FUNCTION public.sign_in_cleanup() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  gone integer;
BEGIN
  WITH stale AS (DELETE FROM public.known_devices
                  WHERE device_hash IS NOT NULL AND last_seen < now() - interval '400 days' RETURNING user_id)
  INSERT INTO public.known_devices (user_id, device_hash) SELECT DISTINCT user_id, NULL FROM stale ON CONFLICT DO NOTHING;
  DELETE FROM public.sign_in_notices WHERE created_at < now() - interval '90 days';
  GET DIAGNOSTICS gone = ROW_COUNT;
  RETURN gone;
END $$;

CREATE FUNCTION public.sign_in_first_device(uid integer, own_access text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $_$
  SELECT NOT EXISTS (SELECT 1 FROM public.known_devices d WHERE d.user_id = uid)
     AND NOT EXISTS (SELECT 1 FROM public.api_tokens t WHERE t.user_id = uid AND t.token <> own_access)
     AND NOT EXISTS (SELECT 1 FROM public.sign_in_notices n WHERE n.user_id = uid AND n.access_hash <> own_access)
     AND NOT EXISTS (SELECT 1 FROM public.user_sessions s
                      WHERE s.sid <> own_access AND s.sess->>'userId' ~ '^[0-9]{1,9}$'
                        AND (s.sess->>'userId')::integer = uid)
$_$;

CREATE FUNCTION public.sign_in_session_account(sess json) RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $_$
  SELECT CASE WHEN sess->>'userId' ~ '^[0-9]{1,9}$' THEN (sess->>'userId')::integer END
$_$;

CREATE FUNCTION public.sign_in_session_notice() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN
  INSERT INTO public.sign_in_notices (user_id, kind, access_hash, label)
  SELECT u.id, 'session', NEW.sid, left(NEW.sess->>'device', 100)
    FROM public.users u WHERE u.id = public.sign_in_session_account(NEW.sess);
  RETURN NULL;
END $$;

CREATE FUNCTION public.sign_in_token_guard() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN
  IF OLD.replaced_by IS NOT NULL
     AND (NEW.replaced_by IS NULL OR NEW.sliding OR NEW.never_expires
          OR COALESCE(NEW.expires_at, 'infinity') > COALESCE(OLD.expires_at, 'infinity')
          OR COALESCE(NEW.hard_expires_at, 'infinity') > COALESCE(OLD.hard_expires_at, 'infinity')) THEN
    RAISE EXCEPTION 'a replaced token stays replaced' USING ERRCODE = '42501';
  END IF;
  IF OLD.previous_token IS NOT NULL AND NEW.previous_token IS DISTINCT FROM OLD.previous_token
     AND EXISTS (SELECT 1 FROM public.api_tokens p WHERE p.token = OLD.previous_token) THEN
    RAISE EXCEPTION 'the predecessor still lives' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.sign_in_token_notice() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  first boolean := false;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.previous_token IS NULL THEN
    PERFORM pg_advisory_xact_lock(83, NEW.user_id);
    first := public.sign_in_first_device(NEW.user_id, NEW.token);
    IF first THEN
      INSERT INTO public.known_devices (user_id, device_hash) VALUES (NEW.user_id, NULL) ON CONFLICT DO NOTHING;
    END IF;
  END IF;
  INSERT INTO public.sign_in_notices (user_id, kind, access_hash, label, suppressed_at)
  VALUES (NEW.user_id, 'token', NEW.token, left(NEW.label, 100), CASE WHEN first THEN now() END);
  RETURN NULL;
END $$;

CREATE FUNCTION public.sign_in_token_renewal() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.api_tokens n JOIN public.api_tokens o ON o.token = n.previous_token
              WHERE n.token = NEW.token AND o.user_id = n.user_id AND o.replaced_by = n.token
                AND NOT o.sliding AND NOT o.never_expires
                AND o.expires_at > now() AND o.expires_at <= now() + interval '10 minutes'
                AND date_trunc('milliseconds', o.created_at) = date_trunc('milliseconds', n.created_at)
                AND NOT EXISTS (SELECT 1 FROM public.api_tokens x WHERE x.previous_token = o.token AND x.token <> n.token)) THEN
    UPDATE public.sign_in_notices SET suppressed_at = now()
     WHERE kind = 'token' AND access_hash = NEW.token AND user_id = NEW.user_id
       AND suppressed_at IS NULL AND sent_at IS NULL;
  END IF;
  RETURN NULL;
END $$;

SET default_tablespace = '';

SET default_table_access_method = heap;

CREATE TABLE public.account_link_invites (
    token_hash text NOT NULL,
    main_user_id integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    used_by integer
);

CREATE TABLE public.account_links (
    main_user_id integer NOT NULL,
    sub_user_id integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT account_links_no_self CHECK ((main_user_id <> sub_user_id))
);

CREATE TABLE public.admin_log (
    id integer NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    admin_id integer,
    target_id integer,
    target_name text,
    action text NOT NULL,
    details text
);

CREATE TABLE public.admin_takeovers (
    target_id integer NOT NULL,
    type text NOT NULL,
    initiated_by integer NOT NULL,
    password_hash text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    effective_at timestamp with time zone NOT NULL,
    cancel_hash text,
    CONSTRAINT admin_takeovers_check CHECK (((type = 'password'::text) = (password_hash IS NOT NULL))),
    CONSTRAINT admin_takeovers_type_check CHECK ((type = ANY (ARRAY['password'::text, 'second_factor'::text, 'deactivate'::text, 'revoke_role'::text, 'delete'::text])))
);

CREATE TABLE public.api_budget (
    user_id integer NOT NULL,
    window_start timestamp with time zone NOT NULL,
    units integer DEFAULT 0 NOT NULL,
    jobs integer DEFAULT 0 NOT NULL,
    last_allowed boolean DEFAULT true NOT NULL,
    CONSTRAINT api_budget_jobs_check CHECK ((jobs >= 0)),
    CONSTRAINT api_budget_units_check CHECK ((units >= 0))
);

CREATE TABLE public.api_cadence (
    api text NOT NULL,
    next_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.api_calls (
    day date NOT NULL,
    api text NOT NULL,
    account_id integer DEFAULT 0 NOT NULL,
    count integer DEFAULT 0 NOT NULL,
    CONSTRAINT api_calls_api_check CHECK ((api = ANY (ARRAY['bricklink'::text, 'rebrickable'::text, 'brickset'::text]))),
    CONSTRAINT api_calls_count_check CHECK ((count >= 0))
);

CREATE TABLE public.api_tokens (
    token text NOT NULL,
    user_id integer NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    last_used timestamp with time zone DEFAULT now(),
    expires_at timestamp with time zone,
    sliding boolean DEFAULT false NOT NULL,
    hard_expires_at timestamp with time zone,
    never_expires boolean DEFAULT false NOT NULL,
    label text,
    scope text DEFAULT 'app'::text NOT NULL,
    ip_range text,
    rotated_at timestamp with time zone DEFAULT now() NOT NULL,
    previous_token text,
    replaced_by text,
    CONSTRAINT api_tokens_scope_check CHECK ((scope = ANY (ARRAY['app'::text, 'voll'::text])))
);

CREATE TABLE public.api_tokens_consumed (
    token text NOT NULL,
    user_id integer NOT NULL,
    token_family timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.app_logs (
    id bigint NOT NULL,
    level character varying(10) DEFAULT 'info'::character varying NOT NULL,
    message text NOT NULL,
    logged_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.app_logs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.app_logs_id_seq OWNED BY public.app_logs.id;

CREATE TABLE public.jobs (
    id bigint NOT NULL,
    type text NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    user_id integer,
    dedupe_key text,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    max_attempts integer DEFAULT 5 NOT NULL,
    due_at timestamp with time zone DEFAULT now() NOT NULL,
    locked_by text,
    error_message text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deadline_at timestamp with time zone,
    started_at timestamp with time zone,
    progress jsonb,
    result jsonb,
    waiting boolean DEFAULT false NOT NULL,
    CONSTRAINT jobs_max_attempts_check CHECK ((max_attempts > 0)),
    CONSTRAINT jobs_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'running'::text, 'done'::text, 'error'::text, 'cancelled'::text])))
);

CREATE SEQUENCE public.auftraege_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.auftraege_id_seq OWNED BY public.jobs.id;

CREATE TABLE public.barcode_sets (
    barcode text NOT NULL,
    set_number text NOT NULL,
    source text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT barcode_sets_barcode_check CHECK ((barcode ~ '^[0-9]{5,13}$'::text)),
    CONSTRAINT barcode_sets_set_number_check CHECK ((set_number ~ '-[0-9]+$'::text)),
    CONSTRAINT barcode_sets_source_check CHECK ((source = ANY (ARRAY['rebrickable-ean'::text, 'brickset-ean'::text, 'brickset-item'::text, 'rebrickable-direct'::text])))
);

CREATE TABLE public.bl_mapping (
    type text NOT NULL,
    rb_id text NOT NULL,
    bl_id text,
    fetched_at timestamp with time zone DEFAULT now(),
    CONSTRAINT bl_mapping_type CHECK ((type = ANY (ARRAY['part'::text, 'fig'::text, 'set'::text])))
);

CREATE TABLE public.bl_mapping_custom (
    user_id integer NOT NULL,
    type text NOT NULL,
    rb_id text NOT NULL,
    bl_id text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT bl_mapping_custom_type CHECK ((type = ANY (ARRAY['part'::text, 'fig'::text, 'set'::text])))
);

CREATE TABLE public.catalog_cache (
    set_number text NOT NULL,
    is_gear boolean DEFAULT false NOT NULL,
    bl_type text,
    fetched_at timestamp with time zone DEFAULT now(),
    CONSTRAINT catalog_cache_set_number_with_version CHECK ((set_number ~ '-[0-9]+$'::text))
);

CREATE TABLE public.device_keys (
    user_id integer NOT NULL,
    token_family timestamp with time zone NOT NULL,
    public_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    attested boolean DEFAULT false NOT NULL
);

CREATE TABLE public.device_nonces (
    nonce text NOT NULL,
    user_id integer NOT NULL,
    token_family timestamp with time zone NOT NULL,
    from_qr boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL
);

CREATE SEQUENCE public.entry_version_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

CREATE TABLE public.exchange_rates (
    day date NOT NULL,
    currency character(3) NOT NULL,
    per_eur numeric NOT NULL,
    CONSTRAINT exchange_rates_currency_check CHECK (((currency ~ '^[A-Z]{3}$'::text) AND (currency <> 'EUR'::bpchar))),
    CONSTRAINT exchange_rates_per_eur_check CHECK ((per_eur > (0)::numeric))
);

CREATE TABLE public.global_settings (
    key text NOT NULL,
    value text NOT NULL,
    updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.household_former_links (
    main_user_id integer NOT NULL,
    sub_user_id integer NOT NULL,
    via_user_id integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.idempotency (
    user_id integer NOT NULL,
    key text NOT NULL,
    request text NOT NULL,
    status integer,
    response text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    has_effect boolean DEFAULT false NOT NULL,
    CONSTRAINT idempotency_key_check CHECK (((length(key) >= 1) AND (length(key) <= 100)))
);

CREATE TABLE public.image_misses (
    cache_key text NOT NULL,
    checked_at timestamp with time zone DEFAULT now() NOT NULL,
    reason text
);

CREATE TABLE public.image_wanted (
    url text NOT NULL,
    set_number text,
    requested_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.import_status (
    user_id integer NOT NULL,
    status text DEFAULT 'running'::text NOT NULL,
    total integer DEFAULT 0 NOT NULL,
    done integer DEFAULT 0 NOT NULL,
    current text,
    results jsonb DEFAULT '[]'::jsonb NOT NULL,
    error text,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    run_id text,
    CONSTRAINT import_status_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'running'::text, 'done'::text, 'error'::text, 'cancelled'::text])))
);

CREATE TABLE public.instructions (
    id integer NOT NULL,
    user_id integer NOT NULL,
    set_number text NOT NULL,
    url text NOT NULL,
    description text,
    local_path text,
    downloaded_at timestamp with time zone DEFAULT now(),
    CONSTRAINT instructions_set_number_with_version CHECK ((set_number ~ '-[0-9]+$'::text))
);

CREATE SEQUENCE public.instructions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.instructions_id_seq OWNED BY public.instructions.id;

CREATE TABLE public.job_exclusive_locks (
    type text NOT NULL
);

CREATE TABLE public.job_pauses (
    type text NOT NULL,
    until_at timestamp with time zone NOT NULL,
    reason text,
    level integer DEFAULT 0 NOT NULL
);

CREATE TABLE public.job_types (
    type text NOT NULL
);

CREATE TABLE public.known_devices (
    user_id integer NOT NULL,
    device_hash text,
    first_seen timestamp with time zone DEFAULT now() NOT NULL,
    last_seen timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT known_devices_device_hash_check CHECK ((device_hash ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE public.minifig_acquisitions (
    id integer NOT NULL,
    user_id integer NOT NULL,
    fig_number text NOT NULL,
    quantity integer DEFAULT 1 NOT NULL,
    unit_price numeric(12,4),
    condition text DEFAULT 'N'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    currency text NOT NULL,
    price_estimated boolean DEFAULT false NOT NULL,
    day date,
    CONSTRAINT minifig_acquisitions_condition CHECK ((condition = ANY (ARRAY['N'::text, 'U'::text]))),
    CONSTRAINT minifig_acquisitions_currency_iso CHECK ((currency ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT minifig_acquisitions_quantity_positive CHECK ((quantity > 0)),
    CONSTRAINT minifig_acquisitions_unit_price_not_negative CHECK ((unit_price >= (0)::numeric))
);

CREATE SEQUENCE public.minifig_acquisitions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.minifig_acquisitions_id_seq OWNED BY public.minifig_acquisitions.id;

CREATE TABLE public.minifig_custom (
    user_id integer NOT NULL,
    fig_number text NOT NULL,
    fig_name text,
    image_url text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.minifig_parts_cache (
    fig_number text NOT NULL,
    data text NOT NULL,
    fetched_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.minifig_price_cache (
    id integer NOT NULL,
    fig_number text NOT NULL,
    condition text DEFAULT 'U'::text NOT NULL,
    currency_code text NOT NULL,
    avg_price numeric(12,4),
    qty_avg_price numeric(12,4),
    fetched_at timestamp with time zone DEFAULT now(),
    estimated boolean DEFAULT false NOT NULL,
    coverage numeric(4,3),
    CONSTRAINT minifig_price_cache_avg_price_not_negative CHECK ((avg_price >= (0)::numeric)),
    CONSTRAINT minifig_price_cache_condition CHECK ((condition = ANY (ARRAY['N'::text, 'U'::text]))),
    CONSTRAINT minifig_price_cache_currency_code_iso CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT minifig_price_cache_qty_avg_price_not_negative CHECK ((qty_avg_price >= (0)::numeric))
);

CREATE SEQUENCE public.minifig_price_cache_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.minifig_price_cache_id_seq OWNED BY public.minifig_price_cache.id;

CREATE TABLE public.minifig_price_history (
    id integer NOT NULL,
    fig_number text NOT NULL,
    condition text DEFAULT 'U'::text NOT NULL,
    currency_code text NOT NULL,
    avg_price numeric(12,4),
    qty_avg_price numeric(12,4),
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    estimated boolean DEFAULT false NOT NULL,
    coverage numeric(4,3),
    CONSTRAINT minifig_price_history_avg_price_not_negative CHECK ((avg_price >= (0)::numeric)),
    CONSTRAINT minifig_price_history_condition CHECK ((condition = ANY (ARRAY['N'::text, 'U'::text]))),
    CONSTRAINT minifig_price_history_currency_code_iso CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT minifig_price_history_qty_avg_price_not_negative CHECK ((qty_avg_price >= (0)::numeric))
);

CREATE SEQUENCE public.minifig_price_history_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.minifig_price_history_id_seq OWNED BY public.minifig_price_history.id;

CREATE TABLE public.minifigs (
    id integer NOT NULL,
    user_id integer NOT NULL,
    set_number text,
    fig_number text NOT NULL,
    source text DEFAULT 'set'::text,
    storage_id integer,
    version bigint DEFAULT nextval('public.entry_version_seq'::regclass) NOT NULL,
    CONSTRAINT minifigs_set_number_with_version CHECK ((set_number ~ '-[0-9]+$'::text)),
    CONSTRAINT minifigs_source_check CHECK ((source = ANY (ARRAY['set'::text, 'manual'::text])))
);

CREATE TABLE public.minifigs_catalog (
    fig_number text NOT NULL,
    fig_name text,
    image_url text,
    image_local text,
    updated_at timestamp with time zone DEFAULT now()
);

CREATE SEQUENCE public.minifigs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.minifigs_id_seq OWNED BY public.minifigs.id;

CREATE TABLE public.trash (
    id integer NOT NULL,
    user_id integer NOT NULL,
    type text NOT NULL,
    number text NOT NULL,
    color_id integer,
    label text,
    rows jsonb NOT NULL,
    deleted_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT trash_type_check CHECK ((type = ANY (ARRAY['set'::text, 'teil'::text, 'figur'::text])))
);

CREATE SEQUENCE public.papierkorb_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.papierkorb_id_seq OWNED BY public.trash.id;

CREATE TABLE public.part_acquisitions (
    id integer NOT NULL,
    user_id integer NOT NULL,
    part_number text NOT NULL,
    color_id integer DEFAULT 9999 NOT NULL,
    quantity integer DEFAULT 1 NOT NULL,
    unit_price numeric(12,4),
    condition text DEFAULT 'N'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    currency text NOT NULL,
    price_estimated boolean DEFAULT false NOT NULL,
    day date,
    CONSTRAINT part_acquisitions_condition CHECK ((condition = ANY (ARRAY['N'::text, 'U'::text]))),
    CONSTRAINT part_acquisitions_currency_iso CHECK ((currency ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT part_acquisitions_quantity_positive CHECK ((quantity > 0)),
    CONSTRAINT part_acquisitions_unit_price_not_negative CHECK ((unit_price >= (0)::numeric))
);

CREATE SEQUENCE public.part_acquisitions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.part_acquisitions_id_seq OWNED BY public.part_acquisitions.id;

CREATE TABLE public.part_catalog (
    part_number text NOT NULL,
    part_name text,
    category_name text,
    updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.part_color_catalog (
    part_number text NOT NULL,
    color_id integer NOT NULL,
    color_name text,
    color_hex text,
    image_url text,
    image_local text,
    updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.part_color_custom (
    user_id integer NOT NULL,
    part_number text NOT NULL,
    color_id integer NOT NULL,
    color_name text,
    color_hex text,
    image_url text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.part_custom (
    user_id integer NOT NULL,
    part_number text NOT NULL,
    part_name text,
    category_name text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.part_price_cache (
    id integer NOT NULL,
    part_number text NOT NULL,
    color_id integer DEFAULT 0 NOT NULL,
    condition text DEFAULT 'U'::text NOT NULL,
    currency_code text NOT NULL,
    avg_price numeric(12,4),
    qty_avg_price numeric(12,4),
    fetched_at timestamp with time zone DEFAULT now(),
    CONSTRAINT part_price_cache_avg_price_not_negative CHECK ((avg_price >= (0)::numeric)),
    CONSTRAINT part_price_cache_condition CHECK ((condition = ANY (ARRAY['N'::text, 'U'::text]))),
    CONSTRAINT part_price_cache_currency_code_iso CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT part_price_cache_qty_avg_price_not_negative CHECK ((qty_avg_price >= (0)::numeric))
);

CREATE SEQUENCE public.part_price_cache_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.part_price_cache_id_seq OWNED BY public.part_price_cache.id;

CREATE TABLE public.part_price_history (
    id integer NOT NULL,
    part_number text NOT NULL,
    color_id integer DEFAULT 0 NOT NULL,
    condition text DEFAULT 'U'::text NOT NULL,
    currency_code text NOT NULL,
    avg_price numeric(12,4),
    qty_avg_price numeric(12,4),
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT part_price_history_avg_price_not_negative CHECK ((avg_price >= (0)::numeric)),
    CONSTRAINT part_price_history_condition CHECK ((condition = ANY (ARRAY['N'::text, 'U'::text]))),
    CONSTRAINT part_price_history_currency_code_iso CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT part_price_history_qty_avg_price_not_negative CHECK ((qty_avg_price >= (0)::numeric))
);

CREATE SEQUENCE public.part_price_history_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.part_price_history_id_seq OWNED BY public.part_price_history.id;

CREATE TABLE public.parts (
    id integer NOT NULL,
    user_id integer NOT NULL,
    set_number text,
    part_number text NOT NULL,
    color_id integer DEFAULT 9999 NOT NULL,
    source text DEFAULT 'set'::text,
    storage_id integer,
    added_at timestamp with time zone DEFAULT now(),
    version bigint DEFAULT nextval('public.entry_version_seq'::regclass) NOT NULL,
    CONSTRAINT parts_set_number_with_version CHECK ((set_number ~ '-[0-9]+$'::text)),
    CONSTRAINT parts_source_check CHECK ((source = ANY (ARRAY['set'::text, 'manual'::text])))
);

CREATE TABLE public.parts_catalog_pending (
    id bigint NOT NULL,
    number text NOT NULL
);

CREATE SEQUENCE public.parts_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.parts_id_seq OWNED BY public.parts.id;

CREATE SEQUENCE public.parts_katalog_offen_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.parts_katalog_offen_id_seq OWNED BY public.parts_catalog_pending.id;

CREATE TABLE public.parts_summary (
    user_id integer NOT NULL,
    part_key text NOT NULL,
    color_id integer NOT NULL,
    part_number text,
    bl_part_number text,
    part_name text,
    color_name text,
    color_hex text,
    category_name text,
    image_url text,
    image_local text,
    is_spare boolean DEFAULT false NOT NULL,
    total_quantity bigint DEFAULT 0,
    in_sets text,
    storage text
);

CREATE TABLE public.parts_summary_state (
    user_id integer NOT NULL,
    built_version bigint DEFAULT 0 NOT NULL,
    built_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.parts_version_user (
    user_id integer NOT NULL,
    v bigint DEFAULT 0 NOT NULL
);

CREATE TABLE public.passkeys (
    id integer NOT NULL,
    user_id integer NOT NULL,
    credential_id text NOT NULL,
    public_key bytea NOT NULL,
    sign_count bigint DEFAULT 0 NOT NULL,
    transports text,
    name text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used timestamp with time zone
);

CREATE SEQUENCE public.passkeys_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.passkeys_id_seq OWNED BY public.passkeys.id;

CREATE TABLE public.pdf_tickets (
    ticket_hash text NOT NULL,
    user_id integer NOT NULL,
    target text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT pdf_tickets_target_check CHECK (((length(target) >= 1) AND (length(target) <= 40))),
    CONSTRAINT pdf_tickets_ticket_hash_check CHECK ((length(ticket_hash) = 64))
);

CREATE TABLE public.price_alerts (
    user_id integer NOT NULL,
    set_number text NOT NULL,
    condition text DEFAULT 'N'::text NOT NULL,
    direction text NOT NULL,
    threshold numeric(12,4) NOT NULL,
    currency_code text NOT NULL,
    triggered boolean DEFAULT false NOT NULL,
    last_triggered_at timestamp with time zone,
    last_price numeric(12,4),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT price_alerts_condition CHECK ((condition = ANY (ARRAY['N'::text, 'U'::text]))),
    CONSTRAINT price_alerts_currency_code_iso CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT price_alerts_direction CHECK ((direction = ANY (ARRAY['below'::text, 'above'::text]))),
    CONSTRAINT price_alerts_set_number_with_version CHECK ((set_number ~ '-[0-9]+$'::text)),
    CONSTRAINT price_alerts_threshold CHECK ((threshold > (0)::numeric))
);

CREATE TABLE public.price_cache (
    id integer NOT NULL,
    set_number text NOT NULL,
    condition text DEFAULT 'N'::text NOT NULL,
    currency_code text NOT NULL,
    min_price numeric(12,4),
    avg_price numeric(12,4),
    max_price numeric(12,4),
    qty_avg_price numeric(12,4),
    total_quantity integer,
    fetched_at timestamp with time zone DEFAULT now(),
    CONSTRAINT price_cache_avg_price_not_negative CHECK ((avg_price >= (0)::numeric)),
    CONSTRAINT price_cache_condition CHECK ((condition = ANY (ARRAY['N'::text, 'U'::text]))),
    CONSTRAINT price_cache_currency_code_iso CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT price_cache_max_price_not_negative CHECK ((max_price >= (0)::numeric)),
    CONSTRAINT price_cache_min_price_not_negative CHECK ((min_price >= (0)::numeric)),
    CONSTRAINT price_cache_qty_avg_price_not_negative CHECK ((qty_avg_price >= (0)::numeric))
);

CREATE SEQUENCE public.price_cache_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.price_cache_id_seq OWNED BY public.price_cache.id;

CREATE TABLE public.price_history (
    id integer NOT NULL,
    set_number text NOT NULL,
    condition text DEFAULT 'N'::text NOT NULL,
    currency_code text NOT NULL,
    avg_price numeric(12,4),
    qty_avg_price numeric(12,4),
    min_price numeric(12,4),
    max_price numeric(12,4),
    recorded_at timestamp with time zone DEFAULT now(),
    CONSTRAINT price_history_avg_price_not_negative CHECK ((avg_price >= (0)::numeric)),
    CONSTRAINT price_history_condition CHECK ((condition = ANY (ARRAY['N'::text, 'U'::text]))),
    CONSTRAINT price_history_currency_code_iso CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT price_history_max_price_not_negative CHECK ((max_price >= (0)::numeric)),
    CONSTRAINT price_history_min_price_not_negative CHECK ((min_price >= (0)::numeric)),
    CONSTRAINT price_history_qty_avg_price_not_negative CHECK ((qty_avg_price >= (0)::numeric))
);

CREATE SEQUENCE public.price_history_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.price_history_id_seq OWNED BY public.price_history.id;

CREATE TABLE public.qr_login_tokens (
    token text NOT NULL,
    user_id integer NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    token_days integer,
    id bigint NOT NULL,
    pickup_code text,
    code_hash text,
    device text,
    ip_range text,
    failed_attempts integer DEFAULT 0 NOT NULL,
    confirmed_at timestamp with time zone,
    rejected_at timestamp with time zone,
    picked_up_at timestamp with time zone
);

ALTER TABLE public.qr_login_tokens ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.qr_login_tokens_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.rate_limit_attempts (
    key text NOT NULL,
    count integer DEFAULT 1 NOT NULL,
    first_at timestamp with time zone DEFAULT now() NOT NULL,
    last_at timestamp with time zone,
    ongoing integer DEFAULT 0 NOT NULL,
    ongoing_since timestamp with time zone
);

CREATE TABLE public.rb_colors (
    id integer NOT NULL,
    name text,
    rgb text,
    is_trans boolean DEFAULT false NOT NULL,
    bl_color_id integer
);

CREATE TABLE public.rb_inventories (
    id integer NOT NULL,
    set_num text,
    version integer,
    CONSTRAINT rb_inventories_set_number_with_version CHECK ((set_num ~ '-[0-9]+$'::text))
);

CREATE TABLE public.rb_inventory_minifigs (
    id integer NOT NULL,
    inventory_id integer NOT NULL,
    fig_num text NOT NULL,
    quantity integer
);

CREATE SEQUENCE public.rb_inventory_minifigs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.rb_inventory_minifigs_id_seq OWNED BY public.rb_inventory_minifigs.id;

CREATE TABLE public.rb_inventory_parts (
    id integer NOT NULL,
    inventory_id integer NOT NULL,
    part_num text NOT NULL,
    color_id integer,
    quantity integer,
    is_spare boolean DEFAULT false NOT NULL,
    img_url text
);

CREATE SEQUENCE public.rb_inventory_parts_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.rb_inventory_parts_id_seq OWNED BY public.rb_inventory_parts.id;

CREATE TABLE public.rb_part_categories (
    id integer NOT NULL,
    name text
);

CREATE TABLE public.rb_parts (
    part_num text NOT NULL,
    name text,
    part_cat_id integer,
    part_img_url text
);

CREATE TABLE public.rb_sets (
    set_num text NOT NULL,
    name text,
    year integer,
    theme_id integer,
    num_parts integer,
    set_img_url text,
    source text DEFAULT 'csv'::text NOT NULL,
    CONSTRAINT rb_sets_origin CHECK ((source = ANY (ARRAY['csv'::text, 'api'::text])))
);

CREATE TABLE public.rb_themes (
    id integer NOT NULL,
    name text,
    parent_id integer
);

CREATE TABLE public.request_keys (
    user_id integer NOT NULL,
    token_family timestamp with time zone NOT NULL,
    public_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.request_proof_nonces (
    user_id integer NOT NULL,
    token_family timestamp with time zone NOT NULL,
    nonce text NOT NULL,
    expires_at timestamp with time zone NOT NULL
);

CREATE TABLE public.run_state (
    key text NOT NULL,
    value text DEFAULT ''::text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.schema_migrations (
    name text NOT NULL,
    applied_at timestamp with time zone DEFAULT now() NOT NULL,
    checksum text
);

CREATE TABLE public.second_factor (
    user_id integer NOT NULL,
    secret text NOT NULL,
    active boolean DEFAULT false NOT NULL,
    last_step bigint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.second_factor_codes (
    id integer NOT NULL,
    user_id integer NOT NULL,
    code_hash text NOT NULL,
    consumed_at timestamp with time zone
);

CREATE TABLE public.set_acquisitions (
    id integer NOT NULL,
    user_id integer NOT NULL,
    set_number text NOT NULL,
    quantity integer DEFAULT 1 NOT NULL,
    purchase_price numeric(12,4),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    condition text DEFAULT 'N'::text NOT NULL,
    currency text NOT NULL,
    price_estimated boolean DEFAULT false NOT NULL,
    day date,
    CONSTRAINT set_acquisitions_condition CHECK ((condition = ANY (ARRAY['N'::text, 'U'::text]))),
    CONSTRAINT set_acquisitions_currency_iso CHECK ((currency ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT set_acquisitions_purchase_price_not_negative CHECK ((purchase_price >= (0)::numeric)),
    CONSTRAINT set_acquisitions_quantity_positive CHECK ((quantity > 0)),
    CONSTRAINT set_acquisitions_set_number_with_version CHECK ((set_number ~ '-[0-9]+$'::text))
);

CREATE SEQUENCE public.set_acquisitions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.set_acquisitions_id_seq OWNED BY public.set_acquisitions.id;

CREATE TABLE public.set_aliases (
    alias text NOT NULL,
    set_number text NOT NULL,
    source text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT set_aliases_alias_check CHECK ((alias ~ '-[0-9]+$'::text)),
    CONSTRAINT set_aliases_check CHECK (((set_number ~ '-[0-9]+$'::text) AND (set_number <> alias))),
    CONSTRAINT set_aliases_source_check CHECK ((source = ANY (ARRAY['brickset_item'::text, 'rebrickable_search'::text])))
);

CREATE TABLE public.set_catalog (
    set_number text NOT NULL,
    minifigs integer,
    image_url text,
    image_local text,
    brickset_id integer,
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT set_catalog_set_number_with_version CHECK ((set_number ~ '-[0-9]+$'::text))
);

CREATE TABLE public.set_minifigs (
    set_number text NOT NULL,
    fig_number text NOT NULL,
    quantity integer DEFAULT 1 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT set_minifigs_quantity_positive CHECK ((quantity > 0)),
    CONSTRAINT set_minifigs_set_number_with_version CHECK ((set_number ~ '-[0-9]+$'::text))
);

CREATE VIEW public.set_minifigs_catalog WITH (security_invoker='true') AS
 SELECT f.set_number,
    f.fig_number,
    mc.fig_name,
    f.quantity,
    mc.image_url,
    mc.image_local,
    f.updated_at
   FROM (public.set_minifigs f
     LEFT JOIN public.minifigs_catalog mc ON ((mc.fig_number = f.fig_number)));

CREATE TABLE public.set_parts (
    set_number text NOT NULL,
    part_number text NOT NULL,
    color_id integer NOT NULL,
    is_spare boolean DEFAULT false NOT NULL,
    quantity integer DEFAULT 1,
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT set_parts_set_number_with_version CHECK ((set_number ~ '-[0-9]+$'::text))
);

CREATE VIEW public.set_parts_catalog WITH (security_invoker='true') AS
 SELECT t.set_number,
    t.part_number,
    pc.part_name,
    t.color_id,
    pcc.color_name,
    pcc.color_hex,
    pc.category_name,
    pcc.image_url,
    pcc.image_local,
    t.is_spare,
    t.quantity,
    t.updated_at
   FROM ((public.set_parts t
     LEFT JOIN public.part_catalog pc ON ((pc.part_number = t.part_number)))
     LEFT JOIN public.part_color_catalog pcc ON (((pcc.part_number = t.part_number) AND (pcc.color_id = t.color_id))));

CREATE TABLE public.sets (
    id integer NOT NULL,
    user_id integer NOT NULL,
    set_number text NOT NULL,
    added_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    storage_id integer,
    CONSTRAINT sets_set_number_with_version CHECK ((set_number ~ '-[0-9]+$'::text))
);

CREATE SEQUENCE public.sets_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.sets_id_seq OWNED BY public.sets.id;

CREATE TABLE public.share_access_log (
    id bigint NOT NULL,
    share_id integer NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    event text NOT NULL,
    client text NOT NULL,
    CONSTRAINT share_access_log_client_check CHECK ((client = ANY (ARRAY['web'::text, 'app'::text]))),
    CONSTRAINT share_access_log_event_check CHECK ((event = ANY (ARRAY['code_sent'::text, 'confirmed'::text, 'opened'::text])))
);

ALTER TABLE public.share_access_log ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.share_access_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.share_codes (
    share_id integer NOT NULL,
    code_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    CONSTRAINT share_codes_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT share_codes_code_hash_check CHECK ((code_hash ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE public.share_sessions (
    session_hash text NOT NULL,
    share_id integer NOT NULL,
    client text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT share_sessions_client_check CHECK ((client = ANY (ARRAY['web'::text, 'app'::text]))),
    CONSTRAINT share_sessions_session_hash_check CHECK ((session_hash ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE public.shared_instructions (
    id integer NOT NULL,
    set_number text NOT NULL,
    url text NOT NULL,
    description text,
    local_path text,
    fetched_at timestamp with time zone DEFAULT now()
);

CREATE SEQUENCE public.shared_instructions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.shared_instructions_id_seq OWNED BY public.shared_instructions.id;

CREATE TABLE public.shares (
    id integer NOT NULL,
    user_id integer NOT NULL,
    email text NOT NULL,
    invitee_name text NOT NULL,
    owner_name text NOT NULL,
    views text[] NOT NULL,
    show_purchase_prices boolean DEFAULT true NOT NULL,
    language text DEFAULT 'de'::text NOT NULL,
    token_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '90 days'::interval) NOT NULL,
    revoked_at timestamp with time zone,
    last_opened_at timestamp with time zone,
    CONSTRAINT shares_email_check CHECK (((length(email) >= 3) AND (length(email) <= 254))),
    CONSTRAINT shares_invitee_name_check CHECK (((length(invitee_name) >= 1) AND (length(invitee_name) <= 80))),
    CONSTRAINT shares_language_check CHECK ((language = ANY (ARRAY['de'::text, 'en'::text]))),
    CONSTRAINT shares_owner_name_check CHECK (((length(owner_name) >= 1) AND (length(owner_name) <= 80))),
    CONSTRAINT shares_token_hash_check CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT shares_views_check CHECK (((cardinality(views) > 0) AND (views <@ ARRAY['sets'::text, 'parts'::text, 'minifigs'::text, 'wanted'::text, 'finances'::text])))
);

ALTER TABLE public.shares ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.shares_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.sign_in_notices (
    id bigint NOT NULL,
    user_id integer NOT NULL,
    kind text NOT NULL,
    access_hash text NOT NULL,
    label text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    suppressed_at timestamp with time zone,
    sent_at timestamp with time zone,
    CONSTRAINT sign_in_notices_kind_check CHECK ((kind = ANY (ARRAY['session'::text, 'token'::text])))
);

ALTER TABLE public.sign_in_notices ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.sign_in_notices_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.step_up_approvals (
    user_id integer NOT NULL,
    token_family timestamp with time zone NOT NULL,
    action text NOT NULL,
    until_at timestamp with time zone NOT NULL,
    max_until timestamp with time zone NOT NULL,
    CONSTRAINT step_up_approvals_action_check CHECK ((action = ANY (ARRAY['voucher'::text, 'admin'::text, 'second_factor'::text])))
);

CREATE TABLE public.step_up_challenges (
    challenge text NOT NULL,
    user_id integer NOT NULL,
    token_family timestamp with time zone NOT NULL,
    action text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT step_up_challenges_action_check CHECK ((action = ANY (ARRAY['voucher'::text, 'admin'::text, 'second_factor'::text])))
);

CREATE TABLE public.storage_locations (
    id integer NOT NULL,
    user_id integer NOT NULL,
    name text NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);

CREATE SEQUENCE public.storage_locations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.storage_locations_id_seq OWNED BY public.storage_locations.id;

CREATE TABLE public.subsets_cache (
    set_number text NOT NULL,
    data text NOT NULL,
    fetched_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.user_sessions (
    sid character varying NOT NULL,
    sess json NOT NULL,
    expire timestamp with time zone NOT NULL
);

CREATE TABLE public.user_settings (
    user_id integer NOT NULL,
    key text NOT NULL,
    value text NOT NULL,
    updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.users (
    id integer NOT NULL,
    username text NOT NULL,
    email text,
    first_name text,
    last_name text,
    password_hash text NOT NULL,
    is_admin boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    email_verified boolean DEFAULT false NOT NULL,
    verification_token text,
    token_expires timestamp with time zone,
    reset_token text,
    reset_token_expires timestamp with time zone,
    must_change_password boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    session_version integer DEFAULT 0 NOT NULL,
    registration_pending boolean DEFAULT false NOT NULL,
    new_email text,
    new_email_token text,
    new_email_until timestamp with time zone,
    email_revert_token text,
    email_revert_until timestamp with time zone,
    email_revert_to text
);

CREATE SEQUENCE public.users_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.users_id_seq OWNED BY public.users.id;

CREATE SEQUENCE public.verwaltungsprotokoll_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.verwaltungsprotokoll_id_seq OWNED BY public.admin_log.id;

CREATE TABLE public.voucher_balance_throttle (
    id smallint DEFAULT 1 NOT NULL,
    last_checked_at timestamp with time zone,
    locked_until timestamp with time zone,
    CONSTRAINT voucher_balance_throttle_id_check CHECK ((id = 1))
);

CREATE TABLE public.vouchers (
    id integer NOT NULL,
    user_id integer NOT NULL,
    number text NOT NULL,
    pin text,
    amount numeric(12,4) NOT NULL,
    currency text NOT NULL,
    pdf_path text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    balance_checked_at timestamp with time zone,
    number_search text,
    deleted_at timestamp with time zone,
    CONSTRAINT vouchers_amount_not_negative CHECK ((amount >= (0)::numeric)),
    CONSTRAINT vouchers_currency_iso CHECK ((currency ~ '^[A-Z]{3}$'::text))
);

CREATE SEQUENCE public.vouchers_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.vouchers_id_seq OWNED BY public.vouchers.id;

CREATE TABLE public.wanted (
    id integer NOT NULL,
    user_id integer NOT NULL,
    set_number text NOT NULL,
    condition text DEFAULT 'N'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT wanted_condition CHECK ((condition = ANY (ARRAY['N'::text, 'U'::text]))),
    CONSTRAINT wanted_set_number_with_version CHECK ((set_number ~ '-[0-9]+$'::text))
);

CREATE SEQUENCE public.wanted_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.wanted_id_seq OWNED BY public.wanted.id;

CREATE TABLE public.webauthn_challenges (
    challenge text NOT NULL,
    user_id integer,
    purpose text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT webauthn_challenges_purpose_check CHECK ((purpose = ANY (ARRAY['register'::text, 'login'::text, 'second_factor'::text])))
);

CREATE SEQUENCE public.zweiter_faktor_codes_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.zweiter_faktor_codes_id_seq OWNED BY public.second_factor_codes.id;

ALTER TABLE ONLY public.admin_log ALTER COLUMN id SET DEFAULT nextval('public.verwaltungsprotokoll_id_seq'::regclass);

ALTER TABLE ONLY public.app_logs ALTER COLUMN id SET DEFAULT nextval('public.app_logs_id_seq'::regclass);

ALTER TABLE ONLY public.instructions ALTER COLUMN id SET DEFAULT nextval('public.instructions_id_seq'::regclass);

ALTER TABLE ONLY public.jobs ALTER COLUMN id SET DEFAULT nextval('public.auftraege_id_seq'::regclass);

ALTER TABLE ONLY public.minifig_acquisitions ALTER COLUMN id SET DEFAULT nextval('public.minifig_acquisitions_id_seq'::regclass);

ALTER TABLE ONLY public.minifig_price_cache ALTER COLUMN id SET DEFAULT nextval('public.minifig_price_cache_id_seq'::regclass);

ALTER TABLE ONLY public.minifig_price_history ALTER COLUMN id SET DEFAULT nextval('public.minifig_price_history_id_seq'::regclass);

ALTER TABLE ONLY public.minifigs ALTER COLUMN id SET DEFAULT nextval('public.minifigs_id_seq'::regclass);

ALTER TABLE ONLY public.part_acquisitions ALTER COLUMN id SET DEFAULT nextval('public.part_acquisitions_id_seq'::regclass);

ALTER TABLE ONLY public.part_price_cache ALTER COLUMN id SET DEFAULT nextval('public.part_price_cache_id_seq'::regclass);

ALTER TABLE ONLY public.part_price_history ALTER COLUMN id SET DEFAULT nextval('public.part_price_history_id_seq'::regclass);

ALTER TABLE ONLY public.parts ALTER COLUMN id SET DEFAULT nextval('public.parts_id_seq'::regclass);

ALTER TABLE ONLY public.parts_catalog_pending ALTER COLUMN id SET DEFAULT nextval('public.parts_katalog_offen_id_seq'::regclass);

ALTER TABLE ONLY public.passkeys ALTER COLUMN id SET DEFAULT nextval('public.passkeys_id_seq'::regclass);

ALTER TABLE ONLY public.price_cache ALTER COLUMN id SET DEFAULT nextval('public.price_cache_id_seq'::regclass);

ALTER TABLE ONLY public.price_history ALTER COLUMN id SET DEFAULT nextval('public.price_history_id_seq'::regclass);

ALTER TABLE ONLY public.rb_inventory_minifigs ALTER COLUMN id SET DEFAULT nextval('public.rb_inventory_minifigs_id_seq'::regclass);

ALTER TABLE ONLY public.rb_inventory_parts ALTER COLUMN id SET DEFAULT nextval('public.rb_inventory_parts_id_seq'::regclass);

ALTER TABLE ONLY public.second_factor_codes ALTER COLUMN id SET DEFAULT nextval('public.zweiter_faktor_codes_id_seq'::regclass);

ALTER TABLE ONLY public.set_acquisitions ALTER COLUMN id SET DEFAULT nextval('public.set_acquisitions_id_seq'::regclass);

ALTER TABLE ONLY public.sets ALTER COLUMN id SET DEFAULT nextval('public.sets_id_seq'::regclass);

ALTER TABLE ONLY public.shared_instructions ALTER COLUMN id SET DEFAULT nextval('public.shared_instructions_id_seq'::regclass);

ALTER TABLE ONLY public.storage_locations ALTER COLUMN id SET DEFAULT nextval('public.storage_locations_id_seq'::regclass);

ALTER TABLE ONLY public.trash ALTER COLUMN id SET DEFAULT nextval('public.papierkorb_id_seq'::regclass);

ALTER TABLE ONLY public.users ALTER COLUMN id SET DEFAULT nextval('public.users_id_seq'::regclass);

ALTER TABLE ONLY public.vouchers ALTER COLUMN id SET DEFAULT nextval('public.vouchers_id_seq'::regclass);

ALTER TABLE ONLY public.wanted ALTER COLUMN id SET DEFAULT nextval('public.wanted_id_seq'::regclass);

ALTER TABLE ONLY public.account_link_invites
    ADD CONSTRAINT account_link_invites_pkey PRIMARY KEY (token_hash);

ALTER TABLE ONLY public.account_links
    ADD CONSTRAINT account_links_pkey PRIMARY KEY (main_user_id, sub_user_id);

ALTER TABLE ONLY public.admin_log
    ADD CONSTRAINT admin_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.admin_takeovers
    ADD CONSTRAINT admin_takeovers_pkey PRIMARY KEY (target_id, type);

ALTER TABLE ONLY public.api_budget
    ADD CONSTRAINT api_budget_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.api_cadence
    ADD CONSTRAINT api_cadence_pkey PRIMARY KEY (api);

ALTER TABLE ONLY public.api_calls
    ADD CONSTRAINT api_calls_pkey PRIMARY KEY (day, api, account_id);

ALTER TABLE ONLY public.api_tokens_consumed
    ADD CONSTRAINT api_tokens_consumed_pkey PRIMARY KEY (token);

ALTER TABLE ONLY public.api_tokens
    ADD CONSTRAINT api_tokens_pkey PRIMARY KEY (token);

ALTER TABLE ONLY public.app_logs
    ADD CONSTRAINT app_logs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.barcode_sets
    ADD CONSTRAINT barcode_sets_pkey PRIMARY KEY (barcode);

ALTER TABLE ONLY public.bl_mapping_custom
    ADD CONSTRAINT bl_mapping_custom_pkey PRIMARY KEY (user_id, type, rb_id);

ALTER TABLE ONLY public.bl_mapping
    ADD CONSTRAINT bl_mapping_pkey PRIMARY KEY (type, rb_id);

ALTER TABLE ONLY public.catalog_cache
    ADD CONSTRAINT catalog_cache_pkey PRIMARY KEY (set_number);

ALTER TABLE ONLY public.device_keys
    ADD CONSTRAINT device_keys_pkey PRIMARY KEY (user_id, token_family);

ALTER TABLE ONLY public.device_nonces
    ADD CONSTRAINT device_nonces_pkey PRIMARY KEY (nonce);

ALTER TABLE ONLY public.exchange_rates
    ADD CONSTRAINT exchange_rates_pkey PRIMARY KEY (currency, day);

ALTER TABLE ONLY public.global_settings
    ADD CONSTRAINT global_settings_pkey PRIMARY KEY (key);

ALTER TABLE ONLY public.household_former_links
    ADD CONSTRAINT household_former_links_pkey PRIMARY KEY (main_user_id, sub_user_id);

ALTER TABLE ONLY public.idempotency
    ADD CONSTRAINT idempotency_pkey PRIMARY KEY (user_id, key);

ALTER TABLE ONLY public.image_misses
    ADD CONSTRAINT image_misses_pkey PRIMARY KEY (cache_key);

ALTER TABLE ONLY public.image_wanted
    ADD CONSTRAINT image_wanted_pkey PRIMARY KEY (url);

ALTER TABLE ONLY public.import_status
    ADD CONSTRAINT import_status_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.instructions
    ADD CONSTRAINT instructions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.job_exclusive_locks
    ADD CONSTRAINT job_exclusive_locks_pkey PRIMARY KEY (type);

ALTER TABLE ONLY public.job_pauses
    ADD CONSTRAINT job_pauses_pkey PRIMARY KEY (type);

ALTER TABLE ONLY public.job_types
    ADD CONSTRAINT job_types_pkey PRIMARY KEY (type);

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.minifig_acquisitions
    ADD CONSTRAINT minifig_acquisitions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.minifig_custom
    ADD CONSTRAINT minifig_custom_pkey PRIMARY KEY (user_id, fig_number);

ALTER TABLE ONLY public.minifig_parts_cache
    ADD CONSTRAINT minifig_parts_cache_pkey PRIMARY KEY (fig_number);

ALTER TABLE ONLY public.minifig_price_cache
    ADD CONSTRAINT minifig_price_cache_fig_number_condition_currency_code_key UNIQUE (fig_number, condition, currency_code);

ALTER TABLE ONLY public.minifig_price_cache
    ADD CONSTRAINT minifig_price_cache_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.minifig_price_history
    ADD CONSTRAINT minifig_price_history_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.minifigs_catalog
    ADD CONSTRAINT minifigs_catalog_pkey PRIMARY KEY (fig_number);

ALTER TABLE ONLY public.minifigs
    ADD CONSTRAINT minifigs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.part_acquisitions
    ADD CONSTRAINT part_acquisitions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.part_catalog
    ADD CONSTRAINT part_catalog_pkey PRIMARY KEY (part_number);

ALTER TABLE ONLY public.part_color_catalog
    ADD CONSTRAINT part_color_catalog_pkey PRIMARY KEY (part_number, color_id);

ALTER TABLE ONLY public.part_color_custom
    ADD CONSTRAINT part_color_custom_pkey PRIMARY KEY (user_id, part_number, color_id);

ALTER TABLE ONLY public.part_custom
    ADD CONSTRAINT part_custom_pkey PRIMARY KEY (user_id, part_number);

ALTER TABLE ONLY public.part_price_cache
    ADD CONSTRAINT part_price_cache_part_number_color_id_condition_currency_co_key UNIQUE (part_number, color_id, condition, currency_code);

ALTER TABLE ONLY public.part_price_cache
    ADD CONSTRAINT part_price_cache_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.part_price_history
    ADD CONSTRAINT part_price_history_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.parts_catalog_pending
    ADD CONSTRAINT parts_catalog_pending_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.parts
    ADD CONSTRAINT parts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.parts_summary
    ADD CONSTRAINT parts_summary_pkey PRIMARY KEY (user_id, part_key, color_id);

ALTER TABLE ONLY public.parts_summary_state
    ADD CONSTRAINT parts_summary_state_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.parts_version_user
    ADD CONSTRAINT parts_version_user_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.passkeys
    ADD CONSTRAINT passkeys_credential_id_key UNIQUE (credential_id);

ALTER TABLE ONLY public.passkeys
    ADD CONSTRAINT passkeys_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.pdf_tickets
    ADD CONSTRAINT pdf_tickets_pkey PRIMARY KEY (ticket_hash);

ALTER TABLE ONLY public.price_alerts
    ADD CONSTRAINT price_alerts_pkey PRIMARY KEY (user_id, set_number, condition);

ALTER TABLE ONLY public.price_cache
    ADD CONSTRAINT price_cache_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.price_cache
    ADD CONSTRAINT price_cache_set_number_condition_currency_code_key UNIQUE (set_number, condition, currency_code);

ALTER TABLE ONLY public.price_history
    ADD CONSTRAINT price_history_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.qr_login_tokens
    ADD CONSTRAINT qr_login_tokens_pkey PRIMARY KEY (token);

ALTER TABLE ONLY public.rate_limit_attempts
    ADD CONSTRAINT rate_limit_attempts_pkey PRIMARY KEY (key);

ALTER TABLE ONLY public.rb_colors
    ADD CONSTRAINT rb_colors_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.rb_inventories
    ADD CONSTRAINT rb_inventories_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.rb_inventory_minifigs
    ADD CONSTRAINT rb_inventory_minifigs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.rb_inventory_parts
    ADD CONSTRAINT rb_inventory_parts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.rb_part_categories
    ADD CONSTRAINT rb_part_categories_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.rb_parts
    ADD CONSTRAINT rb_parts_pkey PRIMARY KEY (part_num);

ALTER TABLE ONLY public.rb_sets
    ADD CONSTRAINT rb_sets_pkey PRIMARY KEY (set_num);

ALTER TABLE ONLY public.rb_themes
    ADD CONSTRAINT rb_themes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.request_keys
    ADD CONSTRAINT request_keys_pkey PRIMARY KEY (user_id, token_family);

ALTER TABLE ONLY public.request_proof_nonces
    ADD CONSTRAINT request_proof_nonces_pkey PRIMARY KEY (user_id, token_family, nonce);

ALTER TABLE ONLY public.run_state
    ADD CONSTRAINT run_state_pkey PRIMARY KEY (key);

ALTER TABLE ONLY public.schema_migrations
    ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (name);

ALTER TABLE ONLY public.second_factor_codes
    ADD CONSTRAINT second_factor_codes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.second_factor
    ADD CONSTRAINT second_factor_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.set_acquisitions
    ADD CONSTRAINT set_acquisitions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.set_aliases
    ADD CONSTRAINT set_aliases_pkey PRIMARY KEY (alias);

ALTER TABLE ONLY public.set_catalog
    ADD CONSTRAINT set_catalog_pkey PRIMARY KEY (set_number);

ALTER TABLE ONLY public.set_minifigs
    ADD CONSTRAINT set_minifigs_pkey PRIMARY KEY (set_number, fig_number);

ALTER TABLE ONLY public.set_parts
    ADD CONSTRAINT set_parts_pkey PRIMARY KEY (set_number, part_number, color_id);

ALTER TABLE ONLY public.sets
    ADD CONSTRAINT sets_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sets
    ADD CONSTRAINT sets_user_id_set_number_key UNIQUE (user_id, set_number);

ALTER TABLE ONLY public.share_access_log
    ADD CONSTRAINT share_access_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.share_codes
    ADD CONSTRAINT share_codes_pkey PRIMARY KEY (share_id);

ALTER TABLE ONLY public.share_sessions
    ADD CONSTRAINT share_sessions_pkey PRIMARY KEY (session_hash);

ALTER TABLE ONLY public.shared_instructions
    ADD CONSTRAINT shared_instructions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.shared_instructions
    ADD CONSTRAINT shared_instructions_set_number_url_key UNIQUE (set_number, url);

ALTER TABLE ONLY public.shares
    ADD CONSTRAINT shares_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.shares
    ADD CONSTRAINT shares_token_hash_key UNIQUE (token_hash);

ALTER TABLE ONLY public.sign_in_notices
    ADD CONSTRAINT sign_in_notices_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.step_up_approvals
    ADD CONSTRAINT step_up_approvals_pkey PRIMARY KEY (user_id, token_family, action);

ALTER TABLE ONLY public.step_up_challenges
    ADD CONSTRAINT step_up_challenges_pkey PRIMARY KEY (challenge);

ALTER TABLE ONLY public.storage_locations
    ADD CONSTRAINT storage_locations_account_id UNIQUE (user_id, id);

ALTER TABLE ONLY public.storage_locations
    ADD CONSTRAINT storage_locations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.subsets_cache
    ADD CONSTRAINT subsets_cache_pkey PRIMARY KEY (set_number);

ALTER TABLE ONLY public.trash
    ADD CONSTRAINT trash_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.user_sessions
    ADD CONSTRAINT user_sessions_pkey PRIMARY KEY (sid);

ALTER TABLE ONLY public.user_settings
    ADD CONSTRAINT user_settings_pkey PRIMARY KEY (user_id, key);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_username_key UNIQUE (username);

ALTER TABLE ONLY public.voucher_balance_throttle
    ADD CONSTRAINT voucher_balance_throttle_pkey PRIMARY KEY (id);

ALTER TABLE public.vouchers
    ADD CONSTRAINT vouchers_number_encrypted CHECK (((number ~~ 'v2:%'::text) AND (number_search IS NOT NULL))) NOT VALID;

ALTER TABLE ONLY public.vouchers
    ADD CONSTRAINT vouchers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.wanted
    ADD CONSTRAINT wanted_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.wanted
    ADD CONSTRAINT wanted_user_id_set_number_condition_key UNIQUE (user_id, set_number, condition);

ALTER TABLE ONLY public.webauthn_challenges
    ADD CONSTRAINT webauthn_challenges_pkey PRIMARY KEY (challenge);

CREATE INDEX idx_account_link_invites_main ON public.account_link_invites USING btree (main_user_id, expires_at);

CREATE INDEX idx_account_links_sub ON public.account_links USING btree (sub_user_id);

CREATE INDEX idx_admin_log_admin ON public.admin_log USING btree (admin_id);

CREATE INDEX idx_admin_log_time ON public.admin_log USING btree (occurred_at DESC);

CREATE UNIQUE INDEX idx_admin_takeovers_cancel ON public.admin_takeovers USING btree (cancel_hash);

CREATE INDEX idx_admin_takeovers_initiator ON public.admin_takeovers USING btree (initiated_by);

CREATE INDEX idx_api_tokens_consumed_family ON public.api_tokens_consumed USING btree (user_id, token_family);

CREATE INDEX idx_api_tokens_expires ON public.api_tokens USING btree (expires_at) WHERE (expires_at IS NOT NULL);

CREATE INDEX idx_api_tokens_hard ON public.api_tokens USING btree (hard_expires_at) WHERE (hard_expires_at IS NOT NULL);

CREATE INDEX idx_api_tokens_idle ON public.api_tokens USING btree (last_used) WHERE (expires_at IS NULL);

CREATE INDEX idx_api_tokens_user_created ON public.api_tokens USING btree (user_id, created_at DESC);

CREATE INDEX idx_app_logs_logged_at ON public.app_logs USING btree (logged_at DESC);

CREATE INDEX idx_bl_mapping_bl ON public.bl_mapping USING btree (type, bl_id);

CREATE INDEX idx_bl_mapping_custom_bl ON public.bl_mapping_custom USING btree (user_id, type, bl_id);

CREATE INDEX idx_device_nonces_family ON public.device_nonces USING btree (user_id, token_family);

CREATE INDEX idx_household_former_sub ON public.household_former_links USING btree (sub_user_id);

CREATE INDEX idx_household_former_via ON public.household_former_links USING btree (via_user_id);

CREATE INDEX idx_idempotency_created ON public.idempotency USING btree (created_at);

CREATE INDEX idx_image_wanted_alter ON public.image_wanted USING btree (requested_at);

CREATE INDEX idx_instructions_user ON public.instructions USING btree (user_id, set_number);

CREATE INDEX idx_invite_used_by ON public.account_link_invites USING btree (used_by);

CREATE INDEX idx_jobs_deadline ON public.jobs USING btree (deadline_at) WHERE (status = 'running'::text);

CREATE UNIQUE INDEX idx_jobs_key ON public.jobs USING btree (dedupe_key) WHERE (status = 'pending'::text);

CREATE INDEX idx_jobs_open_due ON public.jobs USING btree (due_at) WHERE (status = 'pending'::text);

CREATE INDEX idx_jobs_type ON public.jobs USING btree (type, status);

CREATE INDEX idx_jobs_user ON public.jobs USING btree (user_id) WHERE (user_id IS NOT NULL);

CREATE UNIQUE INDEX idx_minifig_acq_acquisition_day ON public.minifig_acquisitions USING btree (user_id, fig_number, COALESCE(day, ((created_at AT TIME ZONE 'UTC'::text))::date), condition, COALESCE(unit_price, ('-1'::integer)::numeric), price_estimated, currency);

CREATE INDEX idx_minifig_price_cache_lookup ON public.minifig_price_cache USING btree (fig_number, condition, currency_code, fetched_at DESC);

CREATE UNIQUE INDEX idx_minifig_price_history_day ON public.minifig_price_history USING btree (fig_number, condition, currency_code, (((recorded_at AT TIME ZONE 'UTC'::text))::date));

CREATE INDEX idx_minifig_price_history_lookup ON public.minifig_price_history USING btree (fig_number, currency_code, recorded_at);

CREATE INDEX idx_minifigs_catalog_image_master ON public.minifigs_catalog USING btree (public.image_master(image_local)) WHERE (image_local IS NOT NULL);

CREATE INDEX idx_minifigs_catalog_name_trgm ON public.minifigs_catalog USING gin (lower(fig_name) public.gin_trgm_ops);

CREATE INDEX idx_minifigs_set ON public.minifigs USING btree (user_id, set_number);

CREATE INDEX idx_minifigs_storage_id ON public.minifigs USING btree (user_id, storage_id) WHERE (storage_id IS NOT NULL);

CREATE INDEX idx_minifigs_storage_ref ON public.minifigs USING btree (storage_id) WHERE (storage_id IS NOT NULL);

CREATE UNIQUE INDEX idx_minifigs_unique ON public.minifigs USING btree (user_id, COALESCE(set_number, ''::text), fig_number);

CREATE UNIQUE INDEX idx_part_acq_acquisition_day ON public.part_acquisitions USING btree (user_id, part_number, color_id, COALESCE(day, ((created_at AT TIME ZONE 'UTC'::text))::date), condition, COALESCE(unit_price, ('-1'::integer)::numeric), price_estimated, currency);

CREATE INDEX idx_part_catalog_category ON public.part_catalog USING btree (category_name);

CREATE INDEX idx_part_catalog_name_trgm ON public.part_catalog USING gin (lower(part_name) public.gin_trgm_ops);

CREATE INDEX idx_part_color_catalog_image_master ON public.part_color_catalog USING btree (public.image_master(image_local)) WHERE (image_local IS NOT NULL);

CREATE INDEX idx_part_price_cache_lookup ON public.part_price_cache USING btree (part_number, color_id, condition, currency_code, fetched_at DESC);

CREATE UNIQUE INDEX idx_part_price_history_day ON public.part_price_history USING btree (part_number, color_id, condition, currency_code, (((recorded_at AT TIME ZONE 'UTC'::text))::date));

CREATE INDEX idx_part_price_history_lookup ON public.part_price_history USING btree (part_number, color_id, currency_code, recorded_at);

CREATE INDEX idx_parts_color_id ON public.parts USING btree (user_id, color_id);

CREATE INDEX idx_parts_group ON public.parts USING btree (user_id, part_number, color_id);

CREATE INDEX idx_parts_number_trgm ON public.parts USING gin (lower(part_number) public.gin_trgm_ops);

CREATE INDEX idx_parts_set ON public.parts USING btree (user_id, set_number);

CREATE INDEX idx_parts_storage_id ON public.parts USING btree (user_id, storage_id) WHERE (storage_id IS NOT NULL);

CREATE INDEX idx_parts_storage_ref ON public.parts USING btree (storage_id) WHERE (storage_id IS NOT NULL);

CREATE INDEX idx_parts_summary_cat ON public.parts_summary USING btree (user_id, category_name);

CREATE INDEX idx_parts_summary_color ON public.parts_summary USING btree (user_id, color_id);

CREATE INDEX idx_parts_summary_sort ON public.parts_summary USING btree (user_id, color_name, part_name);

CREATE UNIQUE INDEX idx_parts_unique ON public.parts USING btree (user_id, COALESCE(set_number, ''::text), part_number, color_id);

CREATE INDEX idx_passkeys_account ON public.passkeys USING btree (user_id);

CREATE INDEX idx_price_alerts_set ON public.price_alerts USING btree (set_number, condition);

CREATE INDEX idx_price_cache_lookup ON public.price_cache USING btree (set_number, condition, currency_code, fetched_at DESC);

CREATE UNIQUE INDEX idx_price_history_day ON public.price_history USING btree (set_number, condition, currency_code, (((recorded_at AT TIME ZONE 'UTC'::text))::date));

CREATE INDEX idx_price_history_set ON public.price_history USING btree (set_number, recorded_at);

CREATE INDEX idx_psum_blnumber_trgm ON public.parts_summary USING gin (bl_part_number public.gin_trgm_ops) WITH (fastupdate=off);

CREATE INDEX idx_psum_name_trgm ON public.parts_summary USING gin (part_name public.gin_trgm_ops) WITH (fastupdate=off);

CREATE INDEX idx_psum_number_trgm ON public.parts_summary USING gin (part_number public.gin_trgm_ops) WITH (fastupdate=off);

CREATE INDEX idx_qr_login_expires ON public.qr_login_tokens USING btree (expires_at);

CREATE UNIQUE INDEX idx_qr_login_id ON public.qr_login_tokens USING btree (id);

CREATE UNIQUE INDEX idx_qr_login_pickup ON public.qr_login_tokens USING btree (pickup_code) WHERE (pickup_code IS NOT NULL);

CREATE INDEX idx_qr_login_user ON public.qr_login_tokens USING btree (user_id);

CREATE INDEX idx_rate_limit_first_at ON public.rate_limit_attempts USING btree (first_at);

CREATE INDEX idx_rb_inv_minifigs_inv ON public.rb_inventory_minifigs USING btree (inventory_id);

CREATE INDEX idx_rb_inv_parts ON public.rb_inventory_parts USING btree (inventory_id);

CREATE INDEX idx_rb_inv_set_num ON public.rb_inventories USING btree (set_num);

CREATE INDEX idx_rb_sets_name_trgm ON public.rb_sets USING gin (name public.gin_trgm_ops);

CREATE INDEX idx_rb_sets_set_num_trgm ON public.rb_sets USING gin (set_num public.gin_trgm_ops);

CREATE INDEX idx_rb_sets_theme_year ON public.rb_sets USING btree (theme_id, year);

CREATE INDEX idx_rb_sets_year ON public.rb_sets USING btree (year);

CREATE INDEX idx_second_factor_codes_account ON public.second_factor_codes USING btree (user_id);

CREATE UNIQUE INDEX idx_set_acq_acquisition_day ON public.set_acquisitions USING btree (user_id, set_number, COALESCE(day, ((created_at AT TIME ZONE 'UTC'::text))::date), condition, COALESCE(purchase_price, ('-1'::integer)::numeric), price_estimated, currency);

CREATE INDEX idx_set_aliases_alias_trgm ON public.set_aliases USING gin (alias public.gin_trgm_ops);

CREATE INDEX idx_set_aliases_set_number ON public.set_aliases USING btree (set_number);

CREATE INDEX idx_set_catalog_image_master ON public.set_catalog USING btree (public.image_master(image_local)) WHERE (image_local IS NOT NULL);

CREATE INDEX idx_set_minifigs_fig ON public.set_minifigs USING btree (fig_number);

CREATE INDEX idx_sets_set_num ON public.sets USING btree (set_number);

CREATE INDEX idx_sets_storage_id ON public.sets USING btree (user_id, storage_id) WHERE (storage_id IS NOT NULL);

CREATE INDEX idx_sets_storage_ref ON public.sets USING btree (storage_id) WHERE (storage_id IS NOT NULL);

CREATE INDEX idx_step_up_challenges_family ON public.step_up_challenges USING btree (user_id, token_family);

CREATE INDEX idx_trash_account ON public.trash USING btree (user_id, deleted_at DESC);

CREATE INDEX idx_user_sessions_expire ON public.user_sessions USING btree (expire);

CREATE INDEX idx_wanted_user ON public.wanted USING btree (user_id, created_at DESC);

CREATE INDEX idx_webauthn_challenges_account ON public.webauthn_challenges USING btree (user_id);

CREATE INDEX idx_webauthn_challenges_deadline ON public.webauthn_challenges USING btree (expires_at);

CREATE UNIQUE INDEX known_devices_device ON public.known_devices USING btree (user_id, COALESCE(device_hash, ''::text));

CREATE INDEX pdf_tickets_expires_at ON public.pdf_tickets USING btree (expires_at);

CREATE INDEX pdf_tickets_user_id ON public.pdf_tickets USING btree (user_id);

CREATE INDEX request_proof_nonces_expiry ON public.request_proof_nonces USING btree (expires_at);

CREATE INDEX share_access_log_share ON public.share_access_log USING btree (share_id, occurred_at);

CREATE INDEX share_sessions_share ON public.share_sessions USING btree (share_id);

CREATE INDEX shares_account ON public.shares USING btree (user_id, created_at);

CREATE INDEX sign_in_notices_access ON public.sign_in_notices USING btree (access_hash);

CREATE INDEX sign_in_notices_account ON public.sign_in_notices USING btree (user_id, created_at);

CREATE INDEX sign_in_notices_open ON public.sign_in_notices USING btree (created_at) WHERE ((suppressed_at IS NULL) AND (sent_at IS NULL));

CREATE UNIQUE INDEX storage_locations_account_name ON public.storage_locations USING btree (user_id, lower(name));

CREATE UNIQUE INDEX users_email_lower ON public.users USING btree (lower(email));

CREATE UNIQUE INDEX users_username_lower ON public.users USING btree (lower(username));

CREATE INDEX vouchers_deleted_at ON public.vouchers USING btree (deleted_at) WHERE (deleted_at IS NOT NULL);

CREATE INDEX vouchers_user_id ON public.vouchers USING btree (user_id);

CREATE UNIQUE INDEX vouchers_user_id_number_search_key ON public.vouchers USING btree (user_id, number_search) WHERE (deleted_at IS NULL);

CREATE TRIGGER catalog_cache_set_number BEFORE INSERT OR UPDATE OF set_number ON public.catalog_cache FOR EACH ROW EXECUTE FUNCTION public.set_number_normalize();

CREATE TRIGGER instructions_set_number BEFORE INSERT OR UPDATE OF set_number ON public.instructions FOR EACH ROW EXECUTE FUNCTION public.set_number_normalize();

CREATE TRIGGER job_exclusive BEFORE UPDATE OF status, locked_by ON public.jobs FOR EACH ROW WHEN (((new.status = 'running'::text) AND (new.locked_by IS DISTINCT FROM old.locked_by))) EXECUTE FUNCTION public.job_exclusive_claim();

CREATE TRIGGER minifig_acquisitions_currency BEFORE INSERT OR UPDATE ON public.minifig_acquisitions FOR EACH ROW EXECUTE FUNCTION public.acquisition_currency();

CREATE TRIGGER minifig_acquisitions_day BEFORE INSERT OR UPDATE ON public.minifig_acquisitions FOR EACH ROW EXECUTE FUNCTION public.acquisition_day();

CREATE TRIGGER minifig_acquisitions_entry_version AFTER INSERT OR DELETE OR UPDATE ON public.minifig_acquisitions FOR EACH ROW EXECUTE FUNCTION public.minifig_entry_version_from_acquisition();

CREATE TRIGGER minifigs_entry_version BEFORE UPDATE ON public.minifigs FOR EACH ROW EXECUTE FUNCTION public.entry_version_on_update();

CREATE TRIGGER minifigs_set_number BEFORE INSERT OR UPDATE OF set_number ON public.minifigs FOR EACH ROW EXECUTE FUNCTION public.set_number_normalize();

CREATE TRIGGER part_acquisitions_currency BEFORE INSERT OR UPDATE ON public.part_acquisitions FOR EACH ROW EXECUTE FUNCTION public.acquisition_currency();

CREATE TRIGGER part_acquisitions_day BEFORE INSERT OR UPDATE ON public.part_acquisitions FOR EACH ROW EXECUTE FUNCTION public.acquisition_day();

CREATE TRIGGER part_acquisitions_entry_version AFTER INSERT OR DELETE OR UPDATE ON public.part_acquisitions FOR EACH ROW EXECUTE FUNCTION public.part_entry_version_from_acquisition();

CREATE TRIGGER parts_entry_version BEFORE UPDATE ON public.parts FOR EACH ROW EXECUTE FUNCTION public.entry_version_on_update();

CREATE TRIGGER parts_set_number BEFORE INSERT OR UPDATE OF set_number ON public.parts FOR EACH ROW EXECUTE FUNCTION public.set_number_normalize();

CREATE TRIGGER price_alerts_set_number BEFORE INSERT OR UPDATE OF set_number ON public.price_alerts FOR EACH ROW EXECUTE FUNCTION public.set_number_normalize();

CREATE TRIGGER rb_inventories_set_number BEFORE INSERT OR UPDATE OF set_num ON public.rb_inventories FOR EACH ROW EXECUTE FUNCTION public.set_num_normalize();

CREATE TRIGGER set_acquisitions_currency BEFORE INSERT OR UPDATE ON public.set_acquisitions FOR EACH ROW EXECUTE FUNCTION public.acquisition_currency();

CREATE TRIGGER set_acquisitions_day BEFORE INSERT OR UPDATE ON public.set_acquisitions FOR EACH ROW EXECUTE FUNCTION public.acquisition_day();

CREATE TRIGGER set_acquisitions_set_number BEFORE INSERT OR UPDATE OF set_number ON public.set_acquisitions FOR EACH ROW EXECUTE FUNCTION public.set_number_normalize();

CREATE TRIGGER set_catalog_set_number BEFORE INSERT OR UPDATE OF set_number ON public.set_catalog FOR EACH ROW EXECUTE FUNCTION public.set_number_normalize();

CREATE TRIGGER set_minifigs_set_number BEFORE INSERT OR UPDATE OF set_number ON public.set_minifigs FOR EACH ROW EXECUTE FUNCTION public.set_number_normalize();

CREATE TRIGGER set_parts_set_number BEFORE INSERT OR UPDATE OF set_number ON public.set_parts FOR EACH ROW EXECUTE FUNCTION public.set_number_normalize();

CREATE TRIGGER sets_set_number BEFORE INSERT OR UPDATE OF set_number ON public.sets FOR EACH ROW EXECUTE FUNCTION public.set_number_normalize();

CREATE TRIGGER sign_in_session_insert AFTER INSERT ON public.user_sessions FOR EACH ROW WHEN ((public.sign_in_session_account(new.sess) IS NOT NULL)) EXECUTE FUNCTION public.sign_in_session_notice();

CREATE TRIGGER sign_in_session_update AFTER UPDATE ON public.user_sessions FOR EACH ROW WHEN (((public.sign_in_session_account(new.sess) IS NOT NULL) AND (((old.sid)::text IS DISTINCT FROM (new.sid)::text) OR (public.sign_in_session_account(old.sess) IS DISTINCT FROM public.sign_in_session_account(new.sess))))) EXECUTE FUNCTION public.sign_in_session_notice();

CREATE TRIGGER sign_in_token_guard BEFORE UPDATE ON public.api_tokens FOR EACH ROW EXECUTE FUNCTION public.sign_in_token_guard();

CREATE TRIGGER sign_in_token_insert AFTER INSERT ON public.api_tokens FOR EACH ROW EXECUTE FUNCTION public.sign_in_token_notice();

CREATE CONSTRAINT TRIGGER sign_in_token_renewal AFTER INSERT ON public.api_tokens DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN ((new.previous_token IS NOT NULL)) EXECUTE FUNCTION public.sign_in_token_renewal();

CREATE TRIGGER sign_in_token_update AFTER UPDATE OF token, user_id ON public.api_tokens FOR EACH ROW WHEN (((old.token IS DISTINCT FROM new.token) OR (old.user_id IS DISTINCT FROM new.user_id))) EXECUTE FUNCTION public.sign_in_token_notice();

CREATE TRIGGER trg_bump_parts_version_del AFTER DELETE ON public.parts REFERENCING OLD TABLE AS alt FOR EACH STATEMENT EXECUTE FUNCTION public.bump_parts_version_del();

CREATE TRIGGER trg_bump_parts_version_del AFTER DELETE ON public.set_acquisitions REFERENCING OLD TABLE AS alt FOR EACH STATEMENT EXECUTE FUNCTION public.bump_parts_version_del();

CREATE TRIGGER trg_bump_parts_version_del AFTER DELETE ON public.sets REFERENCING OLD TABLE AS alt FOR EACH STATEMENT EXECUTE FUNCTION public.bump_parts_version_del();

CREATE TRIGGER trg_bump_parts_version_ins AFTER INSERT ON public.parts REFERENCING NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION public.bump_parts_version_ins();

CREATE TRIGGER trg_bump_parts_version_ins AFTER INSERT ON public.set_acquisitions REFERENCING NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION public.bump_parts_version_ins();

CREATE TRIGGER trg_bump_parts_version_ins AFTER INSERT ON public.sets REFERENCING NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION public.bump_parts_version_ins();

CREATE TRIGGER trg_bump_parts_version_upd AFTER UPDATE ON public.parts REFERENCING OLD TABLE AS alt NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION public.bump_parts_version_upd();

CREATE TRIGGER trg_bump_parts_version_upd AFTER UPDATE ON public.set_acquisitions REFERENCING OLD TABLE AS alt NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION public.bump_parts_version_acquisition_upd();

CREATE TRIGGER trg_bump_parts_version_upd AFTER UPDATE ON public.sets REFERENCING OLD TABLE AS alt NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION public.bump_parts_version_upd();

CREATE TRIGGER trg_bump_parts_version_upd AFTER UPDATE ON public.storage_locations REFERENCING OLD TABLE AS alt NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION public.bump_parts_version_storage_upd();

CREATE TRIGGER trg_parts_catalog_del AFTER DELETE ON public.bl_mapping REFERENCING OLD TABLE AS alt FOR EACH STATEMENT EXECUTE FUNCTION public.remember_parts_catalog_old();

CREATE TRIGGER trg_parts_catalog_del AFTER DELETE ON public.bl_mapping_custom REFERENCING OLD TABLE AS alt FOR EACH STATEMENT EXECUTE FUNCTION public.remember_parts_catalog_old();

CREATE TRIGGER trg_parts_catalog_del AFTER DELETE ON public.part_catalog REFERENCING OLD TABLE AS alt FOR EACH STATEMENT EXECUTE FUNCTION public.remember_parts_catalog_old();

CREATE TRIGGER trg_parts_catalog_del AFTER DELETE ON public.part_color_catalog REFERENCING OLD TABLE AS alt FOR EACH STATEMENT EXECUTE FUNCTION public.remember_parts_catalog_old();

CREATE TRIGGER trg_parts_catalog_del AFTER DELETE ON public.part_color_custom REFERENCING OLD TABLE AS alt FOR EACH STATEMENT EXECUTE FUNCTION public.remember_parts_catalog_old();

CREATE TRIGGER trg_parts_catalog_del AFTER DELETE ON public.part_custom REFERENCING OLD TABLE AS alt FOR EACH STATEMENT EXECUTE FUNCTION public.remember_parts_catalog_old();

CREATE TRIGGER trg_parts_catalog_del AFTER DELETE ON public.set_parts REFERENCING OLD TABLE AS alt FOR EACH STATEMENT EXECUTE FUNCTION public.remember_parts_catalog_old();

CREATE TRIGGER trg_parts_catalog_ins AFTER INSERT ON public.bl_mapping REFERENCING NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION public.remember_parts_catalog_new();

CREATE TRIGGER trg_parts_catalog_ins AFTER INSERT ON public.bl_mapping_custom REFERENCING NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION public.remember_parts_catalog_new();

CREATE TRIGGER trg_parts_catalog_ins AFTER INSERT ON public.part_catalog REFERENCING NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION public.remember_parts_catalog_new();

CREATE TRIGGER trg_parts_catalog_ins AFTER INSERT ON public.part_color_catalog REFERENCING NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION public.remember_parts_catalog_new();

CREATE TRIGGER trg_parts_catalog_ins AFTER INSERT ON public.part_color_custom REFERENCING NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION public.remember_parts_catalog_new();

CREATE TRIGGER trg_parts_catalog_ins AFTER INSERT ON public.part_custom REFERENCING NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION public.remember_parts_catalog_new();

CREATE TRIGGER trg_parts_catalog_ins AFTER INSERT ON public.set_parts REFERENCING NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION public.remember_parts_catalog_new();

CREATE TRIGGER trg_parts_catalog_upd AFTER UPDATE ON public.bl_mapping REFERENCING OLD TABLE AS alt NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION public.remember_parts_catalog_both();

CREATE TRIGGER trg_parts_catalog_upd AFTER UPDATE ON public.bl_mapping_custom REFERENCING OLD TABLE AS alt NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION public.remember_parts_catalog_both();

CREATE TRIGGER trg_parts_catalog_upd AFTER UPDATE ON public.part_catalog REFERENCING OLD TABLE AS alt NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION public.remember_parts_catalog_both();

CREATE TRIGGER trg_parts_catalog_upd AFTER UPDATE ON public.part_color_catalog REFERENCING OLD TABLE AS alt NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION public.remember_parts_catalog_both();

CREATE TRIGGER trg_parts_catalog_upd AFTER UPDATE ON public.part_color_custom REFERENCING OLD TABLE AS alt NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION public.remember_parts_catalog_both();

CREATE TRIGGER trg_parts_catalog_upd AFTER UPDATE ON public.part_custom REFERENCING OLD TABLE AS alt NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION public.remember_parts_catalog_both();

CREATE TRIGGER trg_parts_catalog_upd AFTER UPDATE ON public.set_parts REFERENCING OLD TABLE AS alt NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION public.remember_parts_catalog_both();

CREATE TRIGGER vouchers_currency BEFORE INSERT OR UPDATE ON public.vouchers FOR EACH ROW EXECUTE FUNCTION public.acquisition_currency();

CREATE TRIGGER wanted_set_number BEFORE INSERT OR UPDATE OF set_number ON public.wanted FOR EACH ROW EXECUTE FUNCTION public.set_number_normalize();

ALTER TABLE ONLY public.account_link_invites
    ADD CONSTRAINT account_link_invites_main_user_id_fkey FOREIGN KEY (main_user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.account_link_invites
    ADD CONSTRAINT account_link_invites_used_by_fkey FOREIGN KEY (used_by) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.account_links
    ADD CONSTRAINT account_links_main_user_id_fkey FOREIGN KEY (main_user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.account_links
    ADD CONSTRAINT account_links_sub_user_id_fkey FOREIGN KEY (sub_user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.admin_log
    ADD CONSTRAINT admin_log_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.admin_takeovers
    ADD CONSTRAINT admin_takeovers_initiator_id_fkey FOREIGN KEY (initiated_by) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.admin_takeovers
    ADD CONSTRAINT admin_takeovers_target_id_fkey FOREIGN KEY (target_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.api_budget
    ADD CONSTRAINT api_budget_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.api_tokens_consumed
    ADD CONSTRAINT api_tokens_consumed_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.api_tokens
    ADD CONSTRAINT api_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.bl_mapping_custom
    ADD CONSTRAINT bl_mapping_custom_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.device_keys
    ADD CONSTRAINT device_keys_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.device_nonces
    ADD CONSTRAINT device_nonces_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.household_former_links
    ADD CONSTRAINT household_former_links_main_user_id_fkey FOREIGN KEY (main_user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.household_former_links
    ADD CONSTRAINT household_former_links_sub_user_id_fkey FOREIGN KEY (sub_user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.household_former_links
    ADD CONSTRAINT household_former_links_via_user_id_fkey FOREIGN KEY (via_user_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.idempotency
    ADD CONSTRAINT idempotency_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.import_status
    ADD CONSTRAINT import_status_user_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.instructions
    ADD CONSTRAINT instructions_set_fk FOREIGN KEY (user_id, set_number) REFERENCES public.sets(user_id, set_number) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ONLY public.instructions
    ADD CONSTRAINT instructions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.job_pauses
    ADD CONSTRAINT job_pauses_type_fkey FOREIGN KEY (type) REFERENCES public.job_types(type);

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_type_fkey FOREIGN KEY (type) REFERENCES public.job_types(type);

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.known_devices
    ADD CONSTRAINT known_devices_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.minifig_acquisitions
    ADD CONSTRAINT minifig_acquisitions_user_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.minifig_custom
    ADD CONSTRAINT minifig_custom_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.minifigs
    ADD CONSTRAINT minifigs_set_fk FOREIGN KEY (user_id, set_number) REFERENCES public.sets(user_id, set_number) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ONLY public.minifigs
    ADD CONSTRAINT minifigs_storage_id_fkey FOREIGN KEY (user_id, storage_id) REFERENCES public.storage_locations(user_id, id) ON DELETE SET NULL (storage_id);

ALTER TABLE ONLY public.minifigs
    ADD CONSTRAINT minifigs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.part_acquisitions
    ADD CONSTRAINT part_acquisitions_user_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.part_color_custom
    ADD CONSTRAINT part_color_custom_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.part_custom
    ADD CONSTRAINT part_custom_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.parts
    ADD CONSTRAINT parts_set_fk FOREIGN KEY (user_id, set_number) REFERENCES public.sets(user_id, set_number) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ONLY public.parts
    ADD CONSTRAINT parts_storage_id_fkey FOREIGN KEY (user_id, storage_id) REFERENCES public.storage_locations(user_id, id) ON DELETE SET NULL (storage_id);

ALTER TABLE ONLY public.parts_summary_state
    ADD CONSTRAINT parts_summary_state_user_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.parts_summary
    ADD CONSTRAINT parts_summary_user_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.parts
    ADD CONSTRAINT parts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.parts_version_user
    ADD CONSTRAINT parts_version_user_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.passkeys
    ADD CONSTRAINT passkeys_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.pdf_tickets
    ADD CONSTRAINT pdf_tickets_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.price_alerts
    ADD CONSTRAINT price_alerts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.qr_login_tokens
    ADD CONSTRAINT qr_login_tokens_user_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.request_keys
    ADD CONSTRAINT request_keys_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.request_proof_nonces
    ADD CONSTRAINT request_proof_nonces_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.second_factor_codes
    ADD CONSTRAINT second_factor_codes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.second_factor
    ADD CONSTRAINT second_factor_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.set_acquisitions
    ADD CONSTRAINT set_acquisitions_holding_fkey FOREIGN KEY (user_id, set_number) REFERENCES public.sets(user_id, set_number) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ONLY public.set_acquisitions
    ADD CONSTRAINT set_acquisitions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.set_catalog
    ADD CONSTRAINT set_catalog_rb_sets_fkey FOREIGN KEY (set_number) REFERENCES public.rb_sets(set_num) ON DELETE CASCADE;

ALTER TABLE ONLY public.sets
    ADD CONSTRAINT sets_storage_id_fkey FOREIGN KEY (user_id, storage_id) REFERENCES public.storage_locations(user_id, id) ON DELETE SET NULL (storage_id);

ALTER TABLE ONLY public.sets
    ADD CONSTRAINT sets_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.share_access_log
    ADD CONSTRAINT share_access_log_share_id_fkey FOREIGN KEY (share_id) REFERENCES public.shares(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.share_codes
    ADD CONSTRAINT share_codes_share_id_fkey FOREIGN KEY (share_id) REFERENCES public.shares(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.share_sessions
    ADD CONSTRAINT share_sessions_share_id_fkey FOREIGN KEY (share_id) REFERENCES public.shares(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.shares
    ADD CONSTRAINT shares_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sign_in_notices
    ADD CONSTRAINT sign_in_notices_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.step_up_approvals
    ADD CONSTRAINT step_up_approvals_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.step_up_challenges
    ADD CONSTRAINT step_up_challenges_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.storage_locations
    ADD CONSTRAINT storage_locations_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.trash
    ADD CONSTRAINT trash_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.user_settings
    ADD CONSTRAINT user_settings_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vouchers
    ADD CONSTRAINT vouchers_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.wanted
    ADD CONSTRAINT wanted_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.webauthn_challenges
    ADD CONSTRAINT webauthn_challenges_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE public.account_link_invites ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.account_links ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.admin_takeovers ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.api_budget ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.api_tokens ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.api_tokens_consumed ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.bl_mapping_custom ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.device_keys ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.device_nonces ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.household_former_links ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.idempotency ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.import_status ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.instructions ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.jobs ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.minifig_acquisitions ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.minifig_custom ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.minifigs ENABLE ROW LEVEL SECURITY;

CREATE POLICY names_change ON public.users FOR UPDATE USING ((id = ( SELECT public.row_security_account() AS zeilenschutz_konto))) WITH CHECK ((id = ( SELECT public.row_security_account() AS zeilenschutz_konto)));

CREATE POLICY owner_delete ON public.share_codes FOR DELETE USING ((share_id IN ( SELECT s.id
   FROM public.shares s
  WHERE (s.user_id = ( SELECT public.row_security_account() AS row_security_account)))));

CREATE POLICY owner_delete ON public.share_sessions FOR DELETE USING ((share_id IN ( SELECT s.id
   FROM public.shares s
  WHERE (s.user_id = ( SELECT public.row_security_account() AS row_security_account)))));

CREATE POLICY owner_read ON public.share_access_log FOR SELECT USING ((share_id IN ( SELECT s.id
   FROM public.shares s
  WHERE (s.user_id = ( SELECT public.row_security_account() AS row_security_account)))));

CREATE POLICY owner_read ON public.share_codes FOR SELECT USING ((share_id IN ( SELECT s.id
   FROM public.shares s
  WHERE (s.user_id = ( SELECT public.row_security_account() AS row_security_account)))));

CREATE POLICY owner_read ON public.share_sessions FOR SELECT USING ((share_id IN ( SELECT s.id
   FROM public.shares s
  WHERE (s.user_id = ( SELECT public.row_security_account() AS row_security_account)))));

ALTER TABLE public.part_acquisitions ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.part_color_custom ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.part_custom ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.parts ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.parts_summary ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.parts_summary_state ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.parts_version_user ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.passkeys ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.pdf_tickets ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.price_alerts ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.qr_login_tokens ENABLE ROW LEVEL SECURITY;

CREATE POLICY read ON public.account_links FOR SELECT USING (((( SELECT public.row_security_account() AS zeilenschutz_konto) = main_user_id) OR (( SELECT public.row_security_account() AS zeilenschutz_konto) = sub_user_id)));

ALTER TABLE public.request_keys ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.request_proof_nonces ENABLE ROW LEVEL SECURITY;

CREATE POLICY row_security ON public.account_link_invites USING ((main_user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto))) WITH CHECK ((main_user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto)));

CREATE POLICY row_security ON public.api_budget USING ((user_id = ( SELECT public.row_security_account() AS row_security_account))) WITH CHECK ((user_id = ( SELECT public.row_security_account() AS row_security_account)));

CREATE POLICY row_security ON public.api_tokens USING ((user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto))) WITH CHECK ((user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto)));

CREATE POLICY row_security ON public.api_tokens_consumed USING ((user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto))) WITH CHECK ((user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto)));

CREATE POLICY row_security ON public.bl_mapping_custom USING ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[]))) WITH CHECK ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[])));

CREATE POLICY row_security ON public.device_keys USING ((user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto))) WITH CHECK ((user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto)));

CREATE POLICY row_security ON public.device_nonces USING ((user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto))) WITH CHECK ((user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto)));

CREATE POLICY row_security ON public.household_former_links FOR SELECT USING (((( SELECT public.row_security_account() AS zeilenschutz_konto) = main_user_id) OR (( SELECT public.row_security_account() AS zeilenschutz_konto) = sub_user_id)));

CREATE POLICY row_security ON public.idempotency USING ((user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto))) WITH CHECK ((user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto)));

CREATE POLICY row_security ON public.import_status USING ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[]))) WITH CHECK ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[])));

CREATE POLICY row_security ON public.instructions USING ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[]))) WITH CHECK ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[])));

CREATE POLICY row_security ON public.jobs USING ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[]))) WITH CHECK ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[])));

CREATE POLICY row_security ON public.minifig_acquisitions USING ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[]))) WITH CHECK ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[])));

CREATE POLICY row_security ON public.minifig_custom USING ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[]))) WITH CHECK ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[])));

CREATE POLICY row_security ON public.minifigs USING ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[]))) WITH CHECK ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[])));

CREATE POLICY row_security ON public.part_acquisitions USING ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[]))) WITH CHECK ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[])));

CREATE POLICY row_security ON public.part_color_custom USING ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[]))) WITH CHECK ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[])));

CREATE POLICY row_security ON public.part_custom USING ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[]))) WITH CHECK ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[])));

CREATE POLICY row_security ON public.parts USING ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[]))) WITH CHECK ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[])));

CREATE POLICY row_security ON public.parts_summary USING ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[]))) WITH CHECK ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[])));

CREATE POLICY row_security ON public.parts_summary_state USING ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[]))) WITH CHECK ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[])));

CREATE POLICY row_security ON public.parts_version_user USING ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[]))) WITH CHECK ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[])));

CREATE POLICY row_security ON public.passkeys USING ((user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto))) WITH CHECK ((user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto)));

CREATE POLICY row_security ON public.pdf_tickets USING ((user_id = ( SELECT public.row_security_account() AS row_security_account))) WITH CHECK ((user_id = ( SELECT public.row_security_account() AS row_security_account)));

CREATE POLICY row_security ON public.price_alerts USING ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[]))) WITH CHECK ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[])));

CREATE POLICY row_security ON public.qr_login_tokens USING ((user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto))) WITH CHECK ((user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto)));

CREATE POLICY row_security ON public.request_keys USING ((user_id = ( SELECT public.row_security_account() AS row_security_account))) WITH CHECK ((user_id = ( SELECT public.row_security_account() AS row_security_account)));

CREATE POLICY row_security ON public.request_proof_nonces USING ((user_id = ( SELECT public.row_security_account() AS row_security_account))) WITH CHECK ((user_id = ( SELECT public.row_security_account() AS row_security_account)));

CREATE POLICY row_security ON public.second_factor USING ((user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto))) WITH CHECK ((user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto)));

CREATE POLICY row_security ON public.second_factor_codes USING ((user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto))) WITH CHECK ((user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto)));

CREATE POLICY row_security ON public.set_acquisitions USING ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[]))) WITH CHECK ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[])));

CREATE POLICY row_security ON public.sets USING ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[]))) WITH CHECK ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[])));

CREATE POLICY row_security ON public.shares USING ((user_id = ( SELECT public.row_security_account() AS row_security_account))) WITH CHECK ((user_id = ( SELECT public.row_security_account() AS row_security_account)));

CREATE POLICY row_security ON public.step_up_approvals USING ((user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto))) WITH CHECK ((user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto)));

CREATE POLICY row_security ON public.step_up_challenges USING ((user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto))) WITH CHECK ((user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto)));

CREATE POLICY row_security ON public.storage_locations USING ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[]))) WITH CHECK ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[])));

CREATE POLICY row_security ON public.trash USING ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[]))) WITH CHECK ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[])));

CREATE POLICY row_security ON public.user_settings USING ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[]))) WITH CHECK ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[])));

CREATE POLICY row_security ON public.users FOR SELECT USING (((id = ( SELECT public.row_security_account() AS zeilenschutz_konto)) OR (EXISTS ( SELECT 1
   FROM public.account_links l
  WHERE (((l.main_user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto)) AND (l.sub_user_id = users.id)) OR ((l.sub_user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto)) AND (l.main_user_id = users.id))))) OR (EXISTS ( SELECT 1
   FROM public.household_former_links f
  WHERE ((f.main_user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto)) AND ((users.id = f.sub_user_id) OR (users.id = f.via_user_id)))))));

CREATE POLICY row_security ON public.vouchers USING ((user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto))) WITH CHECK ((user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto)));

CREATE POLICY row_security ON public.wanted USING ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[]))) WITH CHECK ((user_id = ANY (( SELECT public.row_security_accounts() AS zeilenschutz_konten)::integer[])));

CREATE POLICY row_security ON public.webauthn_challenges USING ((user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto))) WITH CHECK ((user_id = ( SELECT public.row_security_account() AS zeilenschutz_konto)));

ALTER TABLE public.second_factor ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.second_factor_codes ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.set_acquisitions ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.sets ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.share_access_log ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.share_codes ENABLE ROW LEVEL SECURITY;

CREATE POLICY share_read ON public.bl_mapping_custom FOR SELECT USING ((user_id = ( SELECT public.row_security_share_owner(ARRAY['sets'::text, 'parts'::text, 'minifigs'::text, 'finances'::text]) AS row_security_share_owner)));

CREATE POLICY share_read ON public.minifig_acquisitions FOR SELECT USING ((user_id = ( SELECT public.row_security_share_owner(ARRAY['minifigs'::text, 'finances'::text]) AS row_security_share_owner)));

CREATE POLICY share_read ON public.minifig_custom FOR SELECT USING ((user_id = ( SELECT public.row_security_share_owner(ARRAY['minifigs'::text, 'finances'::text]) AS row_security_share_owner)));

CREATE POLICY share_read ON public.minifigs FOR SELECT USING ((user_id = ( SELECT public.row_security_share_owner(ARRAY['minifigs'::text, 'finances'::text]) AS row_security_share_owner)));

CREATE POLICY share_read ON public.part_acquisitions FOR SELECT USING ((user_id = ( SELECT public.row_security_share_owner(ARRAY['parts'::text, 'finances'::text]) AS row_security_share_owner)));

CREATE POLICY share_read ON public.part_color_custom FOR SELECT USING ((user_id = ( SELECT public.row_security_share_owner(ARRAY['parts'::text, 'finances'::text]) AS row_security_share_owner)));

CREATE POLICY share_read ON public.part_custom FOR SELECT USING ((user_id = ( SELECT public.row_security_share_owner(ARRAY['parts'::text, 'finances'::text]) AS row_security_share_owner)));

CREATE POLICY share_read ON public.parts FOR SELECT USING ((user_id = ( SELECT public.row_security_share_owner(ARRAY['parts'::text, 'finances'::text]) AS row_security_share_owner)));

CREATE POLICY share_read ON public.parts_summary FOR SELECT USING ((user_id = ( SELECT public.row_security_share_owner(ARRAY['parts'::text, 'finances'::text]) AS row_security_share_owner)));

CREATE POLICY share_read ON public.parts_summary_state FOR SELECT USING ((user_id = ( SELECT public.row_security_share_owner(ARRAY['parts'::text, 'finances'::text]) AS row_security_share_owner)));

CREATE POLICY share_read ON public.parts_version_user FOR SELECT USING ((user_id = ( SELECT public.row_security_share_owner(ARRAY['parts'::text, 'finances'::text]) AS row_security_share_owner)));

CREATE POLICY share_read ON public.set_acquisitions FOR SELECT USING ((user_id = ( SELECT public.row_security_share_owner(ARRAY['sets'::text, 'finances'::text]) AS row_security_share_owner)));

CREATE POLICY share_read ON public.sets FOR SELECT USING ((user_id = ( SELECT public.row_security_share_owner(ARRAY['sets'::text, 'finances'::text]) AS row_security_share_owner)));

CREATE POLICY share_read ON public.user_settings FOR SELECT USING (((key = ANY (ARRAY['currency'::text, 'price_guide_type'::text])) AND (user_id = ( SELECT public.row_security_share_owner(ARRAY['sets'::text, 'parts'::text, 'minifigs'::text, 'wanted'::text, 'finances'::text]) AS row_security_share_owner))));

CREATE POLICY share_read ON public.wanted FOR SELECT USING ((user_id = ( SELECT public.row_security_share_owner(ARRAY['wanted'::text]) AS row_security_share_owner)));

ALTER TABLE public.share_sessions ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.shares ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.step_up_approvals ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.step_up_challenges ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.storage_locations ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.trash ENABLE ROW LEVEL SECURITY;

CREATE POLICY unlink ON public.account_links FOR DELETE USING (((( SELECT public.row_security_account() AS zeilenschutz_konto) = main_user_id) OR (( SELECT public.row_security_account() AS zeilenschutz_konto) = sub_user_id)));

CREATE POLICY unlink ON public.household_former_links FOR DELETE USING (((( SELECT public.row_security_account() AS zeilenschutz_konto) = main_user_id) OR (( SELECT public.row_security_account() AS zeilenschutz_konto) = sub_user_id)));

ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.vouchers ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.wanted ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.webauthn_challenges ENABLE ROW LEVEL SECURITY;

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

INSERT INTO public.global_settings (key, value, updated_at) VALUES ('bricklink_consumer_key', '', '2026-10-28 17:10:03.355398+00');
INSERT INTO public.global_settings (key, value, updated_at) VALUES ('bricklink_consumer_secret', '', '2026-10-28 17:10:03.355398+00');
INSERT INTO public.global_settings (key, value, updated_at) VALUES ('bricklink_token', '', '2026-10-28 17:10:03.355398+00');
INSERT INTO public.global_settings (key, value, updated_at) VALUES ('bricklink_token_secret', '', '2026-10-28 17:10:03.355398+00');
INSERT INTO public.global_settings (key, value, updated_at) VALUES ('brickset_api_key', '', '2026-10-28 17:10:03.355398+00');
INSERT INTO public.global_settings (key, value, updated_at) VALUES ('rebrickable_api_key', '', '2026-10-28 17:10:03.355398+00');
INSERT INTO public.global_settings (key, value, updated_at) VALUES ('price_job_interval_minutes', '60', '2026-10-28 17:10:03.355398+00');
INSERT INTO public.global_settings (key, value, updated_at) VALUES ('registration_enabled', '0', '2026-10-28 17:10:03.355398+00');
INSERT INTO public.global_settings (key, value, updated_at) VALUES ('price_cache_ttl', '24', '2026-10-28 17:10:03.355398+00');
INSERT INTO public.global_settings (key, value, updated_at) VALUES ('default_price_condition', 'N', '2026-10-28 17:10:03.355398+00');
INSERT INTO public.global_settings (key, value, updated_at) VALUES ('api_limit_rebrickable', '25000', '2026-10-28 17:10:03.355398+00');
INSERT INTO public.global_settings (key, value, updated_at) VALUES ('api_limit_bricklink', '4000', '2026-10-28 17:10:03.355398+00');
INSERT INTO public.global_settings (key, value, updated_at) VALUES ('api_limit_brickset', '100', '2026-10-28 17:10:03.355398+00');
INSERT INTO public.global_settings (key, value, updated_at) VALUES ('smtp_host', '', '2026-10-28 17:10:03.355398+00');
INSERT INTO public.global_settings (key, value, updated_at) VALUES ('smtp_port', '587', '2026-10-28 17:10:03.355398+00');
INSERT INTO public.global_settings (key, value, updated_at) VALUES ('smtp_user', '', '2026-10-28 17:10:03.355398+00');
INSERT INTO public.global_settings (key, value, updated_at) VALUES ('smtp_pass', '', '2026-10-28 17:10:03.355398+00');
INSERT INTO public.global_settings (key, value, updated_at) VALUES ('smtp_from', '', '2026-10-28 17:10:03.355398+00');
INSERT INTO public.global_settings (key, value, updated_at) VALUES ('smtp_secure', '0', '2026-10-28 17:10:03.355398+00');
INSERT INTO public.global_settings (key, value, updated_at) VALUES ('erfassung_zeitzone', 'UTC', '2026-10-30 21:28:11.712633+00');

INSERT INTO public.job_exclusive_locks (type) VALUES ('brickset');
INSERT INTO public.job_exclusive_locks (type) VALUES ('csv_sync');
INSERT INTO public.job_exclusive_locks (type) VALUES ('instructions');
INSERT INTO public.job_exclusive_locks (type) VALUES ('image_demand');
INSERT INTO public.job_exclusive_locks (type) VALUES ('images_reload');
INSERT INTO public.job_exclusive_locks (type) VALUES ('prices');
INSERT INTO public.job_exclusive_locks (type) VALUES ('image_followup');
INSERT INTO public.job_exclusive_locks (type) VALUES ('cleanup');
INSERT INTO public.job_exclusive_locks (type) VALUES ('cleanup_daily');
INSERT INTO public.job_exclusive_locks (type) VALUES ('price_refresh');

INSERT INTO public.job_types (type) VALUES ('pdf');
INSERT INTO public.job_types (type) VALUES ('csv_import');
INSERT INTO public.job_types (type) VALUES ('brickset');
INSERT INTO public.job_types (type) VALUES ('csv_sync');
INSERT INTO public.job_types (type) VALUES ('rework');
INSERT INTO public.job_types (type) VALUES ('images');
INSERT INTO public.job_types (type) VALUES ('exchange_rates');
INSERT INTO public.job_types (type) VALUES ('instructions');
INSERT INTO public.job_types (type) VALUES ('image_demand');
INSERT INTO public.job_types (type) VALUES ('images_reload');
INSERT INTO public.job_types (type) VALUES ('followup');
INSERT INTO public.job_types (type) VALUES ('prices');
INSERT INTO public.job_types (type) VALUES ('image_followup');
INSERT INTO public.job_types (type) VALUES ('cleanup');
INSERT INTO public.job_types (type) VALUES ('cleanup_daily');
INSERT INTO public.job_types (type) VALUES ('price_refresh');
INSERT INTO public.job_types (type) VALUES ('account_files');
INSERT INTO public.job_types (type) VALUES ('revocation_list');
INSERT INTO public.job_types (type) VALUES ('catalog_followup');
INSERT INTO public.job_types (type) VALUES ('voucher_balances');
INSERT INTO public.job_types (type) VALUES ('sign_in_notices');

INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0001-baseline.sql', '2026-10-28 17:10:03.530662+00', '39083650d47643c61ef5779b6398bf7fcb442930caac9fd501f3655962672f0e');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0003-preisverlauf-teile-minifiguren.sql', '2026-10-28 17:10:03.532728+00', '68a2a26b36db3e33eaef01812ef40b5e83587ed03d8cb737d6221b896fa75ac2');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0004-erfassung-pro-tag.sql', '2026-10-28 17:10:03.542751+00', '61b6ad2db504c4c8afa96fc3b32e8336927cad5367519dccdd62304967a83a1a');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0005-haushalt-kontoverknuepfung.sql', '2026-10-28 17:10:03.546253+00', '066b22b0ec6991f6113994cce229e9c74e456a2e8be312871a1b232bc01b5342');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0006-verwaiste-teile-nach-verschieben.sql', '2026-10-28 17:10:03.55458+00', '34b213bd1d0f266c99dd4c273f69d0dae50413040723d8407367bb67ee2e283f');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0007-geld-als-numeric.sql', '2026-10-28 17:10:03.559525+00', '64de305e9c8b3ad61e6ad50334bfe04d7d41ada0bd56648fe30eb2dbdb84144d');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0008-erfassung-pro-tag-index.sql', '2026-10-28 17:10:03.6154+00', 'dfa6390ad1e9c0872e57ed9f2c9f03e6221a2e89765e214c21f7edbd574959e5');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0009-bild-tabellen.sql', '2026-10-28 17:10:03.621685+00', '8ccdf175eb3a314ec720a77aafed6e7ac7019a92742b3e4bbda38805a7f008f3');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0010-image-wanted-index.sql', '2026-10-28 17:10:03.627249+00', '675c690d617c26a4f09edbf4e5427e28b983617a23b0c6240f4eb45c0f065390');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0011-image-misses-grund.sql', '2026-10-28 17:10:03.629838+00', '0494c2476cac5f10ca822ea2f3cee903d2dc4203255c9bc2719aa9cfa29aa6f7');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0012-ueberzaehlige-katalog-indizes.sql', '2026-10-28 17:10:03.6312+00', '3f511d1a61661d7cc641c95f55da3bfc84644b659734dde6bfe4a3ea73e2002e');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0013-tote-spalte-brickset-id.sql', '2026-10-28 17:10:03.632393+00', '11b5faa0ba67fa160e488f5177f32aef6aa94ddb3b244e39581bc3ced8567e24');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0014-img-proxy-nach-v1.sql', '2026-10-28 17:10:03.633667+00', '69a7acb9eded3e42a263fe46813bd6bb45a76c5f352a5d789b40bc6c282b0fdf');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0015-api-tokens-sliding.sql', '2026-10-28 17:10:03.636581+00', 'fde8c117b9321f9d710d7e10adc054b9ab048146343287b705ca8fa66e967375');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0016-token-laufzeit.sql', '2026-10-28 17:10:03.641695+00', '37070620cb6739c996465042818e57fe2f51516042493e918285671dfcb027c2');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0017-token-unbegrenzt.sql', '2026-10-28 17:10:03.643872+00', '4df88f85df5dcbf733ce63531eb6f33b9ca6e82efc1ea638857751605a2c3abf');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0018-lagerort.sql', '2026-10-28 17:10:03.645471+00', '01adeffe525c9041e15b6c2969d7c38ab17448a5c15d9e7f2081d54c0931c5fe');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0019-preisalarm.sql', '2026-10-28 17:10:03.646861+00', '0dae6bc79f0564ff61ff7be606e02c5aa15594e1fea5680de5540556c7743dbc');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0020-lagerorte-verwaltet.sql', '2026-10-28 17:10:03.651585+00', 'e993456316e74ce2a83493de9556b5e033756c51d2d6878d74ef367ec9d65c0f');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0021-wunschliste.sql', '2026-10-28 17:10:03.6529+00', 'f64ecd73e269c2fbbc6799b537fb8951fb26c76f3abe631e4fe93a94ccaa1c0b');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0022-notiz-ausbauen.sql', '2026-10-28 17:10:03.658588+00', 'b7ea9e1650eacfc1b374824e4eb45d80a05a7c4eab296b4954cf55af06d4146f');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0023-merkliste.sql', '2026-10-28 17:10:03.659849+00', 'b78f06c591d482a2a75e7efac64dca37439c2d1b03dd916bcae376814915bee5');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0024-lagerort-minifiguren.sql', '2026-10-28 17:10:03.661046+00', 'd1158dda6f95eefe20f3415960bba3d9de20dd2684ba317edce9442a7606403c');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0025-parts-summary-lagerort.sql', '2026-10-28 17:10:03.662087+00', '167c65449e9610edddc9d9e743c46234a0248eb4ed62ace3d722e6ff48c4c071');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0026-gutscheine.sql', '2026-10-28 17:10:03.663468+00', 'c4a82c3960cedb2ef6bc9e3e38468303f640ee942a92956c3dc697910cfd4fe0');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0027-gutschein-notiz-entfallen.sql', '2026-10-28 17:10:03.669053+00', '23bd6ed2be2d2c8647c506cde627a58293e83e70112ee676e77499107f5f9233');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0029-trigramm-bestandssuche.sql', '2026-10-28 17:10:03.670303+00', 'e448d64564c4eb6d9b5af7b5a74f45147846d39e077d18480c6069389c521ac3');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0030-api-tokens-user-index.sql', '2026-10-28 17:10:03.674249+00', '027530176f57bdd5a098d91c7ee9c5a9efe9c6d3589fb75b843393f80cf971df');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0031-lagerort-als-id.sql', '2026-10-28 17:10:03.676229+00', '6c03643034709a2d63c535dfe3774187abfc9b70f272f0f70027485e27caf6b4');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0032-kaufpreis-und-zustand-nur-in-erfassungen.sql', '2026-10-28 17:10:03.680067+00', '66c7acae99ec71cef78d6a9b40dba8545b33bd3568fc31618603d95a459b2205');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0033-stammdaten-nur-im-katalog.sql', '2026-10-28 17:10:03.687499+00', '5d729f8afd76ddd72563ea83dca6cb5c9ab73f09c3f5315e59e188c14140134f');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0034-teile-und-minifiguren-stammdaten-im-katalog.sql', '2026-10-28 17:10:03.689982+00', '5c3d4a34621641650d3b44503ec214441976f1eb6f14e81696f06f5c01fdffa3');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0035-teilepreise-nur-in-erfassungen.sql', '2026-10-28 17:10:03.71532+00', '976d0daf2a9765c2f76d0c3b688d0e27568697ca62ac90fd9a037d3868a6e8d1');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0036-setmenge-aus-erfassungen.sql', '2026-10-28 17:10:03.72587+00', '7026c75a85843516a93656090656a8390e0de43b2f534af5952f997aaad6d0aa');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0037-bricklink-nummern-in-einer-zuordnung.sql', '2026-10-28 17:10:03.732095+00', '4df86562f5958580bb3df5369f892f809190cac5c2a9747152d95aab45ccaaa6');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0038-teilemengen-aus-katalog-und-erfassungen.sql', '2026-10-28 17:10:03.751273+00', '74e266df62d0b1be338886bd5298c06685f94c440793ebf6b8d68c1ece003862');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0039-gutschein-guthaben-geprueft.sql', '2026-10-28 17:10:03.768929+00', '08ff4c14ab90369e3b0d59093997195895ea5e4a8906b6297c63b4648cb7e25e');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0040-erfassung-je-tag-und-zustand.sql', '2026-10-28 17:10:03.772136+00', '0ec7558a291ed822df9d291211b6073d6336034dbdb42d2965b0cc39ccb2d8d8');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0041-papierkorb.sql', '2026-10-28 17:10:03.777873+00', 'f3ca16d8941a42b8a25ece4f2e10ad32cfe41a5f44cfea3f26b08d214bc8c60b');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0044-doppelter-einladungsindex.sql', '2026-10-28 17:10:03.79799+00', 'e8a7f1167c4bd6b8433c301949140eff91988d16dff1ef438c6b058f7b825df4');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0046-haushalt-mehrere-eltern.sql', '2026-10-28 17:10:03.804778+00', 'c7b5e6df8995bb337dd9379ee412bc58f0ade9d1f8c18b67d795c26e8f5e63a1');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0048-anmeldung-wartezeit.sql', '2026-10-28 17:10:03.821575+00', '66460a999c2ed23670192ed2ebc309036a123b9911709751f928ecbae7e61009');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0050-teilezaehler-nur-bestehende-konten.sql', '2026-10-28 17:10:03.829433+00', '768acceee0b32d163896a1e1ff93a54b7b64d73aa2cd999abbf0e25186da31af');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0052-teilezusammenfassung-stand.sql', '2026-10-28 17:10:03.83142+00', 'e3eaf940bb027115194c8f69e086b16c9e7781c3a13b5a741fca8feb1c9585b2');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0054-gin-ohne-warteliste.sql', '2026-10-28 17:45:20.139706+00', '7c4a9ed606da9379a246b58580045de5b63e8dcbedde6b862b95d677012d28c9');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0057-figurenpreis-geschaetzt.sql', '2026-10-28 17:50:29.010176+00', 'c9eaa44df9b330e3a73dc239dc0794067de6dc4bdff88eedd84c6aec5f8a4a8e');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0059-anmeldung-laufend.sql', '2026-10-28 20:00:29.834455+00', '1d181a0d99e66eae7ca564d4d5d9f1bd227dbb55bed10c9c984e6fbd1d784a52');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0061-api-aufrufe.sql', '2026-10-28 22:10:50.251504+00', '31420d32f9248ebe14b4946f80ba061534ce3c262a869d1ba8e39f71205dc1cb');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0063-laufzustand.sql', '2026-10-28 23:05:08.525175+00', '09055a6e49bc214be7894d0f3bf33768c7a4a10f9cafcc5781687d034d181b49');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0065-geld-und-waehrung-pruefen.sql', '2026-10-28 23:27:03.174038+00', 'fdecdbc5dcba3d6b8fbdfd18f584b556f418fca2a3e7f2bd474a279db8c582f1');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0068-praefix-indizes.sql', '2026-10-29 21:59:58.856414+00', '32813b407be012220c033dcc928c6c85f78f75b15d4c8df6b8867ddc17443ebb');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0070-erfassungstag.sql', '2026-10-29 22:31:52.718465+00', 'aec3dbdb36aecb37598265a7eb115dbf6b78b44db71770acb04240f436787b6c');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0072-figuren-stamm.sql', '2026-10-30 00:08:55.756402+00', 'ee6a8321d378cacb4a5dbb85842dfdb3f869d9c54e821762dcf074c8cd67efa1');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0075-ersatzteil-null-eins.sql', '2026-10-30 00:08:55.79535+00', '68d54fbdedaaf410fa5b80adbb3e586bcc9b428a1c6eff413df59f6d1125341d');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0042-zweiter-faktor.sql', '2026-10-28 17:10:03.783209+00', '709542fb891b1790880d961b15cb9bca5a4696e45f05ef7c875a9e75e85b17d8');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0043-fremdschluessel-konto.sql', '2026-10-28 17:10:03.790898+00', '878e94972a8a2ca0e5d1c3ef7b3516aab3869428c5a86063ab6ca58aa5df823c');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0045-erfassung-gehoert-zum-bestand.sql', '2026-10-28 17:10:03.79953+00', 'eb23f314597d28499dd9ef875f982a96ee5b9cd2dc5ee020848ebc9c858ff6c0');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0047-erfassung-waehrung-schaetzung.sql', '2026-10-28 17:10:03.810525+00', 'b992b4e483d123956149f8d6c6dea2a85a4ac7f6a9c1d1ec2e7af2ab5f92ce8c');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0049-verwaltungsprotokoll.sql', '2026-10-28 17:10:03.8235+00', 'b29cc5cf3c37e5ce9e8dca61cc1a56dcb970e131b3d16e2c19843ff06581730c');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0051-csv-import-lauf.sql', '2026-10-28 17:10:03.830635+00', '321f615de5fa471e7cc9bf814eb82a46733639109ffe5fed7485b1b7d2fcb6d2');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0053-schema-buchfuehrung.sql', '2026-10-28 17:12:02.484389+00', 'b9786b9f4ccaf07c9ba0ac9d2aaa2ce0797c7b079fdf47dc541839ca10eef411');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0055-api-takt.sql', '2026-10-28 17:50:28.999651+00', 'ac7350e6d45e983ca59e01cae88556d88be576e9bab55f4809a494028f2ff07c');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0056-preisverlauf-je-tag.sql', '2026-10-28 17:50:29.005121+00', 'f242c63b30cd086c21257a1aeb5affac864e6cabcce9cdb7d0b0f5215dc0328c');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0058-fremdschluessel-und-pruefungen.sql', '2026-10-28 17:59:06.918264+00', '136844b883ef999b8863fc380281ad2fddd6f0f514d1204a691d480fc5c745ad');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0060-katalog-herkunft.sql', '2026-10-28 20:09:04.452918+00', 'bae2163c811f269d3a2ba39118032f5f37ed53fed7000a42b91236ed69e5b286');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0062-set-teile-schlank.sql', '2026-10-28 22:55:20.74984+00', '322ed59dba7c12566527babbc8c98ac0541490db45c8bac384bd8f382f188eb8');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0064-pdf-auftraege.sql', '2026-10-28 23:25:34.430147+00', '37fe6c29324b0c4a0ccc51b1b8076e06096fee28a42f64ab1844932345ab81d5');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0066-auftraege.sql', '2026-10-29 21:52:46.143176+00', 'ce90c7fc6675d22af87079cdf916ada020e0f4a746e70fef5849255d7c79c209');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0067-bild-stamm.sql', '2026-10-29 21:59:16.007371+00', 'c3c2837b3969087d9e80d3b299436e8991983ca6b900bc0016e4b2cde5bd8d63');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0069-konten-pruefen.sql', '2026-10-29 22:00:41.797626+00', 'a7fc32d85290697233078178ab722c49586d28146928aa0c61de4fd58ef9778d');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0071-keine-farbe.sql', '2026-10-30 00:08:55.73921+00', '635f0b8610f6320359c06eed1e35ff14a9689530dbae92d6979c1b23d85a83cf');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0073-waehrung-vorgabe.sql', '2026-10-30 00:08:55.775002+00', 'ac5f68bc4755dcfd610131d5792afba9382fc45247046aadeedcaabe619a627d');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0074-setnummer-mit-version.sql', '2026-10-30 00:08:55.78054+00', '1e6623f222d4e2c8ad3873177deee2e9538e4d1aa08dd334678e9b550493d008');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0076-set-stamm.sql', '2026-10-30 00:08:55.812847+00', 'c0bd6ba903b2326e495320040f7b391df546bee25043a352ee0cf26194767108');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0077-wechselkurse.sql', '2026-10-30 21:28:11.669322+00', '71e82d0afd974c3df5507172a7730fb2c41aa6f6e3d6ab1a2a113b7a9d7a83e4');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0078-erfassungszeitzone-in-der-datenbank.sql', '2026-10-30 21:28:11.676896+00', '6559e9a3ba1d1bc7cfe8bec2ef418dbeda42e0de2608f357ddc80157e9537d6f');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0079-teilekatalog-je-teil.sql', '2026-10-30 21:28:11.685338+00', 'e07e072ab0cf9cf03ed9b30a1addc363d1479cb0f51171fa11b922b9e6b3bcbd');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0080-token-scope-rotation.sql', '2026-10-30 21:28:11.695098+00', '2b68adab0442d36c11779316c130aef91d47ea0ca3375af15b124598673348c4');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0081-passkeys.sql', '2026-10-30 21:28:11.698176+00', '2d744e20a742ae3ea212bd13ed7adc3d12019eda7a53a5a8220b7451c507122e');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0082-auftraege-fuer-alle-hintergrundarbeit.sql', '2026-10-30 23:06:24.730278+00', '19a363da438aa10657bfa58892aa86b3206291d9bd4109f280c1bfdabe1e2e47');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0083-warteschlangen-in-auftraege.sql', '2026-10-30 23:06:24.744668+00', '81c51936203cfd2e60e1ddca67e03ae4c0bb97661e25229225bfdba08e146199');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0084-idempotenz.sql', '2026-10-31 14:46:46.80143+00', '6cf393aac4573bc2d219e5edc4dc7c821e105599e282112f4286a6314537eb23');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0085-schalter-als-boolean.sql', '2026-10-31 19:10:56.786936+00', '5da15115eebe8334a72a5a0bc4b425fd1c02b102d969641b5738c905a1795c58');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0086-idempotenz-ohne-klartext.sql', '2026-11-01 09:10:18.811298+00', 'cbcd0f300429ef0c1e27f2b0e6421aef9702fca8acd87b7d6d17551d603060b1');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0087-gutscheinnummer-verschluesselt.sql', '2026-11-01 09:10:18.815944+00', '9f3ffc42db4fbbcaac460126f8843345d84a9a31c2513c715c8c324894fb92d6');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0088-geheimnisse-mit-kontext.sql', '2026-11-03 20:20:13.921331+00', '601a6c52d5ff42e087acd4729cdb9626619ca5cefa76d9384944b1e7968e656e');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0089-verwaltungsprotokoll-einzelheiten.sql', '2026-11-03 20:20:13.924986+00', 'b9b94c373c26bec72a3fba6b84d51a0b21156e905a604610606af9e3d6b63667');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0090-benutzername-ohne-gross-klein.sql', '2026-11-03 20:20:13.928033+00', '9227a86f52e27abab96e16d1b2e338cefd2c80afdf2554d753030d97875d7fd5');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0091-sitzungsversion.sql', '2026-11-03 20:20:13.933782+00', 'ca9dfc3af01f04fd13a1ee6b1a081a4cf065edb8471e04312fd00c7fb63b8840');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0092-token-verbraucht.sql', '2026-11-03 20:20:13.935606+00', 'f7910c81958ecfd35655a392a4b68adcf4e969fbfb94d05a1afb71bdaff0ac46');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0093-eigene-katalogangaben.sql', '2026-11-03 20:20:13.943402+00', '6606e72e54fc2b3fe3abad35e3d2236d9bcf4d4a7bddbabc5d5b81bcf6167d46');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0094-bl-zuordnung-eigen.sql', '2026-11-04 00:03:46.442444+00', '9bdbdba4a0b83487d236fc8e8e6e3953a075112da3ecc40b9058b2d28ff91fed');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0095-registrierung-offen.sql', '2026-11-04 00:57:21.00727+00', '707e2679155f70b7d64048fe8bd01ebbad13e95e4d7a98e875a5d741677a3c88');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0096-email-neu.sql', '2026-11-04 16:14:17.013655+00', '01bf63d8a31f98e576e7c46c7023743fae6cba6d8e8cacee8c846d2c710d2c7a');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0097-registrierung-ausstehend.sql', '2026-11-05 06:06:22.870077+00', 'e33185a316d352398c5dd3c392f462d1494233c261d33e368f98bef3eec8cff8');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0098-auftrag-ergebnis.sql', '2026-11-05 06:06:22.87462+00', 'dba73f3660407e202cbad6ca49ad5f3406dd45b758bc6a14cb9c54d0b97bdeea');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0099-auftrag-exklusiv.sql', '2026-11-05 19:45:56.053488+00', 'a44f1f7e2c0f28df52c9695cd677fc73b8129cde61adabfefda2f36ce3ab21ac');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0100-preise-nachladen-schema.sql', '2026-11-05 20:38:44.34808+00', '9a7da05eae906cb0c73cab8fd8cc3d0942d660d65df1228f1d59a3b08cb574eb');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0101-setbilder-von-rebrickable.sql', '2026-11-10 21:08:00.088576+00', '53e787f3fd309e5fce2497bb64441ecd2d16c10b7ebbc9980bea85138693a2ce');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0102-qr-kopplung.sql', '2026-11-10 21:08:00.091859+00', 'ae3ce04cb0bcee513e5498980fd6be8ff16863c1f1c34bac8d22328bd66e6b7e');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0103-geraeteschluessel.sql', '2026-11-10 21:08:00.100641+00', '4d668974604c17590caccd387089dc86568253dcd848e8ca4c04baa507d1ff85');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0104-idempotenz-wirkung.sql', '2026-11-10 21:08:00.10884+00', '7bf61c6543da0b866aa956897a46f67bf72f2f3973cc2c3b266cd4a4e3530bc2');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0105-set-stamm-aus-rb-sets.sql', '2026-11-10 21:08:00.110321+00', '3f0bf2b06c2210990c379d46a33282283915ecc99d225db9a5654ef0eb366569');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0106-geraeteschluessel-attestation.sql', '2026-11-11 09:11:57.380702+00', 'd4ff7b3e5346bc2c663c87dd76b8ecab03d798a1f75c21a81e35118ee957508b');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0107-merkliste-schranken-namen.sql', '2026-11-11 12:59:07.448052+00', '0b7b0e4bd58feaf35fabf8243270139dad032308349153278e1a8dd9ab05d864');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0108-catalog-cache-nur-abrufstand.sql', '2026-11-11 13:56:56.199275+00', 'a91b69538855e6934c5b120ed2d011c6b7c73e3f0b9feac1a45d648ee4d74fc8');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0109-zustand-und-auftragsart-pruefen.sql', '2026-11-11 13:56:56.205616+00', 'c16ce444add67b79f46521d52f6a3ad81a9cb104a1380593f1592ff55c572a28');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0110-auftrag-wartet.sql', '2026-11-13 08:15:29.409994+00', '144dd4e64404412bded58c0a01a256f12f9da8e6e018bfc487b7471866e321ba');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0111-zeilenschutz.sql', '2026-11-13 08:15:29.414676+00', '94bf278ba825a71a09801adf588e35c17bf490a2779e81012b24f4b6b025f49d');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0112-systemrolle-statt-schalter.sql', '2026-11-13 12:22:41.93136+00', 'd5ef5798fa53feb853627eeb1fcece726dfb3e6c48fe9718ca75029d70c0dee9');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0113-auftragsart-widerrufsliste.sql', '2026-12-06 16:45:09.510309+00', '6ae6d8b6c5020f1f4d3f4383090eb857227589c9016ecaae9bef121af90ebfce');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0114-zugangsdaten-nur-eigenes-konto.sql', '2026-12-06 16:45:09.514204+00', '70c60813e808ad13484b5eac13c339975ff6b1f9f1320e17902d917cf69650c3');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0115-kontotabellen-schuetzen.sql', '2026-12-06 16:45:09.518329+00', '1ac238039c83068e55b92d448fbf795e450f3e38585af280a26b4ef62c1d01e7');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0116-verwalter-uebernahme-verzoegert.sql', '2026-12-06 16:45:09.523288+00', 'b0b413f47f556879997e64e9eda8046c6c642cd5558c222a0912e423972a387d');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0117-zugangsdaten-nur-systemrolle.sql', '2026-12-06 16:45:09.52898+00', 'd9882defd3e62d0b853b3d1881bb8c92c50e5ef82135afae6692f75ea487ab2a');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0118-gutscheine-nur-eigenes-konto.sql', '2026-12-06 16:45:09.531103+00', 'b0a64ad46af2968b7b95881787f7427bab3de6b998ca13a667e4f1f7ecb0bf19');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0119-systemrolle-web.sql', '2026-12-06 16:45:09.532934+00', 'd96ca5405879b40a95c1f4253b0320a304538259c720786e6a9fc0bd5c8ef0b7');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0120-sichten-mit-rechten-der-abfragenden.sql', '2026-12-06 16:45:09.535745+00', '8c6a28d8f107567631d7ec37ee27a5866103dfdde0dc95cae1349dddebefb77c');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0121-konten-nur-haushalt.sql', '2026-12-06 16:45:09.53949+00', '5c2ade31e5bd926bda2fae5bc203b44d3c3931d4d02f844ec8e1a9fa5af74297');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0122-alte-wiederherstellungscodes-befristet.sql', '2026-12-06 16:45:09.542627+00', '69d64a44aee413230bd92ac34b015fd02f25c960d01d4d38d94d55411e111096');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0123-verwalter-aktionen-angekuendigt.sql', '2026-12-06 16:45:09.544497+00', '9b78a4027d09fb461c8b00200f855f149ea21c77d994599e8be2bbbbb54ce766');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0124-schema-englisch-phase1.sql', '2026-12-06 16:45:09.546781+00', '58347de9c30a32e930df8b50b755858bbb9cb18e16bb3cac960ed0b02f326f57');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0125-session-ids-hashed.sql', '2026-12-06 16:45:09.557389+00', 'cbd02a2ee3e3aabfdec1d96242a46058afe8a3fad9ee891cf1f3bbae3477ff17');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0126-tokens-fixed-end.sql', '2026-12-06 16:45:09.559601+00', 'bdc09d2287bbae192814873ac7236ac75e89daf8f2fbf320ac1679371fd7b248');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0127-schema-english-phase2.sql', '2026-12-06 16:45:09.561812+00', '0705e4f5bfb2f48a62be979d4750a74703833ac6adde7e9503bebde64a7914ef');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0135-shared-request-state.sql', '2026-12-06 16:45:09.582483+00', '85b99c2230c18a752274d17c6dfe1b1213f2fb61ef39466fb958336582c19cf3');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0136-job-values-english.sql', '2026-12-06 16:45:09.592868+00', 'ec4a332c1554434f08a83567134326a5e8038408c4bb7793b41d3375714696c6');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0137-stored-values-english.sql', '2026-12-06 16:45:09.603968+00', '1d200f1cb1d775ef6ed6d9f29afc42f26eae11abbd2c05684c845e2b08b1c108');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0138-vouchers-soft-delete.sql', '2026-12-06 16:45:09.607738+00', '8a37566a5246a68c7e72947cc7d1eddeb08717b636ff1c42dfd564a43c257e5a');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0139-job-type-voucher-balances.sql', '2026-12-06 16:45:09.612769+00', '3da325f3f105f6f20d7253adae31dca5a15af741878f52793ab9e00a08c9da29');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0140-email-change-revert.sql', '2026-12-06 16:45:09.613985+00', 'db0a75b8f35eb985b6435f9e27c97ca39531d394a651e2018ed91ed2785c769e');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0141-img-proxy-to-v2.sql', '2026-12-06 16:45:09.616086+00', 'b2a54b7418a254352649ba00f16d5d3cfe1b315c66e24dbd528d35d6b842d256');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0142-api-v1-calls.sql', '2026-12-06 16:45:09.619206+00', 'adbb3cb2382b195f8e88bc2ca7272f04582aff7eb619ed300261fd676d0aff42');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0143-drop-api-v1-calls.sql', '2026-12-06 16:45:09.622183+00', 'f0f6d40aab5ea69e476461f00ca95a60b390d85738d1f0f2524ed5a3a9ee4749');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0144-default-currency-chf.sql', '2026-12-06 16:45:09.62442+00', '0a6a6a1ccd5b056fa0b562afa054cc455562fff006d69e7175814cb7727df71a');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0145-set-aliases.sql', '2026-12-06 16:45:09.628163+00', 'c254f7405170157e0bbd63ef91f2a10ecce11dbe3f7dac17bfcadc4d40c9213a');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0146-backup-schema-prefix-english.sql', '2026-12-06 16:45:09.633467+00', '0705abff213197af58b154ae34766924e5e300540326df0d329d997d797c5b9d');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0147-entry-version.sql', '2026-12-06 16:45:09.634803+00', 'f81bce73ea31661e6f73d059dd21495b3b0e63eba73c40e167101ee2186f1196');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0148-legacy-recovery-codes-removed.sql', '2026-12-07 18:58:39.442029+00', 'cb3a8f445d10e8ac238cbe1a1514ca8f73358e512747319f06f440ee2df701aa');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0149-barcode-sets.sql', '2026-12-08 07:21:48.697035+00', 'd36705baa8d97babf33fc3174c298de8a07cce7924ad27ebc79d6297ba3e5304');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0150-account-proof.sql', '2026-12-08 18:46:04.078863+00', '19bd2468d9b4c5d12eb8b6e6541e4ba9caf58049b6b78273dd79392e7802b0ec');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0151-sign-in-notices.sql', '2026-12-08 20:54:45.5729+00', 'a711ecfdb0b3984897c3a2873c343b50686825f0040608a7b719d23b7a02791b');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0152-part-number-from-bricklink.sql', '2026-12-11 06:43:12.23587+00', 'd431a41aa6e6e2fb235eeec851a5bd99bb4c722a61cb2939396d939e8ee01ddd');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0153-job-payload-english.sql', '2026-12-11 23:53:55.752765+00', '0f4f1bc453fe492637a21fb1544299b39be9e3805989eba5c334812da2f0fd14');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0154-session-names-english.sql', '2026-12-11 23:53:55.756991+00', 'eaeb7c5e188a888348176d9ceaba170f6b75a53cf990e72abae6267b9cc9beb0');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0155-request-keys.sql', '2026-12-12 00:39:52.75613+00', 'b6a0e11bf9c4cd83f540e3015c15c64b9967eb2191f68f9735efe48e8519f44a');
INSERT INTO public.schema_migrations (name, applied_at, checksum) VALUES ('0156-shares.sql', '2026-12-12 12:19:37.944622+00', '5188371e384cd7fb8ad987c393c23a9c490c6d6e434dfe39a1d23b2c8c8a344a');

INSERT INTO public.voucher_balance_throttle (id, last_checked_at, locked_until) VALUES (1, NULL, NULL);
