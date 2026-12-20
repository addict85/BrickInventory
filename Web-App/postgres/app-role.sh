#!/bin/sh
# Roles without superuser rights: the migration role owns database, schema and
# every object; the runtime role of app only reads and writes rows, the jobs role
# likewise and may name the account of a job (assert_account), the system role too
# but past row security; the jobs service works across accounts as the jobs system role, by named
# policies instead of BYPASSRLS. A break-in into the app can then neither
# alter or drop tables nor reach COPY … PROGRAM.
# Runs as superuser when a database is created (docker-entrypoint-initdb.d), before
# the migrations (service db-roles) and after them (service db-grants); repeatable.
# Grants to these roles belong here, not in migrations: pg_dump leaves them out of db/base.sql.
#
# The migration role can create schemas, functions and database settings; none of
# them may act in this superuser session — hence the fixed search_path on connect,
# RESET ALL first and only functions from pg_catalog.
set -eu

# Docker secrets: X_FILE instead of X, so no password shows in `docker inspect`.
from_file() {
  eval "file=\${$1_FILE:-}"
  [ -n "$file" ] || return 0
  if eval "[ -n \"\${$1:-}\" ]"; then echo "[app-role] $1 and $1_FILE are both set - only one of them." >&2; exit 1; fi
  [ -r "$file" ] || { echo "[app-role] $1_FILE=$file is not readable - see scripts/ops/setup-secrets.sh." >&2; exit 1; }
  eval "$1=\$(cat \"\$file\")"
  export "$1"
}
from_file PGPASSWORD
from_file DB_APP_PASSWORD
from_file DB_MIGRATION_PASSWORD
from_file DB_SYSTEM_PASSWORD
from_file DB_SYSTEM_WEB_PASSWORD
from_file DB_SYSTEM_JOBS_PASSWORD
from_file DB_JOBS_PASSWORD
from_file PGWEB_DB_PASSWORD
: "${DB_APP_PASSWORD:?DB_APP_PASSWORD missing - sh scripts/ops/setup-secrets.sh, see UPGRADE.md}"
: "${DB_MIGRATION_PASSWORD:?DB_MIGRATION_PASSWORD missing - sh scripts/ops/setup-secrets.sh, see UPGRADE.md#migrationsrolle}"
: "${DB_SYSTEM_PASSWORD:?DB_SYSTEM_PASSWORD missing - sh scripts/ops/setup-secrets.sh, see UPGRADE.md#systemrolle}"
: "${DB_JOBS_PASSWORD:?DB_JOBS_PASSWORD missing - sh scripts/ops/setup-secrets.sh, see UPGRADE.md#jobsrolle}"
SU_PASSWORD="${PGPASSWORD:-${POSTGRES_PASSWORD:-}}"
if [ "$DB_APP_PASSWORD" = "$SU_PASSWORD" ]; then
  echo "[app-role] DB_APP_PASSWORD must differ from DB_PASSWORD." >&2
  exit 1
fi
if [ "$DB_MIGRATION_PASSWORD" = "$SU_PASSWORD" ] || [ "$DB_MIGRATION_PASSWORD" = "$DB_APP_PASSWORD" ]; then
  echo "[app-role] DB_MIGRATION_PASSWORD must differ from DB_PASSWORD and DB_APP_PASSWORD." >&2
  exit 1
fi
for other in "$SU_PASSWORD" "$DB_APP_PASSWORD" "$DB_MIGRATION_PASSWORD"; do
  if [ "$DB_SYSTEM_PASSWORD" = "$other" ]; then
    echo "[app-role] DB_SYSTEM_PASSWORD must differ from DB_PASSWORD, DB_APP_PASSWORD and DB_MIGRATION_PASSWORD." >&2
    exit 1
  fi
done
export DB_SYSTEM_WEB_PASSWORD="${DB_SYSTEM_WEB_PASSWORD:-}"
if [ -n "$DB_SYSTEM_WEB_PASSWORD" ]; then
  for other in "$SU_PASSWORD" "$DB_APP_PASSWORD" "$DB_MIGRATION_PASSWORD" "$DB_SYSTEM_PASSWORD"; do
    if [ "$DB_SYSTEM_WEB_PASSWORD" = "$other" ]; then
      echo "[app-role] DB_SYSTEM_WEB_PASSWORD must differ from DB_PASSWORD, DB_APP_PASSWORD, DB_MIGRATION_PASSWORD and DB_SYSTEM_PASSWORD." >&2
      exit 1
    fi
  done
fi
export DB_SYSTEM_JOBS_PASSWORD="${DB_SYSTEM_JOBS_PASSWORD:-}"
if [ -n "$DB_SYSTEM_JOBS_PASSWORD" ]; then
  for other in "$SU_PASSWORD" "$DB_APP_PASSWORD" "$DB_MIGRATION_PASSWORD" "$DB_SYSTEM_PASSWORD" "$DB_SYSTEM_WEB_PASSWORD" "$DB_JOBS_PASSWORD"; do
    if [ "$DB_SYSTEM_JOBS_PASSWORD" = "$other" ]; then
      echo "[app-role] DB_SYSTEM_JOBS_PASSWORD must differ from every other database password." >&2
      exit 1
    fi
  done
fi
for other in "$SU_PASSWORD" "$DB_APP_PASSWORD" "$DB_MIGRATION_PASSWORD" "$DB_SYSTEM_PASSWORD" "$DB_SYSTEM_WEB_PASSWORD"; do
  if [ "$DB_JOBS_PASSWORD" = "$other" ]; then
    echo "[app-role] DB_JOBS_PASSWORD must differ from DB_PASSWORD, DB_APP_PASSWORD, DB_MIGRATION_PASSWORD and both system passwords." >&2
    exit 1
  fi
done
export PGWEB_DB_PASSWORD="${PGWEB_DB_PASSWORD:-}"
if [ -n "$PGWEB_DB_PASSWORD" ]; then
  for other in "$SU_PASSWORD" "$DB_APP_PASSWORD" "$DB_MIGRATION_PASSWORD" "$DB_SYSTEM_PASSWORD" "$DB_SYSTEM_WEB_PASSWORD" "$DB_JOBS_PASSWORD"; do
    if [ "$PGWEB_DB_PASSWORD" = "$other" ]; then
      echo "[app-role] PGWEB_DB_PASSWORD must differ from DB_PASSWORD, DB_APP_PASSWORD, DB_MIGRATION_PASSWORD and DB_SYSTEM_PASSWORD." >&2
      exit 1
    fi
  done
fi
# The role names are stored in installed databases; brickinventory_lesen keeps its name.
export DB_APP_USER="${DB_APP_USER:-brickinventory_app}"
export DB_MIGRATION_USER="${DB_MIGRATION_USER:-brickinventory_migration}"
export DB_LESEN_USER="${DB_LESEN_USER:-brickinventory_lesen}"
export DB_SYSTEM_USER="${DB_SYSTEM_USER:-brickinventory_system}"
export DB_SYSTEM_WEB_USER="${DB_SYSTEM_WEB_USER:-brickinventory_system_web}"
export DB_SYSTEM_JOBS_USER="${DB_SYSTEM_JOBS_USER:-brickinventory_system_jobs}"
export DB_JOBS_USER="${DB_JOBS_USER:-brickinventory_jobs}"

