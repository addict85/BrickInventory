#!/bin/sh
# Moves an existing installation to separate migration and runtime roles
# (UPGRADE.md#migrationsrolle). Repeatable: every step leaves what already fits, and the
# last one checks the result.
#
#   sh scripts/ops/separate-roles.sh     (in the folder with compose.yaml, after the update)
set -eu

DB_NAME="${PGDATABASE:-brickinventory}"
SUPERUSER="${DB_SUPERUSER:-brickinventory}"
DB_APP_USER="${DB_APP_USER:-brickinventory_app}"
DB_MIGRATION_USER="${DB_MIGRATION_USER:-brickinventory_migration}"

if ! grep -q '^  migration:' compose.yaml 2>/dev/null; then
  echo "[roles] compose.yaml without a migration service (or wrong folder): update first, then call this." >&2
  exit 1
fi

echo "[roles] 1/4 password of the migration role (SECRETS_DIR, ./secrets/db_migration_password) …"
sh "$(dirname "$0")/setup-secrets.sh"

echo "[roles] 2/4 roles and ownership (db-roles service) …"
docker compose up -d postgres
docker compose run --rm db-roles

echo "[roles] 3/4 open migrations as migration role (migration service) …"
docker compose run --rm migration

echo "[roles] 4/4 check …"
# As superuser with a fixed search_path: the database belongs to another role.
result=$(docker compose exec -T -e PGOPTIONS='-c search_path=pg_catalog,pg_temp' postgres \
  psql -X -q -At -v ON_ERROR_STOP=1 -U "$SUPERUSER" -d "$DB_NAME" \
  -v mig="$DB_MIGRATION_USER" -v app="$DB_APP_USER" <<'SQL'
SELECT (SELECT count(*) FROM pg_catalog.pg_class c
         WHERE c.relnamespace = 'public'::pg_catalog.regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'S')
           AND c.relowner <> (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = :'mig')
           AND NOT EXISTS (SELECT FROM pg_catalog.pg_depend d WHERE d.objid = c.oid AND d.deptype IN ('e', 'a', 'i')))
       || ' ' || pg_catalog.has_schema_privilege(:'app', 'public', 'CREATE')
       || ' ' || pg_catalog.has_table_privilege(:'app', 'public.sets', 'INSERT')
       || ' ' || (SELECT pg_catalog.pg_get_userbyid(datdba) FROM pg_catalog.pg_database WHERE datname = pg_catalog.current_database());
SQL
)
if [ "$result" != "0 false true $DB_MIGRATION_USER" ]; then
  echo "[roles] check failed (foreign objects, CREATE of the runtime role, INSERT, owner): $result" >&2
  exit 1
fi
echo "[roles] $DB_MIGRATION_USER owns everything, $DB_APP_USER only writes rows."

docker compose up -d
echo "[roles] done."
