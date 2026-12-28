-- What the value curve reads of a price history (src/finances/repository/portfolioCurve.ts), one row per item: a
-- curve over years needs one price a month of every held item, and looking each of them up in the histories took
-- most of the finance overview's time. The histories stay the source; the triggers below keep this table equal to
-- them, whichever way a price is written, thinned, renumbered or deleted.
CREATE TABLE price_curves (
  kind text NOT NULL CHECK (kind IN ('set', 'part', 'fig')),
  number text NOT NULL,
  color_id integer NOT NULL,
  estimated boolean NOT NULL,
  condition text NOT NULL,
  currency_code text NOT NULL,
  -- The first price of the history. The defaults stand only between the two steps of price_curves_rebuild().
  first_at timestamptz NOT NULL DEFAULT '-infinity',
  first_price float8 NOT NULL DEFAULT 0,
  -- The last price of every month (in the database's time zone, as the curve counts months), oldest first.
  month_at timestamptz[] NOT NULL DEFAULT '{}',
  month_price float8[] NOT NULL DEFAULT '{}',
  -- Every price of the last 35 days as of the last write, oldest first: more than the longest curve by day needs.
  recent_at timestamptz[] NOT NULL DEFAULT '{}',
  recent_price float8[] NOT NULL DEFAULT '{}',
  PRIMARY KEY (kind, number, color_id, estimated, condition, currency_code)
);

-- The same rule as marketPriceSql() (src/finances/readPort.ts); 0 is no price.
CREATE FUNCTION price_of(avg_price numeric, qty_avg_price numeric) RETURNS float8 LANGUAGE sql IMMUTABLE AS
  $$ SELECT (CASE WHEN avg_price > 0 THEN avg_price WHEN qty_avg_price > 0 THEN qty_avg_price END)::float8 $$;

-- Reads the named items again from `history`; `same_item` matches its row `r` with an item `t`. The rows are locked
-- by a statement of their own first: the second one then sees what a writer they had to wait for has committed.
-- The items come sorted, so two writers cannot deadlock.
CREATE FUNCTION price_curves_rebuild(history regclass, item_kind text, same_item text, numbers text[],
                                     colors integer[], estimates boolean[], conditions text[], currencies text[])
  RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF numbers IS NULL THEN RETURN; END IF;
  INSERT INTO public.price_curves (kind, number, color_id, estimated, condition, currency_code)
  SELECT item_kind, t.* FROM unnest(numbers, colors, estimates, conditions, currencies) t
  ON CONFLICT (kind, number, color_id, estimated, condition, currency_code) DO UPDATE SET kind = EXCLUDED.kind;
  EXECUTE format($q$
    UPDATE public.price_curves c
       SET first_at = COALESCE(n.first_at, '-infinity'), first_price = COALESCE(n.first_price, 0),
           month_at = COALESCE(n.month_at, '{}'), month_price = COALESCE(n.month_price, '{}'),
           recent_at = COALESCE(n.recent_at, '{}'), recent_price = COALESCE(n.recent_price, '{}')
      FROM unnest($1, $2, $3, $4, $5) t(number, color_id, estimated, condition, currency_code)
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
                  AND r.recorded_at IS NOT NULL AND public.price_of(r.avg_price, r.qty_avg_price) IS NOT NULL) p) n
     WHERE c.kind = $6 AND c.number = t.number AND c.color_id = t.color_id AND c.estimated = t.estimated
       AND c.condition = t.condition AND c.currency_code = t.currency_code$q$, history, same_item)
    USING numbers, colors, estimates, conditions, currencies, item_kind;
  DELETE FROM public.price_curves c
   USING unnest(numbers, colors, estimates, conditions, currencies) t(number, color_id, estimated, condition, currency_code)
   WHERE c.month_at = '{}' AND c.kind = item_kind AND c.number = t.number AND c.color_id = t.color_id
     AND c.estimated = t.estimated AND c.condition = t.condition AND c.currency_code = t.currency_code;
END $$;

