-- A guest reads the tables that hold purchase prices and storage only through these views: the
-- database masks those columns itself, so a guest query that passes a row on whole still cannot leak
-- them. The guest transaction puts guest_read first in its search_path (db/transaction.ts), so the
-- services' SQL stays the same; the base tables no longer open their rows to a share proof.

-- Whether the proven share allows purchase prices; false without a share proof.
CREATE OR REPLACE FUNCTION row_security_share_prices() RETURNS boolean
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  share integer := public.row_security_share();
BEGIN
  IF share IS NULL THEN
    RETURN false;
  END IF;
  RETURN COALESCE((SELECT s.show_purchase_prices FROM public.shares s WHERE s.id = share), false);
END $$;

-- IF NOT EXISTS: a rebuild of public (DROP SCHEMA public CASCADE, restore) leaves the schema behind.
CREATE SCHEMA IF NOT EXISTS guest_read;
REVOKE ALL ON SCHEMA guest_read FROM PUBLIC;

-- The views run with their owner's rights, so they filter by the share proof themselves.
CREATE OR REPLACE VIEW guest_read.sets WITH (security_barrier) AS
  SELECT id, user_id, set_number, added_at, updated_at, NULL::integer AS storage_id
    FROM public.sets
   WHERE user_id = (SELECT public.row_security_share_owner(ARRAY['sets', 'finances']));

CREATE OR REPLACE VIEW guest_read.set_acquisitions WITH (security_barrier) AS
  SELECT id, user_id, set_number, quantity,
         CASE WHEN (SELECT public.row_security_share_prices()) THEN purchase_price END AS purchase_price,
         created_at, condition, currency, price_estimated, day
    FROM public.set_acquisitions
   WHERE user_id = (SELECT public.row_security_share_owner(ARRAY['sets', 'finances']));

CREATE OR REPLACE VIEW guest_read.parts WITH (security_barrier) AS
  SELECT id, user_id, set_number, part_number, color_id, source, NULL::integer AS storage_id, added_at, version
    FROM public.parts
   WHERE user_id = (SELECT public.row_security_share_owner(ARRAY['parts', 'finances']));

CREATE OR REPLACE VIEW guest_read.part_acquisitions WITH (security_barrier) AS
  SELECT id, user_id, part_number, color_id, quantity,
         CASE WHEN (SELECT public.row_security_share_prices()) THEN unit_price END AS unit_price,
         condition, created_at, currency, price_estimated, day
    FROM public.part_acquisitions
   WHERE user_id = (SELECT public.row_security_share_owner(ARRAY['parts', 'finances']));

CREATE OR REPLACE VIEW guest_read.parts_summary WITH (security_barrier) AS
  SELECT user_id, part_key, color_id, part_number, bl_part_number, part_name, color_name, color_hex,
         category_name, image_url, image_local, is_spare, total_quantity, in_sets, NULL::text AS storage
    FROM public.parts_summary
   WHERE user_id = (SELECT public.row_security_share_owner(ARRAY['parts', 'finances']));

CREATE OR REPLACE VIEW guest_read.minifigs WITH (security_barrier) AS
  SELECT id, user_id, set_number, fig_number, source, NULL::integer AS storage_id, version
    FROM public.minifigs
   WHERE user_id = (SELECT public.row_security_share_owner(ARRAY['minifigs', 'finances']));

CREATE OR REPLACE VIEW guest_read.minifig_acquisitions WITH (security_barrier) AS
  SELECT id, user_id, fig_number, quantity,
         CASE WHEN (SELECT public.row_security_share_prices()) THEN unit_price END AS unit_price,
         condition, created_at, currency, price_estimated, day
    FROM public.minifig_acquisitions
   WHERE user_id = (SELECT public.row_security_share_owner(ARRAY['minifigs', 'finances']));

-- Simple views are updatable, and a write would run with the owner's rights past row security:
-- every write through them fails, whatever privileges the default grants hand out.
CREATE OR REPLACE FUNCTION guest_read.refuse_write() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  RAISE EXCEPTION 'guest_read.% is read only', TG_TABLE_NAME USING ERRCODE = '42501';
END $$;
REVOKE ALL ON FUNCTION guest_read.refuse_write() FROM PUBLIC;

DO $$
DECLARE
  v text;
BEGIN
  FOREACH v IN ARRAY ARRAY['sets', 'set_acquisitions', 'parts', 'part_acquisitions', 'parts_summary',
                           'minifigs', 'minifig_acquisitions'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS refuse_write ON guest_read.%I', v);
    EXECUTE format('CREATE TRIGGER refuse_write INSTEAD OF INSERT OR UPDATE OR DELETE ON guest_read.%I '
                   'FOR EACH ROW EXECUTE FUNCTION guest_read.refuse_write()', v);
    EXECUTE format('DROP POLICY IF EXISTS share_read ON public.%I', v);
  END LOOP;
END $$;
