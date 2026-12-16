-- Invitations and codes go out in French and Italian too: the guest's language is the owner's choice
-- when sharing, and the web app and the Android app both speak de, en, fr and it.
ALTER TABLE shares DROP CONSTRAINT shares_language_check;
ALTER TABLE shares ADD CONSTRAINT shares_language_check CHECK (language IN ('de', 'en', 'fr', 'it'));