-- The query `items` (number, color, estimated, condition, currency) as the sorted arrays price_curves_rebuild() takes.
-- Only its text: a trigger's transition tables exist nowhere but in the trigger function itself.
CREATE FUNCTION price_curves_items(items text) RETURNS text
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT format('SELECT array_agg(t.number ORDER BY t.*) AS numbers, array_agg(t.color_id ORDER BY t.*) AS colors,
                        array_agg(t.estimated ORDER BY t.*) AS estimates, array_agg(t.condition ORDER BY t.*) AS conditions,
                        array_agg(t.currency_code ORDER BY t.*) AS currencies
                   FROM (%s) t(number, color_id, estimated, condition, currency_code)', items)
$$;

-- TG_ARGV: the kind; number, color and estimated of a history's row `r`; `same_item` as above. With the owner's
-- rights, so that no role that writes prices needs to write this table.
CREATE FUNCTION price_curves_note() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  item text := TG_ARGV[1] || ', r.condition, r.currency_code';
  added text := format('(SELECT %s, max(r.recorded_at), max(public.price_of(r.avg_price, r.qty_avg_price)), count(*)
                           FROM neu r WHERE r.recorded_at IS NOT NULL
                            AND public.price_of(r.avg_price, r.qty_avg_price) IS NOT NULL GROUP BY 1, 2, 3, 4, 5
                        ) t(number, color_id, estimated, condition, currency_code, at, price, n)', item);
  same_row text := format('c.kind = %L AND c.number = t.number AND c.color_id = t.color_id
                           AND c.estimated = t.estimated AND c.condition = t.condition
                           AND c.currency_code = t.currency_code', TG_ARGV[0]);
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
    touched := format($q$SELECT t.number, t.color_id, t.estimated, t.condition, t.currency_code
                           FROM %s LEFT JOIN public.price_curves c ON %s
                          WHERE t.n > 1 OR c.month_at[cardinality(c.month_at)] IS DISTINCT FROM t.at$q$, added, same_row);
  ELSIF TG_OP = 'DELETE' THEN
    -- Thinning (src/finances/priceHistory.ts) deletes rows of every item, but none that stands here.
    touched := format($q$SELECT DISTINCT t.number, t.color_id, t.estimated, t.condition, t.currency_code
                           FROM (SELECT %s, r.recorded_at FROM alt r) t(number, color_id, estimated, condition,
                                                                        currency_code, at)
                           JOIN public.price_curves c ON %s
                          WHERE t.at = c.first_at OR t.at = ANY (c.month_at || c.recent_at)$q$, item, same_row);
  ELSE
    touched := format('SELECT DISTINCT %s FROM (SELECT * FROM alt UNION ALL SELECT * FROM neu) r', item);
  END IF;
  IF touched IS NOT NULL THEN
    EXECUTE public.price_curves_items(touched) INTO i;
    PERFORM public.price_curves_rebuild(TG_RELID, TG_ARGV[0], TG_ARGV[2], i.numbers, i.colors, i.estimates,
                                        i.conditions, i.currencies);
  END IF;
  RETURN NULL;
END $$;

DO $$
DECLARE
  h record;
  i record;
  args text;
BEGIN
  FOR h IN SELECT * FROM (VALUES
      ('price_history', 'set', 'r.set_number, 0, false', 'r.set_number = t.number'),
      ('part_price_history', 'part', 'r.part_number, r.color_id, false',
       'r.part_number = t.number AND r.color_id = t.color_id'),
      ('minifig_price_history', 'fig', 'r.fig_number, 0, r.estimated',
       'r.fig_number = t.number AND r.estimated = t.estimated')
    ) AS v(tbl, kind, item, same_item) LOOP
    args := format('price_curves_note(%L, %L, %L)', h.kind, h.item, h.same_item);
    EXECUTE format('CREATE TRIGGER trg_price_curves_ins AFTER INSERT ON %I REFERENCING NEW TABLE AS neu
                    FOR EACH STATEMENT EXECUTE FUNCTION %s', h.tbl, args);
    EXECUTE format('CREATE TRIGGER trg_price_curves_upd AFTER UPDATE ON %I REFERENCING OLD TABLE AS alt NEW TABLE AS neu
                    FOR EACH STATEMENT EXECUTE FUNCTION %s', h.tbl, args);
    EXECUTE format('CREATE TRIGGER trg_price_curves_del AFTER DELETE ON %I REFERENCING OLD TABLE AS alt
                    FOR EACH STATEMENT EXECUTE FUNCTION %s', h.tbl, args);
    EXECUTE format('CREATE TRIGGER trg_price_curves_trunc AFTER TRUNCATE ON %I
                    FOR EACH STATEMENT EXECUTE FUNCTION %s', h.tbl, args);
    -- The triggers hold the history against writers until the migration commits: no price falls in between.
    EXECUTE price_curves_items(format('SELECT DISTINCT %s, r.condition, r.currency_code FROM %I r', h.item, h.tbl)) INTO i;
    PERFORM price_curves_rebuild(h.tbl::regclass, h.kind, h.same_item, i.numbers, i.colors, i.estimates, i.conditions,
                                 i.currencies);
  END LOOP;
END $$;
ANALYZE price_curves;
