-- Passkeys, sign-in challenges, device and request keys were open to the web system role through
-- `system_web USING (true)`. Now each function takes one challenge hash, one credential or one token
-- family (account and creation time to the millisecond) per call.

-- ── Passkeys and WebAuthn challenges ───────────────────────────────────────────────────────────

-- false when `p_at_most` challenges of the purpose are already open.
CREATE FUNCTION sys_webauthn_challenge_put(p_hash text, p_purpose text, p_uid integer, p_until timestamptz,
                                           p_at_most integer) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  DELETE FROM public.webauthn_challenges c WHERE c.expires_at < now();
  INSERT INTO public.webauthn_challenges (challenge, user_id, purpose, expires_at)
  SELECT p_hash, p_uid, p_purpose, p_until
   WHERE (SELECT count(*) FROM public.webauthn_challenges c WHERE c.purpose = p_purpose) < p_at_most;
  RETURN FOUND;
END $$;

-- A signed challenge is entered only after its signature checked out, so without an upper limit.
CREATE FUNCTION sys_webauthn_challenge_consumed(p_hash text, p_purpose text, p_until timestamptz) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  DELETE FROM public.webauthn_challenges c WHERE c.expires_at < now();
  INSERT INTO public.webauthn_challenges (challenge, user_id, purpose, expires_at)
  VALUES (p_hash, NULL, p_purpose, p_until) ON CONFLICT (challenge) DO NOTHING;
  RETURN FOUND;
END $$;

CREATE FUNCTION sys_webauthn_challenge_take(p_hash text, p_purpose text, p_uid integer) RETURNS boolean
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  WITH gone AS (DELETE FROM public.webauthn_challenges c
                 WHERE c.challenge = p_hash AND c.purpose = p_purpose AND c.expires_at > now()
                   AND (p_uid IS NULL OR c.user_id = p_uid)
                RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM gone)
$$;

