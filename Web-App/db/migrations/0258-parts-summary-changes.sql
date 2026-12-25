-- The app keeps the parts list offline and asks only for what changed since its last fetch
-- (GET /api/v2/parts/changes). Every written summary row carries the id of the transaction that wrote it;
-- a group that disappears leaves a tombstone until it comes back. A transaction id instead of a counter:
-- a reader can tell from its snapshot which ids may still commit, so no late commit is skipped.
ALTER TABLE parts_summary ADD COLUMN changed_xid bigint NOT NULL DEFAULT 0;
CREATE INDEX idx_parts_summary_changed ON parts_summary (user_id, changed_xid);

-- At most one row per group ever owned and gone again: bounded like the summary, so nothing prunes it.
CREATE TABLE parts_summary_removed (
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  part_key text NOT NULL,
  color_id integer NOT NULL,
  changed_xid bigint NOT NULL,
  PRIMARY KEY (user_id, part_key, color_id)
);
CREATE INDEX idx_parts_summary_removed_changed ON parts_summary_removed (user_id, changed_xid);

ALTER TABLE parts_summary_removed ENABLE ROW LEVEL SECURITY;
ALTER TABLE parts_summary_removed FORCE ROW LEVEL SECURITY;
CREATE POLICY database_owner ON parts_summary_removed TO pg_database_owner USING (true) WITH CHECK (true);
CREATE POLICY row_security ON parts_summary_removed
  USING (user_id = ANY ((SELECT row_security_accounts())::integer[]))
  WITH CHECK (user_id = ANY ((SELECT row_security_accounts())::integer[]));

CREATE FUNCTION parts_summary_stamp() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.changed_xid := pg_current_xact_id()::text::bigint;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_parts_summary_stamp BEFORE INSERT OR UPDATE ON parts_summary
  FOR EACH ROW EXECUTE FUNCTION parts_summary_stamp();

-- A group that comes back is a changed row again, never a row and a tombstone at once. The trigger also
-- fires inside the SECURITY DEFINER functions, whose search_path lacks public: hence its own.
CREATE FUNCTION parts_summary_revived() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  DELETE FROM parts_summary_removed r USING neu n
   WHERE r.user_id = n.user_id AND r.part_key = n.part_key AND r.color_id = n.color_id;
  RETURN NULL;
END $$;
CREATE TRIGGER trg_parts_summary_revived AFTER INSERT ON parts_summary
  REFERENCING NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION parts_summary_revived();

CREATE FUNCTION parts_summary_gone() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO parts_summary_removed (user_id, part_key, color_id, changed_xid)
  SELECT a.user_id, a.part_key, a.color_id, pg_current_xact_id()::text::bigint
    FROM alt a WHERE a.user_id IN (SELECT id FROM users)
  ON CONFLICT (user_id, part_key, color_id) DO UPDATE SET changed_xid = EXCLUDED.changed_xid;
  RETURN NULL;
END $$;
CREATE TRIGGER trg_parts_summary_gone AFTER DELETE ON parts_summary
  REFERENCING OLD TABLE AS alt FOR EACH STATEMENT EXECUTE FUNCTION parts_summary_gone();