# What the read role (pgweb) may read, per table: an allowlist. A new table or
# column stays unreadable until it is named here on purpose, so a new secret
# column is never released in passing. Not listed are e.g. password hashes,
# tokens, sessions, TOTP, setting values, voucher PIN.
export READ_COLUMNS='
account_links: main_user_id, sub_user_id, created_at
api_calls: day, api, account_id, count
api_cadence: api, next_at
app_logs: id, level, message, logged_at
jobs: id, type, user_id, dedupe_key, status, attempts, max_attempts, due_at, locked_by, error_message, created_at, updated_at, deadline_at, started_at, progress
job_pauses: type, until_at, reason, level
job_types: type
bl_mapping: type, rb_id, bl_id, fetched_at
catalog_cache: set_number, is_gear, bl_type, fetched_at
global_settings: key, updated_at
voucher_balance_throttle: id, last_checked_at, locked_until
household_former_links: main_user_id, sub_user_id, via_user_id, created_at
image_misses: cache_key, checked_at, reason
image_wanted: url, set_number, requested_at
import_status: user_id, status, total, done, current, results, error, started_at, updated_at, run_id
instructions: id, user_id, set_number, url, description, local_path, downloaded_at, file_bytes
run_state: key, value, updated_at
minifig_acquisitions: id, user_id, fig_number, quantity, unit_price, condition, created_at, currency, price_estimated, day
minifig_parts_cache: fig_number, data, fetched_at
minifig_price_cache: id, fig_number, condition, currency_code, avg_price, qty_avg_price, fetched_at, estimated, coverage
minifig_price_history: id, fig_number, condition, currency_code, avg_price, qty_avg_price, recorded_at, estimated, coverage
minifigs: id, user_id, set_number, fig_number, source, storage_id
minifigs_catalog: fig_number, fig_name, image_url, image_local, updated_at
trash: id, user_id, type, number, color_id, label, rows, deleted_at
part_acquisitions: id, user_id, part_number, color_id, quantity, unit_price, condition, created_at, currency, price_estimated, day
part_catalog: part_number, part_name, category_name, updated_at
part_color_catalog: part_number, color_id, color_name, color_hex, image_url, image_local, updated_at
part_price_cache: id, part_number, color_id, condition, currency_code, avg_price, qty_avg_price, fetched_at
part_price_history: id, part_number, color_id, condition, currency_code, avg_price, qty_avg_price, recorded_at
parts: id, user_id, set_number, part_number, color_id, source, storage_id, added_at
parts_catalog_pending: id, number
parts_summary: user_id, part_key, color_id, part_number, bl_part_number, part_name, color_name, color_hex, category_name, image_url, image_local, is_spare, total_quantity, in_sets, storage
parts_summary_state: user_id, built_version, built_at
parts_version_user: user_id, v
passkeys: id, user_id, sign_count, transports, name, created_at, last_used
price_alerts: user_id, set_number, condition, direction, threshold, currency_code, triggered, last_triggered_at, last_price, created_at
price_cache: id, set_number, condition, currency_code, min_price, avg_price, max_price, qty_avg_price, total_quantity, fetched_at
price_history: id, set_number, condition, currency_code, avg_price, qty_avg_price, min_price, max_price, recorded_at
rate_limit_attempts: key, count, first_at, last_at, ongoing, ongoing_since
rb_colors: id, name, rgb, is_trans, bl_color_id
rb_inventories: id, set_num, version
rb_inventory_minifigs: id, inventory_id, fig_num, quantity
rb_inventory_parts: id, inventory_id, part_num, color_id, quantity, is_spare, img_url
rb_part_categories: id, name
rb_parts: part_num, name, part_cat_id, part_img_url
rb_sets: set_num, name, year, theme_id, num_parts, set_img_url, source
rb_themes: id, name, parent_id
schema_migrations: name, applied_at, checksum
set_acquisitions: id, user_id, set_number, quantity, purchase_price, created_at, condition, currency, price_estimated, day
set_catalog: set_number, minifigs, image_url, image_local, brickset_id, updated_at
set_minifigs: set_number, fig_number, quantity, updated_at
set_minifigs_catalog: set_number, fig_number, fig_name, quantity, image_url, image_local, updated_at
set_parts_catalog: set_number, part_number, part_name, color_id, color_name, color_hex, category_name, image_url, image_local, is_spare, quantity, updated_at
set_parts: set_number, part_number, color_id, is_spare, quantity, updated_at
sets: id, user_id, set_number, added_at, updated_at, storage_id
shared_instructions: id, set_number, url, description, local_path, fetched_at
storage_locations: id, user_id, name, created_at
subsets_cache: set_number, data, fetched_at
user_settings: user_id, key, updated_at
users: id, username, email, first_name, last_name, is_admin, is_active, email_verified, token_expires, reset_token_expires, must_change_password, created_at, session_version
admin_log: id, occurred_at, admin_id, target_id, target_name, action, details
vouchers: id, user_id, amount, currency, pdf_path, created_at, updated_at, balance_checked_at, pdf_bytes
wanted: id, user_id, set_number, condition, created_at
exchange_rates: day, currency, per_eur
second_factor: user_id, active, created_at
shares: id, user_id, views, show_purchase_prices, language, created_at, expires_at, revoked_at, last_opened_at
share_access_log: id, share_id, occurred_at, event, client
'

# What the web system role reaches as tables: global settings, the login throttle, the admin log (read
# and append) and tables without an account (catalog, price and image stores, run state). Never a table
# with row security: accounts, sign-in, devices, household, settings of an account, jobs and the
# collection it reaches only through the owner's `sys_*` functions (migrations 0221–0225), sessions and the
# second factor through those of 0171, shares through those of 0220. The block below refuses a table with
# row security here. `rows` stands for SELECT, INSERT, UPDATE, DELETE; a table with INSERT also gets its
# own sequences.
export WEB_TABLES='
global_settings: rows
rate_limit_attempts: rows
admin_log: SELECT, INSERT
api_cadence: rows
api_calls: rows
app_logs: rows
barcode_sets: rows
bl_mapping: rows
catalog_cache: rows
exchange_rates: rows
image_misses: rows
image_wanted: rows
job_exclusive_locks: rows
job_pauses: rows
job_types: rows
minifig_parts_cache: rows
minifig_price_cache: rows
minifig_price_history: rows
minifigs_catalog: rows
part_catalog: rows
part_color_catalog: rows
part_price_cache: rows
part_price_history: rows
parts_catalog_pending: rows
price_cache: rows
price_history: rows
rb_colors: rows
rb_inventories: rows
rb_inventory_minifigs: rows
rb_inventory_parts: rows
rb_part_categories: rows
rb_parts: rows
rb_sets: rows
rb_themes: rows
run_state: rows
set_aliases: rows
set_catalog: rows
set_minifigs: rows
set_parts: rows
shared_instructions: rows
subsets_cache: rows
valuation_price_state: SELECT, UPDATE
set_minifigs_catalog: SELECT
set_parts_catalog: SELECT
'

