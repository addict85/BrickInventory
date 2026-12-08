-- Recovery codes from before 2026-11-01 were stored as unsalted SHA-256 of 50 bits: a leaked table
-- could be brute-forced. The login no longer accepts them, so their rows and the deadline column
-- that marked them (0122) go. Codes of a set still carrying that deadline are removed with it; the
-- profile page then shows fewer codes left, and new ones are one click away. Repeatable.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.second_factor_codes'::regclass
              AND attname = 'old_valid_until' AND NOT attisdropped) THEN
    DELETE FROM second_factor_codes WHERE old_valid_until IS NOT NULL;
    ALTER TABLE second_factor_codes DROP COLUMN old_valid_until;
  END IF;
END $$;
