-- The job queue and three counters of the administration were open to the web system role through
-- `system_web USING (true)` on jobs, the number columns of sets, parts and minifigs, and parts_version_user.
-- The web process enqueues, schedules, cancels and counts through these functions; claiming, beating and
-- finishing stay with the jobs system role, which holds the table. Payloads leave only per kind or per job.

CREATE FUNCTION sys_job_add(p_type text, p_payload jsonb, p_uid integer, p_key text, p_max_attempts integer,
                            p_after_secs double precision, p_due timestamptz, p_progress jsonb) RETURNS text
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  INSERT INTO public.jobs (type, payload, user_id, dedupe_key, max_attempts, due_at, progress)
  VALUES (p_type, p_payload, p_uid, p_key, p_max_attempts, COALESCE(p_due, now() + make_interval(secs => p_after_secs)),
          p_progress)
  ON CONFLICT (dedupe_key) WHERE status = 'pending' DO NOTHING
  RETURNING id::text
$$;

-- An open job with the same key is rescheduled, not duplicated.
CREATE FUNCTION sys_job_resubmit(p_type text, p_key text, p_payload jsonb, p_due timestamptz, p_error text,
                                 p_max_attempts integer) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  INSERT INTO public.jobs (type, payload, dedupe_key, max_attempts, due_at, error_message)
  VALUES (p_type, p_payload, p_key, p_max_attempts, p_due, p_error)
  ON CONFLICT (dedupe_key) WHERE status = 'pending'
    DO UPDATE SET payload = EXCLUDED.payload, due_at = EXCLUDED.due_at, error_message = EXCLUDED.error_message,
                  updated_at = now()
$$;

