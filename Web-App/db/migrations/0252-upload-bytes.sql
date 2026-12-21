-- The upload quota read every file of every account folder on each upload. Each row that owns a file now
-- carries its size, written in the same transaction as the row: an account's share is one indexed sum, and
-- a delete gives the bytes back with the row. NULL until measured; rows from before this migration are
-- measured from the disk by the hourly cleanup (measureUploads, measurePdfs).
ALTER TABLE instructions ADD COLUMN file_bytes bigint CONSTRAINT instructions_file_bytes_not_negative CHECK (file_bytes >= 0);
ALTER TABLE vouchers ADD COLUMN pdf_bytes bigint CONSTRAINT vouchers_pdf_bytes_not_negative CHECK (pdf_bytes >= 0);

-- The shared disk limit counts every account, the runtime role sees only its own rows: only the sum leaves.
-- A file several rows point to (a set moved in the household) counts once.
CREATE FUNCTION upload_bytes_total() RETURNS bigint
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT ((SELECT COALESCE(sum(u.file_bytes), 0)
             FROM (SELECT DISTINCT ON (i.local_path) i.file_bytes FROM public.instructions i
                    WHERE i.local_path LIKE '/data/uploads/%' AND i.file_bytes IS NOT NULL
                    ORDER BY i.local_path) u)
        + (SELECT COALESCE(sum(v.pdf_bytes), 0) FROM public.vouchers v))::bigint
$$;
