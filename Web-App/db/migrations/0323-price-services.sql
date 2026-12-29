-- Prices come from one of two services, BrickLink or Brick Owl (global setting `price_service`). Every price row
-- names its service: each keeps its own cache, history and curve, so switching shows the chosen one's prices at once
-- and a curve never jumps from one market to the other. Existing rows are BrickLink's; the default stays, because a
-- web process of the version before writes without the column until it is replaced.

-- The service in use, for the statements that read prices. With the owner's rights, so that every role that may
-- read a price may also know whose it is; it returns this one setting and nothing else.
CREATE FUNCTION price_source() RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN EXISTS (SELECT FROM public.global_settings WHERE key = 'price_service' AND value = 'brickowl')
              THEN 'brickowl' ELSE 'bricklink' END
$$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['price_cache', 'part_price_cache', 'minifig_price_cache',
                           'price_history', 'part_price_history', 'minifig_price_history', 'price_curves'] LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN source text NOT NULL DEFAULT ''bricklink''
                    CONSTRAINT %I CHECK (source IN (''bricklink'', ''brickowl''))', t, t || '_source');
  END LOOP;
END $$;

-- One row per item and service. The histories' day indexes follow without a lock (0324).
ALTER TABLE price_cache DROP CONSTRAINT price_cache_set_number_condition_currency_code_key,
  ADD CONSTRAINT price_cache_item UNIQUE (set_number, condition, currency_code, source);
ALTER TABLE part_price_cache DROP CONSTRAINT part_price_cache_part_number_color_id_condition_currency_co_key,
  ADD CONSTRAINT part_price_cache_item UNIQUE (part_number, color_id, condition, currency_code, source);
ALTER TABLE minifig_price_cache DROP CONSTRAINT minifig_price_cache_fig_number_condition_currency_code_key,
  ADD CONSTRAINT minifig_price_cache_item UNIQUE (fig_number, condition, currency_code, source);
ALTER TABLE price_curves DROP CONSTRAINT price_curves_pkey,
  ADD CONSTRAINT price_curves_pkey PRIMARY KEY (kind, number, color_id, estimated, condition, currency_code, source);

-- The functions of 0314 with the service as part of the item.
DROP FUNCTION price_curves_rebuild(regclass, text, text, text[], integer[], boolean[], text[], text[]);

-- Reads the named items again from `history`; `same_item` matches its row `r` with an item `t`. The rows are locked
-- by a statement of their own first: the second one then sees what a writer they had to wait for has committed.
-- The items come sorted, so two writers cannot deadlock.
CREATE FUNCTION price_curves_rebuild(history regclass, item_kind text, same_item text, numbers text[],
                                     colors integer[], estimates boolean[], conditions text[], currencies text[],
                                     sources text[])
  RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF numbers IS NULL THEN RETURN; END IF;
  INSERT INTO public.price_curves (kind, number, color_id, estimated, condition, currency_code, source)
  SELECT item_kind, t.* FROM unnest(numbers, colors, estimates, conditions, currencies, sources) t
  ON CONFLICT (kind, number, color_id, estimated, condition, currency_code, source) DO UPDATE SET kind = EXCLUDED.kind;
  EXECUTE format($q$
    UPDATE public.price_curves c
       SET first_at = COALESCE(n.first_at, '-infinity'), first_price = COALESCE(n.first_price, 0),
           month_at = COALESCE(n.month_at, '{}'), month_price = COALESCE(n.month_price, '{}'),
           recent_at = COALESCE(n.recent_at, '{}'), recent_price = COALESCE(n.recent_price, '{}')
      FROM unnest($1, $2, $3, $4, $5, $7) t(number, color_id, estimated, condition, currency_code, source)
     CROSS JOIN LATERAL (
       SELECT (array_agg(p.at ORDER BY p.at))[1] AS first_at, (array_agg(p.price ORDER BY p.at))[1] AS first_price,
              array_agg(p.at ORDER BY p.at) FILTER (WHERE p.ends_month) AS month_at,
              array_agg(p.price ORDER BY p.at) FILTER (WHERE p.ends_month) AS month_price,
              array_agg(p.at ORDER BY p.at) FILTER (WHERE p.at >= now() - interval '35 days') AS recent_at,
              array_agg(p.price ORDER BY p.at) FILTER (WHERE p.at >= now() - interval '35 days') AS recent_price
         FROM (SELECT r.recorded_at AS at, public.price_of(r.avg_price, r.qty_avg_price) AS price,
                      date_trunc('month', r.recorded_at) IS DISTINCT FROM
                      date_trunc('month', lead(r.recorded_at) OVER (ORDER BY r.recorded_at)) AS ends_month
                 FROM %s r
                WHERE %s AND r.condition = t.condition AND r.currency_code = t.currency_code
                  AND r.source = t.source
                  AND r.recorded_at IS NOT NULL AND public.price_of(r.avg_price, r.qty_avg_price) IS NOT NULL) p) n
     WHERE c.kind = $6 AND c.number = t.number AND c.color_id = t.color_id AND c.estimated = t.estimated
       AND c.condition = t.condition AND c.currency_code = t.currency_code AND c.source = t.source$q$, history, same_item)
    USING numbers, colors, estimates, conditions, currencies, item_kind, sources;
  DELETE FROM public.price_curves c
   USING unnest(numbers, colors, estimates, conditions, currencies, sources) t(number, color_id, estimated, condition, currency_code, source)
   WHERE c.month_at = '{}' AND c.kind = item_kind AND c.number = t.number AND c.color_id = t.color_id
     AND c.estimated = t.estimated AND c.condition = t.condition AND c.currency_code = t.currency_code
     AND c.source = t.source;
