-- 0272's triggers joined the bought keys with the manual rows and left the way to the planner. Fresh manual rows
-- are unknown to its statistics until autovacuum comes by: it then expected one and compared every manual row
-- with every bought key, so a first import of 10,000 loose parts spent 12 s here, growing with the square.
-- Figures did the same. Each key now looks its row up through an index; OFFSET 0 keeps the planner from
-- turning that back into a join. Figures had no index by account and number, so they get one like the parts.
CREATE INDEX idx_minifigs_group ON minifigs (user_id, fig_number);

CREATE OR REPLACE FUNCTION part_entry_version_ins() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE parts p SET version = nextval('entry_version_seq')
    FROM (SELECT x.id FROM (SELECT DISTINCT user_id, part_number, color_id FROM neu) t
           CROSS JOIN LATERAL (SELECT r.id FROM parts r
             WHERE r.user_id = t.user_id AND r.part_number = t.part_number AND r.color_id = t.color_id
               AND r.source = 'manual' OFFSET 0) x) k
   WHERE p.id = k.id;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION part_entry_version_del() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE parts p SET version = nextval('entry_version_seq')
    FROM (SELECT x.id FROM (SELECT DISTINCT user_id, part_number, color_id FROM alt) t
           CROSS JOIN LATERAL (SELECT r.id FROM parts r
             WHERE r.user_id = t.user_id AND r.part_number = t.part_number AND r.color_id = t.color_id
               AND r.source = 'manual' OFFSET 0) x) k
   WHERE p.id = k.id;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION part_entry_version_upd() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE parts p SET version = nextval('entry_version_seq')
    FROM (SELECT x.id FROM (SELECT user_id, part_number, color_id FROM alt
                            UNION SELECT user_id, part_number, color_id FROM neu) t
           CROSS JOIN LATERAL (SELECT r.id FROM parts r
             WHERE r.user_id = t.user_id AND r.part_number = t.part_number AND r.color_id = t.color_id
               AND r.source = 'manual' OFFSET 0) x) k
   WHERE p.id = k.id;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION minifig_entry_version_ins() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE minifigs m SET version = nextval('entry_version_seq')
    FROM (SELECT x.id FROM (SELECT DISTINCT user_id, fig_number FROM neu) t
           CROSS JOIN LATERAL (SELECT r.id FROM minifigs r
             WHERE r.user_id = t.user_id AND r.fig_number = t.fig_number
               AND r.source = 'manual' OFFSET 0) x) k
   WHERE m.id = k.id;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION minifig_entry_version_del() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE minifigs m SET version = nextval('entry_version_seq')
    FROM (SELECT x.id FROM (SELECT DISTINCT user_id, fig_number FROM alt) t
           CROSS JOIN LATERAL (SELECT r.id FROM minifigs r
             WHERE r.user_id = t.user_id AND r.fig_number = t.fig_number
               AND r.source = 'manual' OFFSET 0) x) k
   WHERE m.id = k.id;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION minifig_entry_version_upd() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE minifigs m SET version = nextval('entry_version_seq')
    FROM (SELECT x.id FROM (SELECT user_id, fig_number FROM alt UNION SELECT user_id, fig_number FROM neu) t
           CROSS JOIN LATERAL (SELECT r.id FROM minifigs r
             WHERE r.user_id = t.user_id AND r.fig_number = t.fig_number
               AND r.source = 'manual' OFFSET 0) x) k
   WHERE m.id = k.id;
  RETURN NULL;
END $$;
