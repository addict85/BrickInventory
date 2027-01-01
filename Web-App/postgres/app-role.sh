#!/bin/sh
# Roles without superuser rights: the migration role owns database, schema and
# every object; the runtime role of app only reads and writes rows, the jobs role
# likewise and may name the account of a job (assert_account), the system role too
# but past row security; the jobs service works across accounts as the jobs system role, by named
# policies instead of BYPASSRLS. A break-in into the app can then neither
# alter or drop tables nor reach COPY … PROGRAM.
# Runs as superuser when a database is created (docker-entrypoint-initdb.d), before
# the migrations (service db-roles) and after them (service db-grants); repeatable.
# This script reads the passwords and checks them; the roles and grants themselves are SQL in
# app-role.sql beside it, where grants to these roles belong (not in migrations: pg_dump leaves
# them out of db/base.sql).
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

# The roles and grants themselves: app-role.sql next to this script (or /app-role.sql in the database image,
# whose initdb folder would run every .sql file on its own, without the variables below).
SQL_FILE=""
for candidate in "$(dirname "$0")/app-role.sql" /app-role.sql; do
  if [ -f "$candidate" ]; then SQL_FILE="$candidate"; break; fi
done
[ -n "$SQL_FILE" ] || { echo "[app-role] app-role.sql not found next to $0 or at /app-role.sql." >&2; exit 1; }

# Command line options beat ALTER DATABASE … SET; role=none undoes a slipped-in
# `SET role` that would make the session the migration role.
# The settings come first and in the same session: app-role.sql is plain SQL and reads them there.
PGOPTIONS='-c search_path=pg_catalog,pg_temp -c role=none -c default_transaction_read_only=off' \
psql -v ON_ERROR_STOP=1 -v sql_file="$SQL_FILE" -q -X \
  --username "${PGUSER:-${POSTGRES_USER:-brickinventory}}" \
  --dbname "${PGDATABASE:-${POSTGRES_DB:-brickinventory}}" \
  -f - <<'PSQL'
\getenv app_role DB_APP_USER
\getenv app_password DB_APP_PASSWORD
\getenv mig_role DB_MIGRATION_USER
\getenv mig_password DB_MIGRATION_PASSWORD
\getenv read_role DB_LESEN_USER
\getenv read_password PGWEB_DB_PASSWORD
\getenv sys_role DB_SYSTEM_USER
\getenv sys_password DB_SYSTEM_PASSWORD
\getenv web_role DB_SYSTEM_WEB_USER
\getenv web_password DB_SYSTEM_WEB_PASSWORD
\getenv sysjobs_role DB_SYSTEM_JOBS_USER
\getenv sysjobs_password DB_SYSTEM_JOBS_PASSWORD
\getenv jobs_role DB_JOBS_USER
\getenv jobs_password DB_JOBS_PASSWORD
SELECT pg_catalog.set_config('brickinventory.app_role', :'app_role', false) AS r,
       pg_catalog.set_config('brickinventory.app_password', :'app_password', false) AS p,
       pg_catalog.set_config('brickinventory.mig_role', :'mig_role', false) AS mr,
       pg_catalog.set_config('brickinventory.mig_password', :'mig_password', false) AS mp,
       pg_catalog.set_config('brickinventory.read_role', :'read_role', false) AS lr,
       pg_catalog.set_config('brickinventory.read_password', :'read_password', false) AS lp,
       pg_catalog.set_config('brickinventory.sys_role', :'sys_role', false) AS sr,
       pg_catalog.set_config('brickinventory.sys_password', :'sys_password', false) AS sp,
       pg_catalog.set_config('brickinventory.web_role', :'web_role', false) AS wr,
       pg_catalog.set_config('brickinventory.web_password', :'web_password', false) AS wp,
       pg_catalog.set_config('brickinventory.sysjobs_role', :'sysjobs_role', false) AS sjr,
       pg_catalog.set_config('brickinventory.sysjobs_password', :'sysjobs_password', false) AS sjp,
       pg_catalog.set_config('brickinventory.jobs_role', :'jobs_role', false) AS jr,
       pg_catalog.set_config('brickinventory.jobs_password', :'jobs_password', false) AS jp \gset
\i :sql_file
PSQL
echo "[app-role] ${DB_MIGRATION_USER} owns the database, ${DB_APP_USER} only reads and writes rows, ${DB_JOBS_USER} likewise and names the account of a job, ${DB_SYSTEM_USER} likewise across all accounts, ${DB_SYSTEM_JOBS_USER} across the accounts of JOBS_TABLES by named policies, ${DB_SYSTEM_WEB_USER} no table with row security, every account only through the owner's functions, ${DB_LESEN_USER} only reads the allowlist."
