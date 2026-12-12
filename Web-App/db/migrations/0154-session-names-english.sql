-- Stored browser sessions: sitzungsVersion → sessionVersion, angemeldetAm → signedInAt. Without it
-- every session would read as version 0 and be signed out, and its maximum duration would start anew.
-- A process of the previous version may still write the old names; src/account/sessionLegacyNames.ts
-- adopts them on the next request.
UPDATE user_sessions SET sess = (
  (sess::jsonb - 'sitzungsVersion' - 'angemeldetAm')
  || CASE WHEN sess::jsonb ? 'sitzungsVersion' THEN jsonb_build_object('sessionVersion', sess::jsonb->'sitzungsVersion') ELSE '{}'::jsonb END
  || CASE WHEN sess::jsonb ? 'angemeldetAm' THEN jsonb_build_object('signedInAt', sess::jsonb->'angemeldetAm') ELSE '{}'::jsonb END
)::json
 WHERE sess::jsonb ?| ARRAY['sitzungsVersion', 'angemeldetAm'];

-- The account proof reads the session version like the app: the new name, else the old one a process
-- of the previous version may still have written.
CREATE OR REPLACE FUNCTION prove_account(secret text) RETURNS integer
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
END $$;