# The tables with row security whose rows the jobs system role reaches across accounts, each by the policy
# `system_jobs`: cleanup, re-encryption, schedules, account deletion and the admin takeovers that run due. Its
# table privileges equal the system role's; a table missing here (a new one, or the sign-in challenges only the
# web process touches) keeps its row security for it, so a forgotten filter in a job reads no foreign rows there.
export JOBS_TABLES='
account_link_invites
account_links
admin_takeovers
api_budget
api_tokens
api_tokens_consumed
bl_mapping_custom
device_keys
household_former_links
idempotency
import_status
instructions
jobs
minifig_acquisitions
minifig_custom
minifigs
part_acquisitions
part_color_custom
part_custom
parts
parts_summary
parts_summary_state
parts_version_user
passkeys
pdf_tickets
price_alerts
qr_login_tokens
request_keys
request_proof_nonces
second_factor
second_factor_codes
set_acquisitions
set_import_journal
sets
share_access_log
share_codes
share_image_grants
share_sessions
shares
storage_locations
trash
user_settings
users
vouchers
wanted
'

# Command line options beat ALTER DATABASE … SET; role=none undoes a slipped-in
# `SET role` that would make the session the migration role.
PGOPTIONS='-c search_path=pg_catalog,pg_temp -c role=none -c default_transaction_read_only=off' \
psql -v ON_ERROR_STOP=1 -q -X \
  --username "${PGUSER:-${POSTGRES_USER:-brickinventory}}" \
  --dbname "${PGDATABASE:-${POSTGRES_DB:-brickinventory}}" <<'SQL'
SET search_path = pg_catalog, pg_temp;
SET ROLE NONE;
\getenv app_role DB_APP_USER
\getenv app_password DB_APP_PASSWORD
\getenv mig_role DB_MIGRATION_USER
\getenv mig_password DB_MIGRATION_PASSWORD
\getenv read_role DB_LESEN_USER
\getenv read_password PGWEB_DB_PASSWORD
\getenv read_columns READ_COLUMNS
\getenv sys_role DB_SYSTEM_USER
\getenv sys_password DB_SYSTEM_PASSWORD
\getenv web_role DB_SYSTEM_WEB_USER
\getenv web_password DB_SYSTEM_WEB_PASSWORD
\getenv web_tables WEB_TABLES
\getenv sysjobs_role DB_SYSTEM_JOBS_USER
\getenv sysjobs_password DB_SYSTEM_JOBS_PASSWORD
\getenv jobs_tables JOBS_TABLES
\getenv jobs_role DB_JOBS_USER
\getenv jobs_password DB_JOBS_PASSWORD
SELECT pg_catalog.set_config('brickinventory.app_role', :'app_role', false) AS r,
       pg_catalog.set_config('brickinventory.app_password', :'app_password', false) AS p,
       pg_catalog.set_config('brickinventory.mig_role', :'mig_role', false) AS mr,
       pg_catalog.set_config('brickinventory.mig_password', :'mig_password', false) AS mp,
       pg_catalog.set_config('brickinventory.read_role', :'read_role', false) AS lr,
       pg_catalog.set_config('brickinventory.read_password', :'read_password', false) AS lp,
       pg_catalog.set_config('brickinventory.read_columns', :'read_columns', false) AS ls,
       pg_catalog.set_config('brickinventory.sys_role', :'sys_role', false) AS sr,
       pg_catalog.set_config('brickinventory.sys_password', :'sys_password', false) AS sp,
       pg_catalog.set_config('brickinventory.web_role', :'web_role', false) AS wr,
       pg_catalog.set_config('brickinventory.web_password', :'web_password', false) AS wp,
       pg_catalog.set_config('brickinventory.web_tables', :'web_tables', false) AS wt,
       pg_catalog.set_config('brickinventory.sysjobs_role', :'sysjobs_role', false) AS sjr,
       pg_catalog.set_config('brickinventory.sysjobs_password', :'sysjobs_password', false) AS sjp,
       pg_catalog.set_config('brickinventory.jobs_tables', :'jobs_tables', false) AS jt,
       pg_catalog.set_config('brickinventory.jobs_role', :'jobs_role', false) AS jr,
       pg_catalog.set_config('brickinventory.jobs_password', :'jobs_password', false) AS jp \gset
DO $$
DECLARE
  app_role text := pg_catalog.current_setting('brickinventory.app_role');
  mig_role text := pg_catalog.current_setting('brickinventory.mig_role');
  read_role text := pg_catalog.current_setting('brickinventory.read_role');
  sys_role text := pg_catalog.current_setting('brickinventory.sys_role');
  web_role text := pg_catalog.current_setting('brickinventory.web_role');
  jobs_role text := pg_catalog.current_setting('brickinventory.jobs_role');
  sysjobs_role text := pg_catalog.current_setting('brickinventory.sysjobs_role');
  sysjobs_pw text := pg_catalog.current_setting('brickinventory.sysjobs_password');
  jobs_list text[] := pg_catalog.regexp_split_to_array(pg_catalog.btrim(pg_catalog.current_setting('brickinventory.jobs_tables'), E' \n'), E'\\s+');
  web_pw text := pg_catalog.current_setting('brickinventory.web_password');
  read_pw text := pg_catalog.current_setting('brickinventory.read_password');
  read_list text := pg_catalog.current_setting('brickinventory.read_columns');
  web_list text := pg_catalog.current_setting('brickinventory.web_tables');
  writer text;
  cols text[];
  privs text;
  tbl oid;
  db text := pg_catalog.current_database();
  owner_oid oid;
  r record;
  s record;
  copy record;
  acct record;
  -- MAINTAIN (VACUUM/ANALYZE after the catalog import without ownership) only exists from 17 on.
  maintain text := CASE WHEN pg_catalog.current_setting('server_version_num')::int >= 170000 THEN ', MAINTAIN' ELSE '' END;
