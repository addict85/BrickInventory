-- An app guest session carries the public key of its device (EC P-256, SPKI DER in Base64), registered when the
-- code is confirmed: every request of that session then needs its signature (X-Request-Proof, src/shares/guest.ts),
-- so a guest token copied off the device opens nothing. NULL: a web session or one of an older app.
ALTER TABLE share_sessions ADD COLUMN request_key TEXT
  CHECK (request_key ~ '^[A-Za-z0-9+/]{80,200}={0,2}$');
