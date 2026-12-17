-- The runtime role reads every column of users except the secrets (postgres/app-role.sh); 0164 added
-- passkey_only after that grant was made, so the role reached the column only after app-role.sh ran
-- again. The role's name is not fixed here: whoever holds a direct column grant on users gets it.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT DISTINCT g.grantee::regrole::text AS name
             FROM pg_attribute a, aclexplode(a.attacl) g
            WHERE a.attrelid = 'public.users'::regclass AND a.attname = 'registration_pending'
              AND g.privilege_type = 'SELECT' AND g.grantee <> 0 LOOP
    EXECUTE format('GRANT SELECT (passkey_only) ON public.users TO %s', r.name);
  END LOOP;
END $$;
