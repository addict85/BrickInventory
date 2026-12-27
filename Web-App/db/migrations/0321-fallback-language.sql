-- The language of texts for an account that chose none is English on a new installation. An existing one keeps
-- German, which its accounts have read so far: a mail must not change its language with an update.
INSERT INTO global_settings (key, value)
SELECT 'fallback_language', 'de' WHERE EXISTS (SELECT FROM users)
ON CONFLICT (key) DO NOTHING;
