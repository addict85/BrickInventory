-- The sessions of one account were found through sess->>'userId', which no index covers: every
-- "sign out elsewhere", password change and session list scanned the whole table. A stored column
-- cannot drift from sess (no trigger to skip, no backfill to forget) and gets its own index.
ALTER TABLE user_sessions ADD COLUMN user_id integer
  GENERATED ALWAYS AS (CASE WHEN sess->>'userId' ~ '^[0-9]{1,9}$' THEN (sess->>'userId')::integer END) STORED;
CREATE INDEX idx_user_sessions_user_id ON user_sessions (user_id);

CREATE OR REPLACE FUNCTION sign_in_first_device(uid integer, own_access text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT NOT EXISTS (SELECT 1 FROM public.known_devices d WHERE d.user_id = uid)
     AND NOT EXISTS (SELECT 1 FROM public.api_tokens t WHERE t.user_id = uid AND t.token <> own_access)
     AND NOT EXISTS (SELECT 1 FROM public.sign_in_notices n WHERE n.user_id = uid AND n.access_hash <> own_access)
     AND NOT EXISTS (SELECT 1 FROM public.user_sessions s WHERE s.user_id = uid AND s.sid <> own_access)
$$;
