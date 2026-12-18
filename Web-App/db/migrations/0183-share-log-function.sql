-- The web system role wrote share_access_log row by row; without BYPASSRLS (postgres/app-role.sh) it gets no
-- policy there at all and reaches the log only through this function: one share, one event, the log kept
-- short, the share's last opening stamped. Owner rights like the sign-in functions (0171).
CREATE FUNCTION share_log_access(share integer, ev text, cl text, keep integer) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  INSERT INTO public.share_access_log (share_id, event, client) VALUES (share, ev, cl);
  DELETE FROM public.share_access_log l
   WHERE l.share_id = share AND l.event = ev
     AND l.id NOT IN (SELECT k.id FROM public.share_access_log k WHERE k.share_id = share AND k.event = ev
                       ORDER BY k.occurred_at DESC, k.id DESC LIMIT keep);
  IF ev <> 'code_sent' THEN
    UPDATE public.shares SET last_opened_at = now() WHERE id = share;
  END IF;
END $$;

REVOKE ALL ON FUNCTION share_log_access(integer, text, text, integer) FROM PUBLIC;

-- Until the next app-role.sh run: the web system role (found by its comment, as in 0156) gets the function
-- and loses the table.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT ro.rolname FROM pg_roles ro
            WHERE NOT ro.rolsuper AND shobj_description(ro.oid, 'pg_authid') = 'BrickInventory: Web-Systemrolle' LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.share_log_access(integer, text, text, integer) TO %I', r.rolname);
    EXECUTE format('REVOKE ALL ON public.share_access_log FROM %I', r.rolname);
    EXECUTE format('REVOKE ALL ON SEQUENCE public.share_access_log_id_seq FROM %I', r.rolname);
  END LOOP;
END $$;