-- The WebAuthn counter is a uint32 in a bigint column: float8 carries it exactly to JavaScript.
CREATE FUNCTION sys_passkey_by_credential(p_credential_id text, p_uid integer)
  RETURNS TABLE (id integer, user_id integer, public_key bytea, sign_count double precision, transports text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT p.id, p.user_id, p.public_key, p.sign_count::float8, p.transports FROM public.passkeys p
   WHERE p.credential_id = p_credential_id AND (p_uid IS NULL OR p.user_id = p_uid)
$$;

-- Only if the counter is still the one read: two simultaneous sign-ins do not both succeed.
CREATE FUNCTION sys_passkey_counter(p_id integer, p_fresh bigint, p_old bigint) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  UPDATE public.passkeys p SET sign_count = p_fresh, last_used = now() WHERE p.id = p_id AND p.sign_count = p_old;
  RETURN FOUND;
END $$;

CREATE FUNCTION sys_passkey_any(p_uid integer) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ SELECT EXISTS (SELECT 1 FROM public.passkeys p WHERE p.user_id = p_uid) $$;

CREATE FUNCTION sys_passkeys_delete_of_account(p_uid integer) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  gone integer;
BEGIN
  DELETE FROM public.passkeys p WHERE p.user_id = p_uid;
  GET DIAGNOSTICS gone = ROW_COUNT;
  RETURN gone;
END $$;

-- ── Token families: device keys, attestation nonces, step-up, request keys ──────────────────────

-- A family lives while one of its tokens does (src/account/readPort.ts says the same for the runtime role).
CREATE FUNCTION token_family_alive(p_uid integer, p_since timestamptz) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT EXISTS (SELECT 1 FROM public.api_tokens t
                  WHERE t.user_id = p_uid AND date_trunc('milliseconds', t.created_at) = p_since)
$$;

-- The family of a token just issued, to the millisecond.
CREATE FUNCTION sys_token_family(p_hash text) RETURNS TABLE (uid integer, since timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ SELECT t.user_id, date_trunc('milliseconds', t.created_at) FROM public.api_tokens t WHERE t.token = p_hash $$;

CREATE FUNCTION sys_device_key(p_uid integer, p_since timestamptz, p_unconfirmed_until timestamptz) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT k.public_key FROM public.device_keys k
   WHERE k.user_id = p_uid AND k.token_family = p_since AND (k.attested OR now() < p_unconfirmed_until)
$$;

CREATE FUNCTION sys_device_key_entry(p_uid integer, p_since timestamptz)
  RETURNS TABLE (public_key text, attested boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ SELECT k.public_key, k.attested FROM public.device_keys k WHERE k.user_id = p_uid AND k.token_family = p_since $$;

-- Only for a living, young family; an unconfirmed key may give way to an attested one. Remnants of
-- revoked families of the account go on the way.
CREATE FUNCTION sys_device_key_put(p_uid integer, p_since timestamptz, p_key text, p_deadline_secs double precision)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  DELETE FROM public.device_keys g WHERE g.user_id = p_uid AND NOT public.token_family_alive(g.user_id, g.token_family);
  INSERT INTO public.device_keys AS d (user_id, token_family, public_key, attested)
  SELECT p_uid, p_since, p_key, true
   WHERE public.token_family_alive(p_uid, p_since) AND p_since > now() - make_interval(secs => p_deadline_secs)
  ON CONFLICT (user_id, token_family) DO UPDATE SET public_key = EXCLUDED.public_key, attested = true,
     created_at = now() WHERE NOT d.attested;
  RETURN FOUND;
END $$;

-- At most `p_open` per family, only for a young family.
CREATE FUNCTION sys_device_nonce_put(p_uid integer, p_since timestamptz, p_nonce text, p_deadline_secs double precision,
                                     p_open integer, p_from_qr boolean) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  DELETE FROM public.device_nonces n WHERE n.user_id = p_uid AND n.token_family = p_since AND (n.expires_at <= now()
    OR n.nonce NOT IN (SELECT m.nonce FROM public.device_nonces m WHERE m.user_id = p_uid AND m.token_family = p_since
                        ORDER BY m.created_at DESC LIMIT p_open - 1));
  INSERT INTO public.device_nonces (nonce, user_id, token_family, from_qr, expires_at)
  SELECT p_nonce, p_uid, p_since, p_from_qr, p_since + make_interval(secs => p_deadline_secs)
   WHERE public.token_family_alive(p_uid, p_since) AND p_since > now() - make_interval(secs => p_deadline_secs);
  RETURN FOUND;
END $$;

CREATE FUNCTION sys_device_qr_nonce(p_uid integer, p_since timestamptz)
  RETURNS TABLE (nonce text, expires_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT n.nonce, n.expires_at FROM public.device_nonces n
   WHERE n.user_id = p_uid AND n.token_family = p_since AND n.from_qr AND n.expires_at > now()
$$;

-- Delete and read in one step: a nonce applies exactly once and only for its family.
CREATE FUNCTION sys_device_nonce_take(p_uid integer, p_since timestamptz, p_nonce text) RETURNS boolean
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  WITH gone AS (DELETE FROM public.device_nonces n
                 WHERE n.nonce = p_nonce AND n.user_id = p_uid AND n.token_family = p_since AND n.expires_at > now()
                RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM gone)
$$;

CREATE FUNCTION sys_step_up_challenge_put(p_uid integer, p_since timestamptz, p_challenge text, p_action text,
                                          p_deadline_secs double precision, p_open integer) RETURNS timestamptz
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  until timestamptz;
BEGIN
  DELETE FROM public.step_up_challenges c WHERE c.user_id = p_uid AND c.token_family = p_since AND (c.expires_at <= now()
    OR c.challenge NOT IN (SELECT m.challenge FROM public.step_up_challenges m
                            WHERE m.user_id = p_uid AND m.token_family = p_since
                            ORDER BY m.created_at DESC LIMIT p_open - 1));
  INSERT INTO public.step_up_challenges AS c (challenge, user_id, token_family, action, expires_at)
  VALUES (p_challenge, p_uid, p_since, p_action, now() + make_interval(secs => p_deadline_secs))
  RETURNING c.expires_at INTO until;
  RETURN until;
END $$;

CREATE FUNCTION sys_step_up_challenge_take(p_uid integer, p_since timestamptz, p_challenge text) RETURNS text
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  DELETE FROM public.step_up_challenges c
   WHERE c.challenge = p_challenge AND c.user_id = p_uid AND c.token_family = p_since AND c.expires_at > now()
  RETURNING c.action
$$;

CREATE FUNCTION sys_step_up_approval_open(p_uid integer, p_since timestamptz, p_action text, p_idle_secs double precision,
                                          p_max_secs double precision) RETURNS timestamptz
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  INSERT INTO public.step_up_approvals AS a (user_id, token_family, action, until_at, max_until)
  VALUES (p_uid, p_since, p_action, now() + make_interval(secs => p_idle_secs), now() + make_interval(secs => p_max_secs))
  ON CONFLICT (user_id, token_family, action) DO UPDATE SET until_at = EXCLUDED.until_at, max_until = EXCLUDED.max_until
  RETURNING a.until_at
$$;

-- Check and extend in one step, never beyond `max_until`.
CREATE FUNCTION sys_step_up_approval_use(p_uid integer, p_since timestamptz, p_action text, p_idle_secs double precision)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  UPDATE public.step_up_approvals a SET until_at = LEAST(now() + make_interval(secs => p_idle_secs), a.max_until)
   WHERE a.user_id = p_uid AND a.token_family = p_since AND a.action = p_action AND a.until_at > now();
  RETURN FOUND;
END $$;

CREATE FUNCTION sys_request_key(p_uid integer, p_since timestamptz) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ SELECT r.public_key FROM public.request_keys r WHERE r.user_id = p_uid AND r.token_family = p_since $$;

-- A family stays bound to its first key; only a living, young family gets one.
CREATE FUNCTION sys_request_key_put(p_uid integer, p_since timestamptz, p_key text, p_deadline_secs double precision)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  DELETE FROM public.request_keys r WHERE r.user_id = p_uid AND NOT public.token_family_alive(r.user_id, r.token_family);
  INSERT INTO public.request_keys (user_id, token_family, public_key)
  SELECT p_uid, p_since, p_key
   WHERE public.token_family_alive(p_uid, p_since) AND p_since > now() - make_interval(secs => p_deadline_secs)
  ON CONFLICT (user_id, token_family) DO NOTHING;
  RETURN FOUND;
END $$;

-- false when the family already used the nonce; its expired nonces go in the same step.
CREATE FUNCTION sys_request_proof_nonce_take(p_uid integer, p_since timestamptz, p_nonce text, p_window_secs double precision)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  DELETE FROM public.request_proof_nonces n WHERE n.user_id = p_uid AND n.token_family = p_since AND n.expires_at <= now();
  INSERT INTO public.request_proof_nonces (user_id, token_family, nonce, expires_at)
  VALUES (p_uid, p_since, p_nonce, now() + make_interval(secs => p_window_secs)) ON CONFLICT DO NOTHING;
  RETURN FOUND;
END $$;

CREATE FUNCTION sys_request_proof_nonces_cleanup() RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  gone integer;
BEGIN
  DELETE FROM public.request_proof_nonces n WHERE n.expires_at <= now();
  GET DIAGNOSTICS gone = ROW_COUNT;
  RETURN gone;
END $$;

-- Only a number: living token families of every account without a request key.
CREATE FUNCTION sys_request_keys_unbound() RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT count(*)::integer FROM (
    SELECT DISTINCT t.user_id AS uid, date_trunc('milliseconds', t.created_at) AS since FROM public.api_tokens t
     WHERE t.replaced_by IS NULL AND (t.expires_at IS NULL OR t.expires_at > now())
       AND (t.hard_expires_at IS NULL OR t.hard_expires_at > now())) f
   WHERE NOT EXISTS (SELECT 1 FROM public.request_keys r WHERE r.user_id = f.uid AND r.token_family = f.since)
$$;

REVOKE ALL ON FUNCTION token_family_alive(integer, timestamptz) FROM PUBLIC;
