#!/bin/sh
# Creates SECRETS_DIR (./secrets): one file per secret, mounted by compose.yaml as a Docker secret.
# `docker inspect` shows environment variables to anyone with Docker access; files under
# /run/secrets/ it does not. UPGRADE.md#geheimnisse.
#
#   sh scripts/ops/setup-secrets.sh            (in the folder with compose.yaml)
#   PGWEB=ja sh scripts/ops/setup-secrets.sh   also a password for the reading role (yes works too)
#   DATA_KEY_SECRET=yes sh scripts/ops/setup-secrets.sh   the data key as a Docker secret too (below)
#
# Existing files stay. Missing ones come from an old .env (SESSION_SECRET, DB_PASSWORD,
# DB_APP_PASSWORD) or are generated. DB_PASSWORD of an existing database cannot be
# generated: without a value in .env the script then aborts.
set -eu

. "$(dirname "$0")/secrets-location.sh"
. "$(dirname "$0")/data-key-location.sh"
# The folders compose.yaml mounts (SECRETS_DIR, PG_DATA_DIR in .env).
FOLDER=$(secrets_dir)
PGDATA=$(setting PG_DATA_DIR PGDATEN_ORDNER ./pgdata18)
from_env() { env_file_value "$1"; }
# Hex from /dev/urandom: only [0-9a-f], so it also fits into a connection URL.
random_hex() { od -An -tx1 -N"$1" /dev/urandom | tr -d ' \n'; }

write_secret() {
  printf '%s' "$2" > "$FOLDER/$1.new"
  chmod 444 "$FOLDER/$1.new"
  mv "$FOLDER/$1.new" "$FOLDER/$1"
}

# name, variable in .env (or empty), bytes for a new value (0: do not generate)
set_up() {
  if [ -s "$FOLDER/$1" ]; then
    echo "[secrets] $1 present."
    return 0
  fi
  value=""
  [ -z "$2" ] || value=$(from_env "$2")
  if [ -n "$value" ]; then
    write_secret "$1" "$value"
    echo "[secrets] $1 taken over from $ENV_FILE ($2)."
  elif [ "$3" -gt 0 ]; then
    write_secret "$1" "$(random_hex "$3")"
    echo "[secrets] $1 newly generated."
  else
    write_secret "$1" ""
    echo "[secrets] $1 created empty."
  fi
}

umask 077
mkdir -p "$FOLDER"
chmod 700 "$FOLDER"

if [ ! -s "$FOLDER/db_password" ] && [ -z "$(from_env DB_PASSWORD)" ] && [ -d "$PGDATA" ]; then
  echo "[secrets] ERROR: $PGDATA already exists, but there is no DB_PASSWORD in $ENV_FILE." >&2
  echo "[secrets]   The superuser's password is stored in the database; a new one would not fit." >&2
  echo "[secrets]   Put the current value as DB_PASSWORD=… into $ENV_FILE and call again." >&2
  exit 1
fi

set_up session_secret SESSION_SECRET 48
set_up db_password DB_PASSWORD 24
set_up db_app_password DB_APP_PASSWORD 24
# db-roles sets the migration role's password on every run, so a newly generated one also
# fits an existing database (UPGRADE.md#migrationsrolle).
set_up db_migration_password "" 24
# Likewise the system role (BYPASSRLS) for app and jobs (UPGRADE.md#systemrolle).
set_up db_system_password "" 24
# And the web system role, which only reaches the access tables, for app (UPGRADE.md#systemrolle-web).
set_up db_system_web_password "" 24
# And the jobs role, the only one that may act for an account without its secret (UPGRADE.md#jobsrolle).
set_up db_jobs_password "" 24
# And the jobs system role: across accounts by named policies, without BYPASSRLS (UPGRADE.md#jobs-systemrolle).
set_up db_system_jobs_password "" 24
# db-roles sets the reading role's password on every run; empty means it does not log in
# at all. The file name dates from pgweb.
case "${PGWEB:-no}" in
  ja | yes)
    set_up pgweb_db_password "" 24
    echo "[secrets] reading role brickinventory_lesen: password in $FOLDER/pgweb_db_password (README, “Looking at the database”)."
    ;;
  *) [ -e "$FOLDER/pgweb_db_password" ] || set_up pgweb_db_password "" 0 ;;
esac

if [ "$(cat "$FOLDER/db_password")" = "$(cat "$FOLDER/db_app_password")" ]; then
  echo "[secrets] ERROR: db_password and db_app_password are equal; delete db_app_password and call again." >&2
  exit 1
fi
for other in db_password db_app_password; do
  if [ "$(cat "$FOLDER/db_migration_password")" = "$(cat "$FOLDER/$other")" ]; then
    echo "[secrets] ERROR: db_migration_password and $other are equal; delete db_migration_password and call again." >&2
    exit 1
  fi
done
for other in db_password db_app_password db_migration_password; do
  if [ "$(cat "$FOLDER/db_system_password")" = "$(cat "$FOLDER/$other")" ]; then
    echo "[secrets] ERROR: db_system_password and $other are equal; delete db_system_password and call again." >&2
    exit 1
  fi
done
for other in db_password db_app_password db_migration_password db_system_password; do
  if [ "$(cat "$FOLDER/db_system_web_password")" = "$(cat "$FOLDER/$other")" ]; then
    echo "[secrets] ERROR: db_system_web_password and $other are equal; delete db_system_web_password and call again." >&2
    exit 1
  fi
