-- The check before COMMIT (db/transaction.ts) as a function instead of a DO block: a DO block is parsed
-- and planned on every call, a plpgsql function once per connection. The rule is the same: the proven
-- account (or, for a guest, the share without an account) must still be the one the frame proved.
CREATE FUNCTION assert_context_unchanged(expected_account integer, expected_share integer) RETURNS void
  LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF expected_share IS NOT NULL THEN
    IF public.row_security_account() IS NOT NULL
       OR public.row_security_share() IS DISTINCT FROM expected_share THEN
      RAISE EXCEPTION 'the proven share changed within the transaction' USING ERRCODE = '42501';
    END IF;
  ELSIF public.row_security_account() IS DISTINCT FROM expected_account THEN
    RAISE EXCEPTION 'the proven account changed within the transaction' USING ERRCODE = '42501';
  END IF;
END $$;
