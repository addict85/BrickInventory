-- restore.sh runs this in the transaction that loads the dump: what was revoked, used or cancelled since the backup
-- must not work for a single moment, the web and jobs services stay connected meanwhile.
-- A dump can be older than the current schema, so the tables also go by their earlier names and may be missing.
SET LOCAL row_security = on;
SET LOCAL search_path = pg_catalog, pg_temp;
DO $$
DECLARE
  name text;
  forced boolean;
  col text;
BEGIN
  -- TRUNCATE, because the row rules (FORCE) could hide rows from a DELETE of the owner without a word.
  FOREACH name IN ARRAY ARRAY[
    'api_tokens', 'api_tokens_consumed', 'api_tokens_verbraucht', 'request_keys', 'device_keys',
    'geraete_schluessel', 'step_up_approvals', 'schritt_freigaben', 'qr_login_tokens', 'share_sessions',
    'share_codes', 'account_link_invites', 'admin_takeovers', 'verwalter_uebernahmen']
  LOOP
    IF to_regclass('public.' || name) IS NOT NULL THEN
      EXECUTE format('TRUNCATE public.%I', name);
    END IF;
  END LOOP;

  SELECT c.relforcerowsecurity INTO forced FROM pg_class c WHERE c.oid = 'public.users'::regclass;
  IF forced THEN ALTER TABLE public.users NO FORCE ROW LEVEL SECURITY; END IF;
  -- Links from old mails: password reset and a pending change of the address. The link that takes an
  -- address change back stays, it protects the owner.
  FOREACH col IN ARRAY ARRAY['reset_token', 'reset_token_expires', 'new_email', 'new_email_token', 'new_email_until']
  LOOP
    IF EXISTS (SELECT FROM pg_attribute
                WHERE attrelid = 'public.users'::regclass AND attname = col AND NOT attisdropped) THEN
      EXECUTE format('UPDATE public.users SET %1$I = NULL WHERE %1$I IS NOT NULL', col);
    END IF;
  END LOOP;
  IF EXISTS (SELECT FROM pg_attribute
              WHERE attrelid = 'public.users'::regclass AND attname = 'session_version' AND NOT attisdropped) THEN
    UPDATE public.users SET session_version = session_version + 1;
  END IF;
  IF forced THEN ALTER TABLE public.users FORCE ROW LEVEL SECURITY; END IF;
END $$;
