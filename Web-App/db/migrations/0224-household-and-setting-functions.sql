-- Household links, invitations, separation notes and account settings were open to the web system role
-- through `system_web USING (true)`. Now it reads another account's language or currency, redeems an
-- invitation by its hash and links two accounts only with the invitation that one of them redeemed.

-- Only the two values a request needs of another account (mail language, household currency): the other
-- settings may carry secrets.
CREATE FUNCTION sys_account_setting(p_uid integer, p_key text) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT s.value FROM public.user_settings s
   WHERE s.user_id = p_uid AND s.key = p_key AND p_key IN ('language', 'currency')
$$;

-- The registration sets the language of the account it just created, before that account is proven.
CREATE FUNCTION sys_account_language_put(p_uid integer, p_value text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  INSERT INTO public.user_settings (user_id, key, value, updated_at) VALUES (p_uid, 'language', p_value, now())
  ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
$$;

-- ── Currency of a household: the account and everything below it ───────────────────────────────

CREATE FUNCTION household_down(p_uid integer) RETURNS SETOF integer
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
  AS $$
  WITH RECURSIVE tree(id) AS (
    SELECT p_uid
    UNION
    SELECT l.sub_user_id FROM public.account_links l JOIN tree b ON l.main_user_id = b.id)
  SELECT tree.id FROM tree
$$;

CREATE FUNCTION sys_household_is_sub(p_uid integer) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ SELECT EXISTS (SELECT 1 FROM public.account_links l WHERE l.sub_user_id = p_uid) $$;

-- Sub-accounts of the household that also hang on a main account outside it with another currency
-- (account_currency() spelled out: it reads its tables by the caller's search_path).
CREATE FUNCTION sys_household_currency_conflicts(p_uid integer, p_currency text) RETURNS SETOF integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  WITH h AS (SELECT array_agg(d) AS ids FROM public.household_down(p_uid) d)
  SELECT DISTINCT l.sub_user_id FROM public.account_links l, h
   WHERE l.sub_user_id = ANY (h.ids) AND NOT l.main_user_id = ANY (h.ids)
     AND COALESCE((SELECT NULLIF(s.value, '') FROM public.user_settings s
                    WHERE s.user_id = l.main_user_id AND s.key = 'currency'),
                  (SELECT NULLIF(g.value, '') FROM public.global_settings g WHERE g.key = 'default_currency'),
                  'CHF') <> p_currency
$$;

CREATE FUNCTION sys_household_currency_put(p_uid integer, p_currency text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  INSERT INTO public.user_settings (user_id, key, value, updated_at)
  SELECT d, 'currency', p_currency, now() FROM public.household_down(p_uid) d
  ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
$$;

-- ── Invitations and links ──────────────────────────────────────────────────────────────────────

CREATE FUNCTION sys_household_invites_cleanup() RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ DELETE FROM public.account_link_invites i WHERE i.expires_at < now() OR i.used_at IS NOT NULL $$;

CREATE FUNCTION sys_household_inviter(p_hash text) RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT i.main_user_id FROM public.account_link_invites i
   WHERE i.token_hash = p_hash AND i.used_at IS NULL AND i.expires_at > now()
$$;

-- Claims a valid invitation for `p_sub`; returns the inviting account.
CREATE FUNCTION sys_household_invite_redeem(p_hash text, p_sub integer) RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  UPDATE public.account_link_invites i SET used_at = now(), used_by = p_sub
   WHERE i.token_hash = p_hash AND i.used_at IS NULL AND i.expires_at > now()
  RETURNING i.main_user_id
$$;

CREATE FUNCTION sys_household_invite_release(p_hash text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ UPDATE public.account_link_invites i SET used_at = NULL, used_by = NULL WHERE i.token_hash = p_hash $$;

-- A link opens the sub-account to the main account: only with the invitation `p_sub` just redeemed from
-- `p_main`. The note about an earlier separation of the same pair goes.
CREATE FUNCTION sys_household_link(p_hash text, p_main integer, p_sub integer) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.account_link_invites i
                  WHERE i.token_hash = p_hash AND i.main_user_id = p_main AND i.used_by = p_sub
                    AND i.used_at > now() - interval '1 hour') THEN
    RETURN false;
  END IF;
  INSERT INTO public.account_links (main_user_id, sub_user_id) VALUES (p_main, p_sub) ON CONFLICT DO NOTHING;
  DELETE FROM public.household_former_links f WHERE f.main_user_id = p_main AND f.sub_user_id = p_sub;
  RETURN true;
END $$;

-- An intruder may have linked himself: every main account above `p_sub` falls, and so do its open invitations.
CREATE FUNCTION sys_household_resolve_sub(p_sub integer) RETURNS TABLE (main_names text[], invitations integer)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  mains integer[];
  n integer;
BEGIN
  WITH gone AS (DELETE FROM public.account_links l WHERE l.sub_user_id = p_sub RETURNING l.main_user_id)
  SELECT COALESCE(array_agg(g.main_user_id), '{}') INTO mains FROM gone g;
  DELETE FROM public.account_link_invites i WHERE i.main_user_id = p_sub AND i.used_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN QUERY SELECT COALESCE((SELECT array_agg(u.username ORDER BY u.username) FROM public.users u
                                 WHERE u.id = ANY (mains)), '{}'::text[]), n;
END $$;

-- The household line of a notice mail: who reads along above the account.
CREATE FUNCTION sys_household_parent_names(p_uid integer) RETURNS SETOF text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT u.username FROM public.account_links l JOIN public.users u ON u.id = l.main_user_id
   WHERE l.sub_user_id = p_uid ORDER BY u.username
$$;

REVOKE ALL ON FUNCTION household_down(integer) FROM PUBLIC;
