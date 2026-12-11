-- Stored job payloads in English, so the job process reads jobs placed before the update:
-- csv_import: key `eingabe` → `input`, `lauf` → `run`, error.wert → error.value, and the sources
-- teile_csv/figuren_csv/merkliste_csv/alarme_csv → parts_csv/minifigs_csv/wanted_csv/alerts_csv;
-- price_refresh: see below. The table is locked so that no old process places or claims a job in between.
LOCK TABLE jobs IN ACCESS EXCLUSIVE MODE;

UPDATE jobs SET payload = (payload - 'eingabe') || jsonb_build_object('input', payload->'eingabe')
 WHERE type = 'csv_import' AND payload ? 'eingabe';

UPDATE jobs SET payload = (payload - 'lauf') || jsonb_build_object('run', payload->'lauf')
 WHERE type = 'csv_import' AND payload ? 'lauf';

UPDATE jobs SET payload = jsonb_set(payload, '{source}', to_jsonb(CASE payload->>'source'
    WHEN 'teile_csv' THEN 'parts_csv' WHEN 'figuren_csv' THEN 'minifigs_csv'
    WHEN 'merkliste_csv' THEN 'wanted_csv' WHEN 'alarme_csv' THEN 'alerts_csv' END))
 WHERE type = 'csv_import' AND payload->>'source' IN ('teile_csv', 'figuren_csv', 'merkliste_csv', 'alarme_csv');

-- A set CSV row that could not be read carries its value as error.wert → error.value.
UPDATE jobs SET payload = jsonb_set(payload, '{rows}', (
  SELECT jsonb_agg(CASE WHEN r->'error' ? 'wert'
    THEN jsonb_set(r, '{error}', ((r->'error') - 'wert') || jsonb_build_object('value', r->'error'->'wert')) ELSE r END
    ORDER BY o)
    FROM jsonb_array_elements(payload->'rows') WITH ORDINALITY e(r, o)))
 WHERE type = 'csv_import' AND jsonb_typeof(payload->'rows') = 'array' AND jsonb_array_length(payload->'rows') > 0;

-- Waiting price fetches: item kinds teil/figur/schaetzung → part/minifig/estimate, farbe → color.
UPDATE jobs SET payload = jsonb_set(payload, '{items}', (
  SELECT jsonb_agg(
    (CASE WHEN i ? 'farbe' THEN (i - 'farbe') || jsonb_build_object('color', i->'farbe') ELSE i END)
    || jsonb_build_object('kind', CASE i->>'kind' WHEN 'teil' THEN 'part' WHEN 'figur' THEN 'minifig'
                                   WHEN 'schaetzung' THEN 'estimate' ELSE i->>'kind' END)
    ORDER BY o)
    FROM jsonb_array_elements(payload->'items') WITH ORDINALITY e(i, o)))
 WHERE type = 'price_refresh' AND jsonb_typeof(payload->'items') = 'array' AND jsonb_array_length(payload->'items') > 0;
