-- Read-only shares: an account owner lets a person without an account view chosen parts of the
-- collection (docs/sharing.md). The link carries a token, the first open per device a mailed code;
-- after that a guest session. Only hashes are stored.

CREATE TABLE shares (
  id                   INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id              INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  email                TEXT NOT NULL CHECK (length(email) BETWEEN 3 AND 254),
  invitee_name         TEXT NOT NULL CHECK (length(invitee_name) BETWEEN 1 AND 80),
  owner_name           TEXT NOT NULL CHECK (length(owner_name) BETWEEN 1 AND 80),
  views                TEXT[] NOT NULL
                         CHECK (cardinality(views) > 0
                                AND views <@ ARRAY['sets', 'parts', 'minifigs', 'wanted', 'finances']),
  show_purchase_prices BOOLEAN NOT NULL DEFAULT true,
  language             TEXT NOT NULL DEFAULT 'de' CHECK (language IN ('de', 'en')),
  token_hash           TEXT NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at           TIMESTAMPTZ NOT NULL DEFAULT now() + interval '90 days',
  revoked_at           TIMESTAMPTZ,
  last_opened_at       TIMESTAMPTZ
);
CREATE INDEX shares_account ON shares (user_id, created_at);
ALTER TABLE shares ENABLE ROW LEVEL SECURITY;
CREATE POLICY row_security ON shares
  USING (user_id = (SELECT row_security_account()))
  WITH CHECK (user_id = (SELECT row_security_account()));

-- One code per share at a time; a new request replaces it. The guest flow writes it in the web
-- system frame, the owner only removes it (revoke).
CREATE TABLE share_codes (
  share_id   INTEGER PRIMARY KEY REFERENCES shares (id) ON DELETE CASCADE,
  code_hash  TEXT NOT NULL CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  expires_at TIMESTAMPTZ NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0)
);