done
for other in db_password db_app_password db_migration_password db_system_password db_system_web_password; do
  if [ "$(cat "$FOLDER/db_jobs_password")" = "$(cat "$FOLDER/$other")" ]; then
    echo "[secrets] ERROR: db_jobs_password and $other are equal; delete db_jobs_password and call again." >&2
    exit 1
  fi
done
for other in db_password db_app_password db_migration_password db_system_password db_system_web_password db_jobs_password; do
  if [ "$(cat "$FOLDER/db_system_jobs_password")" = "$(cat "$FOLDER/$other")" ]; then
    echo "[secrets] ERROR: db_system_jobs_password and $other are equal; delete db_system_jobs_password and call again." >&2
    exit 1
  fi
done

old=""
for v in SESSION_SECRET DB_PASSWORD DB_APP_PASSWORD PGWEB_PASSWORD PGWEB_DB_PASSWORD; do
  [ -z "$(from_env "$v")" ] || old="$old $v"
done
if [ -n "$old" ]; then
  echo "[secrets] Now delete from $ENV_FILE (compose.yaml no longer reads them):$old" >&2
fi
# The data key as a Docker secret (compose.data-key-secret.yaml) keeps it out of ./keys, a folder that
# host backups of the install directory easily sweep up together with data/. Offered on a fresh install;
# an existing key is taken over byte for byte and never replaced, since a new one locks every secret away.
data_key_secret() {
  key_file=$(data_key_file "$(data_key_dir)")
  data_dir=$(app_data_dir)
  fresh=no
  if [ ! -e "$key_file" ] && [ ! -e "$FOLDER/data_key" ] && [ -z "$(ls -A "$data_dir" 2>/dev/null)" ]; then fresh=yes; fi
  wanted=$(setting DATA_KEY_SECRET "" "")
  if [ -z "$wanted" ] && [ "$fresh" = yes ] && [ -t 0 ]; then
    # Yes by default: the recommended mode (docs/SECURITY-DESIGN.md, "Data key on the same machine").
    printf '[secrets] Keep the data key as a Docker secret in %s instead of ./keys? [Y/n] ' "$FOLDER"
    read -r wanted || wanted=""
    # Remembered, so check-image.sh, which calls this script again, does not ask a second time.
    case "$wanted" in n | N | no | nein | 0) answer=no ;; *) answer=yes ;; esac
    wanted=$answer
    if [ -s "$ENV_FILE" ] && [ -n "$(tail -c 1 "$ENV_FILE")" ]; then echo >> "$ENV_FILE"; fi
    (umask 077 && echo "DATA_KEY_SECRET=$answer" >> "$ENV_FILE")
  fi
  case "$wanted" in
    y | Y | yes | ja | j | 1) ;;
    *)
      if [ "$fresh" = yes ] && [ -z "$wanted" ]; then
        echo "[secrets] Hint: DATA_KEY_SECRET=yes sh scripts/ops/setup-secrets.sh keeps the data key as a Docker secret (UPGRADE.md#datenschluessel-secret)."
      fi
      return 0
      ;;
  esac
  if [ -s "$FOLDER/data_key" ]; then
    echo "[secrets] data_key present."
  elif [ -e "$key_file" ]; then
    if [ ! -r "$key_file" ]; then
      echo "[secrets] ERROR: $key_file is not readable for this user (it belongs to brickinv); call again with sudo." >&2
      exit 1
    fi
    cp "$key_file" "$FOLDER/data_key.new"
    chmod 444 "$FOLDER/data_key.new"
    mv "$FOLDER/data_key.new" "$FOLDER/data_key"
    echo "[secrets] data_key taken over from $key_file. Remove $key_file once the server runs with the secret."
  elif [ -n "$(ls -A "$data_dir" 2>/dev/null)" ]; then
    echo "[secrets] ERROR: $data_dir holds data, but there is no data key in $key_file." >&2
    echo "[secrets]   A new key would make API keys, SMTP password, vouchers and second factors unreadable." >&2
    echo "[secrets]   Put the existing key at $key_file and call again (UPGRADE.md#schluessel-ordner)." >&2
    exit 1
  else
    head -c 32 /dev/urandom | base64 > "$FOLDER/data_key.new"
    chmod 444 "$FOLDER/data_key.new"
    mv "$FOLDER/data_key.new" "$FOLDER/data_key"
    echo "[secrets] data_key newly generated."
  fi
  # COMPOSE_FILE in .env makes a plain `docker compose up -d` take the override as well.
  files=$(setting COMPOSE_FILE "" "")
  case "$files" in
    *compose.data-key-secret.yaml*) ;;
    "")
      if [ -s "$ENV_FILE" ] && [ -n "$(tail -c 1 "$ENV_FILE")" ]; then echo >> "$ENV_FILE"; fi
      (umask 077 && echo "COMPOSE_FILE=compose.yaml:compose.data-key-secret.yaml" >> "$ENV_FILE")
      echo "[secrets] COMPOSE_FILE=compose.yaml:compose.data-key-secret.yaml written to $ENV_FILE."
      ;;
    *) echo "[secrets] Add compose.data-key-secret.yaml to COMPOSE_FILE in $ENV_FILE ($files), or the secret is unused." >&2 ;;
  esac
}
data_key_secret

echo "[secrets] done: $FOLDER (folder 700, files 444). Not into the repository, not into backups next to the dump."
