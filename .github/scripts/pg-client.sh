#!/usr/bin/env bash
# pg_dump/psql in the major version of the CI's Postgres service (backup-restore-db): pg_dump
# refuses a newer server. The version is read from the service image, so there is one number.
set -euo pipefail
major=$(awk -F'image: postgres:' '/image: postgres:/ { split($2, a, /[^0-9]/); print a[1]; exit }' .github/workflows/web-ci.yml)
[ -n "$major" ] || { echo "::error::major version of the Postgres service not found"; exit 1; }
if ! pg_dump --version 2>/dev/null | grep -qE "\\) ${major}\\."; then
  sudo install -d /usr/share/postgresql-common/pgdg
  sudo curl -fsSL --retry 5 --retry-all-errors --retry-delay 5 \
    -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc
  echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt $(lsb_release -cs)-pgdg main" \
    | sudo tee /etc/apt/sources.list.d/pgdg.list >/dev/null
  sudo apt-get -o Acquire::Retries=5 update -qq
  sudo apt-get -o Acquire::Retries=5 install -y -qq "postgresql-client-${major}"
fi
# Otherwise the runner's older /usr/bin/pg_dump keeps winning.
export PATH="/usr/lib/postgresql/${major}/bin:$PATH"
echo "/usr/lib/postgresql/${major}/bin" >> "${GITHUB_PATH:-/dev/null}"
pg_dump --version | grep -qE "\\) ${major}\\." || { echo "::error::pg_dump is not version ${major}"; exit 1; }
