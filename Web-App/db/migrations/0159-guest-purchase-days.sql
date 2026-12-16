-- The day of a purchase is as telling as its price (when the owner bought in), so the guest views mask
-- it under the same switch as the price: NULL without "show purchase prices". The value curve reads
-- price histories, not purchase days; the projections in src/shares already leave them out.
CREATE OR REPLACE VIEW guest_read.set_acquisitions WITH (security_barrier) AS
  SELECT id, user_id, set_number, quantity,
         CASE WHEN (SELECT public.row_security_share_prices()) THEN purchase_price END AS purchase_price,
         CASE WHEN (SELECT public.row_security_share_prices()) THEN created_at END AS created_at,
         condition, currency, price_estimated,
         CASE WHEN (SELECT public.row_security_share_prices()) THEN day END AS day
    FROM public.set_acquisitions
   WHERE user_id = (SELECT public.row_security_share_owner(ARRAY['sets', 'finances']));

CREATE OR REPLACE VIEW guest_read.part_acquisitions WITH (security_barrier) AS
  SELECT id, user_id, part_number, color_id, quantity,
         CASE WHEN (SELECT public.row_security_share_prices()) THEN unit_price END AS unit_price,
         condition,
         CASE WHEN (SELECT public.row_security_share_prices()) THEN created_at END AS created_at,
         currency, price_estimated,
         CASE WHEN (SELECT public.row_security_share_prices()) THEN day END AS day
    FROM public.part_acquisitions
   WHERE user_id = (SELECT public.row_security_share_owner(ARRAY['parts', 'finances']));

CREATE OR REPLACE VIEW guest_read.minifig_acquisitions WITH (security_barrier) AS
  SELECT id, user_id, fig_number, quantity,
         CASE WHEN (SELECT public.row_security_share_prices()) THEN unit_price END AS unit_price,
         condition,
         CASE WHEN (SELECT public.row_security_share_prices()) THEN created_at END AS created_at,
         currency, price_estimated,
         CASE WHEN (SELECT public.row_security_share_prices()) THEN day END AS day
    FROM public.minifig_acquisitions
   WHERE user_id = (SELECT public.row_security_share_owner(ARRAY['minifigs', 'finances']));