END $$;

-- The query `items` (number, color, estimated, condition, currency, source) as the sorted arrays price_curves_rebuild() takes.
-- Only its text: a trigger's transition tables exist nowhere but in the trigger function itself.
CREATE OR REPLACE FUNCTION price_curves_items(items text) RETURNS text
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT format('SELECT array_agg(t.number ORDER BY t.*) AS numbers, array_agg(t.color_id ORDER BY t.*) AS colors,
                        array_agg(t.estimated ORDER BY t.*) AS estimates, array_agg(t.condition ORDER BY t.*) AS conditions,
                        array_agg(t.currency_code ORDER BY t.*) AS currencies,
                        array_agg(t.source ORDER BY t.*) AS sources
                   FROM (%s) t(number, color_id, estimated, condition, currency_code, source)', items)
$$;

-- TG_ARGV: the kind; number, color and estimated of a history's row `r`; `same_item` as above. With the owner's
-- rights, so that no role that writes prices needs to write this table.
CREATE OR REPLACE FUNCTION price_curves_note() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  item text := TG_ARGV[1] || ', r.condition, r.currency_code, r.source';
  added text := format('(SELECT %s, max(r.recorded_at), max(public.price_of(r.avg_price, r.qty_avg_price)), count(*)
                           FROM neu r WHERE r.recorded_at IS NOT NULL
                            AND public.price_of(r.avg_price, r.qty_avg_price) IS NOT NULL GROUP BY 1, 2, 3, 4, 5, 6
                        ) t(number, color_id, estimated, condition, currency_code, source, at, price, n)', item);
  same_row text := format('c.kind = %L AND c.number = t.number AND c.color_id = t.color_id
                           AND c.estimated = t.estimated AND c.condition = t.condition
                           AND c.currency_code = t.currency_code AND c.source = t.source', TG_ARGV[0]);
  touched text;
  i record;
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    DELETE FROM public.price_curves WHERE kind = TG_ARGV[0];
  ELSIF TG_OP = 'INSERT' THEN
    -- Today's price of a known item, the daily case for thousands of them at once: appended without the history.
    EXECUTE format($q$
      UPDATE public.price_curves c
         SET (month_at, month_price, recent_at, recent_price) = (
               SELECT c.month_at[:k.kept] || t.at, c.month_price[:k.kept] || t.price,
                      c.recent_at[k.aged + 1:] || t.at, c.recent_price[k.aged + 1:] || t.price
                 FROM (SELECT cardinality(c.month_at) - (date_trunc('month', c.month_at[cardinality(c.month_at)])
                                                         = date_trunc('month', t.at))::int AS kept,
                              width_bucket(now() - interval '35 days', c.recent_at) AS aged) k)
        FROM %s
       WHERE t.n = 1 AND c.month_at[cardinality(c.month_at)] < t.at AND %s$q$, added, same_row);
    -- What that did not cover: an item's first price, several at once, one older than the last.
    touched := format($q$SELECT t.number, t.color_id, t.estimated, t.condition, t.currency_code, t.source
                           FROM %s LEFT JOIN public.price_curves c ON %s
                          WHERE t.n > 1 OR c.month_at[cardinality(c.month_at)] IS DISTINCT FROM t.at$q$, added, same_row);
  ELSIF TG_OP = 'DELETE' THEN
    -- Thinning (src/finances/priceHistory.ts) deletes rows of every item, but none that stands here.
    touched := format($q$SELECT DISTINCT t.number, t.color_id, t.estimated, t.condition, t.currency_code, t.source
                           FROM (SELECT %s, r.recorded_at FROM alt r) t(number, color_id, estimated, condition,
                                                                        currency_code, source, at)
                           JOIN public.price_curves c ON %s
                          WHERE t.at = c.first_at OR t.at = ANY (c.month_at || c.recent_at)$q$, item, same_row);
  ELSE
    touched := format('SELECT DISTINCT %s FROM (SELECT * FROM alt UNION ALL SELECT * FROM neu) r', item);
  END IF;
  IF touched IS NOT NULL THEN
    EXECUTE public.price_curves_items(touched) INTO i;
    PERFORM public.price_curves_rebuild(TG_RELID, TG_ARGV[0], TG_ARGV[2], i.numbers, i.colors, i.estimates,
                                        i.conditions, i.currencies, i.sources);
  END IF;
  RETURN NULL;
END $$;

-- Another service means another price for every set: as with a new exchange rate, every list and valuation is due.
CREATE FUNCTION price_service_changed() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM list_changes_note_global('sets', ARRAY['*']);
  RETURN NULL;
END $$;
CREATE TRIGGER trg_price_service_changed AFTER INSERT OR UPDATE ON global_settings
  FOR EACH ROW WHEN (NEW.key = 'price_service') EXECUTE FUNCTION price_service_changed();

-- Brick Owl's number (BOID) beside BrickLink's in the same mapping, filled whichever service is chosen. `fetched_at`
-- says when BrickLink's number was looked up: it stays empty in a row that only knows the BOID, so that the
-- catalog still asks for the BrickLink number. Kind 'color' maps the colours of both.
ALTER TABLE bl_mapping
  ADD COLUMN bo_id text,
  ADD COLUMN bo_checked_at timestamptz,
  DROP CONSTRAINT bl_mapping_type,
  ADD CONSTRAINT bl_mapping_type CHECK (type IN ('part', 'fig', 'set', 'color'));

-- The parts summary follows BrickLink's number only: tens of thousands of BOIDs must not queue every part again.
CREATE OR REPLACE FUNCTION remember_parts_catalog_both() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME IN ('bl_mapping', 'bl_mapping_custom') THEN
    INSERT INTO parts_catalog_pending (number)
    SELECT DISTINCT x FROM (
             (SELECT type, rb_id, bl_id FROM old_rows EXCEPT SELECT type, rb_id, bl_id FROM new_rows)
             UNION ALL
             (SELECT type, rb_id, bl_id FROM new_rows EXCEPT SELECT type, rb_id, bl_id FROM old_rows)) z,
           LATERAL (VALUES (z.rb_id), (z.bl_id)) v(x)
     WHERE z.type = 'part' AND x IS NOT NULL;
  ELSE
    INSERT INTO parts_catalog_pending (number)
    SELECT DISTINCT part_number FROM (SELECT part_number FROM old_rows UNION ALL SELECT part_number FROM new_rows) z;
  END IF;
  RETURN NULL;
END $$;
CREATE OR REPLACE FUNCTION remember_parts_catalog_new() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME IN ('bl_mapping', 'bl_mapping_custom') THEN
    INSERT INTO parts_catalog_pending (number)
    SELECT DISTINCT x FROM new_rows, LATERAL (VALUES (new_rows.rb_id), (new_rows.bl_id)) v(x)
     WHERE new_rows.type = 'part' AND new_rows.bl_id IS NOT NULL AND x IS NOT NULL;
  ELSE
    INSERT INTO parts_catalog_pending (number) SELECT DISTINCT part_number FROM new_rows;
  END IF;
  RETURN NULL;
END $$;

-- Brick Owl's daily price file, in pounds as delivered: a price is converted when it is asked for. One row per item
-- (with its colour in the BOID) and condition that has a price at all.
CREATE TABLE bo_prices (
  boid text NOT NULL,
  condition text NOT NULL CHECK (condition IN ('N', 'U')),
  file text NOT NULL,
  avg_price numeric(12,4) NOT NULL CHECK (avg_price >= 0),
  qty_avg_price numeric(12,4) NOT NULL CHECK (qty_avg_price >= 0),
  min_price numeric(12,4) NOT NULL CHECK (min_price >= 0),
  max_price numeric(12,4) NOT NULL CHECK (max_price >= 0),
  total_quantity integer NOT NULL DEFAULT 0,
  -- One time per download: what a complete newer file no longer lists is deleted by it.
  loaded_at timestamptz NOT NULL,
  PRIMARY KEY (boid, condition)
);

-- The job that loads Brick Owl's numbers and prices.
INSERT INTO job_types (type) VALUES ('brickowl') ON CONFLICT DO NOTHING;

-- The web process prices a single item from it and writes nothing there: until the next app-role.sh run its
-- system role, found by its comment as in 0263, gets what web_tables gives it.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT ro.rolname FROM pg_roles ro
            WHERE NOT ro.rolsuper AND shobj_description(ro.oid, 'pg_authid') = 'BrickInventory: Web-Systemrolle' LOOP
    EXECUTE format('GRANT SELECT ON public.bo_prices TO %I', r.rolname);
  END LOOP;
END $$;
