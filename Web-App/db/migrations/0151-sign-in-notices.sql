-- The web system role writes user_sessions and api_tokens, so code in the web process could add a
-- sign-in for any account and prove it (0150). The owner hears of every new device by mail, and the
-- web process cannot hold that back: triggers of the owner write the notice, the jobs service sends
-- it (src/account/signInNotices.ts), and the web roles can neither change nor delete it.

-- A device is the SHA-256 of a random cookie (src/account/http/deviceCookie.ts). A row without a
-- hash says only "this account has signed in before": it stays when the device is forgotten, so an
-- old account never counts as signing in for the first time again.
CREATE TABLE known_devices (
  user_id     INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  device_hash TEXT CHECK (device_hash ~ '^[0-9a-f]{64}$'),
  first_seen  TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX known_devices_device ON known_devices (user_id, COALESCE(device_hash, ''));

-- access_hash names the session (sid) or token the notice is about; confirm_known_device() and the
-- renewal check find it by that. sent_at also marks a notice handled without a mail server.
CREATE TABLE sign_in_notices (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id       INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('session', 'token')),
  access_hash   TEXT NOT NULL,
  label         TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  suppressed_at TIMESTAMPTZ,
  sent_at       TIMESTAMPTZ
);
CREATE INDEX sign_in_notices_open ON sign_in_notices (created_at) WHERE suppressed_at IS NULL AND sent_at IS NULL;
CREATE INDEX sign_in_notices_account ON sign_in_notices (user_id, created_at);
CREATE INDEX sign_in_notices_access ON sign_in_notices (access_hash);

-- Every account that exists now has signed in before or never will without its owner: no first
-- device for them, or an intruder could pass as one.
INSERT INTO known_devices (user_id, device_hash) SELECT id, NULL FROM users;

-- The silent first device after registration. Any earlier device, session, token or notice of the
-- account rules it out, so it opens nothing for an account in use.
CREATE FUNCTION sign_in_first_device(uid integer, own_access text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT NOT EXISTS (SELECT 1 FROM public.known_devices d WHERE d.user_id = uid)
     AND NOT EXISTS (SELECT 1 FROM public.api_tokens t WHERE t.user_id = uid AND t.token <> own_access)
     AND NOT EXISTS (SELECT 1 FROM public.sign_in_notices n WHERE n.user_id = uid AND n.access_hash <> own_access)
     AND NOT EXISTS (SELECT 1 FROM public.user_sessions s
                      WHERE s.sid <> own_access AND s.sess->>'userId' ~ '^[0-9]{1,9}$'
                        AND (s.sess->>'userId')::integer = uid)
$$;

-- Read like prove_account() reads it: a session that names no account in that form proves nothing.
CREATE FUNCTION sign_in_session_account(sess json) RETURNS integer
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT CASE WHEN sess->>'userId' ~ '^[0-9]{1,9}$' THEN (sess->>'userId')::integer END
$$;

-- A row that comes to carry an account is a sign-in, however it was written: INSERT, an upsert, a
-- changed userId, or a stolen row given a new sid. Users that do not exist get no notice.
CREATE FUNCTION sign_in_session_notice() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  INSERT INTO public.sign_in_notices (user_id, kind, access_hash, label)
  SELECT u.id, 'session', NEW.sid, left(NEW.sess->>'device', 100)
    FROM public.users u WHERE u.id = public.sign_in_session_account(NEW.sess);
  RETURN NULL;
END $$;

CREATE TRIGGER sign_in_session_insert AFTER INSERT ON user_sessions
  FOR EACH ROW WHEN (public.sign_in_session_account(NEW.sess) IS NOT NULL)
  EXECUTE FUNCTION sign_in_session_notice();
CREATE TRIGGER sign_in_session_update AFTER UPDATE ON user_sessions
  FOR EACH ROW WHEN (public.sign_in_session_account(NEW.sess) IS NOT NULL
                     AND (OLD.sid IS DISTINCT FROM NEW.sid
                          OR public.sign_in_session_account(OLD.sess) IS DISTINCT FROM public.sign_in_session_account(NEW.sess)))
  EXECUTE FUNCTION sign_in_session_notice();

-- Every new token is a new device; a renewal is cleared only at COMMIT (sign_in_token_renewal). The
-- first token of a fresh account marks it as signed in, like the first browser.
CREATE FUNCTION sign_in_token_notice() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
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

CREATE TRIGGER sign_in_token_insert AFTER INSERT ON api_tokens
  FOR EACH ROW EXECUTE FUNCTION sign_in_token_notice();
CREATE TRIGGER sign_in_token_update AFTER UPDATE OF token, user_id ON api_tokens
  FOR EACH ROW WHEN (OLD.token IS DISTINCT FROM NEW.token OR OLD.user_id IS DISTINCT FROM NEW.user_id)
  EXECUTE FUNCTION sign_in_token_notice();

-- A renewal is silent only if, at COMMIT, the live predecessor of the same account and family names
-- this token, is cut to the overlap and has no other successor (src/account/deviceToken.ts
-- rotateToken). Whoever forges that ends the real device's token, which then signs out or reports reuse.
CREATE FUNCTION sign_in_token_renewal() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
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

CREATE CONSTRAINT TRIGGER sign_in_token_renewal AFTER INSERT ON api_tokens
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.previous_token IS NOT NULL)
  EXECUTE FUNCTION sign_in_token_renewal();

