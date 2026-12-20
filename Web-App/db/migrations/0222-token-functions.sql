-- App tokens, consumed tokens and QR pairings were open to the web system role through `system_web USING
-- (true)`: one query listed every token hash of every account. Now each function takes one token hash,
-- one pairing or one account, as the sign-in functions of 0171 do.

CREATE FUNCTION sys_token_valid(p_hash text)
  RETURNS TABLE (user_id integer, expires_at timestamptz, hard_expires_at timestamptz, last_used timestamptz,
                 sliding boolean, never_expires boolean, scope text, rotated_at timestamptz, previous_token text,
                 label text, ip_range text, created_at timestamptz, username text, account_is_admin boolean,
                 must_change_password boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT t.user_id, t.expires_at, t.hard_expires_at, t.last_used, t.sliding, t.never_expires, t.scope, t.rotated_at,
         t.previous_token, t.label, t.ip_range, t.created_at, u.username, u.is_admin, u.must_change_password
    FROM public.api_tokens t JOIN public.users u ON u.id = t.user_id
   WHERE t.token = p_hash AND u.is_active
     AND (t.expires_at IS NULL OR t.expires_at > now())
     AND (t.hard_expires_at IS NULL OR t.hard_expires_at > now())
$$;

CREATE FUNCTION sys_token_state(p_hash text)
  RETURNS TABLE (scope text, expires_at timestamptz, hard_expires_at timestamptz, never_expires boolean,
                 rotated_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT t.scope, LEAST(t.expires_at, t.hard_expires_at), t.hard_expires_at, t.never_expires, t.rotated_at
    FROM public.api_tokens t WHERE t.token = p_hash
$$;

-- The first use of the successor ends the predecessor's overlap; the predecessor counts as consumed.
CREATE FUNCTION sys_token_end_overlap(p_previous text, p_hash text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  WITH gone AS (DELETE FROM public.api_tokens t WHERE t.token = p_previous AND t.replaced_by = p_hash
                RETURNING t.token, t.user_id, t.created_at)
  INSERT INTO public.api_tokens_consumed (token, user_id, token_family)
  SELECT g.token, g.user_id, date_trunc('milliseconds', g.created_at) FROM gone g WHERE g.created_at IS NOT NULL
  ON CONFLICT DO NOTHING;
  UPDATE public.api_tokens t SET previous_token = NULL WHERE t.token = p_hash;
$$;

-- At most one write per day, even across several processes.
CREATE FUNCTION sys_token_touch(p_hash text, p_idle_days integer, p_area text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  UPDATE public.api_tokens t
     SET last_used = now(), ip_range = COALESCE(p_area, t.ip_range),
         expires_at = CASE WHEN t.sliding AND t.expires_at IS NOT NULL
                           THEN now() + make_interval(days => p_idle_days) ELSE t.expires_at END
   WHERE t.token = p_hash
     AND (t.last_used IS NULL OR t.last_used < now() - interval '1 day'
          OR (t.sliding AND t.expires_at < now() + make_interval(days => p_idle_days) - interval '1 day'))
$$;

-- A sliding token lives `p_idle_days` past its last use and `p_fixed_days` at most; a short one seven days.
CREATE FUNCTION sys_token_create(p_hash text, p_uid integer, p_label text, p_scope text, p_area text,
                                 p_sliding boolean, p_idle_days integer, p_fixed_days integer) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  INSERT INTO public.api_tokens (token, user_id, label, expires_at, sliding, hard_expires_at, scope, ip_range)
  VALUES (p_hash, p_uid, p_label,
          CASE WHEN p_sliding THEN now() + make_interval(days => p_idle_days)
               ELSE now() + make_interval(days => LEAST(7, p_fixed_days)) END,
          p_sliding,
          CASE WHEN p_sliding THEN now() + make_interval(days => p_fixed_days)
               ELSE now() + make_interval(days => LEAST(7, p_fixed_days)) END,
          p_scope, p_area)
  ON CONFLICT DO NOTHING
$$;

-- The swap in one transaction under the row lock of the old token, which is its only credential.
-- outcome: 'none' (unknown or expired), 'copy' (a second swap from another network: the family ends),
-- 'running' (a swap within `p_lock_secs`), 'swapped'.
CREATE FUNCTION sys_token_swap(p_old text, p_new text, p_idle_days integer, p_area text, p_overlap_secs double precision,
                               p_lock_secs double precision)
  RETURNS TABLE (outcome text, user_id integer, label text, scope text, expires_at timestamptz,
                 hard_expires_at timestamptz, never_expires boolean, rotated_at timestamptz,
                 old_valid_until timestamptz)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
#variable_conflict use_column
DECLARE
  e public.api_tokens%ROWTYPE;
  open_age double precision;
  open_range text;
  open_found boolean := false;
  r_expires timestamptz;
  r_hard timestamptz;
  r_rotated timestamptz;
  r_before timestamptz;
BEGIN
  SELECT * INTO e FROM public.api_tokens t
   WHERE t.token = p_old AND (t.expires_at IS NULL OR t.expires_at > now())
     AND (t.hard_expires_at IS NULL OR t.hard_expires_at > now())
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'none'::text, NULL::integer, NULL::text, NULL::text, NULL::timestamptz, NULL::timestamptz,
                        NULL::boolean, NULL::timestamptz, NULL::timestamptz;
    RETURN;
  END IF;
  IF e.replaced_by IS NOT NULL THEN
    SELECT EXTRACT(EPOCH FROM now() - t.rotated_at)::float8, t.ip_range INTO open_age, open_range
      FROM public.api_tokens t WHERE t.token = e.replaced_by AND t.previous_token = p_old;
    open_found := FOUND;
  END IF;
  IF open_found AND open_range IS NOT NULL AND p_area IS NOT NULL AND open_range <> p_area THEN
    DELETE FROM public.api_tokens t
     WHERE t.user_id = e.user_id AND date_trunc('milliseconds', t.created_at) = date_trunc('milliseconds', e.created_at);
    RETURN QUERY SELECT 'copy'::text, e.user_id, e.label, e.scope, NULL::timestamptz, NULL::timestamptz,
                        NULL::boolean, NULL::timestamptz, NULL::timestamptz;
    RETURN;
  END IF;
  IF open_found AND open_age < p_lock_secs THEN
    RETURN QUERY SELECT 'running'::text, e.user_id, NULL::text, NULL::text, NULL::timestamptz, NULL::timestamptz,
                        NULL::boolean, NULL::timestamptz, NULL::timestamptz;
    RETURN;
  END IF;
  IF e.replaced_by IS NOT NULL THEN
    DELETE FROM public.api_tokens t WHERE t.token = e.replaced_by AND t.previous_token = p_old;
  END IF;
  INSERT INTO public.api_tokens AS t (token, user_id, label, created_at, last_used, expires_at, sliding,
                                      hard_expires_at, never_expires, scope, ip_range, rotated_at, previous_token)
  VALUES (p_new, e.user_id, e.label, e.created_at, now(),
          CASE WHEN e.sliding AND e.expires_at IS NOT NULL THEN now() + make_interval(days => p_idle_days)
               ELSE e.expires_at END,
          e.sliding, e.hard_expires_at, e.never_expires, e.scope, p_area, now(), p_old)
  RETURNING LEAST(t.expires_at, t.hard_expires_at), t.hard_expires_at, t.rotated_at INTO r_expires, r_hard, r_rotated;
  UPDATE public.api_tokens t
     SET replaced_by = p_new, sliding = false, never_expires = false,
         expires_at = LEAST(COALESCE(t.expires_at, 'infinity'::timestamptz), now() + make_interval(secs => p_overlap_secs))
   WHERE t.token = p_old
  RETURNING t.expires_at INTO r_before;
  RETURN QUERY SELECT 'swapped'::text, e.user_id, e.label, e.scope, r_expires, r_hard, e.never_expires, r_rotated,
                      r_before;
END $$;

-- A consumed token came back after the grace period: its family ends including successors.
CREATE FUNCTION sys_token_family_lock(p_hash text, p_grace_secs double precision) RETURNS TABLE (user_id integer, label text)
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  WITH v AS (DELETE FROM public.api_tokens_consumed c
              WHERE c.token = p_hash AND c.consumed_at < now() - make_interval(secs => p_grace_secs)
             RETURNING c.user_id, c.token_family),
       t AS (DELETE FROM public.api_tokens a USING v
              WHERE a.user_id = v.user_id AND date_trunc('milliseconds', a.created_at) = v.token_family
             RETURNING a.label),
       r AS (DELETE FROM public.api_tokens_consumed x USING v
              WHERE x.user_id = v.user_id AND x.token_family = v.token_family AND x.token <> p_hash)
  SELECT v.user_id, (SELECT t.label FROM t LIMIT 1) FROM v
$$;

CREATE FUNCTION sys_token_delete(p_hash text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ DELETE FROM public.api_tokens t WHERE t.token = p_hash $$;

CREATE FUNCTION sys_tokens_delete_of_account(p_uid integer, p_except text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ DELETE FROM public.api_tokens t WHERE t.user_id = p_uid AND t.token IS DISTINCT FROM p_except $$;

-- Every app access but `p_own`, with its predecessor and successor within the overlap; counts devices.
CREATE FUNCTION sys_tokens_delete_other(p_uid integer, p_own text) RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  WITH gone AS (DELETE FROM public.api_tokens t
                 WHERE t.user_id = p_uid
                   AND (p_own IS NULL OR (t.token <> p_own AND t.replaced_by IS DISTINCT FROM p_own
                        AND t.token IS DISTINCT FROM (SELECT o.replaced_by FROM public.api_tokens o WHERE o.token = p_own)))
                RETURNING t.replaced_by)
  SELECT (count(*) FILTER (WHERE gone.replaced_by IS NULL))::integer FROM gone
$$;

-- Keeps the `p_keep` most recently used besides `p_own`; a swapped one in its overlap is the same device.
CREATE FUNCTION sys_tokens_cap(p_uid integer, p_own text, p_keep integer) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  gone integer;
BEGIN
  DELETE FROM public.api_tokens d WHERE d.token IN (
    SELECT t.token FROM public.api_tokens t
     WHERE t.user_id = p_uid AND t.token <> p_own AND t.replaced_by IS NULL
     ORDER BY COALESCE(t.last_used, t.created_at) DESC OFFSET p_keep);
  GET DIAGNOSTICS gone = ROW_COUNT;
  RETURN gone;
END $$;

-- ── QR pairing: one pairing per call, by its hash, its pickup code or its number ────────────────────

CREATE FUNCTION sys_qr_cleanup() RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ DELETE FROM public.qr_login_tokens q WHERE q.expires_at < now() - interval '1 hour' $$;

CREATE FUNCTION sys_qr_create(p_hash text, p_uid integer, p_until timestamptz, p_days integer, p_at_most integer)
  RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  INSERT INTO public.qr_login_tokens (token, user_id, expires_at, token_days)
  SELECT p_hash, p_uid, p_until, p_days
   WHERE (SELECT count(*) FROM public.qr_login_tokens q
           WHERE q.expires_at > now() AND q.picked_up_at IS NULL AND q.rejected_at IS NULL) < p_at_most
  RETURNING id::integer
$$;

-- The row as qrPairing.ts reads it; `state` derived in one place.
CREATE FUNCTION qr_row(q public.qr_login_tokens)
  RETURNS TABLE (id integer, user_id integer, token_days integer, device text, ip_range text, code_hash text,
                 state text)
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT q.id::integer, q.user_id, q.token_days, q.device, q.ip_range, q.code_hash,
         CASE WHEN q.rejected_at IS NOT NULL THEN 'rejected' WHEN q.picked_up_at IS NOT NULL THEN 'collected'
              WHEN q.expires_at <= now() THEN 'expired' WHEN q.confirmed_at IS NOT NULL THEN 'confirmed'
              WHEN q.used_at IS NOT NULL THEN 'waiting' ELSE 'open' END
$$;

-- Only the first scan registers its device; the deadline restarts for the confirmation.
CREATE FUNCTION sys_qr_report(p_hash text, p_pickup text, p_code_hash text, p_device text, p_area text,
                              p_deadline_secs double precision)
  RETURNS TABLE (id integer, user_id integer, token_days integer, device text, ip_range text, code_hash text,
                 state text)
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  WITH changed AS (
    UPDATE public.qr_login_tokens q SET used_at = now(), pickup_code = p_pickup, code_hash = p_code_hash,
           device = p_device, ip_range = p_area, expires_at = now() + make_interval(secs => p_deadline_secs)
     WHERE q.token = p_hash AND q.used_at IS NULL AND q.expires_at > now()
    RETURNING q.*)
  SELECT r.* FROM changed c, public.qr_row(c::public.qr_login_tokens) r
$$;

CREATE FUNCTION sys_qr_by_pickup(p_pickup text)
  RETURNS TABLE (id integer, user_id integer, token_days integer, device text, ip_range text, code_hash text,
                 state text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT r.* FROM public.qr_login_tokens q, public.qr_row(q) r WHERE q.pickup_code = p_pickup
$$;

-- Only from "confirmed": two concurrent pickups do not get two tokens.
CREATE FUNCTION sys_qr_picked_up(p_id integer) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  UPDATE public.qr_login_tokens q SET picked_up_at = now()
   WHERE q.id = p_id AND q.confirmed_at IS NOT NULL AND q.picked_up_at IS NULL AND q.rejected_at IS NULL
     AND q.expires_at > now();
  RETURN FOUND;
END $$;

CREATE FUNCTION sys_qr_confirmed(p_id integer) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  UPDATE public.qr_login_tokens q SET confirmed_at = now()
   WHERE q.id = p_id AND q.used_at IS NOT NULL AND q.confirmed_at IS NULL AND q.rejected_at IS NULL
     AND q.expires_at > now();
  RETURN FOUND;
END $$;

CREATE FUNCTION sys_qr_failed_attempt(p_id integer) RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  UPDATE public.qr_login_tokens q SET failed_attempts = q.failed_attempts + 1 WHERE q.id = p_id
  RETURNING q.failed_attempts
$$;

CREATE FUNCTION sys_qr_rejected(p_id integer) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  UPDATE public.qr_login_tokens q SET rejected_at = COALESCE(q.rejected_at, now())
   WHERE q.id = p_id AND q.picked_up_at IS NULL
$$;

REVOKE ALL ON FUNCTION qr_row(public.qr_login_tokens) FROM PUBLIC;
