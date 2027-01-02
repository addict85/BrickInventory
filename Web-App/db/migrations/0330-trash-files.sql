-- A set in the trash keeps its own uploaded instructions: their rows stand in `rows` like the others, and `files`
-- names the files they own ([{path, bytes}], NULL without any). A column of its own, because both questions about
-- files (who still needs this one, how much does the account hold) would otherwise unpack every entry's rows.
ALTER TABLE trash ADD COLUMN files jsonb;

-- The bytes stay on the disk until the entry goes for good, so they count until then, as a deleted voucher's do.
CREATE OR REPLACE FUNCTION upload_bytes_own(p_uid integer) RETURNS bigint
  LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT ((SELECT COALESCE(sum(i.file_bytes), 0) FROM public.instructions i
            WHERE i.user_id = p_uid AND i.local_path LIKE '/data/uploads/' || p_uid || '/%')
        + (SELECT COALESCE(sum((f.value ->> 'bytes')::bigint), 0)
             FROM public.trash t, jsonb_array_elements(t.files) f
            WHERE t.user_id = p_uid AND f.value ->> 'path' LIKE '/data/uploads/' || p_uid || '/%')
        + (SELECT COALESCE(sum(v.pdf_bytes), 0) FROM public.vouchers v WHERE v.user_id = p_uid))::bigint
$$;

CREATE OR REPLACE FUNCTION upload_bytes_total() RETURNS bigint
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT ((SELECT COALESCE(sum(u.bytes), 0)
             FROM (SELECT DISTINCT ON (a.path) a.bytes
                     FROM (SELECT i.local_path AS path, i.file_bytes AS bytes FROM public.instructions i
                            WHERE i.local_path LIKE '/data/uploads/%'
                           UNION ALL
                           SELECT f.value ->> 'path', (f.value ->> 'bytes')::bigint
                             FROM public.trash t, jsonb_array_elements(t.files) f) a
                    WHERE a.bytes IS NOT NULL
                    ORDER BY a.path) u)
        + (SELECT COALESCE(sum(v.pdf_bytes), 0) FROM public.vouchers v))::bigint
$$;

-- Whether any account's instruction or trash entry still needs this file (a set moved in the household points to
-- the other account's folder). With the owner's rights: row security hides exactly the rows that count here, and
-- only yes or no leaves.
CREATE FUNCTION upload_file_used(p_path text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT EXISTS (SELECT 1 FROM public.instructions i WHERE i.local_path = p_path)
      OR EXISTS (SELECT 1 FROM public.trash t
                  WHERE t.files @> jsonb_build_array(jsonb_build_object('path', p_path)))
$$;
