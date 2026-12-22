-- The catalog import loads a full copy of a catalog table next to it and swaps the two by renaming, inside one
-- transaction: readers see the old rows until COMMIT, and no DELETE plus INSERT … SELECT rewrites a million
-- rows twice. Creating, dropping and renaming need the owner; the import's system role reaches only these two
-- functions, and only for the catalog tables named here.

CREATE FUNCTION catalog_swap_check(p_table text) RETURNS regclass
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  target regclass;
BEGIN
  IF p_table IS NULL OR p_table NOT IN ('rb_colors', 'rb_part_categories', 'rb_parts', 'rb_inventories', 'rb_themes',
                                       'rb_inventory_minifigs', 'rb_inventory_parts') THEN
    RAISE EXCEPTION 'catalog swap: % is not a swappable catalog table', p_table;
  END IF;
  target := format('public.%I', p_table)::regclass;
  -- A foreign key or a view would keep pointing at the old table once it is renamed away and dropped.
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE confrelid = target AND contype = 'f') THEN
    RAISE EXCEPTION 'catalog swap: % is referenced by a foreign key', p_table;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_depend d JOIN pg_rewrite w ON w.oid = d.objid
              WHERE d.classid = 'pg_rewrite'::regclass AND d.refobjid = target AND w.ev_class <> target) THEN
    RAISE EXCEPTION 'catalog swap: a view depends on %', p_table;
  END IF;
  RETURN target;
END $$;

-- The copy takes the table's columns, defaults, checks, indexes and triggers, so a row is normalized and
-- checked while it is loaded, as it would be in the table itself. The caller may only load it.
CREATE FUNCTION catalog_swap_prepare(p_table text) RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  target regclass := public.catalog_swap_check(p_table);
  shadow text := p_table || '_import';
  tg record;
BEGIN
  EXECUTE format('DROP TABLE IF EXISTS public.%I', shadow);
  EXECUTE format('CREATE TABLE public.%I (LIKE public.%I INCLUDING ALL)', shadow, p_table);
  FOR tg IN SELECT pg_get_triggerdef(t.oid) AS def FROM pg_trigger t WHERE t.tgrelid = target AND NOT t.tgisinternal LOOP
    EXECUTE replace(tg.def, format(' ON public.%s ', p_table), format(' ON public.%s ', shadow));
  END LOOP;
  IF session_user <> (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = target) THEN
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.%I TO %I', shadow, session_user);
  END IF;
  RETURN shadow;
END $$;

-- Rights, row security, policies, sequence ownership and the names of constraints and indexes go over to the
-- copy before the old table is dropped, so the swapped table is the old one in everything but its rows.
CREATE FUNCTION catalog_swap_finish(p_table text) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  target regclass := public.catalog_swap_check(p_table);
  shadow regclass := format('public.%I', p_table || '_import')::regclass;
  owner_name name := (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = target);
  r record;
  renames text[] := '{}';
  stmt text;
BEGIN
  IF session_user <> owner_name THEN
    EXECUTE format('REVOKE ALL ON %s FROM %I', shadow, session_user);
  END IF;
  FOR r IN SELECT g.grantee, g.privilege_type FROM pg_class c, aclexplode(c.relacl) g
            WHERE c.oid = target AND g.grantee <> c.relowner LOOP
    EXECUTE format('GRANT %s ON %s TO %s', r.privilege_type, shadow,
                   CASE WHEN r.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(r.grantee)) END);
  END LOOP;

  IF (SELECT relrowsecurity FROM pg_class WHERE oid = target) THEN
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', shadow);
  END IF;
  IF (SELECT relforcerowsecurity FROM pg_class WHERE oid = target) THEN
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', shadow);
  END IF;
  FOR r IN SELECT * FROM pg_policies WHERE schemaname = 'public' AND tablename = p_table LOOP
    EXECUTE format('CREATE POLICY %I ON %s AS %s FOR %s TO %s%s%s', r.policyname, shadow, r.permissive, r.cmd,
                   (SELECT string_agg(CASE WHEN x = 'public' THEN 'PUBLIC' ELSE quote_ident(x) END, ', ')
                      FROM unnest(r.roles) x),
                   COALESCE(' USING (' || r.qual || ')', ''), COALESCE(' WITH CHECK (' || r.with_check || ')', ''));
  END LOOP;

  FOR r IN SELECT d.objid::regclass AS seq, a.attname FROM pg_depend d
             JOIN pg_class q ON q.oid = d.objid AND q.relkind = 'S'
             JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
            WHERE d.classid = 'pg_class'::regclass AND d.refobjid = target AND d.deptype = 'a' LOOP
    EXECUTE format('ALTER SEQUENCE %s OWNED BY %s.%I', r.seq, shadow, r.attname);
  END LOOP;

  FOR r IN SELECT o.conname AS old_name, n.conname AS new_name FROM pg_constraint o
             JOIN pg_constraint n ON n.conrelid = shadow AND n.contype = o.contype
                                 AND pg_get_constraintdef(n.oid) = pg_get_constraintdef(o.oid)
            WHERE o.conrelid = target AND o.conname <> n.conname LOOP
    renames := renames || format('ALTER TABLE public.%I RENAME CONSTRAINT %I TO %I', p_table, r.new_name, r.old_name);
  END LOOP;
  FOR r IN SELECT oi.relname AS old_name, ni.relname AS new_name FROM pg_index o
             JOIN pg_class oi ON oi.oid = o.indexrelid
             JOIN pg_index n ON n.indrelid = shadow
             JOIN pg_class ni ON ni.oid = n.indexrelid
            WHERE o.indrelid = target
              AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = o.indexrelid)
              AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = n.indexrelid)
              AND regexp_replace(pg_get_indexdef(o.indexrelid), '^CREATE (UNIQUE )?INDEX \S+ ON \S+ ', '\1')
                = regexp_replace(pg_get_indexdef(n.indexrelid), '^CREATE (UNIQUE )?INDEX \S+ ON \S+ ', '\1') LOOP
    renames := renames || format('ALTER INDEX public.%I RENAME TO %I', r.new_name, r.old_name);
  END LOOP;

  EXECUTE format('DROP TABLE %s', target);
  EXECUTE format('ALTER TABLE %s RENAME TO %I', shadow, p_table);
  FOREACH stmt IN ARRAY renames LOOP
    EXECUTE stmt;
  END LOOP;
END $$;

DO $$
DECLARE
  f regprocedure;
  r record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p
            WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'catalog\_swap\_%' LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    FOR r IN SELECT ro.rolname FROM pg_roles ro
              WHERE NOT ro.rolsuper AND ro.rolname !~ '^pg_'
                AND ((ro.rolbypassrls AND has_table_privilege(ro.oid, 'public.admin_log', 'INSERT')
                      AND shobj_description(ro.oid, 'pg_authid') IS DISTINCT FROM 'BrickInventory: Web-Systemrolle')
                     OR shobj_description(ro.oid, 'pg_authid') = 'BrickInventory: Jobs-Systemrolle') LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', f, r.rolname);
    END LOOP;
  END LOOP;
END $$;
