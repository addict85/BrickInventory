-- The language of texts for an account that chose none is English on a new installation. An existing one keeps
-- German, which its accounts have read so far: a mail must not change its language with an update.
-- db/base.sql leaves row_security off in its session; reading users under a policy would then be an error (0301).
SET LOCAL row_security = on;
INSERT INTO global_settings (key, value)
SELECT 'fallback_language', 'de' WHERE EXISTS (SELECT FROM users)
ON CONFLICT (key) DO NOTHING;
