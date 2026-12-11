-- Cards show the BrickLink number, so a part captured by hand is often typed with it. Name, image and
-- prices hang on the Rebrickable number: a manual part under its BrickLink number stayed without
-- them. part_number_from_bl() returns the Rebrickable number when the typed one is not a known
-- Rebrickable part and the account's own or the shared mapping names exactly one; else it is kept.
CREATE FUNCTION part_number_from_bl(p_user integer, p_number text) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM rb_parts WHERE part_num = p_number)
      OR EXISTS (SELECT 1 FROM part_catalog WHERE part_number = p_number AND part_name IS NOT NULL)
    THEN p_number
    ELSE COALESCE(
      (SELECT min(rb_id) FROM bl_mapping_custom
        WHERE user_id = p_user AND type = 'part' AND bl_id = p_number HAVING count(DISTINCT rb_id) = 1),
      (SELECT min(rb_id) FROM bl_mapping
        WHERE type = 'part' AND bl_id = p_number HAVING count(DISTINCT rb_id) = 1),
      p_number)
  END
$$;

-- Manual parts captured so far: renumbered with their acquisitions. Skipped where the account
-- already holds the part under the Rebrickable number, so no two rows or acquisitions collide.
CREATE TEMP TABLE renumbered ON COMMIT DROP AS
  SELECT t.id, t.user_id, t.color_id, t.part_number AS old_number,
         part_number_from_bl(t.user_id, t.part_number) AS new_number
    FROM parts t
   WHERE t.source = 'manual' AND t.set_number IS NULL;

DELETE FROM renumbered r
 WHERE r.new_number = r.old_number
    OR EXISTS (SELECT 1 FROM parts x WHERE x.user_id = r.user_id AND x.set_number IS NULL
                 AND x.part_number = r.new_number AND x.color_id = r.color_id)
    OR EXISTS (SELECT 1 FROM part_acquisitions a WHERE a.user_id = r.user_id
                 AND a.part_number = r.new_number AND a.color_id = r.color_id);

UPDATE part_acquisitions a SET part_number = r.new_number
  FROM renumbered r
 WHERE a.user_id = r.user_id AND a.part_number = r.old_number AND a.color_id = r.color_id;

UPDATE parts t SET part_number = r.new_number FROM renumbered r WHERE t.id = r.id;
