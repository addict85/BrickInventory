-- Purchase prices belong to the finances. The app sent the switch as on by default, also for a share of the sets
-- alone, whose owner never saw it: such shares showed what each set had cost.
-- db/base.sql leaves row_security off in the session that loaded it; the owner's own policy would then be an error.
SET LOCAL row_security = on;
UPDATE shares SET show_purchase_prices = false WHERE show_purchase_prices AND NOT 'finances' = ANY (views);

-- A row naming no choice stands for none, not for consent.
ALTER TABLE shares ALTER COLUMN show_purchase_prices SET DEFAULT false;

-- The masked views ask here; a row written past the server's rule must not open the prices either.
CREATE OR REPLACE FUNCTION row_security_share_prices() RETURNS boolean
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  share integer := public.row_security_share();
BEGIN
  IF share IS NULL THEN
    RETURN false;
  END IF;
  RETURN COALESCE((SELECT s.show_purchase_prices AND 'finances' = ANY (s.views) FROM public.shares s WHERE s.id = share), false);
END $$;
