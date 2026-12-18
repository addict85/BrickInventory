-- Policies keep the column alias PostgreSQL gave the subquery when they were created, so after the
-- functions were renamed (0127) they still read `AS zeilenschutz_konto(en)`. Restating each expression
-- without the alias lets PostgreSQL name it after the English function; the rule itself is unchanged.
DO $$
DECLARE
  p record;
BEGIN
  FOR p IN SELECT schemaname, tablename, policyname, qual, with_check FROM pg_policies
            WHERE schemaname = 'public'
              AND (qual ~ 'AS zeilenschutz_kont(o|en)\y' OR with_check ~ 'AS zeilenschutz_kont(o|en)\y') LOOP
    IF p.qual IS NOT NULL THEN
      EXECUTE format('ALTER POLICY %I ON %I.%I USING (%s)', p.policyname, p.schemaname, p.tablename,
                     regexp_replace(p.qual, ' AS zeilenschutz_kont(o|en)\y', '', 'g'));
    END IF;
    IF p.with_check IS NOT NULL THEN
      EXECUTE format('ALTER POLICY %I ON %I.%I WITH CHECK (%s)', p.policyname, p.schemaname, p.tablename,
                     regexp_replace(p.with_check, ' AS zeilenschutz_kont(o|en)\y', '', 'g'));
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE qual ~ 'zeilenschutz' OR with_check ~ 'zeilenschutz') THEN
    RAISE EXCEPTION 'a policy still names zeilenschutz_konto(en)';
  END IF;
END $$;
