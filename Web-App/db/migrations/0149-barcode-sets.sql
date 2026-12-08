-- A scanned barcode resolved once stays resolved: the next scan of the same box asks no external
-- source. Only checked answers are kept (src/catalog/barcodeSource.ts); a guess is asked again.
-- Catalog knowledge like set_aliases: shared by every account, no row security.
CREATE TABLE barcode_sets (
  barcode    TEXT PRIMARY KEY CHECK (barcode ~ '^[0-9]{5,13}$'),
  set_number TEXT NOT NULL CHECK (set_number ~ '-[0-9]+$'),
  source     TEXT NOT NULL CHECK (source IN ('rebrickable-ean', 'brickset-ean', 'brickset-item', 'rebrickable-direct')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The web system role as 0145: an installation updated by migrations alone has it before the next
-- app-role.sh run (WEB_TABLES names the table for a database built from db/base.sql).
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT ro.rolname FROM pg_roles ro
            WHERE ro.rolbypassrls AND NOT ro.rolsuper
              AND shobj_description(ro.oid, 'pg_authid') = 'BrickInventory: Web-Systemrolle' LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.barcode_sets TO %I', r.rolname);
  END LOOP;
END $$;
