-- „Das war ich nicht“ in the mail to the old address (src/account/changeProfile.ts): the
-- link discards the pending address, or restores the old one if the new one was already
-- confirmed, and ends every access. Only its hash is stored, like every other mail token.
ALTER TABLE users ADD COLUMN email_revert_token text;
ALTER TABLE users ADD COLUMN email_revert_until timestamp with time zone;
ALTER TABLE users ADD COLUMN email_revert_to text;

-- Like the other mail tokens and addresses (0121): only the system role reads them.
DO $$
DECLARE
  r record;
  owner_oid oid := (SELECT relowner FROM pg_class WHERE oid = 'public.users'::regclass);
BEGIN
  FOR r IN SELECT rolname FROM pg_roles
            WHERE NOT rolsuper AND NOT rolbypassrls AND oid <> owner_oid AND rolname !~ '^pg_'
              AND has_any_column_privilege(oid, 'public.users', 'SELECT') LOOP
    EXECUTE format('REVOKE SELECT (email_revert_token, email_revert_until, email_revert_to) ON public.users FROM %I',
                   r.rolname);
  END LOOP;
END $$;
