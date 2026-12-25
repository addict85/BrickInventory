-- The proof tables (0150, 0156) emptied themselves with ON COMMIT DELETE ROWS. That truncates at every
-- COMMIT under an exclusive lock, the lock writes a WAL record, and with one the COMMIT waits for the
-- disk: every read of a request paid an fsync per transaction, and a slow disk held all requests at once.
-- Now the one row stays and names its transaction; it counts in that transaction only. Updating it in
-- place keeps the table at one page. New table names, because an open connection may still hold the
-- old tables.
CREATE OR REPLACE FUNCTION share_proof_record(owner integer, share integer, views text[]) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  t regclass := to_regclass('pg_temp.share_proof_tx');
BEGIN
  IF t IS NULL THEN
    CREATE TEMPORARY TABLE share_proof_tx (xact xid8 NOT NULL, owner integer, share integer, views text[]);
    INSERT INTO pg_temp.share_proof_tx (xact) VALUES (pg_current_xact_id());
  ELSIF (SELECT pg_get_userbyid(c.relowner) FROM pg_class c WHERE c.oid = t) <> current_user THEN
    RAISE EXCEPTION 'pg_temp.share_proof_tx does not belong to %', current_user USING ERRCODE = '42501';
  END IF;
  UPDATE pg_temp.share_proof_tx p
     SET xact = pg_current_xact_id(), owner = share_proof_record.owner,
         share = share_proof_record.share, views = share_proof_record.views;
END $$;

CREATE OR REPLACE FUNCTION account_proof_record(account integer) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  t regclass := to_regclass('pg_temp.account_proof_tx');
BEGIN
  IF t IS NULL THEN
    CREATE TEMPORARY TABLE account_proof_tx (xact xid8 NOT NULL, account integer);
    INSERT INTO pg_temp.account_proof_tx (xact) VALUES (pg_current_xact_id());
  ELSIF (SELECT pg_get_userbyid(c.relowner) FROM pg_class c WHERE c.oid = t) <> current_user THEN
    RAISE EXCEPTION 'pg_temp.account_proof_tx does not belong to %', current_user USING ERRCODE = '42501';
  END IF;
  -- A transaction holds one proof or the other: each writer clears the other.
  IF to_regclass('pg_temp.share_proof_tx') IS NOT NULL THEN
    PERFORM public.share_proof_record(NULL, NULL, NULL);
  END IF;
  UPDATE pg_temp.account_proof_tx p SET xact = pg_current_xact_id(), account = account_proof_record.account;
END $$;

CREATE OR REPLACE FUNCTION row_security_account() RETURNS integer
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  t regclass := to_regclass('pg_temp.account_proof_tx');
  found integer;
BEGIN
  IF t IS NULL OR (SELECT pg_get_userbyid(c.relowner) FROM pg_class c WHERE c.oid = t) <> current_user THEN
    RETURN NULL;
  END IF;
  SELECT p.account INTO found FROM pg_temp.account_proof_tx p WHERE p.xact = pg_current_xact_id_if_assigned();
  RETURN found;
END $$;

CREATE OR REPLACE FUNCTION row_security_share_owner(wanted text[]) RETURNS integer
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  t regclass := to_regclass('pg_temp.share_proof_tx');
  found integer;
BEGIN
  IF t IS NULL OR (SELECT pg_get_userbyid(c.relowner) FROM pg_class c WHERE c.oid = t) <> current_user THEN
    RETURN NULL;
  END IF;
  SELECT p.owner INTO found FROM pg_temp.share_proof_tx p
   WHERE p.xact = pg_current_xact_id_if_assigned() AND p.views && wanted;
  RETURN found;
END $$;

CREATE OR REPLACE FUNCTION row_security_share() RETURNS integer
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  t regclass := to_regclass('pg_temp.share_proof_tx');
  found integer;
BEGIN
  IF t IS NULL OR (SELECT pg_get_userbyid(c.relowner) FROM pg_class c WHERE c.oid = t) <> current_user THEN
    RETURN NULL;
  END IF;
  SELECT p.share INTO found FROM pg_temp.share_proof_tx p WHERE p.xact = pg_current_xact_id_if_assigned();
  RETURN found;
END $$;
