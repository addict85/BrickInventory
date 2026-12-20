-- The last German names in the schema: transition tables (alt/neu), the parameters of image_master and
-- in_currency (pfad, betrag/von/nach) and the locals of admin_log_cleanup. Restated in English; what the
-- functions and triggers do stays the same. db/base.sql is frozen at its cutoff and keeps the old names
-- until it is regenerated; a fresh install runs this migration after loading it.

-- Parameter names cannot change in place (CREATE OR REPLACE refuses): drop and recreate. The expression
-- indexes on image_master go first and come back unchanged; DROP without CASCADE stops at anything else.
DROP INDEX idx_minifigs_catalog_image_master;
DROP INDEX idx_part_color_catalog_image_master;
DROP INDEX idx_set_catalog_image_master;
DROP FUNCTION image_master(text);
CREATE FUNCTION image_master(path text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  AS $$ SELECT regexp_replace(regexp_replace(path, '^.*/', ''), '\.[^.]*$', '') $$;
CREATE INDEX idx_minifigs_catalog_image_master ON minifigs_catalog (image_master(image_local))
  WHERE image_local IS NOT NULL;
CREATE INDEX idx_part_color_catalog_image_master ON part_color_catalog (image_master(image_local))
  WHERE image_local IS NOT NULL;
CREATE INDEX idx_set_catalog_image_master ON set_catalog (image_master(image_local))
  WHERE image_local IS NOT NULL;

DROP FUNCTION in_currency(numeric, text, text, date);
CREATE FUNCTION in_currency(amount numeric, from_currency text, to_currency text, t date) RETURNS numeric
  LANGUAGE sql STABLE
  AS $$
  SELECT CASE WHEN amount IS NULL THEN NULL
              WHEN upper(from_currency) = upper(to_currency) THEN amount
              ELSE round(amount / rate_per_eur(from_currency, t) * rate_per_eur(to_currency, t), 4) END
$$;

-- Bodies and triggers are rewritten from their own definitions, so nothing else in them can drift.
DO $$
DECLARE
  f record;
  tg record;
  def text;
BEGIN
  EXECUTE regexp_replace(regexp_replace(pg_get_functiondef('public.admin_log_cleanup()'::regprocedure),
                                        '\malt\M', 'removed', 'g'), '\mnamen\M', 'names_cleared', 'g');
  FOR f IN SELECT p.oid FROM pg_proc p
            WHERE p.pronamespace = 'public'::regnamespace AND p.prorettype = 'trigger'::regtype
              AND pg_get_functiondef(p.oid) ~ '\m(alt|neu)\M' LOOP
    EXECUTE regexp_replace(regexp_replace(pg_get_functiondef(f.oid), '\malt\M', 'old_rows', 'g'),
                           '\mneu\M', 'new_rows', 'g');
  END LOOP;
  FOR tg IN SELECT t.oid, t.tgname, t.tgrelid::regclass AS rel FROM pg_trigger t
             WHERE NOT t.tgisinternal AND (t.tgoldtable = 'alt' OR t.tgnewtable = 'neu') LOOP
    def := replace(replace(pg_get_triggerdef(tg.oid), 'OLD TABLE AS alt', 'OLD TABLE AS old_rows'),
                   'NEW TABLE AS neu', 'NEW TABLE AS new_rows');
    EXECUTE format('DROP TRIGGER %I ON %s', tg.tgname, tg.rel);
    EXECUTE def;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgoldtable = 'alt' OR tgnewtable = 'neu') THEN
    RAISE EXCEPTION 'a trigger still names alt/neu';
  END IF;
END $$;
