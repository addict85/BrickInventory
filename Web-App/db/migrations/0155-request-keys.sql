-- A token family with a request key needs a signature of that key on every bearer request
-- (src/devices/requestProof.ts): a copied token without the device's keystore then opens nothing.
-- The row stays as long as the family; there is no way back to unsigned.
CREATE TABLE request_keys (
  user_id      INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_family TIMESTAMPTZ NOT NULL,
  public_key   TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, token_family)
);
ALTER TABLE request_keys ENABLE ROW LEVEL SECURITY;
CREATE POLICY row_security ON request_keys
  USING (user_id = (SELECT row_security_account()))
  WITH CHECK (user_id = (SELECT row_security_account()));

-- Every proof carries a nonce that applies once within the time window; rows older than the window
-- are worthless, the next proof of the family and the hourly cleanup remove them.
CREATE TABLE request_proof_nonces (
  user_id      INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_family TIMESTAMPTZ NOT NULL,
  nonce        TEXT NOT NULL,
  expires_at   TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (user_id, token_family, nonce)
);
CREATE INDEX request_proof_nonces_expiry ON request_proof_nonces (expires_at);
ALTER TABLE request_proof_nonces ENABLE ROW LEVEL SECURITY;
CREATE POLICY row_security ON request_proof_nonces
  USING (user_id = (SELECT row_security_account()))
  WITH CHECK (user_id = (SELECT row_security_account()));

-- The web system role as 0149: before the next app-role.sh run (WEB_TABLES names both tables).
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT ro.rolname FROM pg_roles ro
            WHERE ro.rolbypassrls AND NOT ro.rolsuper
              AND shobj_description(ro.oid, 'pg_authid') = 'BrickInventory: Web-Systemrolle' LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.request_keys TO %I', r.rolname);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.request_proof_nonces TO %I', r.rolname);
  END LOOP;
END $$;