CREATE FUNCTION sys_job_open_delete(p_key text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ DELETE FROM public.jobs j WHERE j.dedupe_key = p_key AND j.status = 'pending' $$;

CREATE FUNCTION sys_job_due_at(p_key text, p_due timestamptz) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  UPDATE public.jobs j SET due_at = p_due, updated_at = now() WHERE j.dedupe_key = p_key AND j.status = 'pending'
$$;

CREATE FUNCTION sys_job_pull_appointment(p_key text, p_secs double precision, p_payload jsonb) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  UPDATE public.jobs j SET due_at = LEAST(j.due_at, now() + make_interval(secs => p_secs)),
         payload = j.payload || p_payload, updated_at = now()
   WHERE j.dedupe_key = p_key AND j.status = 'pending';
  RETURN FOUND;
END $$;

-- Whatever was due later gets its turn by `p_due`.
CREATE FUNCTION sys_jobs_pull_appointments(p_kind text, p_due timestamptz) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  n integer;
BEGIN
  UPDATE public.jobs j SET due_at = p_due WHERE j.type = p_kind AND j.status = 'pending' AND j.due_at > now();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE FUNCTION sys_job_kind_due(p_kind text, p_key text) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  n integer;
BEGIN
  UPDATE public.jobs j SET due_at = now(), updated_at = now()
   WHERE j.type = p_kind AND j.status = 'pending' AND (p_key IS NULL OR j.dedupe_key = p_key);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE FUNCTION sys_job_kind_running(p_kind text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ SELECT EXISTS (SELECT 1 FROM public.jobs j WHERE j.type = p_kind AND j.status = 'running') $$;

CREATE FUNCTION sys_job_highest_counter(p_key text, p_field text) RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT COALESCE(max((j.payload->>p_field)::integer), 0) FROM public.jobs j
   WHERE j.dedupe_key = p_key AND j.status IN ('pending', 'running')
$$;

CREATE FUNCTION sys_job_kind_status(p_kind text) RETURNS TABLE (status text, n integer)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ SELECT j.status, count(*)::integer FROM public.jobs j WHERE j.type = p_kind GROUP BY j.status $$;

CREATE FUNCTION sys_jobs_waiting(p_kind text)
  RETURNS TABLE (payload jsonb, due_at timestamptz, error_message text, created_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT j.payload, j.due_at, j.error_message, j.created_at FROM public.jobs j
   WHERE j.type = p_kind AND j.status IN ('pending', 'running') ORDER BY j.due_at, j.id
$$;

CREATE FUNCTION sys_jobs_count(p_kind text) RETURNS TABLE (waiting integer, due integer)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT count(*)::integer, (count(*) FILTER (WHERE j.due_at <= now()))::integer FROM public.jobs j
   WHERE j.type = p_kind AND j.status IN ('pending', 'running')
$$;

-- Without payload and without account: what the monitor and the metrics show.
CREATE FUNCTION sys_job_list(p_status text[], p_kind text)
  RETURNS TABLE (id text, type text, status text, attempts integer, max_attempts integer, due_at timestamptz,
                 deadline_at timestamptz, started_at timestamptz, created_at timestamptz, updated_at timestamptz,
                 progress jsonb, error_message text, scheduled boolean, waiting boolean, set_number text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT j.id::text, j.type, j.status, j.attempts, j.max_attempts, j.due_at, j.deadline_at, j.started_at,
         j.created_at, j.updated_at, j.progress, j.error_message, COALESCE(j.dedupe_key LIKE 'plan:%', false),
         j.waiting, j.payload->>'set_number'
    FROM public.jobs j
   WHERE j.status = ANY (p_status) AND (p_kind IS NULL OR j.type = p_kind)
   ORDER BY CASE j.status WHEN 'running' THEN 0 WHEN 'pending' THEN 1 WHEN 'error' THEN 2 ELSE 3 END, j.due_at, j.id
   LIMIT 200
$$;

CREATE FUNCTION sys_jobs_last_per_kind(p_kinds text[])
  RETURNS TABLE (type text, status text, progress jsonb, error_message text, updated_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT DISTINCT ON (j.type) j.type, j.status, j.progress, j.error_message, j.updated_at FROM public.jobs j
   WHERE j.type = ANY (p_kinds)
   ORDER BY j.type, CASE j.status WHEN 'running' THEN 0 WHEN 'pending' THEN 2 ELSE 1 END, j.updated_at DESC
$$;

CREATE FUNCTION sys_jobs_count_by_kind_status() RETURNS TABLE (type text, status text, count integer)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT j.type, j.status, count(*)::integer FROM public.jobs j GROUP BY j.type, j.status ORDER BY j.type, j.status
$$;

-- The latest job of a key that belongs to no account (e.g. a set's instructions).
CREATE FUNCTION sys_job_shared(p_kind text, p_key text) RETURNS TABLE (status text, error_message text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT j.status, j.error_message FROM public.jobs j
   WHERE j.type = p_kind AND j.dedupe_key = p_key AND j.user_id IS NULL ORDER BY j.id DESC LIMIT 1
$$;

-- The next open job of a kind, for the administration's progress line.
CREATE FUNCTION sys_job_open_of_kind(p_kind text) RETURNS TABLE (status text, due_at timestamptz, progress jsonb)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT j.status, j.due_at, j.progress FROM public.jobs j
   WHERE j.type = p_kind AND j.status IN ('pending', 'running')
   ORDER BY j.status = 'running' DESC, j.due_at LIMIT 1
$$;

-- ── Administrator actions on the queue: each checks the administrator ────────────────────────────

-- A running one stops at its next sign of life.
CREATE FUNCTION sys_job_abort(p_proof text, p_id bigint)
  RETURNS TABLE (id text, type text, payload jsonb, user_id integer, dedupe_key text, status text, attempts integer,
                 max_attempts integer, locked_by text, error_message text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
#variable_conflict use_column
BEGIN
  PERFORM public.admin_proven(p_proof);
  RETURN QUERY
  UPDATE public.jobs j SET status = 'cancelled', deadline_at = NULL, updated_at = now(), waiting = false,
         error_message = COALESCE(j.error_message, 'cancelled')
   WHERE j.id = p_id AND j.status IN ('pending', 'running')
  RETURNING j.id::text, j.type, j.payload, j.user_id, j.dedupe_key, j.status, j.attempts, j.max_attempts, j.locked_by,
            j.error_message;
END $$;

CREATE FUNCTION sys_job_retry(p_proof text, p_id bigint) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  PERFORM public.admin_proven(p_proof);
  UPDATE public.jobs a SET status = 'pending', attempts = 0, error_message = NULL, due_at = now(), locked_by = NULL,
         waiting = false, updated_at = now()
   WHERE a.id = p_id AND a.status IN ('error', 'cancelled')
     AND NOT EXISTS (SELECT 1 FROM public.jobs o WHERE o.dedupe_key = a.dedupe_key AND o.status = 'pending');
  RETURN FOUND;
END $$;

-- A scheduled appointment stays.
CREATE FUNCTION sys_job_kind_empty(p_proof text, p_kind text) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  n integer;
BEGIN
  PERFORM public.admin_proven(p_proof);
  DELETE FROM public.jobs j WHERE j.type = p_kind AND j.status = 'pending'
     AND (j.dedupe_key IS NULL OR j.dedupe_key NOT LIKE 'plan:%');
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE FUNCTION sys_jobs_clean_completed() RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  n integer;
BEGIN
  DELETE FROM public.jobs j
   WHERE (j.status IN ('done', 'cancelled') AND j.updated_at < now() - interval '7 days')
      OR (j.status = 'error' AND j.updated_at < now() - interval '30 days');
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- ── Counters of the administration: numbers across accounts, never an account ──────────────────

CREATE FUNCTION sys_held_sets_without_instructions() RETURNS SETOF text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT DISTINCT s.set_number FROM public.sets s
   WHERE NOT EXISTS (SELECT 1 FROM public.shared_instructions si WHERE si.set_number = s.set_number)
   ORDER BY s.set_number
$$;

CREATE FUNCTION sys_held_bricklink_part_count() RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ SELECT count(DISTINCT p.part_number)::integer FROM public.parts p WHERE p.source <> 'manual' $$;

-- The EXISTS keeps the number at what the background run really fetches.
CREATE FUNCTION sys_held_minifig_images_open() RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT count(*)::integer FROM public.minifigs_catalog mc
   WHERE mc.image_url IS NOT NULL AND mc.image_local IS NULL
     AND EXISTS (SELECT 1 FROM public.minifigs m WHERE m.fig_number = mc.fig_number)
$$;

-- Every `sys_*` function: nobody but the system roles. Until the next app-role.sh run (db-grants) the web
-- and jobs system roles, found by their comments as in 0119 and 0220, and the system role of a combined
-- process (BYPASSRLS and the admin log, which the read role lacks) get them here, so a running process never
-- meets a gap; app-role.sh then also takes the tables away.
DO $$
DECLARE
  f regprocedure;
  r record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p
            WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'sys\_%' LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    FOR r IN SELECT ro.rolname FROM pg_roles ro
              WHERE NOT ro.rolsuper AND ro.rolname !~ '^pg_'
                AND ((ro.rolbypassrls AND has_table_privilege(ro.oid, 'public.admin_log', 'INSERT'))
                     OR shobj_description(ro.oid, 'pg_authid') IN ('BrickInventory: Web-Systemrolle',
                                                                   'BrickInventory: Jobs-Systemrolle')) LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', f, r.rolname);
    END LOOP;
  END LOOP;
END $$;

-- The web system role reaches no table with row security any more, only these functions: what 0119 and
-- later migrations granted it there (tables, columns, their sequences) goes now, not first with the next app-role.sh run.
DO $$
DECLARE
  r record;
  t regclass;
BEGIN
  FOR r IN SELECT ro.rolname FROM pg_roles ro
            WHERE NOT ro.rolsuper AND shobj_description(ro.oid, 'pg_authid') = 'BrickInventory: Web-Systemrolle' LOOP
    FOR t IN SELECT c.oid::regclass FROM pg_class c
              WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND c.relrowsecurity LOOP
      EXECUTE format('REVOKE ALL ON %s FROM %I', t, r.rolname);
    END LOOP;
    FOR t IN SELECT d.objid::regclass FROM pg_depend d
               JOIN pg_class q ON q.oid = d.objid AND q.relkind = 'S'
               JOIN pg_class c ON c.oid = d.refobjid AND c.relrowsecurity
              WHERE d.classid = 'pg_class'::regclass AND d.refclassid = 'pg_class'::regclass
                AND d.deptype IN ('a', 'i') AND c.relnamespace = 'public'::regnamespace LOOP
      EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM %I', t, r.rolname);
    END LOOP;
  END LOOP;
END $$;
