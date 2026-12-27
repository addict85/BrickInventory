-- Voucher PDFs lie on the same disk as uploaded instructions but did not count towards the account's quota.
-- One sum over both, with the caller's rights: row security lets the runtime role see its own account only.
-- Instructions: the account's own upload folder, since a moved set's row may point into another account's.
CREATE FUNCTION upload_bytes_own(p_uid integer) RETURNS bigint
  LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT ((SELECT COALESCE(sum(i.file_bytes), 0) FROM public.instructions i
            WHERE i.user_id = p_uid AND i.local_path LIKE '/data/uploads/' || p_uid || '/%')
        + (SELECT COALESCE(sum(v.pdf_bytes), 0) FROM public.vouchers v WHERE v.user_id = p_uid))::bigint
$$;
