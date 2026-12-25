-- The version of a manual part or minifigure moves once per statement, not once per acquisition row: a
-- row trigger sent one UPDATE per row, and each UPDATE of parts fired the parts statement triggers again,
-- so a bulk import of acquisitions grew far beyond its own rows. Transition tables allow one event per
-- trigger, hence three each.
DROP TRIGGER part_acquisitions_entry_version ON part_acquisitions;
DROP TRIGGER minifig_acquisitions_entry_version ON minifig_acquisitions;
DROP FUNCTION part_entry_version_from_acquisition();
DROP FUNCTION minifig_entry_version_from_acquisition();

CREATE FUNCTION part_entry_version_ins() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE parts p SET version = nextval('entry_version_seq')
    FROM (SELECT DISTINCT user_id, part_number, color_id FROM neu) t
   WHERE p.user_id = t.user_id AND p.part_number = t.part_number AND p.color_id = t.color_id
     AND p.source = 'manual';
  RETURN NULL;
END $$;

CREATE FUNCTION part_entry_version_del() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE parts p SET version = nextval('entry_version_seq')
    FROM (SELECT DISTINCT user_id, part_number, color_id FROM alt) t
   WHERE p.user_id = t.user_id AND p.part_number = t.part_number AND p.color_id = t.color_id
     AND p.source = 'manual';
  RETURN NULL;
END $$;

CREATE FUNCTION part_entry_version_upd() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE parts p SET version = nextval('entry_version_seq')
    FROM (SELECT user_id, part_number, color_id FROM alt
          UNION SELECT user_id, part_number, color_id FROM neu) t
   WHERE p.user_id = t.user_id AND p.part_number = t.part_number AND p.color_id = t.color_id
     AND p.source = 'manual';
  RETURN NULL;
END $$;

CREATE FUNCTION minifig_entry_version_ins() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE minifigs m SET version = nextval('entry_version_seq')
    FROM (SELECT DISTINCT user_id, fig_number FROM neu) t
   WHERE m.user_id = t.user_id AND m.fig_number = t.fig_number AND m.source = 'manual';
  RETURN NULL;
END $$;

CREATE FUNCTION minifig_entry_version_del() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE minifigs m SET version = nextval('entry_version_seq')
    FROM (SELECT DISTINCT user_id, fig_number FROM alt) t
   WHERE m.user_id = t.user_id AND m.fig_number = t.fig_number AND m.source = 'manual';
  RETURN NULL;
END $$;

CREATE FUNCTION minifig_entry_version_upd() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE minifigs m SET version = nextval('entry_version_seq')
    FROM (SELECT user_id, fig_number FROM alt UNION SELECT user_id, fig_number FROM neu) t
   WHERE m.user_id = t.user_id AND m.fig_number = t.fig_number AND m.source = 'manual';
  RETURN NULL;
END $$;

CREATE TRIGGER part_acquisitions_entry_version_ins AFTER INSERT ON part_acquisitions
  REFERENCING NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION part_entry_version_ins();
CREATE TRIGGER part_acquisitions_entry_version_del AFTER DELETE ON part_acquisitions
  REFERENCING OLD TABLE AS alt FOR EACH STATEMENT EXECUTE FUNCTION part_entry_version_del();
CREATE TRIGGER part_acquisitions_entry_version_upd AFTER UPDATE ON part_acquisitions
  REFERENCING OLD TABLE AS alt NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION part_entry_version_upd();
CREATE TRIGGER minifig_acquisitions_entry_version_ins AFTER INSERT ON minifig_acquisitions
  REFERENCING NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION minifig_entry_version_ins();
CREATE TRIGGER minifig_acquisitions_entry_version_del AFTER DELETE ON minifig_acquisitions
  REFERENCING OLD TABLE AS alt FOR EACH STATEMENT EXECUTE FUNCTION minifig_entry_version_del();
CREATE TRIGGER minifig_acquisitions_entry_version_upd AFTER UPDATE ON minifig_acquisitions
  REFERENCING OLD TABLE AS alt NEW TABLE AS neu FOR EACH STATEMENT EXECUTE FUNCTION minifig_entry_version_upd();
