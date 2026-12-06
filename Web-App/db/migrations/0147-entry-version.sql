-- A version token per manual part and minifig, for optimistic concurrency: an offline edit names
-- the version it was made on, and a newer change on another device turns it into a conflict
-- instead of a silent overwrite. One sequence for both tables, so a deleted and re-created entry
-- never repeats a token an old edit still carries.
CREATE SEQUENCE entry_version_seq;

ALTER TABLE parts ADD COLUMN version bigint NOT NULL DEFAULT nextval('entry_version_seq');
ALTER TABLE minifigs ADD COLUMN version bigint NOT NULL DEFAULT nextval('entry_version_seq');

-- Any update of the row (storage location, color) is a new state; a writer that sets the
-- version itself (the acquisition triggers below) keeps its value.
CREATE FUNCTION entry_version_on_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.version = OLD.version THEN
    NEW.version := nextval('entry_version_seq');
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER parts_entry_version BEFORE UPDATE ON parts
  FOR EACH ROW EXECUTE FUNCTION entry_version_on_update();
CREATE TRIGGER minifigs_entry_version BEFORE UPDATE ON minifigs
  FOR EACH ROW EXECUTE FUNCTION entry_version_on_update();

-- Quantity, price and condition live in the acquisitions: every write path there (edit, CSV
-- import, acquisition dialog, trash) moves the version of the manual row, without each service
-- having to remember it.
CREATE FUNCTION part_entry_version_from_acquisition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    UPDATE parts SET version = nextval('entry_version_seq')
     WHERE user_id = OLD.user_id AND part_number = OLD.part_number AND color_id = OLD.color_id
       AND source = 'manual';
  END IF;
  IF TG_OP <> 'DELETE' THEN
    UPDATE parts SET version = nextval('entry_version_seq')
     WHERE user_id = NEW.user_id AND part_number = NEW.part_number AND color_id = NEW.color_id
       AND source = 'manual';
  END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION minifig_entry_version_from_acquisition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    UPDATE minifigs SET version = nextval('entry_version_seq')
     WHERE user_id = OLD.user_id AND fig_number = OLD.fig_number AND source = 'manual';
  END IF;
  IF TG_OP <> 'DELETE' THEN
    UPDATE minifigs SET version = nextval('entry_version_seq')
     WHERE user_id = NEW.user_id AND fig_number = NEW.fig_number AND source = 'manual';
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER part_acquisitions_entry_version AFTER INSERT OR UPDATE OR DELETE ON part_acquisitions
  FOR EACH ROW EXECUTE FUNCTION part_entry_version_from_acquisition();
CREATE TRIGGER minifig_acquisitions_entry_version AFTER INSERT OR UPDATE OR DELETE ON minifig_acquisitions
  FOR EACH ROW EXECUTE FUNCTION minifig_entry_version_from_acquisition();
