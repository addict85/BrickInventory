#!/bin/sh
# Takes the app, Caddy and PostgreSQL images only as signature-checked digests: a tag can be
# moved on Docker Hub, a digest cannot. compose.yaml does not start without BRICK_IMAGE,
# CADDY_IMAGE and POSTGRES_IMAGE (UPGRADE.md#image-digest).
#
#   sh scripts/ops/check-image.sh     (in the folder with compose.yaml; tag from BRICK_TAG, default latest)
#
# First installation and every update: this script, then `docker compose up -d`.
set -eu

REPO=addict85/brickinventory
CADDY_REPO=addict85/brickinventory-caddy
POSTGRES_REPO=addict85/brickinventory-postgres
IDENTITY='https://github.com/addict85/BrickInventory/.github/workflows/docker-publish.yml@refs/heads/main'
ISSUER='https://token.actions.githubusercontent.com'

. "$(dirname "$0")/secrets-location.sh"
. "$(dirname "$0")/data-key-location.sh"
from_env() { env_file_value "$1"; }
# Before anything is written: a folder conflict stops the update with .env unchanged.
SECRETS=$(secrets_dir)
keep_legacy_key_dir

tag=$(from_env BRICK_TAG)
tag="${tag:-latest}"
if ! command -v cosign >/dev/null 2>&1; then
  echo "[image] cosign is missing. Install it (package manager or https://github.com/sigstore/cosign/releases)," >&2
  echo "        then call again. Without the check: UPGRADE.md#image-digest." >&2
  exit 1
fi

# cosign resolves the tag itself and names the checked digest; exactly that one is taken,
# no second resolution that could differ by now.
verify() {
  echo "[image] checking the signature of $1:$tag …" >&2
  if ! output=$(cosign verify "$1:$tag" --certificate-identity "$IDENTITY" --certificate-oidc-issuer "$ISSUER"); then
    echo "[image] signature check for $1:$tag failed; nothing changed." >&2
    return 1
  fi
  digest=$(printf '%s\n' "$output" | grep -o '"docker-manifest-digest": *"sha256:[0-9a-f]\{64\}"' \
    | sed 's/.*"\(sha256:[0-9a-f]*\)"$/\1/' | sort -u)
  if [ "$(printf '%s\n' "$digest" | grep -c '^sha256:')" != 1 ]; then
    echo "[image] $1: expected exactly one checked digest, found: ${digest:-none}; nothing changed." >&2
    return 1
  fi
  printf '%s@%s\n' "$1" "$digest"
}

# Check all first, then write all: no half state in .env.
app=$(verify "$REPO") || exit 1
caddy=$(verify "$CADDY_REPO") || exit 1
postgres=$(verify "$POSTGRES_REPO") || exit 1

# Through cat instead of mv: .env keeps owner and permissions.
{ [ -f "$ENV_FILE" ] && grep -v -e '^BRICK_IMAGE=' -e '^CADDY_IMAGE=' -e '^POSTGRES_IMAGE=' "$ENV_FILE" || true
  echo "BRICK_IMAGE=$app"; echo "CADDY_IMAGE=$caddy"; echo "POSTGRES_IMAGE=$postgres"; } > "$ENV_FILE.new"
cat "$ENV_FILE.new" > "$ENV_FILE"
rm -f "$ENV_FILE.new"
echo "[image] checked and written to $ENV_FILE: BRICK_IMAGE=$app"
echo "[image] checked and written to $ENV_FILE: CADDY_IMAGE=$caddy"
echo "[image] checked and written to $ENV_FILE: POSTGRES_IMAGE=$postgres"
# An update may need a new secret (last db_system_jobs_password, UPGRADE.md#jobs-systemrolle);
# compose.yaml does not start without the file. Existing ones stay.
if [ -d "$SECRETS" ] && { [ ! -s "$SECRETS/db_system_password" ] || [ ! -s "$SECRETS/db_system_web_password" ] ||
  [ ! -s "$SECRETS/db_jobs_password" ] || [ ! -s "$SECRETS/db_system_jobs_password" ]; }; then
  sh "$(dirname "$0")/setup-secrets.sh"
fi
docker compose pull postgres db-roles db-grants keys data-permissions migration app jobs caddy-permissions caddy
echo "[image] done. Start or update: docker compose up -d"
