-- A guest fetches through the image proxy only addresses its share's responses carried
-- (src/shares/imageGrants.ts): the key is the proxy's cache key of the address. Rows go with the share.
CREATE TABLE share_image_grants (
  share_id   INTEGER NOT NULL REFERENCES shares (id) ON DELETE CASCADE,
  image_key  TEXT NOT NULL CHECK (image_key ~ '^[0-9a-f]{64}$'),
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (share_id, image_key)
);
-- Written and read by the guest flow in the web system frame; the owner may look, as at the access log.
ALTER TABLE share_image_grants ENABLE ROW LEVEL SECURITY;
CREATE POLICY owner_read ON share_image_grants FOR SELECT
  USING (share_id IN (SELECT s.id FROM shares s WHERE s.user_id = (SELECT row_security_account())));

-- The web system role as 0156: before the next app-role.sh run (WEB_TABLES names the table).
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT ro.rolname FROM pg_roles ro
            WHERE ro.rolbypassrls AND NOT ro.rolsuper
              AND shobj_description(ro.oid, 'pg_authid') = 'BrickInventory: Web-Systemrolle' LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.share_image_grants TO %I', r.rolname);
  END LOOP;
END $$;