BEGIN
  IF NOT (SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname = current_user) THEN
    RAISE EXCEPTION 'app-role.sh must run as superuser, not as %', current_user;
  END IF;
  IF (SELECT pg_catalog.count(DISTINCT n) FROM pg_catalog.unnest(ARRAY[app_role, mig_role, read_role, sys_role, web_role, jobs_role, sysjobs_role, current_user::text]) n) <> 8 THEN
    RAISE EXCEPTION 'runtime role %, migration role %, read role %, system role %, web system role %, jobs role %, jobs system role % and superuser % must differ',
      app_role, mig_role, read_role, sys_role, web_role, jobs_role, sysjobs_role, current_user;
  END IF;
  -- Event triggers would fire with superuser rights at every ALTER … OWNER below.
  IF EXISTS (SELECT FROM pg_catalog.pg_event_trigger WHERE evtenabled <> 'D') THEN
    RAISE EXCEPTION 'active event triggers in %: check and disable them first', db;
  END IF;
  EXECUTE pg_catalog.format('ALTER DATABASE %I RESET ALL', db);

  -- No special rights, no own settings and member of no other role (not even the
  -- runtime role in the migration role). Only the system role passes row security:
  -- a role attribute, not a setting an injected query of the runtime role could set.
  FOR acct IN SELECT * FROM (VALUES (mig_role, pg_catalog.current_setting('brickinventory.mig_password'), 'NOBYPASSRLS'),
                                    (app_role, pg_catalog.current_setting('brickinventory.app_password'), 'NOBYPASSRLS'),
                                    (sys_role, pg_catalog.current_setting('brickinventory.sys_password'), 'BYPASSRLS'),
                                    (jobs_role, pg_catalog.current_setting('brickinventory.jobs_password'), 'NOBYPASSRLS'))
                             AS k(name, pw, rls) LOOP
    IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = acct.name) THEN
      EXECUTE pg_catalog.format('CREATE ROLE %I LOGIN', acct.name);
      RAISE NOTICE '[app-role] role % created', acct.name;
    END IF;
    EXECUTE pg_catalog.format('ALTER ROLE %I LOGIN PASSWORD %L NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION %s',
                   acct.name, acct.pw, acct.rls);
    EXECUTE pg_catalog.format('ALTER ROLE %I RESET ALL', acct.name);
    EXECUTE pg_catalog.format('ALTER ROLE %I IN DATABASE %I RESET ALL', acct.name, db);
    FOR r IN SELECT g.rolname FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_roles g ON g.oid = m.roleid
              WHERE m.member = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = acct.name) LOOP
      EXECUTE pg_catalog.format('REVOKE %I FROM %I', r.rolname, acct.name);
    END LOOP;
  END LOOP;
  -- Jobs system role: the system role's table privileges, but row security by the named policies below
  -- instead of BYPASSRLS (the jobs service parses foreign CSV, PDF and images). Without a password no login,
  -- like the web system role. Migration-time code finds it by the comment (db/migrate.ts, copies).
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = sysjobs_role) THEN
    EXECUTE pg_catalog.format('CREATE ROLE %I NOLOGIN', sysjobs_role);
    RAISE NOTICE '[app-role] role % created', sysjobs_role;
  END IF;
  EXECUTE pg_catalog.format('ALTER ROLE %I %s NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION NOBYPASSRLS',
                 sysjobs_role, CASE WHEN sysjobs_pw = '' THEN 'NOLOGIN PASSWORD NULL' ELSE pg_catalog.format('LOGIN PASSWORD %L', sysjobs_pw) END);
  EXECUTE pg_catalog.format('ALTER ROLE %I RESET ALL', sysjobs_role);
  EXECUTE pg_catalog.format('ALTER ROLE %I IN DATABASE %I RESET ALL', sysjobs_role, db);
  EXECUTE pg_catalog.format('COMMENT ON ROLE %I IS %L', sysjobs_role, 'BrickInventory: Jobs-Systemrolle');
  FOR r IN SELECT g.rolname FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_roles g ON g.oid = m.roleid
            WHERE m.member = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = sysjobs_role) LOOP
    EXECUTE pg_catalog.format('REVOKE %I FROM %I', r.rolname, sysjobs_role);
  END LOOP;

  -- The jobs role is the runtime role plus assert_account (below): every row privilege it has
  -- comes from the membership, so the two cannot drift apart.
  EXECUTE pg_catalog.format('GRANT %I TO %I', app_role, jobs_role);
  -- Migration 0150 finds it by this comment, like 0119 the web system role. Rights on rows only
  -- through the membership: whatever a migration granted it directly goes again.
  EXECUTE pg_catalog.format('COMMENT ON ROLE %I IS %L', jobs_role, 'BrickInventory: Jobs-Rolle');
  EXECUTE pg_catalog.format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', jobs_role);
  EXECUTE pg_catalog.format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', jobs_role);

  -- The migration role owns everything; what belonged to the runtime role or the
  -- superuser so far goes to it.
  SELECT oid INTO owner_oid FROM pg_catalog.pg_roles WHERE rolname = mig_role;
  EXECUTE pg_catalog.format('ALTER DATABASE %I OWNER TO %I', db, mig_role);
  IF (SELECT nspowner FROM pg_catalog.pg_namespace WHERE nspname = 'public') NOT IN (owner_oid, 'pg_database_owner'::pg_catalog.regrole) THEN
    EXECUTE pg_catalog.format('ALTER SCHEMA public OWNER TO %I', mig_role);
  END IF;

  -- What an extension brings (pg_trgm) stays with it; a column's sequence goes
  -- with its table.
  FOR r IN SELECT c.oid::pg_catalog.regclass AS name, c.relkind FROM pg_catalog.pg_class c
            WHERE c.relnamespace = 'public'::pg_catalog.regnamespace AND c.relowner <> owner_oid
              AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
              AND NOT EXISTS (SELECT FROM pg_catalog.pg_depend d WHERE d.classid = 'pg_catalog.pg_class'::pg_catalog.regclass
                                AND d.objid = c.oid AND d.deptype IN ('e', 'a', 'i')) LOOP
    EXECUTE pg_catalog.format('ALTER %s %s OWNER TO %I', CASE r.relkind WHEN 'S' THEN 'SEQUENCE' WHEN 'v' THEN 'VIEW'
                   WHEN 'm' THEN 'MATERIALIZED VIEW' WHEN 'f' THEN 'FOREIGN TABLE' ELSE 'TABLE' END, r.name, mig_role);
  END LOOP;
  FOR r IN SELECT p.oid::pg_catalog.regprocedure AS name, p.prokind FROM pg_catalog.pg_proc p
            WHERE p.pronamespace = 'public'::pg_catalog.regnamespace AND p.proowner <> owner_oid
              AND NOT EXISTS (SELECT FROM pg_catalog.pg_depend d WHERE d.classid = 'pg_catalog.pg_proc'::pg_catalog.regclass
                                AND d.objid = p.oid AND d.deptype = 'e') LOOP
    EXECUTE pg_catalog.format('ALTER %s %s OWNER TO %I', CASE r.prokind WHEN 'p' THEN 'PROCEDURE' WHEN 'a' THEN 'AGGREGATE'
                   ELSE 'FUNCTION' END, r.name, mig_role);
  END LOOP;
  FOR r IN SELECT t.oid::pg_catalog.regtype AS name, t.typtype FROM pg_catalog.pg_type t
            WHERE t.typnamespace = 'public'::pg_catalog.regnamespace AND t.typowner <> owner_oid
              AND (t.typtype IN ('e', 'd', 'r')
                   OR (t.typtype = 'c' AND (SELECT relkind FROM pg_catalog.pg_class WHERE oid = t.typrelid) = 'c'))
              AND NOT EXISTS (SELECT FROM pg_catalog.pg_depend d WHERE d.classid = 'pg_catalog.pg_type'::pg_catalog.regclass
                                AND d.objid = t.oid AND d.deptype = 'e') LOOP
    EXECUTE pg_catalog.format('ALTER %s %s OWNER TO %I', CASE r.typtype WHEN 'd' THEN 'DOMAIN' ELSE 'TYPE' END, r.name, mig_role);
  END LOOP;
  -- The migration service creates and removes the copies before migrations; the
  -- runtime role re-encrypts them and deletes removed accounts from them.
  FOR r IN SELECT n.oid, n.nspname FROM pg_catalog.pg_namespace n
            WHERE n.nspname OPERATOR(pg_catalog.~) '^(pre|vor)_migration_[0-9]+$' LOOP
    EXECUTE pg_catalog.format('ALTER SCHEMA %I OWNER TO %I', r.nspname, mig_role);
    FOR copy IN SELECT c.oid::pg_catalog.regclass AS name FROM pg_catalog.pg_class c
              WHERE c.relnamespace = r.oid AND c.relkind = 'r' AND c.relowner <> owner_oid LOOP
      EXECUTE pg_catalog.format('ALTER TABLE %s OWNER TO %I', copy.name, mig_role);
    END LOOP;
    FOREACH writer IN ARRAY ARRAY[app_role, sys_role, sysjobs_role] LOOP
      EXECUTE pg_catalog.format('GRANT USAGE ON SCHEMA %I TO %I', r.nspname, writer);
      EXECUTE pg_catalog.format('REVOKE ALL ON ALL TABLES IN SCHEMA %I FROM %I', r.nspname, writer);
      EXECUTE pg_catalog.format('GRANT SELECT, UPDATE, DELETE ON ALL TABLES IN SCHEMA %I TO %I', r.nspname, writer);
    END LOOP;
  END LOOP;

  -- Runtime and system role: read and write rows, advance sequences; no CREATE in database
  -- and schema. First everything away, then exactly this: nothing stays from the time as owner.
  -- Temporary tables (shadows of the catalog import) only for the jobs process: the web runtime
  -- role cannot lay one in the way of the account proof (migration 0150).
  EXECUTE pg_catalog.format('REVOKE ALL ON DATABASE %I FROM %I', db, jobs_role);
  EXECUTE pg_catalog.format('GRANT CONNECT, TEMPORARY ON DATABASE %I TO %I', db, jobs_role);
  FOREACH writer IN ARRAY ARRAY[app_role, sys_role, sysjobs_role] LOOP
    EXECUTE pg_catalog.format('REVOKE ALL ON DATABASE %I FROM %I', db, writer);
    EXECUTE pg_catalog.format('GRANT CONNECT%s ON DATABASE %I TO %I',
                   CASE WHEN writer = app_role THEN '' ELSE ', TEMPORARY' END, db, writer);
    EXECUTE pg_catalog.format('REVOKE ALL ON SCHEMA public FROM %I', writer);
    EXECUTE pg_catalog.format('GRANT USAGE ON SCHEMA public TO %I', writer);
    EXECUTE pg_catalog.format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', writer);
    EXECUTE pg_catalog.format('GRANT SELECT, INSERT, UPDATE, DELETE%s ON ALL TABLES IN SCHEMA public TO %I', maintain, writer);
    EXECUTE pg_catalog.format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', writer);
    EXECUTE pg_catalog.format('GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO %I', writer);
    -- The same holds for whatever the migration role creates later (migrations,
    -- copies, restore) without another run; without IN SCHEMA, so new
    -- pre_migration_* schemas (formerly vor_migration_*) are covered too.
    EXECUTE pg_catalog.format('ALTER DEFAULT PRIVILEGES FOR ROLE %I REVOKE ALL ON TABLES FROM %I', mig_role, writer);
    EXECUTE pg_catalog.format('ALTER DEFAULT PRIVILEGES FOR ROLE %I GRANT SELECT, INSERT, UPDATE, DELETE%s ON TABLES TO %I',
                   mig_role, maintain, writer);
    EXECUTE pg_catalog.format('ALTER DEFAULT PRIVILEGES FOR ROLE %I GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO %I', mig_role, writer);
    EXECUTE pg_catalog.format('ALTER DEFAULT PRIVILEGES FOR ROLE %I GRANT USAGE ON SCHEMAS TO %I', mig_role, writer);
  END LOOP;

  -- Password hashes and sessions are read by the system role alone (sign-in, session
  -- store), so are addresses and mail links: an injected query of the runtime role
  -- reaches none of them. Copies before migrations have no policy: visible only to
  -- the system role and the owner.
  IF pg_catalog.to_regclass('public.users') IS NOT NULL THEN
    EXECUTE pg_catalog.format('REVOKE SELECT ON public.users FROM %I', app_role);
    EXECUTE (SELECT pg_catalog.format('REVOKE SELECT (%s) ON public.users FROM %I',
                    pg_catalog.string_agg(pg_catalog.quote_ident(a.attname::text), ', ' ORDER BY a.attnum), app_role)
               FROM pg_catalog.pg_attribute a WHERE a.attrelid = 'public.users'::pg_catalog.regclass
                AND a.attnum > 0 AND NOT a.attisdropped);
    EXECUTE (SELECT pg_catalog.format('GRANT SELECT (%s) ON public.users TO %I',
                    pg_catalog.string_agg(pg_catalog.quote_ident(a.attname::text), ', ' ORDER BY a.attnum), app_role)
               FROM pg_catalog.pg_attribute a WHERE a.attrelid = 'public.users'::pg_catalog.regclass
                AND a.attnum > 0 AND NOT a.attisdropped
                AND NOT a.attname::text OPERATOR(pg_catalog.=) ANY (ARRAY['password_hash', 'email',
                  'verification_token', 'token_expires', 'reset_token', 'reset_token_expires',
                  'new_email', 'new_email_token', 'new_email_until',
                  'email_revert_token', 'email_revert_until', 'email_revert_to']));
  END IF;
  -- Sessions only through the functions of migration 0171, for both system roles too: one hash or
  -- one account per call, never the table.
  IF pg_catalog.to_regclass('public.user_sessions') IS NOT NULL THEN
    EXECUTE pg_catalog.format('REVOKE ALL ON public.user_sessions FROM %I, %I, %I', app_role, sys_role, sysjobs_role);
  END IF;
  -- What decides about access is written by the system role alone: in users the
  -- runtime role only changes first and last name, global settings it only reads;
  -- the admin log only takes appends, cleanup goes through the function with a fixed deadline.
  IF pg_catalog.to_regclass('public.users') IS NOT NULL THEN
    EXECUTE pg_catalog.format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.users FROM %I', app_role);
    EXECUTE pg_catalog.format('GRANT UPDATE (first_name, last_name) ON public.users TO %I', app_role);
  END IF;
  IF pg_catalog.to_regclass('public.global_settings') IS NOT NULL THEN
    EXECUTE pg_catalog.format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.global_settings FROM %I', app_role);
  END IF;
  IF pg_catalog.to_regclass('public.admin_log') IS NOT NULL THEN
    EXECUTE pg_catalog.format('REVOKE UPDATE, DELETE, TRUNCATE ON public.admin_log FROM %I, %I, %I', app_role, sys_role, sysjobs_role);
  END IF;
  IF pg_catalog.to_regprocedure('public.admin_log_cleanup()') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.admin_log_cleanup() FROM PUBLIC';
    EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION public.admin_log_cleanup() FROM %I', app_role);
    EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION public.admin_log_cleanup() TO %I, %I', sys_role, sysjobs_role);
  END IF;
  -- New-device notices (migration 0151): only the owner's triggers and functions write them, so the
  -- web process can neither hold a notice back nor make a device known. The jobs service reads the
  -- notices and marks them sent.
  IF pg_catalog.to_regclass('public.known_devices') IS NOT NULL THEN
    EXECUTE pg_catalog.format('REVOKE ALL ON public.known_devices FROM %I, %I, %I', app_role, sys_role, sysjobs_role);
  END IF;
  IF pg_catalog.to_regclass('public.sign_in_notices') IS NOT NULL THEN
    EXECUTE pg_catalog.format('REVOKE ALL ON public.sign_in_notices FROM %I, %I, %I', app_role, sys_role, sysjobs_role);
    EXECUTE pg_catalog.format('GRANT SELECT, UPDATE (sent_at) ON public.sign_in_notices TO %I, %I', sys_role, sysjobs_role);
  END IF;
  FOR r IN SELECT c.oid::pg_catalog.regclass AS name FROM pg_catalog.pg_class c
             JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname OPERATOR(pg_catalog.~) '^(pre|vor)_migration_[0-9]+$' AND c.relkind = 'r' LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', r.name);
  END LOOP;

  -- Web system role: across accounts, but only on WEB_TABLES and without BYPASSRLS (policies below).
  -- Migrations 0119/0120/0145 find it by this comment and its CONNECT. Without a password
  -- it has no login, like the read role: whoever runs web and jobs in one process needs none.
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = web_role) THEN
    EXECUTE pg_catalog.format('CREATE ROLE %I NOLOGIN', web_role);
    RAISE NOTICE '[app-role] role % created', web_role;
  END IF;
  EXECUTE pg_catalog.format('ALTER ROLE %I %s NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION NOBYPASSRLS',
                 web_role, CASE WHEN web_pw = '' THEN 'NOLOGIN PASSWORD NULL' ELSE pg_catalog.format('LOGIN PASSWORD %L', web_pw) END);
  EXECUTE pg_catalog.format('ALTER ROLE %I RESET ALL', web_role);
  EXECUTE pg_catalog.format('ALTER ROLE %I IN DATABASE %I RESET ALL', web_role, db);
  EXECUTE pg_catalog.format('COMMENT ON ROLE %I IS %L', web_role, 'BrickInventory: Web-Systemrolle');
  FOR r IN SELECT g.rolname FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_roles g ON g.oid = m.roleid
            WHERE m.member = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = web_role) LOOP
    EXECUTE pg_catalog.format('REVOKE %I FROM %I', r.rolname, web_role);
  END LOOP;
  EXECUTE pg_catalog.format('REVOKE ALL ON DATABASE %I FROM %I', db, web_role);
  EXECUTE pg_catalog.format('GRANT CONNECT ON DATABASE %I TO %I', db, web_role);
  EXECUTE pg_catalog.format('GRANT USAGE ON SCHEMA public TO %I', web_role);
  EXECUTE pg_catalog.format('ALTER DEFAULT PRIVILEGES FOR ROLE %I REVOKE ALL ON TABLES FROM %I', mig_role, web_role);
  EXECUTE pg_catalog.format('ALTER DEFAULT PRIVILEGES FOR ROLE %I REVOKE ALL ON SEQUENCES FROM %I', mig_role, web_role);
  -- First everything away, then exactly the list: a grant a migration gave on its own
  -- would be missing from a database created from db/base.sql.
  EXECUTE pg_catalog.format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', web_role);
  EXECUTE pg_catalog.format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', web_role);
  -- A table missing here is not created yet (a new database before the migrations, an
  -- older one under its former name); the run after the migrations grants it.
  FOR r IN SELECT pg_catalog.btrim(pg_catalog.split_part(z, ':', 1)) AS table_name,
                  pg_catalog.btrim(pg_catalog.substr(z, pg_catalog.strpos(z, ':') + 1)) AS privs
             FROM pg_catalog.regexp_split_to_table(web_list, E'\n') AS z
            WHERE pg_catalog.strpos(z, ':') > 0 LOOP
    privs := CASE r.privs WHEN 'rows' THEN 'SELECT, INSERT, UPDATE, DELETE' ELSE r.privs END;
    IF privs OPERATOR(pg_catalog.!~) '^[A-Z]+( \([a-z_, ]+\))?(, [A-Z]+( \([a-z_, ]+\))?)*$' THEN
      RAISE EXCEPTION 'WEB_TABLES: unreadable privileges for %: %', r.table_name, r.privs;
    END IF;
    tbl := (SELECT c.oid FROM pg_catalog.pg_class c WHERE c.relnamespace = 'public'::pg_catalog.regnamespace
              AND c.relname = r.table_name AND c.relkind IN ('r', 'p', 'v', 'm'));
    CONTINUE WHEN tbl IS NULL;
    -- Named columns that do not exist yet: the same as a missing table.
    CONTINUE WHEN EXISTS (SELECT FROM pg_catalog.regexp_matches(privs, '\(([^)]*)\)', 'g') m,
                                      pg_catalog.unnest(pg_catalog.string_to_array(pg_catalog.replace(m[1], ' ', ''), ',')) col
                           WHERE NOT EXISTS (SELECT FROM pg_catalog.pg_attribute a WHERE a.attrelid = tbl
                                               AND a.attname::text = col AND a.attnum > 0 AND NOT a.attisdropped));
    EXECUTE pg_catalog.format('GRANT %s ON %s TO %I', privs, tbl::pg_catalog.regclass, web_role);
    CONTINUE WHEN privs OPERATOR(pg_catalog.!~) '(^|, )INSERT(,|$)';
    FOR s IN SELECT d.objid::pg_catalog.regclass AS name FROM pg_catalog.pg_depend d
               JOIN pg_catalog.pg_class q ON q.oid = d.objid
              WHERE d.classid = 'pg_catalog.pg_class'::pg_catalog.regclass AND d.refobjid = tbl
                AND d.deptype IN ('a', 'i') AND q.relkind = 'S' LOOP
      EXECUTE pg_catalog.format('GRANT USAGE ON SEQUENCE %s TO %I', s.name, web_role);
    END LOOP;
  END LOOP;
  -- No policy opens rows to the web system role any more: what it reaches across accounts goes through the
  -- owner's functions. Policies `system_web` from before migration 0221 go; a table with row security in
  -- WEB_TABLES is a mistake, not a reason to open it.
  FOR r IN SELECT p.polrelid::pg_catalog.regclass AS name FROM pg_catalog.pg_policy p WHERE p.polname = 'system_web' LOOP
    EXECUTE pg_catalog.format('DROP POLICY system_web ON %s', r.name);
  END LOOP;
  FOR r IN SELECT c.oid::pg_catalog.regclass AS name FROM pg_catalog.pg_class c
            WHERE c.relnamespace = 'public'::pg_catalog.regnamespace AND c.relkind IN ('r', 'p') AND c.relrowsecurity
              AND (pg_catalog.has_table_privilege(web_role, c.oid, 'SELECT, INSERT, UPDATE, DELETE')
                   OR pg_catalog.has_any_column_privilege(web_role, c.oid, 'SELECT, INSERT, UPDATE')) LOOP
    RAISE EXCEPTION 'WEB_TABLES: % has row security; the web system role reaches such a table only through a function', r.name;
  END LOOP;
  -- The owner's functions for the web process (0221–0225): one account, hash or job per call. The two other
  -- system roles read these tables anyway (BYPASSRLS, policies `system_jobs`); the runtime roles never call them.
  FOR r IN SELECT p.oid::pg_catalog.regprocedure AS name FROM pg_catalog.pg_proc p
            WHERE p.pronamespace = 'public'::pg_catalog.regnamespace AND p.proname OPERATOR(pg_catalog.~~) 'sys\_%' LOOP
    EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, %I, %I', r.name, app_role, jobs_role);
    EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION %s TO %I, %I, %I', r.name, web_role, sys_role, sysjobs_role);
  END LOOP;
  FOREACH writer IN ARRAY ARRAY['public.account_of_secret(text)', 'public.admin_proven(text)',
                                'public.qr_row(public.qr_login_tokens)', 'public.token_family_alive(integer, timestamptz)',
                                'public.household_down(integer)'] LOOP
    CONTINUE WHEN pg_catalog.to_regprocedure(writer) IS NULL;
    EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, %I, %I, %I, %I, %I',
                   writer, app_role, jobs_role, sys_role, web_role, sysjobs_role);
  END LOOP;
  -- Jobs system role: one policy `system_jobs` per table in JOBS_TABLES, and on every copy before migrations
  -- (re-encryption and emptying old copies run in the jobs service). Stale ones go first, as above.
  FOR r IN SELECT p.polrelid::pg_catalog.regclass AS name, c.relnamespace, c.relname FROM pg_catalog.pg_policy p
             JOIN pg_catalog.pg_class c ON c.oid = p.polrelid
            WHERE p.polname = 'system_jobs'
              AND (NOT (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = sysjobs_role) = ANY (p.polroles)
                   OR (c.relnamespace = 'public'::pg_catalog.regnamespace AND NOT c.relname::text = ANY (jobs_list))) LOOP
    EXECUTE pg_catalog.format('DROP POLICY system_jobs ON %s', r.name);
  END LOOP;
  FOR r IN SELECT c.oid::pg_catalog.regclass AS name FROM pg_catalog.pg_class c
             JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            WHERE c.relkind IN ('r', 'p') AND c.relrowsecurity
              AND ((n.nspname = 'public' AND c.relname::text = ANY (jobs_list))
                   OR n.nspname OPERATOR(pg_catalog.~) '^(pre|vor)_migration_[0-9]+$')
              AND NOT EXISTS (SELECT FROM pg_catalog.pg_policy p WHERE p.polrelid = c.oid AND p.polname = 'system_jobs') LOOP
    EXECUTE pg_catalog.format('CREATE POLICY system_jobs ON %s TO %I USING (true) WITH CHECK (true)', r.name, sysjobs_role);
  END LOOP;
  -- The guest flow writes the owner's share log only through this function (migration 0183).
  IF pg_catalog.to_regprocedure('public.share_log_access(integer, text, text, integer)') IS NOT NULL THEN
    EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION public.share_log_access(integer, text, text, integer) FROM PUBLIC, %I, %I, %I, %I',
                   app_role, jobs_role, sys_role, sysjobs_role);
    EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION public.share_log_access(integer, text, text, integer) TO %I', web_role);
  END IF;
  -- The guest's side of a share (migration 0220): one token, session hash or share per call, for the web system
  -- role (and the system role a combined process may fall back to); ending every share of an account also for the
  -- jobs system role, which runs due admin takeovers.
  FOREACH writer IN ARRAY ARRAY['public.share_by_token(text)', 'public.share_claim(integer, text)',
                                'public.share_code_put(integer, text, timestamptz)', 'public.share_code_attempt(integer)',
                                'public.share_code_drop(integer)', 'public.share_session_open(text, integer, text, text)',
                                'public.share_session_of(text)', 'public.share_session_touch(text)',
                                'public.share_session_close(text)', 'public.share_images_grant(integer, text[])',
                                'public.share_image_granted(integer, text)', 'public.share_end_all(integer)'] LOOP
    CONTINUE WHEN pg_catalog.to_regprocedure(writer) IS NULL;
    EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, %I, %I, %I', writer, app_role, jobs_role, sysjobs_role);
    EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION %s TO %I, %I', writer, web_role, sys_role);
  END LOOP;
  IF pg_catalog.to_regprocedure('public.share_end_all(integer)') IS NOT NULL THEN
    EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION public.share_end_all(integer) TO %I', sysjobs_role);
  END IF;
  -- Only the jobs role names an account without its secret; nobody calls the proof's writer
  -- directly. db/base.sql carries no REVOKE, so it stands here as well as in migration 0150.
  IF pg_catalog.to_regprocedure('public.assert_account(integer)') IS NOT NULL THEN
    EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION public.assert_account(integer) FROM PUBLIC, %I, %I, %I, %I',
                   app_role, sys_role, web_role, sysjobs_role);
    EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION public.assert_account(integer) TO %I', jobs_role);
  END IF;
  IF pg_catalog.to_regprocedure('public.account_proof_record(integer)') IS NOT NULL THEN
    EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION public.account_proof_record(integer) FROM PUBLIC, %I, %I, %I, %I, %I',
                   app_role, jobs_role, sys_role, web_role, sysjobs_role);
  END IF;
  IF pg_catalog.to_regprocedure('public.share_proof_record(integer, integer, text[])') IS NOT NULL THEN
    EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION public.share_proof_record(integer, integer, text[]) FROM PUBLIC, %I, %I, %I, %I, %I',
                   app_role, jobs_role, sys_role, web_role, sysjobs_role);
  END IF;
  -- The masked guest views (migration 0157) only for the runtime role, which serves the guests, and
  -- only for reading: the default privileges above would also hand out writes and the system role.
  IF pg_catalog.to_regnamespace('guest_read') IS NOT NULL THEN
    EXECUTE pg_catalog.format('ALTER SCHEMA guest_read OWNER TO %I', mig_role);
    EXECUTE pg_catalog.format('REVOKE ALL ON SCHEMA guest_read FROM PUBLIC, %I, %I, %I, %I, %I',
                   app_role, jobs_role, sys_role, web_role, sysjobs_role);
    EXECUTE pg_catalog.format('REVOKE ALL ON ALL TABLES IN SCHEMA guest_read FROM PUBLIC, %I, %I, %I, %I, %I',
                   app_role, jobs_role, sys_role, web_role, sysjobs_role);
    EXECUTE pg_catalog.format('GRANT USAGE ON SCHEMA guest_read TO %I', app_role);
    EXECUTE pg_catalog.format('GRANT SELECT ON ALL TABLES IN SCHEMA guest_read TO %I', app_role);
  END IF;
  -- db/base.sql carries no REVOKE FROM PUBLIC either: the device check and forgetting devices for both
  -- system roles, the cleanup for the jobs service, the trigger helpers for nobody.
  IF pg_catalog.to_regprocedure('public.confirm_known_device(text, text)') IS NOT NULL THEN
    EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION public.confirm_known_device(text, text) FROM PUBLIC, %I, %I',
                   app_role, jobs_role);
    EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION public.confirm_known_device(text, text) TO %I, %I, %I',
                   sys_role, web_role, sysjobs_role);
    EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION public.forget_known_devices(integer) FROM PUBLIC, %I, %I',
                   app_role, jobs_role);
    EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION public.forget_known_devices(integer) TO %I, %I, %I',
                   sys_role, web_role, sysjobs_role);
    EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION public.sign_in_cleanup() FROM PUBLIC, %I, %I, %I',
                   app_role, jobs_role, web_role);
    EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION public.sign_in_cleanup() TO %I, %I', sys_role, sysjobs_role);
    FOREACH writer IN ARRAY ARRAY['public.sign_in_first_device(integer, text)', 'public.sign_in_session_notice()',
                                  'public.sign_in_token_notice()', 'public.sign_in_token_renewal()',
                                  'public.sign_in_token_guard()'] LOOP
      EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, %I, %I, %I, %I, %I',
                     writer, app_role, jobs_role, sys_role, web_role, sysjobs_role);
    END LOOP;
  END IF;
  -- Session store, sessions of an account and the second factor before sign-in (migration 0171).
  FOREACH writer IN ARRAY ARRAY['public.session_read(text)', 'public.session_write(text, json, timestamptz)',
                                'public.session_extend(text, timestamptz)', 'public.session_remove(text)',
                                'public.session_prune()', 'public.account_sessions(integer)',
                                'public.account_sessions_end(integer, text)',
                                'public.account_sessions_cap(integer, text, integer)',
                                'public.account_sessions_end_versioned(integer, text, text, integer)',
                                'public.factor_active(integer)', 'public.factors_active(integer[])',
                                'public.factor_secret(integer)', 'public.factor_consume_step(integer, bigint)',
                                'public.factor_consume_code(integer, text)', 'public.factor_remove(integer)'] LOOP
    CONTINUE WHEN pg_catalog.to_regprocedure(writer) IS NULL;
    EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, %I, %I', writer, app_role, jobs_role);
    EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION %s TO %I, %I, %I', writer, sys_role, web_role, sysjobs_role);
  END LOOP;
  FOREACH writer IN ARRAY ARRAY['public.delete_account_from_backups(integer)', 'public.accounts_with_set(text)'] LOOP
    CONTINUE WHEN pg_catalog.to_regprocedure(writer) IS NULL;
    EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, %I', writer, app_role);
    EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION %s TO %I, %I, %I', writer, sys_role, web_role, sysjobs_role);
  END LOOP;

  -- Read role for pgweb: only SELECT on the allowlist above. BYPASSRLS, because
  -- pgweb sets no context and row security would otherwise hide every row of the
  -- account tables from it; what it reads is bounded by the allowlist.
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = read_role) THEN
    EXECUTE pg_catalog.format('CREATE ROLE %I NOLOGIN', read_role);
  END IF;
  EXECUTE pg_catalog.format('ALTER ROLE %I %s NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION BYPASSRLS NOINHERIT',
                 read_role, CASE WHEN read_pw = '' THEN 'NOLOGIN PASSWORD NULL' ELSE pg_catalog.format('LOGIN PASSWORD %L', read_pw) END);
  EXECUTE pg_catalog.format('ALTER ROLE %I RESET ALL', read_role);
  EXECUTE pg_catalog.format('ALTER ROLE %I SET default_transaction_read_only = on', read_role);
  FOR r IN SELECT g.rolname FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_roles g ON g.oid = m.roleid
            WHERE m.member = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = read_role) LOOP
    EXECUTE pg_catalog.format('REVOKE %I FROM %I', r.rolname, read_role);
  END LOOP;
  EXECUTE 'REVOKE CREATE ON SCHEMA public FROM PUBLIC';
  -- No temporary tables either; the runtime role has TEMP explicitly above.
  EXECUTE pg_catalog.format('REVOKE TEMPORARY ON DATABASE %I FROM PUBLIC', db);
  EXECUTE pg_catalog.format('GRANT CONNECT ON DATABASE %I TO %I', db, read_role);
  EXECUTE pg_catalog.format('GRANT USAGE ON SCHEMA public TO %I', read_role);
  EXECUTE pg_catalog.format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', read_role);
  EXECUTE pg_catalog.format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', read_role);
  -- Allowlist (READ_COLUMNS): only named columns of named tables. A column that does
  -- not exist is reported; a missing table is not, because this script runs before
  -- the migrations of a new database.
  FOR r IN SELECT pg_catalog.btrim(pg_catalog.split_part(z, ':', 1)) AS table_name,
                  pg_catalog.string_to_array(pg_catalog.regexp_replace(pg_catalog.split_part(z, ':', 2), '\s', '', 'g'), ',') AS names
             FROM pg_catalog.regexp_split_to_table(read_list, E'\n') AS z
            WHERE pg_catalog.strpos(z, ':') > 0 LOOP
    tbl := (SELECT c.oid FROM pg_catalog.pg_class c WHERE c.relnamespace = 'public'::pg_catalog.regnamespace
              AND c.relname = r.table_name AND c.relkind IN ('r', 'p', 'v', 'm'));
    CONTINUE WHEN tbl IS NULL;
    SELECT pg_catalog.array_agg(pg_catalog.quote_ident(a.attname::text) ORDER BY a.attnum) INTO cols
      FROM pg_catalog.pg_attribute a WHERE a.attrelid = tbl AND a.attnum > 0 AND NOT a.attisdropped AND a.attname::text = ANY (r.names);
    IF pg_catalog.cardinality(r.names) <> COALESCE(pg_catalog.cardinality(cols), 0) THEN
      RAISE NOTICE '[app-role] read role: % lacks one of the columns %', r.table_name, r.names;
    END IF;
    IF cols IS NOT NULL THEN
      EXECUTE pg_catalog.format('GRANT SELECT (%s) ON %s TO %I', pg_catalog.array_to_string(cols, ', '), tbl::pg_catalog.regclass, read_role);
    END IF;
  END LOOP;
END $$;
SQL
echo "[app-role] ${DB_MIGRATION_USER} owns the database, ${DB_APP_USER} only reads and writes rows, ${DB_JOBS_USER} likewise and names the account of a job, ${DB_SYSTEM_USER} likewise across all accounts, ${DB_SYSTEM_JOBS_USER} across the accounts of JOBS_TABLES by named policies, ${DB_SYSTEM_WEB_USER} no table with row security, every account only through the owner's functions, ${DB_LESEN_USER} only reads the allowlist."