-- Otherwise a forged renewal could be undone after its COMMIT: the predecessor revived, or the real
-- successor cut loose while the predecessor still lives. The swap itself only ever shortens.
CREATE FUNCTION sign_in_token_guard() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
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

CREATE TRIGGER sign_in_token_guard BEFORE UPDATE ON api_tokens
  FOR EACH ROW EXECUTE FUNCTION sign_in_token_guard();

-- The web process shows the cookie secret it got; only a hash is stored. An unknown device is
-- recorded only together with a notice that will go out (or as the first device), so a device
-- cannot be made known in silence through some other, older session.
CREATE FUNCTION confirm_known_device(session_hash text, device_secret text) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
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

-- "This wasn't me" (src/account/adminActions.ts lockByLink): a browser the intruder made known must
-- not pass as known at the next sign-in. Forgetting more only means more mail, so both system roles may.
CREATE FUNCTION forget_known_devices(uid integer) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  DELETE FROM public.known_devices WHERE user_id = uid AND device_hash IS NOT NULL;
  INSERT INTO public.known_devices (user_id, device_hash)
  SELECT u.id, NULL FROM public.users u WHERE u.id = uid ON CONFLICT DO NOTHING;
$$;

-- Retention (PRIVACY.md): a device unseen for 400 days (the cookie's lifetime) is forgotten but leaves
-- the mark of the account; notices go after 90 days. For the jobs service, which cannot write either table.
CREATE FUNCTION sign_in_cleanup() RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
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

INSERT INTO job_types (type) VALUES ('sign_in_notices') ON CONFLICT DO NOTHING;

-- Default privileges gave the runtime and system roles full rows on both tables; nobody but the
-- owner writes them. postgres/app-role.sh holds the same for a database built from db/base.sql and
-- grants the system role reading the notices and setting sent_at.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT DISTINCT c.relname, a.grantee::regrole::text AS role
             FROM pg_class c, aclexplode(c.relacl) a
            WHERE c.relnamespace = 'public'::regnamespace AND c.relname IN ('known_devices', 'sign_in_notices')
              AND a.grantee <> c.relowner AND a.grantee <> 0 LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM %s', r.relname, r.role);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION sign_in_first_device(integer, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION sign_in_session_notice() FROM PUBLIC;
REVOKE ALL ON FUNCTION sign_in_token_notice() FROM PUBLIC;
REVOKE ALL ON FUNCTION sign_in_token_renewal() FROM PUBLIC;
REVOKE ALL ON FUNCTION sign_in_token_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION confirm_known_device(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION forget_known_devices(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION sign_in_cleanup() FROM PUBLIC;
-- Until the next app-role.sh run: the web process confirms devices (both system roles, found as 0119
-- finds them), the jobs service sends and cleans up (the system role: the only one reading all of sets).
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT rolname, has_table_privilege(oid, 'public.sets', 'SELECT') AS jobs FROM pg_roles
            WHERE rolbypassrls AND NOT rolsuper AND has_table_privilege(oid, 'public.user_sessions', 'INSERT') LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.confirm_known_device(text, text) TO %I', r.rolname);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.forget_known_devices(integer) TO %I', r.rolname);
    IF r.jobs THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.sign_in_cleanup() TO %I', r.rolname);
      EXECUTE format('GRANT SELECT, UPDATE (sent_at) ON public.sign_in_notices TO %I', r.rolname);
    END IF;
  END LOOP;
END $$;