CREATE TABLE share_sessions (
  session_hash TEXT PRIMARY KEY CHECK (session_hash ~ '^[0-9a-f]{64}$'),
  share_id     INTEGER NOT NULL REFERENCES shares (id) ON DELETE CASCADE,
  client       TEXT NOT NULL CHECK (client IN ('web', 'app')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX share_sessions_share ON share_sessions (share_id);

-- What the owner sees about use: coarse, no address, no device name; the repository keeps it short.
CREATE TABLE share_access_log (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  share_id    INTEGER NOT NULL REFERENCES shares (id) ON DELETE CASCADE,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  event       TEXT NOT NULL CHECK (event IN ('code_sent', 'confirmed', 'opened')),
  client      TEXT NOT NULL CHECK (client IN ('web', 'app'))
);
CREATE INDEX share_access_log_share ON share_access_log (share_id, occurred_at);

-- The owner reads and removes what belongs to their shares; writing is the guest flow's (system frame).
ALTER TABLE share_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE share_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE share_access_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY owner_read ON share_codes FOR SELECT
  USING (share_id IN (SELECT s.id FROM shares s WHERE s.user_id = (SELECT row_security_account())));
CREATE POLICY owner_delete ON share_codes FOR DELETE
  USING (share_id IN (SELECT s.id FROM shares s WHERE s.user_id = (SELECT row_security_account())));
CREATE POLICY owner_read ON share_sessions FOR SELECT
  USING (share_id IN (SELECT s.id FROM shares s WHERE s.user_id = (SELECT row_security_account())));
CREATE POLICY owner_delete ON share_sessions FOR DELETE
  USING (share_id IN (SELECT s.id FROM shares s WHERE s.user_id = (SELECT row_security_account())));
CREATE POLICY owner_read ON share_access_log FOR SELECT
  USING (share_id IN (SELECT s.id FROM shares s WHERE s.user_id = (SELECT row_security_account())));

-- The share proof lives beside the account proof (0150), in a temporary table of the function owner
-- that empties at COMMIT. A transaction holds one or the other: each writer clears the other.
CREATE FUNCTION share_proof_record(owner integer, share integer, views text[]) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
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
REVOKE ALL ON FUNCTION share_proof_record(integer, integer, text[]) FROM PUBLIC;

CREATE OR REPLACE FUNCTION account_proof_record(account integer) RETURNS void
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
  IF to_regclass('pg_temp.share_proof') IS NOT NULL THEN
    PERFORM public.share_proof_record(NULL, NULL, NULL);
  END IF;
  IF account IS NOT NULL THEN
    INSERT INTO pg_temp.account_proof (account) VALUES (account);
  END IF;
END $$;

-- The same rules as the guest guard (src/shares/guest.ts): the session exists and was used within
-- 30 days, the share is neither revoked nor expired, its owner is active. Returns the owner.
CREATE FUNCTION prove_share(secret text) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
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

-- The owner whose rows a share proof opens, when the share holds one of `wanted`; else NULL.
CREATE FUNCTION row_security_share_owner(wanted text[]) RETURNS integer
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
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

-- For the check before COMMIT (db/transaction.ts): the share the transaction proved.
CREATE FUNCTION row_security_share() RETURNS integer
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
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

-- Reading only, per view: no INSERT/UPDATE/DELETE policy names the share proof, and
-- row_security_account() stays NULL under it, so every write is refused. Vouchers, storage
-- locations, alerts, instructions and access data get no such policy.
CREATE POLICY share_read ON sets FOR SELECT
  USING (user_id = (SELECT row_security_share_owner(ARRAY['sets', 'finances'])));
CREATE POLICY share_read ON set_acquisitions FOR SELECT
  USING (user_id = (SELECT row_security_share_owner(ARRAY['sets', 'finances'])));
CREATE POLICY share_read ON parts FOR SELECT
  USING (user_id = (SELECT row_security_share_owner(ARRAY['parts', 'finances'])));
CREATE POLICY share_read ON part_acquisitions FOR SELECT
  USING (user_id = (SELECT row_security_share_owner(ARRAY['parts', 'finances'])));
CREATE POLICY share_read ON parts_summary FOR SELECT
  USING (user_id = (SELECT row_security_share_owner(ARRAY['parts', 'finances'])));
CREATE POLICY share_read ON parts_summary_state FOR SELECT
  USING (user_id = (SELECT row_security_share_owner(ARRAY['parts', 'finances'])));
CREATE POLICY share_read ON parts_version_user FOR SELECT
  USING (user_id = (SELECT row_security_share_owner(ARRAY['parts', 'finances'])));
CREATE POLICY share_read ON part_custom FOR SELECT
  USING (user_id = (SELECT row_security_share_owner(ARRAY['parts', 'finances'])));
CREATE POLICY share_read ON part_color_custom FOR SELECT
  USING (user_id = (SELECT row_security_share_owner(ARRAY['parts', 'finances'])));
CREATE POLICY share_read ON minifigs FOR SELECT
  USING (user_id = (SELECT row_security_share_owner(ARRAY['minifigs', 'finances'])));
CREATE POLICY share_read ON minifig_acquisitions FOR SELECT
  USING (user_id = (SELECT row_security_share_owner(ARRAY['minifigs', 'finances'])));
CREATE POLICY share_read ON minifig_custom FOR SELECT
  USING (user_id = (SELECT row_security_share_owner(ARRAY['minifigs', 'finances'])));
CREATE POLICY share_read ON bl_mapping_custom FOR SELECT
  USING (user_id = (SELECT row_security_share_owner(ARRAY['sets', 'parts', 'minifigs', 'finances'])));
CREATE POLICY share_read ON wanted FOR SELECT
  USING (user_id = (SELECT row_security_share_owner(ARRAY['wanted'])));
-- Currency and price guide decide how amounts read; nothing else of the owner's settings.
CREATE POLICY share_read ON user_settings FOR SELECT
  USING (key IN ('currency', 'price_guide_type')
         AND user_id = (SELECT row_security_share_owner(ARRAY['sets', 'parts', 'minifigs', 'wanted', 'finances'])));

-- The web system role as 0155: before the next app-role.sh run (WEB_TABLES names the tables).
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT ro.rolname FROM pg_roles ro
            WHERE ro.rolbypassrls AND NOT ro.rolsuper
              AND shobj_description(ro.oid, 'pg_authid') = 'BrickInventory: Web-Systemrolle' LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.shares TO %I', r.rolname);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.share_codes TO %I', r.rolname);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.share_sessions TO %I', r.rolname);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.share_access_log TO %I', r.rolname);
    EXECUTE format('GRANT USAGE ON SEQUENCE public.shares_id_seq TO %I', r.rolname);
    EXECUTE format('GRANT USAGE ON SEQUENCE public.share_access_log_id_seq TO %I', r.rolname);
  END LOOP;
END $$;
